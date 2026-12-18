'use strict';

/**
 * server/src/services/localityMapper.js
 * Clean Level-5 Zone / Locality Mapper + Quality Scorer + Postal Hygiene (IN/US/GB/AU/AE/DEFAULT).
 * Never emits synthetic Sector names, postal HO/TS/SO/BO/AV/RS suffixes, or excluded rural villages.
 */

const {
  cleanZoneLocalityName,
  isExcludedRuralPlace,
  isSyntheticBanlistedLabel,
  loadCuratedCityHub,
  normalizePostalForCountry
} = require('../geo/countryPolicyRegistry');
const { haversineKm } = require('../geo/osmPolygon');

const PO_BOX_RE = /\b(?:p\.?\s*o\.?\s*box|post\s*box)\b/i;

function nearestCuratedHub(lat, lng, cityName, countryCode) {
  const hubPack = loadCuratedCityHub(cityName, countryCode);
  if (!hubPack || !Array.isArray(hubPack.hubs) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  let bestDist = Infinity;
  for (const h of hubPack.hubs) {
    const hLat = Number(h.lat);
    const hLng = Number(h.lng);
    if (!Number.isFinite(hLat) || !Number.isFinite(hLng)) continue;
    const d = haversineKm(lat, lng, hLat, hLng);
    const radius = Math.max(1.0, Math.min(3.5, Number(h.radius_km || 1.8) * 1.4));
    if (d <= radius && d < bestDist) {
      bestDist = d;
      best = h;
    }
  }
  return best;
}

const PLUS_CODE_RE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/gi;
const LANDMARK_NOISE_RE = /^(?:near|opp\.?|opposite|beside|behind|next\s+to|adjacent\s+to|in\s+front\s+of|above|below)\b/i;
const BARE_ROAD_RE = /^(?:unnamed\s+road|main\s+road|ring\s+road|service\s+road|bypass\s+road|[\w\s.'-]+?\b(?:rd|road|highway|hwy|nh[-\s]?\d+|street|st|avenue|ave|lane|ln)\.?)$/i;
const NON_LATIN_SCRIPT_RE = /[\u0600-\u06FF\u0900-\u097F\u0C00-\u0C7F\u0B80-\u0BFF\u0C80-\u0CFF]/;

function isDirtyZoneLabel(val = '') {
  const s = String(val || '').trim();
  if (!s || s.length < 2) return true;
  if (PLUS_CODE_RE.test(s)) { PLUS_CODE_RE.lastIndex = 0; return true; }
  if (LANDMARK_NOISE_RE.test(s)) return true;
  if (BARE_ROAD_RE.test(s)) return true;
  if (NON_LATIN_SCRIPT_RE.test(s)) return true;
  if (/^commercial\s+zone$/i.test(s)) return true;
  return false;
}

function resolveCleanClientZone(lead = {}, { cityName = '', countryCode = 'IN', includeOutskirts = false } = {}) {
  const cc = String(countryCode || lead.country || 'IN').toUpperCase();
  const city = String(cityName || lead.city || '').trim();
  const lat = Number(lead.lat ?? lead.latitude);
  const lng = Number(lead.lng ?? lead.longitude);
  const hasPt = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

  if (hasPt) {
    const hub = nearestCuratedHub(lat, lng, city, cc);
    if (hub?.name) {
      return { zone: hub.name, corridor: hub.corridor || '' };
    }
  }

  for (const candRaw of [lead.locality, lead.zone, lead.area, lead.searchZone]) {
    const rawCand = String(candRaw || '').trim();
    if (!rawCand || isDirtyZoneLabel(rawCand)) continue;
    const cleaned = cleanZoneLocalityName(rawCand.replace(PLUS_CODE_RE, '').replace(/\s{2,}/g, ' ').trim(), cc, city);
    const badSynthetic = isSyntheticBanlistedLabel(rawCand, cc, city);
    const badRural = isExcludedRuralPlace(cleaned || rawCand, cc, city, includeOutskirts);
    if (cleaned && !isDirtyZoneLabel(cleaned) && !badSynthetic && !badRural) {
      return { zone: cleaned, corridor: lead.corridor || '' };
    }
  }

  return { zone: city ? `${city} Urban Area` : 'City Center', corridor: '' };
}

function sanitizeLeadPostal(rawPostal = '', countryCode = 'IN') {
  const s = String(rawPostal || '').trim();
  if (!s || PO_BOX_RE.test(s)) return '';
  return normalizePostalForCountry(s, countryCode);
}

function computeQualityScore(lead = {}) {
  let score = 0;
  const hasVerifiedMob = Boolean(lead.mobilePhone && (lead.mobileVerified === 'Yes' || lead.mobileVerified === true || lead.isMobile));
  const hasAnyPhone = Boolean(lead.phone || lead.mobilePhone || lead.landlinePhone);
  if (hasVerifiedMob) score += 30;
  else if (hasAnyPhone) score += 8;
  if (lead.email || (Array.isArray(lead.emails) && lead.emails.length > 0)) score += 20;
  if (lead.website) score += 12;
  const socialsCount = ['instagram', 'facebook', 'linkedin', 'youtube'].filter((k) => Boolean(lead[k])).length;
  score += Math.min(12, socialsCount * 3);
  const rating = Number(lead.rating);
  if (rating >= 4) score += 6;
  else if (rating > 0) score += 3;
  const reviews = Number(lead.reviewsCount ?? lead.reviews);
  if (reviews >= 10) score += 4;
  if (lead.address && (lead.pincode || lead.postalCode)) score += 8;
  else if (lead.address) score += 4;
  return Math.min(100, score);
}

module.exports = {
  resolveCleanClientZone,
  sanitizeLeadPostal,
  computeQualityScore
};
