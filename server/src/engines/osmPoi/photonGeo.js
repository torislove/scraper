'use strict';

/**
 * server/src/engines/osmPoi/photonGeo.js
 * Zero-Cost Photon (Komoot) OpenStreetMap Commercial POI Search API.
 * Works globally across IN, US, GB, AU, AE (200 OK JSON, no Chromium/key needed).
 */

const { geoUserAgent } = require('../../geo/geoFetch');
const { normalizeLead } = require('../contract');
const { isEngineCircuitOpen, recordEngineResult } = require('../../services/engineHealthRegistry');

const PHOTON_CACHE = new Map();
const MAX_CACHE = 80;
const TTL_MS = 10 * 60 * 1000;

async function scrapePhotonPois({ category, city, country = 'IN', zone = null, limit = 15, signal, onLead } = {}) {
  if (signal?.aborted || !category || !city) return [];
  const cc = String(country || 'IN').toUpperCase();
  if (isEngineCircuitOpen('photon_osm', cc)) return [];
  const t0 = Date.now();
  const zoneName = String(zone?.name || '').trim();
  const loc = zoneName && zoneName.toLowerCase() !== String(city).toLowerCase() ? `${zoneName} ${city}` : city;
  const q = `${category} ${loc}`.trim();
  const cacheKey = `${cc}::${q.toLowerCase()}`;
  const cached = PHOTON_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (typeof onLead === 'function') cached.leads.forEach((l) => onLead(l));
    return cached.leads;
  }

  const lat = Number(zone?.lat);
  const lng = Number(zone?.lng);
  const coordParams = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
    ? `&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`
    : '';
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=${Math.min(25, Math.max(5, Number(limit) || 15))}${coordParams}`;

  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': geoUserAgent() },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4500)]) : AbortSignal.timeout(4500)
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const features = Array.isArray(data?.features) ? data.features : [];
    const leads = [];
    for (const f of features) {
      const p = f?.properties || {};
      const coords = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [];
      const fLng = Number(coords[0]);
      const fLat = Number(coords[1]);
      const name = String(p.name || '').trim();
      const osmKey = String(p.osm_key || '').toLowerCase();
      const osmValue = String(p.osm_value || '').toLowerCase();
      // Skip pure streets, suburbs, administrative boundaries, or generic building/office tags without category signal
      if (!name || ['highway', 'boundary', 'place', 'landuse', 'natural'].includes(osmKey)) continue;
      if (['yes', 'building', 'commercial', 'residential', 'house', 'retail', 'office', 'apartments', 'unclassified'].includes(osmValue)) {
        const catWords = String(category || '').toLowerCase().split(/\W+/).filter((w) => w.length >= 4);
        const lowName = name.toLowerCase();
        if (!catWords.some((w) => lowName.includes(w))) continue;
      }
      if (p.countrycode && String(p.countrycode).toUpperCase() !== cc) continue;
      const addr = [p.housenumber, p.street, p.district || p.suburb, p.city || city, p.state, p.postcode].filter(Boolean).join(', ');
      const lead = normalizeLead({
        name,
        address: addr || `${loc}, ${cc}`,
        city: p.city || city,
        state: p.state || '',
        postalCode: p.postcode || '',
        country: cc,
        lat: Number.isFinite(fLat) ? fLat : undefined,
        lng: Number.isFinite(fLng) ? fLng : undefined,
        zone: zoneName || p.district || city,
        category: p.osm_value ? String(p.osm_value).replace(/_/g, ' ') : '',
        matchedSubcategory: category,
        source: 'photon_osm'
      }, 'osm_poi');
      leads.push(lead);
      if (typeof onLead === 'function') onLead(lead);
    }
    if (PHOTON_CACHE.size >= MAX_CACHE) PHOTON_CACHE.clear();
    PHOTON_CACHE.set(cacheKey, { expiresAt: Date.now() + TTL_MS, leads });
    recordEngineResult({ engine: 'photon_osm', country: cc, latencyMs: Date.now() - t0, leads: leads.length });
    return leads;
  } catch (err) {
    recordEngineResult({ engine: 'photon_osm', country: cc, latencyMs: Date.now() - t0, leads: 0, error: err });
    return [];
  }
}

module.exports = { scrapePhotonPois };
