'use strict';

/**
 * server/src/services/dispatchPlanner.js
 * Resolves user-typed categories/subvectors AND all stored/instant zones across
 * Cities, Districts, and States in ALL countries into ready-to-dispatch packets.
 */

const geo = require('../geo');
const { resolveMasterTerritoryAsync } = require('../master/masterGeoEngine');
const { getSubvectorsForQuery } = require('../taxonomy');
const { classifyQuery } = require('../taxonomy/classifier');
const { expandCompoundSearchPhrases, normalizeScrapeIntent } = require('./queryNormalizer');
const { buildZoneExecutionPlan } = require('../orchestrator');
const HardwareSafetyEngine = require('./hardwareSafety');
const zoneTopologyStore = require('../geo/zoneTopologyStore');
const { assertCountryEnabled } = require('../countryRegistry');
const { detectScopeKeyword } = require('../master/scopeKeywords');
const { buildCityZonePlan } = require('../geo/coveragePlanner');

// Zone-plan Step 2: master territories (district/state) whose atlas entry is a
// degenerate HQ point (1-2 zones, zero-area bounds) get sector-grid expansion
// so dispatch never silently ships a near-empty zone list. Corrupt HQ
// geocodes (same-name place in the wrong country) are rejected via outlier
// detection so the grid always expands around the real zone cluster.
const MIN_MASTER_ZONES = 8;
const CORRUPT_ZONE_KM = 400; // member zone farther than this from the cluster = bad geocode

function haversineKm(a, b, c, d) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(c - a);
  const dLng = toRad(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(s));
}

function padBounds(bounds, center, radiusKm = 14) {
  if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return null;
  const dLat = radiusKm / 111.0;
  const dLng = dLat / Math.max(0.25, Math.cos((center.lat * Math.PI) / 180));
  const b = bounds && Number.isFinite(bounds.minLat) && Number.isFinite(bounds.maxLat) ? bounds : null;
  return {
    minLat: b ? Math.min(b.minLat, center.lat - dLat) : center.lat - dLat,
    maxLat: b ? Math.max(b.maxLat, center.lat + dLat) : center.lat + dLat,
    minLng: b ? Math.min(b.minLng, center.lng - dLng) : center.lng - dLng,
    maxLng: b ? Math.max(b.maxLng, center.lng + dLng) : center.lng + dLng
  };
}

// Cluster center/bounds: majority centroid with outlier rejection. Atlas HQ
// geocodes are occasionally resolved to a same-named place in the wrong
// country (e.g. Hocking County OH HQ -> Perth AU, Muskingum OH HQ -> a fixed
// Oklahoma fallback point); those outliers must not drive sector expansion.
function clusterAnchor(zones, declaredCenter, declaredBounds) {
  const pts = zones
    .filter((z) => z && Number.isFinite(z.lat) && Number.isFinite(z.lng))
    .map((z) => ({ lat: z.lat, lng: z.lng }));
  if (!pts.length) return null;
  let center = { lat: pts[0].lat, lng: pts[0].lng };
  if (pts.length >= 2) {
    // Medoid anchor: the point minimizing total distance to all other points.
    // Robust to wrong-country HQ outliers (mean-centroid gets dragged toward
    // them, e.g. King County TX HQ at King NC would pull the whole cluster).
    let best = { lat: pts[0].lat, lng: pts[0].lng };
    let bestCost = Infinity;
    for (const cand of pts) {
      let cost = 0;
      for (const p of pts) cost += haversineKm(cand.lat, cand.lng, p.lat, p.lng);
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    center = best;
    // Drop outliers farther than CORRUPT_ZONE_KM from the medoid.
    const kept = pts.filter((p) => haversineKm(p.lat, p.lng, center.lat, center.lng) <= CORRUPT_ZONE_KM);
    if (kept.length > 1) pts.length = 0, pts.push(...kept);
  }
  if (declaredCenter && Number.isFinite(declaredCenter.lat) && Number.isFinite(declaredCenter.lng)) {
    const d = haversineKm(declaredCenter.lat, declaredCenter.lng, center.lat, center.lng);
    // Coherent declared center within 400 km of the cluster centroid is trusted;
    // a declared center farther away is a corrupt geocode and gets overridden.
    if (d <= CORRUPT_ZONE_KM) return { center, bounds: declaredBoundsOk(declaredBounds, center) };
  }
  return { center, bounds: null };

  function declaredBoundsOk(b, c) {
    if (!b || !Number.isFinite(b.minLat) || !Number.isFinite(b.minLng)) return null;
    if (b.minLat === b.maxLat && b.minLng === b.maxLng) return null; // zero-area HQ point
    const diagKm = haversineKm(b.minLat, b.minLng, b.maxLat, b.maxLng);
    if (diagKm > 300) return null; // corrupt/incoherent bbox (wrong-country merge)
    const cLat = Math.min(b.minLat, Math.max(b.maxLat, c.lat));
    const cLng = Math.min(b.minLng, Math.max(b.maxLng, c.lng));
    if (haversineKm(cLat, cLng, c.lat, c.lng) > CORRUPT_ZONE_KM) return null;
    return b;
  }
}

function withCoverageGuarantee(target) {
  const zones = Array.isArray(target.zones) ? target.zones : [];
  if (zones.length >= MIN_MASTER_ZONES) return target;

  const anchor = clusterAnchor(zones, target.center, target.bounds);
  if (!anchor) return target;
  // padBounds merges the declared bbox (when coherent) with a center-derived
  // radius, and works from null bounds too — so expansion never bails out.
  const bounds = padBounds(anchor.bounds, anchor.center);
  if (!bounds) return target;

  const { allZones } = buildCityZonePlan({
    cityName: target.locationName || 'territory',
    center: anchor.center,
    bounds,
    geojson: null,
    candidates: [],
    otherTowns: []
  });
  const have = new Set(zones.map((z) => String(z.name || '').toLowerCase()));
  const merged = [...zones];
  for (const z of allZones) {
    if (have.has(String(z.name || '').toLowerCase())) continue;
    merged.push({ ...z, radiusKm: z.radiusKm || 3.0 });
  }
  return { ...target, zones: merged, counts: { ...(target.counts || {}), total: merged.length } };
}

function buildCategoryPlan(rawQuery, country = 'IN', explicitSubcategories = []) {
  const cc = String(country || 'IN').toUpperCase();
  const cleanQuery = String(rawQuery || '').trim();
  const specificity = classifyQuery(cleanQuery || 'businesses', cc);
  const isLeafMode = specificity?.expansionMode === 'leaf';
  const defaultSubvectors = cleanQuery ? getSubvectorsForQuery(cleanQuery, cc) : [];
  const activeSubvectors = Array.isArray(explicitSubcategories) && explicitSubcategories.length > 0
    ? explicitSubcategories.map((s) => String(s || '').trim()).filter(Boolean)
    : defaultSubvectors;
  const expandedPhrases = cleanQuery ? expandCompoundSearchPhrases(cleanQuery) : [];
  const queriesToRun = cleanQuery
    ? Array.from(new Set(
      (isLeafMode && (!Array.isArray(explicitSubcategories) || explicitSubcategories.length === 0)
        ? [cleanQuery, ...expandedPhrases]
        : [...expandedPhrases, ...activeSubvectors]
      ).map((s) => String(s || '').trim()).filter(Boolean)
    ))
    : [];
  return { cleanQuery, specificity, queriesToRun };
}

async function resolveTargetZones({ location, country = 'IN', scope = 'auto', zoneMode = 'all' } = {}) {
  const cc = assertCountryEnabled(country || 'IN');
  const cleanLoc = String(location || '').trim();
  if (!cleanLoc) throw Object.assign(new Error('location is required'), { statusCode: 400 });

  const normalizedScope = String(scope || 'auto').toLowerCase();
  if (normalizedScope === 'district' || normalizedScope === 'state') {
    const master = await resolveMasterTerritoryAsync(cleanLoc, cc, { instantStateFast: true });
    if (master?.ok) {
      return withCoverageGuarantee({
        scope: master.scope || normalizedScope,
        country: cc,
        locationName: master.locationName || cleanLoc,
        stateName: master.stateName || '',
        districtName: master.scope === 'district' ? (master.locationName || cleanLoc) : '',
        hqCity: master.hqCity || '',
        center: master.center,
        bounds: master.bounds,
        counts: master.counts || {},
        zones: master.zones || [],
        cached: Boolean(master.cached),
        progressiveHydrating: Boolean(master.progressiveHydrating)
      });
    }
    if (normalizedScope === 'state' || normalizedScope === 'district') {
      // Fall back gracefully if auto wasn't used or suggest parent
      if (normalizedScope === 'state') {
        const stored = zoneTopologyStore.getTerritory({ scope: 'state', country: cc, name: cleanLoc });
        if (stored) {
          return {
            scope: 'state',
            country: cc,
            locationName: stored.locationName,
            stateName: stored.stateName,
            districtName: '',
            hqCity: stored.hqCity,
            center: stored.center,
            bounds: stored.bounds,
            counts: stored.counts,
            zones: stored.allZones,
            cached: true,
            progressiveHydrating: false
          };
        }
      }
    }
  }

  if (normalizedScope === 'auto') {
    const stateHit = zoneTopologyStore.getTerritory({ scope: 'state', country: cc, name: cleanLoc });
    if (stateHit && stateHit.allZones?.length > 0) {
      return withCoverageGuarantee({
        scope: 'state',
        country: cc,
        locationName: stateHit.locationName,
        stateName: stateHit.stateName,
        districtName: '',
        hqCity: stateHit.hqCity,
        center: stateHit.center,
        bounds: stateHit.bounds,
        counts: stateHit.counts,
        zones: stateHit.allZones,
        cached: true,
        progressiveHydrating: stateHit.source === 'wave0_instant'
      });
    }
    const masterCheck = await resolveMasterTerritoryAsync(cleanLoc, cc, { instantStateFast: true }).catch(() => null);
    // Zone-plan Step 2: country-aware level-2 keyword gate (district/mandal/tehsil/
    // taluk/county/parish/borough/lga/shire/emirate/freezone...) instead of a
    // narrow 4-word regex, so every country's naming resolves as master territory.
    const scopeHint = detectScopeKeyword(cleanLoc, cc);
    if (masterCheck?.ok && (masterCheck.scope === 'state' || scopeHint.hasLevel2)) {
      return withCoverageGuarantee({
        scope: masterCheck.scope,
        country: cc,
        locationName: masterCheck.locationName || cleanLoc,
        stateName: masterCheck.stateName || '',
        districtName: masterCheck.scope === 'district' ? (masterCheck.locationName || cleanLoc) : '',
        hqCity: masterCheck.hqCity || '',
        center: masterCheck.center,
        bounds: masterCheck.bounds,
        counts: masterCheck.counts || {},
        zones: masterCheck.zones || [],
        cached: Boolean(masterCheck.cached),
        progressiveHydrating: Boolean(masterCheck.progressiveHydrating)
      });
    }
  }

  const cityRes = await geo.resolveZonesAsync(cleanLoc, cc, { zoneMode, lockCountry: true });
  return {
    scope: 'city',
    country: cc,
    locationName: cityRes.cityName || cleanLoc,
    stateName: cityRes.state || '',
    districtName: '',
    hqCity: cityRes.cityName || cleanLoc,
    center: cityRes.center,
    bounds: cityRes.bounds,
    counts: { total: cityRes.zones?.length || 0, smart: cityRes.smartCount || 0 },
    zones: cityRes.zones || [],
    cached: Boolean(cityRes.resolutionMeta?.cached),
    progressiveHydrating: false
  };
}

async function prepareCategoryZoneDispatch({
  query = '',
  subcategories = [],
  location = '',
  country = 'IN',
  scope = 'auto',
  zoneMode = 'all',
  maxZones = 0
} = {}) {
  const t0 = Date.now();
  const reqCc = assertCountryEnabled(country || 'IN');
  const norm = normalizeScrapeIntent({ query: String(query || '').trim(), location: String(location || '').trim(), country: reqCc });
  const cc = assertCountryEnabled(norm.country || reqCc);
  const cleanLoc = norm.location || String(location || '').trim();
  const cleanCatInput = norm.query || String(query || '').trim();

  const target = await resolveTargetZones({ location: cleanLoc, country: cc, scope, zoneMode });
  const zones = maxZones > 0 ? target.zones.slice(0, maxZones) : target.zones;
  const catPlan = buildCategoryPlan(cleanCatInput, cc, subcategories);

  const profile = HardwareSafetyEngine.getProfile();
  const effectiveGb = Number(profile.totalGb) || 1;
  const isMaster = target.scope === 'district' || target.scope === 'state';
  const queries = catPlan.queriesToRun.length > 0 ? catPlan.queriesToRun : (cleanCatInput ? [cleanCatInput] : ['Businesses']);

  const packets = zones.map((z, idx) => {
    const plan = buildZoneExecutionPlan({
      zonesCount: zones.length,
      zoneIndex: idx,
      zoneStage: z.stage || '',
      zoneMode,
      allQueries: queries,
      effectiveGb,
      isMaster
    });
    return {
      zoneIndex: idx,
      zoneName: z.name,
      lat: z.lat,
      lng: z.lng,
      radiusKm: z.radiusKm || 3.0,
      stage: z.stage || '',
      districtName: z.districtName || target.districtName || '',
      stateName: z.stateName || target.stateName || '',
      searchLocation: z.searchLocation || `${z.name}, ${target.locationName}`,
      categoryChunks: plan.categoryChunks,
      gmapPages: plan.gmapPages,
      gmapSecondaryPages: plan.gmapSecondaryPages
    };
  });

  return {
    ok: true,
    dispatchReady: packets.length > 0 && queries.length > 0,
    resolvedInMs: Date.now() - t0,
    cached: target.cached,
    progressiveHydrating: target.progressiveHydrating,
    scope: target.scope,
    country: cc,
    locationName: target.locationName,
    stateName: target.stateName,
    districtName: target.districtName,
    query: catPlan.cleanQuery,
    specificity: {
      intentType: catPlan.specificity?.intentType || 'service',
      label: catPlan.specificity?.label || ''
    },
    queriesToRun: queries,
    categoriesCount: queries.length,
    totalZones: packets.length,
    center: target.center,
    bounds: target.bounds,
    zones,
    dispatchPackets: packets
  };
}

module.exports = {
  buildCategoryPlan,
  resolveTargetZones,
  prepareCategoryZoneDispatch,
  detectScopeKeyword
};
