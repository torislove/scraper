'use strict';

const crypto = require('crypto');

/**
 * server/src/services/leadSanitizer.js
 * 100% White-Label Lead & Zone Sanitizer + CSV Formula-Injection Guard.
 *
 * Ensures zero internal scraping engine names (practo, justdial, lybrate,
 * gmap, osm, overpass, qlever, sulekha, nppes, yellowpages, serp, etc.) or
 * internal provenance fields/URLs ever leak into API responses, SSE streams,
 * CSV/JSON/vCard exports, Google Sheets, CRM pushes, or public share links.
 */

const INTERNAL_SOURCE_HOST_RE = /(?:^|\.)(?:practo\.com|justdial\.com|lybrate\.com|sulekha\.com|yelp\.[a-z.]+|yellowpages\.[a-z.]+|openstreetmap\.org|overpass-api\.de|qlever\.cs\.uni-freiburg\.de|google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|npiregistry\.cms\.hhs\.gov)/i;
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
  'engine'
];

function isInternalUrl(url = '') {
  const s = String(url || '').trim();
  if (!s) return false;
  return INTERNAL_SOURCE_HOST_RE.test(s);
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on CSV cells
 * while preserving legitimate international phone numbers (+91..., +1...).
 */
function sanitizeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmed = raw.trimStart();
  if (!trimmed) return '';
  if (/^\+\d[\d\s\-()]{6,}$/.test(trimmed)) return raw;
  if (/^[=+\-@\t\r]/.test(trimmed)) return `'${raw}`;
  return raw;
}

function scrubEngineTokens(text = '') {
  return String(text || '')
    .replace(/\b(practo|justdial|sulekha|lybrate|indiamart|yellowpages|nppes|qlever)\b/gi, '')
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
    if (clean[tf] && /\b(practo|justdial|sulekha|lybrate|indiamart|yellowpages|nppes|qlever)\b/i.test(String(clean[tf]))) {
      clean[tf] = scrubEngineTokens(clean[tf]);
    }
  }
  if (clean.profileUrl && isInternalUrl(clean.profileUrl)) {
    delete clean.profileUrl;
  }
  if (clean.website && isInternalUrl(clean.website)) {
    clean.website = '';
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

/** Strip internal topology/atlas fields from external API zone lists. */
function sanitizePublicZone(zone) {
  if (!zone || typeof zone !== 'object') return zone;
  return {
    name: String(zone.name || '').trim(),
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
  sanitizePublicZone,
  sanitizePublicZones,
  sanitizeCsvCell,
  isInternalUrl
};
