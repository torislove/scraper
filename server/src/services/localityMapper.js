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
const LANDMARK_NOISE_RE = /^(?:near|opp\.?|opposite|beside|behind|next\s+to|adjacent\s+to|in\s+front\s+of|above|below|is\s+|dr\.?\s*no\.?|d\.?\s*no\.?|door\s*no\.?|plot\s*no\.?|flat\s*no\.?|shop\s*no\.?|h\.?\s*no\.?|ground\s+floor|first\s+floor|second\s+floor|nearest\s+land\s*mark)/i;
const INLINE_LANDMARK_RE = /\b(?:opp\.?|opposite|beside|nearest\s+land\s*mark|showroom|petrol\s*bunk|tyres?|campus)\b/i;
const FRAGMENT_ZONE_RE = /^(?:line|lane|road|street|cross|main|ward|block|phase|sector|building|complex|plaza|arcade|mansion|nilayam|towers?|heights?|old|new|east|west|north|south|phase\s*[-#]?\s*\d+|sector\s*[-#]?\s*\d+|block\s*[-#]?\s*[a-z0-9]+|\d+(?:st|nd|rd|th)\s+(?:line|lane|cross|floor|block))$/i;
const DOOR_NUM_PREFIX_RE = /^(?:dr\.?\s*no\.?\s*[:#-]?\s*)?\d+[-/]\d+/i;
const BARE_ROAD_RE = /^(?:unnamed\s+road|main\s+road|ring\s+road|service\s+road|bypass\s+road|[\w\s.'-]+?\b(?:rd|road|highway|hwy|nh[-\s]?\d+|street|st|avenue|ave|lane|ln|industrial\s+(?:estate|area|park))\.?)$/i;
const NON_LATIN_SCRIPT_RE = /[\u0600-\u06FF\u0900-\u097F\u0C00-\u0C7F\u0B80-\u0BFF\u0C80-\u0CFF]/;

function isDirtyZoneLabel(val = '') {
  const s = String(val || '').trim();
  if (!s || s.length < 2 || s.length > 42) return true;
  if (s.split(/\s+/).length > 6) return true;
  if (PLUS_CODE_RE.test(s)) { PLUS_CODE_RE.lastIndex = 0; return true; }
  if (LANDMARK_NOISE_RE.test(s)) return true;
  if (INLINE_LANDMARK_RE.test(s)) return true;
  if (FRAGMENT_ZONE_RE.test(s)) return true;
  if (DOOR_NUM_PREFIX_RE.test(s)) return true;
  if (BARE_ROAD_RE.test(s)) return true;
  if (NON_LATIN_SCRIPT_RE.test(s)) return true;
  if (/^(?:commercial|urban)\s+zone$/i.test(s)) return true;
  return false;
}

const STREET_PREFIX_RE = /^(?:[a-z.'-]+\s+){0,2}(?:road|rd|street|st|lane|ln|marg|avenue|ave|bazaar|bazar)\s+/i;
const REPEATED_WORD_RE = /\b([a-z]{2,})\s+\1\b/gi;

function stripZoneStreetAndRepeatNoise(val = '') {
  let s = String(val || '').trim();
  if (!s) return '';
  s = s.replace(REPEATED_WORD_RE, '$1').replace(/\s{2,}/g, ' ').trim();
  if (STREET_PREFIX_RE.test(s)) {
    const rest = s.replace(STREET_PREFIX_RE, '').trim();
    if (rest.length >= 4 && !/^(?:road|rd|street|st|lane|ln)$/i.test(rest)) s = rest;
  }
  s = s.replace(REPEATED_WORD_RE, '$1').replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/^(?:dr\.?\s*no\.?|d\.?\s*no\.?|door\s*no\.?)\s*[:#-]?\s*[\d/-]+[a-z]?\s*/i, '').trim();
  if (/^ganganammapeta$/i.test(s)) s = 'Ganganamma Peta';
  if (/^arund[ae]l\s*pet(?:a)?$/i.test(s)) s = 'Arundelpet';
  if (/^kotha\s*peta$/i.test(s)) s = 'Kothapeta';
  if (/^(?:g\.?\s*v\.?|pottur\s*vari|guntur\s*vari)\s*thota$/i.test(s)) s = 'Gunturvari Thota';
  if (/^brodipeta$/i.test(s)) s = 'Brodipet';
  if (/^laxmipuram$/i.test(s)) s = 'Lakshmipuram';
  return s;
}

const KNOWN_NEIGHBOR_CITIES_BY_CITY = {
  tenali: new Set(['guntur', 'vijayawada', 'mangalagiri', 'bapatla', 'ponnur', 'repalle']),
  guntur: new Set(['vijayawada', 'tenali', 'narasaraopet', 'chilakaluripet', 'bapatla']),
  vijayawada: new Set(['guntur', 'tenali', 'eluru', 'gudivada', 'machilipatnam'])
};

function resolveCleanClientZone(lead = {}, { cityName = '', countryCode = 'IN', includeOutskirts = false } = {}) {
  const cc = String(countryCode || lead.country || 'IN').toUpperCase();
  const city = String(cityName || lead.city || '').trim();
  const cityLow = city.toLowerCase();
  const neighbors = KNOWN_NEIGHBOR_CITIES_BY_CITY[cityLow] || null;
  const lat = Number(lead.lat ?? lead.latitude);
  const lng = Number(lead.lng ?? lead.longitude);
  const hasPt = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

  if (hasPt) {
    const hub = nearestCuratedHub(lat, lng, city, cc);
    if (hub?.name) {
      return { zone: stripZoneStreetAndRepeatNoise(hub.name), corridor: hub.corridor || '' };
    }
  }

  // If raw address contains a specific sub-locality right before a neighboring city leak (e.g. "Muttemsetti Palem, Sambasiva Pet, Guntur, Tenali")
  const addrParts = String(lead.address || '')
    .split(',')
    .map((p) => stripZoneStreetAndRepeatNoise(p.replace(PLUS_CODE_RE, '').replace(/\d{6}/g, '').trim()))
    .filter((p) => p && p.length >= 4 && !/^\d/.test(p) && !isDirtyZoneLabel(p) && p.toLowerCase() !== cityLow && !(neighbors && neighbors.has(p.toLowerCase())) && !/andhra pradesh|telangana|karnataka|tamil nadu|maharashtra/i.test(p));

  for (const candRaw of [lead.locality, lead.zone, lead.area, lead.searchZone, lead.zoneName]) {
    const rawCand = stripZoneStreetAndRepeatNoise(String(candRaw || '').trim());
    if (!rawCand || isDirtyZoneLabel(rawCand)) continue;
    if (neighbors && neighbors.has(rawCand.toLowerCase())) continue;
    if (cityLow && cityLow !== 'guntur' && rawCand.toLowerCase() === 'guntur' && lead.city) continue;
    const cleaned = stripZoneStreetAndRepeatNoise(cleanZoneLocalityName(rawCand.replace(PLUS_CODE_RE, '').replace(/\s{2,}/g, ' ').trim(), cc, city));
    if (neighbors && neighbors.has(cleaned.toLowerCase())) continue;
    const badSynthetic = isSyntheticBanlistedLabel(rawCand, cc, city);
    const badRural = isExcludedRuralPlace(cleaned || rawCand, cc, city, includeOutskirts);
    if (cleaned && !isDirtyZoneLabel(cleaned) && !badSynthetic && !badRural) {
      return { zone: cleaned, corridor: lead.corridor || '' };
    }
  }

  if (addrParts.length > 0) {
    return { zone: addrParts[0], corridor: lead.corridor || '' };
  }
  const leadCity = stripZoneStreetAndRepeatNoise(String(lead.city || '').trim());
  if (leadCity && cityLow && leadCity.toLowerCase() !== cityLow && !isDirtyZoneLabel(leadCity)) {
    return { zone: leadCity, corridor: lead.corridor || '' };
  }

  return { zone: city ? `${city} Urban Area` : 'City Center', corridor: '' };
}

function sanitizeLeadPostal(rawPostal = '', countryCode = 'IN') {
  const s = String(rawPostal || '').trim().replace(/\.0+$/, '');
  if (!s || PO_BOX_RE.test(s)) return '';
  return normalizePostalForCountry(s, countryCode).replace(/\.0+$/, '');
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

function nearestKnownZoneJs(lat, lng, zones = [], maxKm = 3.5) {
  if (!Array.isArray(zones) || !zones.length || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  let bestDist = Infinity;
  for (const z of zones) {
    if (!z || !z.name || z.isInternalGrid || z.source === 'polygon_grid' || isDirtyZoneLabel(z.name)) continue;
    const zLat = Number(z.lat);
    const zLng = Number(z.lng);
    if (!Number.isFinite(zLat) || !Number.isFinite(zLng)) continue;
    const d = haversineKm(lat, lng, zLat, zLng);
    if (d <= maxKm && d < bestDist) {
      bestDist = d;
      best = z;
    }
  }
  return best;
}

/**
 * Universal Batch Spatial Zone Snapper for EVERY city worldwide:
 * Uses C-backed Shapely 2.2 STRtree via tls-sidecar (`/geo/map-locality`) with
 * instant pure-JS nearest-zone haversine fallback when sidecar is busy/offline.
 */
async function snapLeadsToCleanZonesBatch(leads = [], { cityName = '', countryCode = 'IN', zones = [] } = {}) {
  if (!Array.isArray(leads) || leads.length === 0) return leads;
  const cc = String(countryCode || 'IN').toUpperCase();
  const city = String(cityName || '').trim();
  const cleanZones = (Array.isArray(zones) ? zones : [])
    .filter((z) => z && z.name && Number.isFinite(Number(z.lat)) && Number.isFinite(Number(z.lng)) && !isDirtyZoneLabel(z.name))
    .slice(0, 400)
    .map((z) => ({ name: String(z.name), lat: Number(z.lat), lng: Number(z.lng), radiusKm: Number(z.radiusKm || 1.8) }));

  const sidecarUrl = String(process.env.TLS_SIDECAR_URL || '').trim().replace(/\/+$/, '');
  if (sidecarUrl && cleanZones.length > 0) {
    try {
      const compactLeads = leads.map((l, idx) => ({
        _i: idx,
        lat: Number(l?.lat ?? l?.latitude),
        lng: Number(l?.lng ?? l?.longitude),
        zone: String(l?.zone || l?.locality || l?.area || ''),
        pincode: String(l?.pincode || l?.postalCode || ''),
        address: String(l?.address || '').slice(0, 140)
      }));
      const res = await fetch(`${sidecarUrl}/geo/map-locality`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city, country: cc, zones: cleanZones, leads: compactLeads }),
        signal: AbortSignal.timeout(1500)
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.ok && Array.isArray(data.leads) && data.leads.length === leads.length) {
          for (let i = 0; i < leads.length; i += 1) {
            const snapped = String(data.leads[i]?.zone || '').trim();
            if (snapped && !isDirtyZoneLabel(snapped) && !isSyntheticBanlistedLabel(snapped, cc, city)) {
              leads[i].zone = snapped;
              if (!leads[i].locality || isDirtyZoneLabel(leads[i].locality)) leads[i].locality = snapped;
              if (!leads[i].area || isDirtyZoneLabel(leads[i].area)) leads[i].area = snapped;
            }
            if (data.leads[i]?.corridor && !leads[i].corridor) leads[i].corridor = data.leads[i].corridor;
          }
          return leads;
        }
      }
    } catch (_) {}
  }

  // Fast pure-JS nearest-zone fallback (0ms external I/O)
  for (const lead of leads) {
    if (!lead) continue;
    const lat = Number(lead.lat ?? lead.latitude);
    const lng = Number(lead.lng ?? lead.longitude);
    const hasPt = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
    if (hasPt && cleanZones.length > 0 && (!lead.zone || isDirtyZoneLabel(lead.zone) || /\bUrban Area$/i.test(lead.zone))) {
      const hit = nearestKnownZoneJs(lat, lng, cleanZones, 3.5);
      if (hit?.name) {
        lead.zone = hit.name;
        if (!lead.locality || isDirtyZoneLabel(lead.locality)) lead.locality = hit.name;
        if (!lead.area || isDirtyZoneLabel(lead.area)) lead.area = hit.name;
      }
    }
  }
  return leads;
}

/**
 * Adaptive H3 v4.5 Saturation Subdivider:
 * Splits a dense commercial zone ONLY when raw hits approach the Maps cap (`tileDepth < 1`),
 * labeling every child hex uniquely via nearest locality + compass direction (zero duplicates).
 */
async function requestH3SubdivisionZones(zone = {}, { cityName = '', countryCode = 'IN', uniqueHits = 0, zones = [], maxChildren = 4 } = {}) {
  const lat = Number(zone?.lat);
  const lng = Number(zone?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Number(zone?.tileDepth || 0) >= 1) return [];
  const cc = String(countryCode || 'IN').toUpperCase();
  const city = String(cityName || '').trim();
  try {
    const { postSidecarJson } = require('../engines/sidecarPost');
    const data = await postSidecarJson('/geo/h3-subdivide', {
      city,
      country: cc,
      uniqueHits,
      maxChildren,
      isTier1Hub: true,
      tile: { name: zone.name || city, lat, lng, resolution: Number(zone.resolution || 8), tile_depth: Number(zone.tileDepth || 0), h3_cell: zone.h3Cell || '' },
      zones: (Array.isArray(zones) ? zones : []).slice(0, 250).map((z) => ({ name: z?.name, lat: z?.lat, lng: z?.lng }))
    }, 1500);
    if (data?.ok && Array.isArray(data.zones) && data.zones.length > 0) return data.zones;
  } catch (_) {}

  // Pure-JS deterministic 4-quadrant compass fallback (~0.55km offset) with unique names
  if (uniqueHits < 17) return [];
  const baseName = String(zone?.name || city || 'Core').trim();
  const dLat = 0.0048;
  const dLng = 0.0048 / Math.max(0.3, Math.cos((lat * Math.PI) / 180));
  const offsets = [
    { dir: 'North', dl: dLat, dg: 0 },
    { dir: 'South', dl: -dLat, dg: 0 },
    { dir: 'East', dl: 0, dg: dLng },
    { dir: 'West', dl: 0, dg: -dLng }
  ];
  return offsets.slice(0, maxChildren).map((o) => ({
    name: `${baseName} ${o.dir}`,
    lat: Number((lat + o.dl).toFixed(6)),
    lng: Number((lng + o.dg).toFixed(6)),
    radiusKm: 0.75,
    tileDepth: Number(zone?.tileDepth || 0) + 1,
    hubTier: 1
  }));
}

module.exports = {
  resolveCleanClientZone,
  sanitizeLeadPostal,
  computeQualityScore,
  isDirtyZoneLabel,
  snapLeadsToCleanZonesBatch,
  requestH3SubdivisionZones,
  stripZoneStreetAndRepeatNoise
};
