'use strict';

const crypto = require('crypto');
const {
  resolveCleanClientZone,
  sanitizeLeadPostal,
  computeQualityScore,
  isDirtyZoneLabel
} = require('./localityMapper');
const {
  cleanZoneLocalityName,
  isSyntheticBanlistedLabel
} = require('../geo/countryPolicyRegistry');

/**
 * server/src/services/leadSanitizer.js
 * 100% White-Label Lead & Zone Sanitizer + CSV Formula-Injection Guard.
 *
 * Ensures zero internal scraping engine names (practo, justdial, lybrate,
 * gmap, osm, overpass, qlever, sulekha, nppes, yellowpages, serp, etc.) or
 * internal provenance fields/URLs ever leak into API responses, SSE streams,
 * CSV/JSON/vCard exports, Google Sheets, CRM pushes, or public share links.
 */

const INTERNAL_SOURCE_HOST_RE = /(?:^|[/.])(?:practo\.com|justdial\.com|lybrate\.com|sulekha\.com|indiamart\.com|tradeindia\.com|poweredindia\.com|2findlocal\.com|cghshospitals\.com|dial4trade\.com|asklaila\.com|yelp\.[a-z.]+|yellowpages\.[a-z.]+|openstreetmap\.org|overpass-api\.de|qlever\.cs\.uni-freiburg\.de|google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|business\.google\.com\/edit|npiregistry\.cms\.hhs\.gov)/i;
const VALID_GMAPS_URL_RE = /^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\//i;
const ISO_COUNTRY_CITY_RE = /^(?:IN|US|GB|UK|AU|AE|UAE|CA|DE|FR)$/i;
const INTERNAL_FIELDS = [
  'practoUrl',
  'practiceId',
  'relationId',
  'sourceId',
  'sourceKind',
  'rawSource',
  'phonesDetail',
  'placeId',
  'cid',
  'fid',
  'internalScore',
  'engine',
  'engine_name',
  'engineName',
  'source_provider',
  'sourceProvider',
  'h3_cell',
  'h3Cell',
  'tile_depth',
  'tileDepth',
  'retry_count',
  'retryCount',
  'internal_tile_id',
  'internalTileId',
  'raw_html',
  'rawHtml',
  'isInternalGrid'
];

const ENGINE_TOKEN_RE = /\b(practo|justdial|sulekha|lybrate|indiamart|yellowpages|nppes|qlever|gosom|osm|overpass|nominatim|lightpanda|selectolax|lxml|playwright)\b/gi;

function isInternalUrl(url = '') {
  const s = String(url || '').trim();
  if (!s) return false;
  return INTERNAL_SOURCE_HOST_RE.test(s);
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on CSV cells
 * while preserving legitimate international phone numbers (+91..., +1...).
 */
function isSafeMultiPhoneCsvCell(text = '') {
  if (!/^\+\d/.test(text)) return false;
  const parts = text.split(/\s*[,;]\s*/).filter(Boolean);
  if (!parts.length) return false;
  return parts.every((p) => /^\+\d[\d\s\-()]{6,}$/.test(p) || /^\d[\d\s\-()]{6,}$/.test(p));
}

function sanitizeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmed = raw.trimStart();
  if (!trimmed) return '';
  if (isSafeMultiPhoneCsvCell(trimmed)) return raw;
  if (/^[=+\-@\t\r]/.test(trimmed)) return `'${raw}`;
  return raw;
}

function scrubEngineTokens(text = '') {
  return String(text || '')
    .replace(ENGINE_TOKEN_RE, '')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-|,]+|[\s\-|,]+$/g, '')
    .trim();
}

/**
 * Strip all internal scraping source names, provenance IDs, and directory URLs
 * from a lead object before returning it externally.
 */
function sanitizePublicLead(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const clean = { ...raw };
  if (raw.placeId && !clean.fp) {
    clean.fp = crypto.createHash('sha1').update(String(raw.placeId)).digest('hex').slice(0, 12);
  }
  for (const field of INTERNAL_FIELDS) {
    if (field in clean) delete clean[field];
  }
  for (const tf of ['name', 'category', 'subcategory', 'matchedSubcategory', 'businessModel', 'address']) {
    if (clean[tf] && ENGINE_TOKEN_RE.test(String(clean[tf]))) {
      ENGINE_TOKEN_RE.lastIndex = 0;
      clean[tf] = scrubEngineTokens(clean[tf]);
    }
    ENGINE_TOKEN_RE.lastIndex = 0;
  }
  const cc = String(clean.country || 'IN').toUpperCase();
  if (clean.city && ISO_COUNTRY_CITY_RE.test(String(clean.city).trim())) {
    clean.city = '';
  }
  const cleanZoneVal = (val) => {
    const s = String(val || '').trim();
    if (!s) return '';
    if (isDirtyZoneLabel(s) || isSyntheticBanlistedLabel(s, cc, clean.city || '') || /\b(?:HO|TS|SO|BO|AV|RS)\b/.test(s)) {
      return resolveCleanClientZone(clean, { cityName: clean.city || '', countryCode: cc }).zone;
    }
    return cleanZoneLocalityName(s, cc, clean.city || '') || s;
  };
  for (const zf of ['zone', 'locality', 'area', 'searchZone', 'zoneName']) {
    if (clean[zf]) clean[zf] = cleanZoneVal(clean[zf]);
  }
  if ((clean.zone || clean.locality || clean.area) && !clean.corridor) {
    const mapped = resolveCleanClientZone(clean, { cityName: clean.city || '', countryCode: cc });
    if (mapped.corridor) clean.corridor = mapped.corridor;
  }
  if (clean.pincode || clean.postalCode) {
    const normP = sanitizeLeadPostal(clean.postalCode || clean.pincode, cc);
    if ('pincode' in clean) clean.pincode = normP;
    if ('postalCode' in clean) clean.postalCode = normP;
  }
  clean.quality_score = computeQualityScore(clean);
  if (clean.profileUrl && isInternalUrl(clean.profileUrl)) {
    delete clean.profileUrl;
  }
  if (clean.website && isInternalUrl(clean.website)) {
    clean.website = '';
  }
  for (const mf of ['mapsUrl', 'googleMapsUrl', 'mapsLink']) {
    if (clean[mf] && !VALID_GMAPS_URL_RE.test(String(clean[mf]).trim())) {
      const q = encodeURIComponent([clean.name || '', clean.address || clean.city || ''].filter(Boolean).join(', '));
      clean[mf] = q ? `https://www.google.com/maps/search/?api=1&query=${q}` : '';
    }
  }
  if (clean.id && /(?:practo|justdial|lybrate|sulekha|gmap|osm|overpass|qlever|nppes|yellowpages|yelp)/i.test(String(clean.id))) {
    clean.id = `lead_${String(clean.id).replace(/(?:practo|justdial|lybrate|sulekha|gmap|osm|overpass|qlever|nppes|yellowpages|yelp)[_-]*/gi, '')}`;
  }
  if (Array.isArray(clean.sources)) {
    clean.sources = ['Scraper Verified'];
  }
  clean.source = 'Scraper Verified';
  return clean;
}

function sanitizePublicLeads(list) {
  if (!Array.isArray(list)) return [];
  return list.map(sanitizePublicLead);
}

/**
 * Strip wire bloat (null, empty strings/arrays, static repeated branding & derivable wa.me links)
 * to shrink JSON payloads by 50-70% over mobile/web networks. Client rehydrates on read.
 */
function slimWireLead(raw) {
  const clean = sanitizePublicLead(raw);
  if (!clean || typeof clean !== 'object') return clean;
  delete clean.source;
  delete clean.sources;
  delete clean.sourcePlatform;
  delete clean.platformLink;
  if (clean.whatsappLink && /^https?:\/\/wa\.me\/\d+$/i.test(String(clean.whatsappLink).trim())) {
    delete clean.whatsappLink;
  }
  if (clean.whatsappUrl && /^https?:\/\/wa\.me\/\d+$/i.test(String(clean.whatsappUrl).trim())) {
    delete clean.whatsappUrl;
  }
  for (const k of Object.keys(clean)) {
    const v = clean[k];
    if (v === null || v === undefined || v === '') {
      delete clean[k];
    } else if (Array.isArray(v) && v.length === 0) {
      delete clean[k];
    }
  }
  return clean;
}

function slimWireLeads(list) {
  if (!Array.isArray(list)) return [];
  return list.map(slimWireLead);
}

/** Strip internal topology/atlas fields and synthetic grid markers from external API zone lists. */
function sanitizePublicZone(zone) {
  if (!zone || typeof zone !== 'object') return zone;
  const rawName = String(zone.displayName || zone.name || '').trim();
  const cc = String(zone.country || 'IN').toUpperCase();
  const cleaned = cleanZoneLocalityName(rawName, cc) || rawName;
  const safeName = (zone.isInternalGrid || zone.source === 'polygon_grid' || isSyntheticBanlistedLabel(cleaned, cc))
    ? (String(zone.client_fallback_label || zone.displayName || zone.corridor || '').trim() || 'City Center')
    : cleaned;
  return {
    name: safeName,
    ...(zone.corridor ? { corridor: String(zone.corridor) } : {}),
    lat: Number.isFinite(Number(zone.lat)) ? Number(zone.lat) : null,
    lng: Number.isFinite(Number(zone.lng)) ? Number(zone.lng) : null,
    radiusKm: Number.isFinite(Number(zone.radiusKm)) ? Number(zone.radiusKm) : 2.5
  };
}

function sanitizePublicZones(zones) {
  if (!Array.isArray(zones)) return [];
  return zones.map(sanitizePublicZone).filter((z) => z && z.name);
}

module.exports = {
  sanitizePublicLead,
  sanitizePublicLeads,
  slimWireLead,
  slimWireLeads,
  sanitizePublicZone,
  sanitizePublicZones,
  sanitizeCsvCell,
  isInternalUrl
};
