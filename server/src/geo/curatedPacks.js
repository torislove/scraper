'use strict';

/**
 * server/src/geo/curatedPacks.js
 * Single source of truth for the hand-authored municipal zone packs.
 *
 * Every resolver (geo.js, dynamicZones.js, masterGeoEngine.js via geo.js) reads
 * the same merged pack map, so a real neighbourhood pack is never bypassed just
 * because a caller forgot to pass `curatedCity`.
 */

const { resolveCityAliases } = require('./geoCanonical');

const KNOWN_CITIES = {
  ...require('./cities_in'),
  ...require('./cities_us'),
  ...require('./cities_gb'),
  ...require('./cities_au'),
  ...require('./cities_ca'),
  ...require('./cities_de'),
  ...require('./cities_fr'),
  ...require('./cities_ae'),
  ...require('./cities_sg'),
  ...require('./cities_nz'),
  ...require('./cities_ie')
};

function cleanKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Find the curated pack for a city name, restricted to one country when given.
 * Returns null for GeoNames-synthesised stubs so callers only ever receive
 * genuine hand-authored neighbourhood coverage.
 */
function findCuratedPack(cityName, countryCode = '') {
  const raw = String(cityName || '').trim();
  if (!raw) return null;
  const firstSegment = raw.split(',')[0].trim();
  const cc = String(countryCode || '').toUpperCase();
  const aliasKeys = resolveCityAliases(firstSegment);
  const candidates = Array.from(new Set([cleanKey(firstSegment), cleanKey(raw), ...aliasKeys].filter(Boolean)));
  if (candidates.length === 0) return null;

  const matches = (refine) => {
    for (const [key, pack] of Object.entries(KNOWN_CITIES)) {
      if (!pack || pack.isGeoNames) continue;
      if (cc && String(pack.country || '').toUpperCase() !== cc) continue;
      if (!Array.isArray(pack.zones) || pack.zones.length === 0) continue;
      const cityClean = cleanKey(pack.city);
      if (candidates.includes(key) || (cityClean && candidates.includes(cityClean))) return pack;
    }
    return refine ? matches(false) : null;
  };

  // Pass 1 is country-scoped; pass 2 accepts any enabled country for
  // unqualified input like "Toronto" resolved while the caller passed IN.
  return matches(true);
}

module.exports = { KNOWN_CITIES, findCuratedPack };
