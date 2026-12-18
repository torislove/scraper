'use strict';

/**
 * server/src/geo/externalHarvesters.js
 * Zero-cost, zero-rate-limit OSM & Open-Data Zone Harvesters:
 *  1. Primary: QLever OSM Planet SPARQL (400-1200ms, full OSM suburbs/quarters/neighbourhoods/wards)
 *  2. Secondary Fallback (if QLever unavailable): Wikipedia GeoSearch CDN (~600ms) + Wikidata + Overpass
 */

const { qleverQuery, overpassQuery, geoUserAgent } = require('./geoFetch');
const {
  cleanZoneLocalityName,
  isExcludedRuralPlace,
  isSyntheticBanlistedLabel,
  getCountryPolicy
} = require('./countryPolicyRegistry');

const STRICT_NOISE_RE = /\b(constituency|assembly|lok\s*sabha|rajya\s*sabha|mandal|district|tehsil|taluka|fire|loco\s*shed|workshop|railway|airport|academy|stadium|ground|tower|statue|temple|church|mosque|masjid|hospital|college|school|university|bridge|lake|pond|canal|dam|bhavan|highway|bus\s*stand|depot|rly|bpc|oldage\s*home|old\s*age|office|gate|junction|jn|police|battle\s+of|siege\s+of|treaty\s+of|massacre\s+of|castle|palace|cathedral|museum|entertainment\s+cent(?:er|re)|power\s+station|goods\s+yard|sewage|graveyard)\b/i;

function stripCensusSuffixes(str) {
  return String(str || '')
    .replace(/\s+\bcum\b\s+.+$/i, '')
    .replace(/\b(?:M\s*Corp|M\.?\s*C\.?|N\s*P|N\.?\s*A\.?\s*C\.?|P\s*S|C\s*T|O\s*G|Cantt)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PLACE_WEIGHTS = {
  suburb: 96,
  borough: 95,
  ward: 94,
  quarter: 92,
  neighbourhood: 88,
  locality: 74
};

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.\u2018\u2019`]/g, '')
    .replace(/\s*\([^)]*\)\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanPlaceLabel(name, countryCode = 'IN', cityName = '') {
  const base = stripCensusSuffixes(stripDiacritics(String(name || '').replace(/\s*,\s*[^,]+$/, '')));
  const cleaned = cleanZoneLocalityName(base, countryCode, cityName);
  return cleaned || base;
}

function splitCompositePlaceNames(rawName, cityAliases = []) {
  const parts = String(rawName || '')
    .split(/\s*[,/]\s*/)
    .map((p) => stripDiacritics(p))
    .filter(Boolean);
  const aliasSet = (Array.isArray(cityAliases) ? cityAliases : [])
    .map((a) => stripDiacritics(a).toLowerCase())
    .filter((a) => a.length >= 3);
  const out = [];
  for (const part of parts) {
    let clean = part;
    for (const al of aliasSet) {
      const re = new RegExp(`^${al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`, 'i');
      const stripped = clean.replace(re, '').trim();
      if (stripped.length >= 5) {
        clean = stripped;
        break;
      }
    }
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function isCleanPlaceName(name, cityName = '', countryCode = 'IN', includeOutskirts = false) {
  const clean = stripDiacritics(name);
  if (!clean || clean.length < 3 || clean.length > 42) return false;
  if (/^\d+$/.test(clean) || /^Q\d+$/i.test(clean)) return false;
  if (cityName && clean.toLowerCase() === stripDiacritics(cityName).toLowerCase()) return false;
  if (STRICT_NOISE_RE.test(clean)) return false;
  if (cityName && isSyntheticBanlistedLabel(clean, countryCode, cityName)) return false;
  if (isExcludedRuralPlace(clean, countryCode, cityName, includeOutskirts)) return false;
  return true;
}

function parseWktPoint(wkt) {
  const s = String(wkt || '');
  const m = s.match(/POINT\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/i);
  if (m) return { lng: Number(m[1]), lat: Number(m[2]) };
  const firstPair = s.match(/([-\d.]+)\s+([-\d.]+)/);
  if (firstPair) {
    const lng = Number(firstPair[1]);
    const lat = Number(firstPair[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lng, lat };
  }
  return null;
}

async function fetchQleverOsmZones(bounds, cityName = '', timeoutMs = 4500, countryCode = 'IN', includeOutskirts = false) {
  if (!bounds) return [];
  const { minLat: s, minLng: w, maxLat: n, maxLng: e } = bounds;
  const policy = getCountryPolicy(countryCode);
  const placeTags = (policy?.urban_boundary_rules?.zone_place_tags || ['suburb', 'quarter', 'neighbourhood', 'borough', 'ward', 'locality'])
    .map((t) => `"${String(t).replace(/[^a-z_]/gi, '')}"`)
    .join(' ');
  const sparql = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
SELECT DISTINCT ?name ?place ?geom WHERE {
  ?osm osmkey:place ?place .
  VALUES ?place { ${placeTags} }
  ?osm osmkey:name ?name .
  ?osm geo:hasGeometry/geo:asWKT ?geom .
  BIND(geof:latitude(?geom) AS ?lat)
  BIND(geof:longitude(?geom) AS ?lon)
  FILTER(?lat >= ${s} && ?lat <= ${n} && ?lon >= ${w} && ?lon <= ${e})
} LIMIT 3000`;

  try {
    const data = await qleverQuery(sparql, { timeoutMs, tag: 'qlever-zones', quiet: true });
    const out = [];
    for (const row of data?.results?.bindings || []) {
      const name = cleanPlaceLabel(row.name?.value, countryCode, cityName);
      const place = String(row.place?.value || 'neighbourhood').toLowerCase();
      const pt = parseWktPoint(row.geom?.value);
      if (!pt || !isCleanPlaceName(name, cityName, countryCode, includeOutskirts)) continue;
      out.push({
        name,
        lat: pt.lat,
        lng: pt.lng,
        placeTag: place,
        source: `osm_${place}`,
        weight: PLACE_WEIGHTS[place] || 84
      });
    }
    return out;
  } catch (_) {
    return [];
  }
}

async function fetchOverpassWards({ bounds }, cityName = '', timeoutMs = 3200) {
  if (!bounds) return [];
  const q = `[out:json][timeout:3];node["place"~"^(suburb|quarter|neighbourhood|borough|ward)$"](${bounds.minLat},${bounds.minLng},${bounds.maxLat},${bounds.maxLng});out body;`;
  try {
    const json = await overpassQuery(q, { timeoutMs, tag: 'overpass-wards' });
    if (!Array.isArray(json?.elements)) return [];
    return json.elements
      .map((el) => {
        const name = cleanPlaceLabel(el.tags?.['name:en'] || el.tags?.name || '');
        const place = el.tags?.place || 'neighbourhood';
        if (!isCleanPlaceName(name, cityName)) return null;
        return {
          name,
          lat: Number(el.lat),
          lng: Number(el.lon),
          placeTag: place,
          source: 'osm_overpass',
          weight: PLACE_WEIGHTS[place] || 85
        };
      })
      .filter((z) => z && Number.isFinite(z.lat) && Number.isFinite(z.lng));
  } catch (_) {
    return [];
  }
}

async function fetchWikipediaPlaces(lat, lng, radiusKm = 12, cityName = '', timeoutMs = 2400) {
  const gsRadius = Math.max(2500, Math.min(10000, Math.round(radiusKm * 900)));
  const url =
    `https://en.wikipedia.org/w/api.php?action=query&list=geosearch` +
    `&gscoord=${lat}|${lng}&gsradius=${gsRadius}&gslimit=100&format=json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': geoUserAgent() }, signal: ctrl.signal });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.query?.geosearch || [])
      .map((p) => {
        const name = cleanPlaceLabel(p.title);
        if (!isCleanPlaceName(name, cityName)) return null;
        return {
          name,
          lat: Number(p.lat),
          lng: Number(p.lon),
          placeTag: 'locality',
          source: 'wikipedia_geo',
          weight: 55
        };
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  stripDiacritics,
  cleanPlaceLabel,
  splitCompositePlaceNames,
  isCleanPlaceName,
  STRICT_NOISE_RE,
  stripCensusSuffixes,
  fetchQleverOsmZones,
  fetchOverpassWards,
  fetchWikipediaPlaces
};
