'use strict';

const crypto = require('crypto');
const { isNonLocalAggregatorIvrPhone, formatInMobileConsistent } = require('../engines/phoneUtils');
const {
  resolveCleanClientZone,
  sanitizeLeadPostal,
  computeQualityScore,
  isDirtyZoneLabel,
  stripZoneStreetAndRepeatNoise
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

const INTERNAL_SOURCE_HOST_RE = /(?:^|[/.])(?:practo\.com|justdial\.com|lybrate\.com|sulekha\.com|indiamart\.com|tradeindia\.com|poweredindia\.com|2findlocal\.com|cghshospitals\.com|dial4trade\.com|asklaila\.com|yelp\.[a-z.]+|yellowpages\.[a-z.]+|openstreetmap\.org|overpass-api\.de|qlever\.cs\.uni-freiburg\.de|google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|business\.google\.com\/edit|npiregistry\.cms\.hhs\.gov|drive\.google\.com|docs\.google\.com|forms\.gle|dropbox\.com|onedrive\.live\.com|1drv\.ms|linktr\.ee|bit\.ly|tinyurl\.com|goo\.gl|wa\.me|api\.whatsapp\.com|zomato\.com|swiggy\.com|magicpin\.in)/i;
const VALID_GMAPS_URL_RE = /^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/maps|maps\.google\.[a-z.]+)\//i;
const ISO_COUNTRY_CITY_RE = /^(?:IN|US|GB|UK|AU|AE|UAE|CA|DE|FR)$/i;
const ESTABLISHMENT_NOUN_RE = /\b(?:hospitals?|clinics?|nursing\s*homes?|cent(?:er|re)s?|polyclinics?|diagnostics?|labs?|laborator(?:y|ies)|pharmac(?:y|ies)|scans?|imaging|maternity|fertility|eye\s*care|dental\s*care|foundation|institutes?|colleges?|schools?|universit(?:y|ies)|trust|medicity|infirmary|dispensary)\b/i;
const CATEGORY_TITLE_EXCEPTIONS = new Set(['and', 'of', 'the', 'in', 'for', 'or', 'at', 'by', 'to', 'with', '&']);
const CATEGORY_UPPER_ACRO = new Set(['ivf', 'ent', 'icu', 'iti', 'itc', 'it', 'seo', 'b2b', 'ai', 'ac', 'hvac', 'ev', 'ca', 'cpa', 'pg', 'bds', 'mds', 'mbbs', 'mba', 'llb', 'ib', 'cbse', 'icse', 'igcse']);

function normalizeCategoryTitleCase(rawCat = '') {
  const s = String(rawCat || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (/^hospitals$/i.test(s)) return 'Hospital';
  if (/^clinics$/i.test(s)) return 'Clinic';
  return s.split(' ').map((word, idx) => {
    const low = word.toLowerCase();
    if (CATEGORY_UPPER_ACRO.has(low)) return low.toUpperCase();
    if (idx > 0 && CATEGORY_TITLE_EXCEPTIONS.has(low)) return low;
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}
const DOCTOR_PREFIX_RE = /^(?:dr\.?\s+[a-z])/i;

function resolveCanonicalEntityType(lead = {}) {
  const rawType = String(lead.entityType || '').trim().toLowerCase();
  const rawKind = String(lead.kind || '').trim().toLowerCase();
  if (rawType === 'doctor' || rawType === 'individual' || rawType === 'practitioner' || rawKind === 'doctor') {
    return 'doctor';
  }
  const name = String(lead.name || lead.title || '').trim();
  if (DOCTOR_PREFIX_RE.test(name) && !ESTABLISHMENT_NOUN_RE.test(name)) {
    return 'doctor';
  }
  return 'establishment';
}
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
  if (cc === 'IN') {
    for (const mf of ['mobilePhone', 'phone']) {
      if (clean[mf] && /^\+?91[\s-]?\d{10}$|^\+91\d{10}$|^[6-9]\d{9}$/.test(String(clean[mf]).replace(/[\s()-]/g, ''))) {
        clean[mf] = formatInMobileConsistent(clean[mf]);
      }
    }
    if (clean.landlinePhone && isNonLocalAggregatorIvrPhone(clean.landlinePhone, clean.city || '', cc)) {
      clean.landlinePhone = '';
    }
    if (clean.phone && isNonLocalAggregatorIvrPhone(clean.phone, clean.city || '', cc)) {
      clean.phone = clean.mobilePhone || clean.landlinePhone || '';
    }
    if (Array.isArray(clean.phones)) {
      clean.phones = clean.phones
        .filter((p) => !isNonLocalAggregatorIvrPhone(p, clean.city || '', cc))
        .map((p) => (/^\+?91\d{10}$|^[6-9]\d{9}$/.test(String(p).replace(/[\s()-]/g, '')) ? formatInMobileConsistent(p) : p));
    }
  }
  const cleanZoneVal = (val) => {
    const s = stripZoneStreetAndRepeatNoise(String(val || '').trim());
    if (!s) return '';
    if (isDirtyZoneLabel(s) || isSyntheticBanlistedLabel(s, cc, clean.city || '') || /\b(?:HO|TS|SO|BO|AV|RS)\b/.test(s)) {
      return resolveCleanClientZone(clean, { cityName: clean.city || '', countryCode: cc }).zone;
    }
    const cityLow = String(clean.city || '').toLowerCase();
    if ((cityLow === 'tenali' && /^(?:guntur|vijayawada|mangalagiri|bapatla)$/i.test(s))
      || (cityLow === 'guntur' && /^(?:vijayawada|tenali)$/i.test(s))) {
      return resolveCleanClientZone(clean, { cityName: clean.city || '', countryCode: cc }).zone;
    }
    return stripZoneStreetAndRepeatNoise(cleanZoneLocalityName(s, cc, clean.city || '') || s);
  };
  for (const zf of ['zone', 'locality', 'area', 'searchZone', 'zoneName']) {
    if (clean[zf]) clean[zf] = cleanZoneVal(clean[zf]);
  }
  if ((clean.zone || clean.locality || clean.area) && !clean.corridor) {
    const mapped = resolveCleanClientZone(clean, { cityName: clean.city || '', countryCode: cc });
    if (mapped.corridor) clean.corridor = mapped.corridor;
  }
  if (clean.category) clean.category = normalizeCategoryTitleCase(clean.category);
  if (clean.primary_type) clean.primary_type = normalizeCategoryTitleCase(clean.primary_type);
  if (clean.pincode || clean.postalCode) {
    const rawPin = String(clean.postalCode || clean.pincode || '').trim().replace(/\.0+$/, '');
    const normP = sanitizeLeadPostal(rawPin, cc).replace(/\.0+$/, '');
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
  clean.entityType = resolveCanonicalEntityType(raw);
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
