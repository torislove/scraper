'use strict';

/**
 * server/src/master/masterOsmFetcher.js
 * Nominatim boundaries and bounded offline atlas subdivisions for Master sweeps.
 */

const { nominatimSearch } = require('../geo/geoFetch');
const { getPlacesInBbox5 } = require('../geo/places5Index');

async function fetchNominatimAdmin(query, cc, featuretype = '') {
  try {
    const data = await nominatimSearch({
      format: 'jsonv2',
      addressdetails: 1,
      extratags: 1,
      limit: 5,
      countrycodes: String(cc || '').toLowerCase(),
      featuretype: featuretype || undefined,
      q: query
    }, { timeoutMs: 4500, tag: 'nominatim-admin' });
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

async function fetchDistrictBoundary(distName, stateName, cc) {
  try {
    const q = stateName ? `${distName}, ${stateName}` : distName;
    const data = await nominatimSearch({
      format: 'jsonv2',
      addressdetails: 1,
      polygon_geojson: 1,
      limit: 3,
      countrycodes: String(cc || '').toLowerCase(),
      q
    }, { timeoutMs: 5500, tag: 'nominatim-boundary' });
    const hits = Array.isArray(data) ? data : [];
    const hit = hits.find((h) => Array.isArray(h?.boundingbox) && h.boundingbox.length === 4);
    if (!hit) return null;
    const [s, n, w, e] = hit.boundingbox.map(Number);
    if (![s, n, w, e].every(Number.isFinite)) return null;
    return {
      bbox: { minLat: s, maxLat: n, minLng: w, maxLng: e },
      geojson: hit.geojson || null,
      center: Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lon))
        ? { lat: Number(hit.lat), lng: Number(hit.lon) }
        : null
    };
  } catch (_) {
    return null;
  }
}

async function fetchAtlasSubdivisions(bbox, countryCode = 'IN') {
  if (!bbox) return { towns: [], mandals: [], villages: [] };
  const cc = String(countryCode || 'IN').toUpperCase();
  const atlas = getPlacesInBbox5(bbox, cc).slice(0, 1200);
  const places = atlas.filter((p) => p.name && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
  const unique = new Map();
  for (const p of places) unique.set(`${p.name.toLowerCase()}:${Number(p.lat).toFixed(3)}`, { name: p.name, lat: Number(p.lat), lng: Number(p.lng), placeTag: p.placeTag || 'village' });
  const rows = [...unique.values()];
  return { towns: rows.filter((p) => /city|town|municipality/i.test(p.placeTag)), mandals: [], villages: rows };
}

async function resolveCoordsForPlaces(names, contextLabel, cc) {
  // Never invent golden-angle coordinates for an unresolved place. A fabricated
  // pin silently harvests the wrong neighbourhood and poisons local-zone dedupe.
  // Callers must drop an unresolved unit instead of pretending it was covered.
  const remaining = Array.from(new Set((names || []).map((n) => String(n || '').trim()).filter(Boolean)));
  if (remaining.length === 0) return [];
  const out = [];
  const chunkSize = 6;
  const deadline = Date.now() + 12000;
  for (let i = 0; i < remaining.length; i += chunkSize) {
    if (Date.now() >= deadline) break;
    const chunk = remaining.slice(i, i + chunkSize);
    const settled = await Promise.all(chunk.map(async (name) => {
      const hits = await fetchNominatimAdmin(`${name}, ${contextLabel}`, cc);
      const hit = hits.find((h) => h && h.lat && h.lon);
      return hit ? { name, lat: Number(hit.lat), lng: Number(hit.lon) } : null;
    }));
    for (const item of settled) {
      if (item) out.push(item);
    }
  }
  return out;
}

module.exports = {
  fetchNominatimAdmin,
  fetchDistrictBoundary,
  fetchAtlasSubdivisions,
  resolveCoordsForPlaces
};
