'use strict';

/**
 * server/src/geo/areaResolver.js
 * All-area upgrade (Step 3): resolves the FULL area/locality/zone list for a
 * city (or aggregates a district/state into per-city areas) by merging the
 * bundled zone atlas with the justdialAreas fallback seeds.
 *
 * Atlas is primary (has lat/lng/radius for geo-fenced sweeps); seeds are
 * additive so every well-known locality is swept even when the atlas lacks it.
 * Dedup is by normalized area name (normToken), preserving atlas coords.
 */

const { loadBundledCountryAtlas, getTerritory, normToken } = require('./zoneTopologyStore');
const { SUPPORTED_SWEEP_COUNTRIES, listSeedCities, getSeedAreas } = require('../../data/justdialAreas');

const ATLAS_SCOPE_RANK = { city: 1, district: 2, state: 3 };

function normalizeArea(z, source) {
  return {
    name: String(z?.name || '').trim(),
    lat: Number(z?.lat ?? 0) || 0,
    lng: Number(z?.lng ?? 0) || 0,
    radiusKm: Number(z?.radiusKm ?? 3) || 3,
    priority: Number(z?.priority ?? 2) || 2,
    isSmart: z?.isSmart !== undefined ? Boolean(z.isSmart) : true,
    placeTag: z?.placeTag || '',
    pincode: String(z?.pincode || '').trim(),
    source
  };
}

function mergeAreaLists(primary = [], secondary = []) {
  const byToken = new Map();
  for (const a of primary) {
    const t = normToken(a.name);
    if (!t) continue;
    byToken.set(t, normalizeArea(a, a.source || 'atlas'));
  }
  for (const name of secondary) {
    const t = normToken(name);
    if (!t || byToken.has(t)) continue;
    byToken.set(t, normalizeArea({ name }, 'seed'));
  }
  return Array.from(byToken.values());
}

/** Atlas entry for a city (or best-effort district/state) territory. */
function getAtlasEntry(cc, city) {
  const atlas = loadBundledCountryAtlas(cc);
  const direct = atlas.get(`${cc}:city:${normToken(city)}`);
  if (direct) return { entry: direct, scope: 'city' };
  const stateHit = getTerritory({ scope: 'state', country: cc, name: city });
  if (stateHit?.allZones?.length) return { entry: stateHit, scope: 'state' };
  const districtHit = getTerritory({ scope: 'district', country: cc, name: city });
  if (districtHit?.allZones?.length) return { entry: districtHit, scope: 'district' };
  return { entry: null, scope: '' };
}

/**
 * Full area list for one city.
 * @returns {{ scope, country, locationName, stateName, areas, totalZones, cached }}
 */
function resolveCityAreas({ country = 'IN', city = '', scope = 'auto', maxAreas = 0 } = {}) {
  const cc = String(country || 'IN').toUpperCase();
  if (!SUPPORTED_SWEEP_COUNTRIES.includes(cc)) {
    throw Object.assign(new Error(`Unsupported sweep country: ${cc}`), { statusCode: 400 });
  }
  const cleanCity = String(city || '').trim();
  if (!cleanCity) throw Object.assign(new Error('city is required'), { statusCode: 400 });

  const { entry, scope: resolvedScope } = getAtlasEntry(cc, cleanCity);
  let zones = [];
  let stateName = '';
  let locationName = cleanCity;
  let cached = false;
  if (entry) {
    zones = (entry.zones || entry.allZones || entry.smartZones || []).map((z) => normalizeArea(z, 'atlas'));
    stateName = entry.stateName || '';
    locationName = entry.locationName || cleanCity;
    cached = Boolean(entry.cached);
    if (!zones.length && Array.isArray(entry.allZones)) zones = entry.allZones.map((z) => normalizeArea(z, 'atlas'));
  }

  const seedNames = getSeedAreas(cc, cleanCity);
  let areas = mergeAreaLists(zones, seedNames);

  // Coverage guarantee: a bare atlas hit with < 8 zones still gets seed areas.
  if (areas.length < 8 && seedNames.length) {
    areas = mergeAreaLists(areas, seedNames);
  }

  if (maxAreas > 0 && areas.length > maxAreas) {
    // Keep highest-priority/smart zones first, then fill alphabetically.
    areas.sort((a, b) => (a.priority - b.priority) || (a.isSmart === b.isSmart ? 0 : (a.isSmart ? -1 : 1)) || a.name.localeCompare(b.name));
    areas = areas.slice(0, maxAreas);
  }

  return {
    scope: resolvedScope || (scope === 'auto' ? 'city' : scope),
    country: cc,
    locationName,
    stateName,
    areas,
    totalZones: areas.length,
    cached
  };
}

/**
 * Every sweepable city for a country: atlas city entries merged with seed
 * cities, deduped by normalized name.
 */
function listSweepCities({ country = 'IN' } = {}) {
  const cc = String(country || 'IN').toUpperCase();
  if (!SUPPORTED_SWEEP_COUNTRIES.includes(cc)) {
    throw Object.assign(new Error(`Unsupported sweep country: ${cc}`), { statusCode: 400 });
  }
  const seen = new Map();
  const atlas = loadBundledCountryAtlas(cc);
  for (const [key, item] of atlas.entries()) {
    if (!String(key).startsWith(`${cc}:city:`)) continue;
    const t = normToken(item.locationName || '');
    if (!t || seen.has(t)) continue;
    seen.set(t, {
      name: item.locationName,
      stateName: item.stateName || '',
      totalZones: (item.zones || []).length,
      source: 'atlas'
    });
  }
  for (const seed of listSeedCities(cc)) {
    if (seen.has(seed.token)) {
      const cur = seen.get(seed.token);
      cur.source = 'atlas+seed';
      continue;
    }
    seen.set(seed.token, { name: seed.name, stateName: '', totalZones: 0, source: 'seed' });
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Full multi-country sweep plan: country -> cities -> areas.
 * Kept lazy (areas resolved per city on demand) so plans stay RAM-cheap.
 */
function buildAreaSweepPlan({ countries = SUPPORTED_SWEEP_COUNTRIES, cityLimit = 0, maxAreasPerCity = 0 } = {}) {
  const list = (Array.isArray(countries) && countries.length ? countries : SUPPORTED_SWEEP_COUNTRIES)
    .map((c) => String(c || '').toUpperCase())
    .filter((c) => SUPPORTED_SWEEP_COUNTRIES.includes(c));
  return list.map((cc) => {
    let cities = listSweepCities({ country: cc });
    if (cityLimit > 0 && cities.length > cityLimit) cities = cities.slice(0, cityLimit);
    return { country: cc, cities };
  });
}

module.exports = {
  ATLAS_SCOPE_RANK,
  resolveCityAreas,
  listSweepCities,
  buildAreaSweepPlan,
  mergeAreaLists,
  normalizeArea
};