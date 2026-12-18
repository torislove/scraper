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
const { US_STATE_NAMES, AU_STATE_NAMES, IN_CITY_STATE_MAP } = require('./addressParser');

// Names that are a state/province first and a city second (or never a city).
// "Texas" must resolve as the state, not as a 2,500-zone "city".
const ADMIN_AREA_NAMES = new Set([
  ...Object.keys(US_STATE_NAMES), ...Object.values(US_STATE_NAMES),
  ...Object.keys(AU_STATE_NAMES), ...Object.values(AU_STATE_NAMES),
  ...Object.values(IN_CITY_STATE_MAP || {})
].map((s) => String(s || '').toLowerCase().trim()).filter(Boolean));

// Zone-plan Step 2: master territories (district/state) whose atlas entry is a
// degenerate HQ point (1-2 zones, zero-area bounds) get sector-grid expansion
// so dispatch never silently ships a near-empty zone list. Corrupt HQ
// geocodes (same-name place in the wrong country) are rejected via outlier
// detection so the grid always expands around the real zone cluster.
const MIN_MASTER_ZONES = 8;
const MAX_QUERIES_PER_ZONE = 8;
const CORRUPT_ZONE_KM = 400; // member zone farther than this from the cluster = bad geocode

function haversineKm(a, b, c, d) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(c - a);
  const dLng = toRad(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * (Math.sin(dLng / 2) ** 2);
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, s))));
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
  const rawPts = zones
    .filter((z) => z && Number.isFinite(z.lat) && Number.isFinite(z.lng))
    .map((z) => ({ lat: z.lat, lng: z.lng, isTown: z.stage === 'towns' || z.stage === 'mandals' }));
  if (!rawPts.length) return null;
  let pts = rawPts;
  let center = { lat: pts[0].lat, lng: pts[0].lng };
  if (pts.length === 2 && pts[0].isTown !== pts[1].isTown) {
    // When a corrupt HQ tie-breaks with a verified Town/Mandal in a 2-point cluster, prefer the Town.
    const townPt = pts.find((p) => p.isTown) || pts[0];
    center = { lat: townPt.lat, lng: townPt.lng };
  } else if (pts.length >= 2) {
    // Medoid anchor: the point minimizing total distance to all other points.
    // Robust to wrong-country HQ outliers (mean-centroid gets dragged toward
    // them, e.g. King County TX HQ at King NC would pull the whole cluster).
    let best = pts[0];
    let bestCost = Infinity;
    for (const cand of pts) {
      let cost = 0;
      for (const p of pts) cost += haversineKm(cand.lat, cand.lng, p.lat, p.lng);
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    center = { lat: best.lat, lng: best.lng };
    // Drop outliers farther than CORRUPT_ZONE_KM from the medoid.
    const kept = pts.filter((p) => haversineKm(p.lat, p.lng, center.lat, center.lng) <= CORRUPT_ZONE_KM);
    if (kept.length > 1) pts = kept;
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
    const cLat = Math.max(b.minLat, Math.min(b.maxLat, c.lat));
    const cLng = Math.max(b.minLng, Math.min(b.maxLng, c.lng));
    if (haversineKm(cLat, cLng, c.lat, c.lng) > CORRUPT_ZONE_KM) return null;
    return b;
  }
}

function sanitizeTerritoryTarget(target) {
  if (!target || typeof target !== 'object') return target;
  const stLow = String(target.stateName || target.locationName || '').trim().toLowerCase();
  if (stLow === 'sikkim') {
    const sikkimBox = { minLat: 27.07, maxLat: 28.14, minLng: 88.00, maxLng: 88.95 };
    const wbBorderRe = /\b(siliguri|kalimpong|darjeeling|dārjiling|kurseong|mirik|bagdogra|matigara|gorubathan|naxalbari|chalsa|malbazar|jalpaiguri|alipurduar|cooch\s*behar)\b/i;
    const rawZones = Array.isArray(target.zones) ? target.zones : [];
    const cleanZones = rawZones.filter((z) => {
      if (!z || wbBorderRe.test(String(z.name || '')) || wbBorderRe.test(String(z.searchLocation || ''))) return false;
      const lat = Number(z.lat), lng = Number(z.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
        if (lat < sikkimBox.minLat || lat > sikkimBox.maxLat || lng < sikkimBox.minLng || lng > sikkimBox.maxLng) return false;
      }
      return true;
    });
    return {
      ...target,
      bounds: sikkimBox,
      zones: cleanZones.length > 0 ? cleanZones : rawZones,
      counts: { ...(target.counts || {}), total: cleanZones.length > 0 ? cleanZones.length : rawZones.length }
    };
  }
  return target;
}

function withCoverageGuarantee(rawTarget, zoneMode = 'smart') {
  const target = sanitizeTerritoryTarget(rawTarget);
  const zones = Array.isArray(target.zones) ? target.zones : [];
  const isStateScope = target.scope === 'state';
  const isCityScope = target.scope === 'city';
  const needsMinimum = zones.length < MIN_MASTER_ZONES;
  const needsSparseStateFill = isStateScope && zones.length < 96;
  // Fast O(1) exit for already-populated states/districts or dense cities (>=140 zones)
  // so O(N^2) medoid clustering never runs on 1,500-zone states.
  if (!needsMinimum && !needsSparseStateFill && (!isCityScope || zones.length >= 140)) return target;
  const anchor = clusterAnchor(zones, target.center, target.bounds);
  if (!anchor) return target;

  // Check if existing zones are already dense for the target's footprint.
  // Sparse cities (e.g. Mysore, Guwahati, Bhubaneswar, Kolkata, Agra) and compact
  // states/emirates (e.g. Fujairah, Ras Al Khaimah, Abu Dhabi) get gap-filling sectors
  // ONLY where no existing zone sits within minGapKm, eliminating blind spots without
  // duplicating dense cities like Hyderabad (506 zones).
  const bounds = anchor.bounds || padBounds(null, anchor.center, isStateScope ? 28 : 14);
  if (!bounds) return target;
  const diagKm = haversineKm(bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng);
  const needsCityGapFill = isCityScope && diagKm >= 6 && diagKm <= 120 && zones.length < 140;
  if (!needsMinimum && !needsCityGapFill && !needsSparseStateFill) return target;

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
  const isAllCity = !isStateScope && String(zoneMode || '').toLowerCase() === 'all';
  const tightCityFill = isAllCity && zones.length < 75 && diagKm <= 42;
  const minGapKm = needsMinimum ? 0.5 : (needsSparseStateFill ? 2.6 : (tightCityFill ? 1.55 : 2.1));
  const maxMerged = needsMinimum ? 64 : (needsSparseStateFill ? 96 : 140);
  const pushIfUncovered = (z) => {
    if (merged.length >= maxMerged) return false;
    if (!Number.isFinite(z.lat) || !Number.isFinite(z.lng)) return false;
    if (have.has(String(z.name || '').toLowerCase())) return false;
    const tooClose = merged.some((ex) =>
      Number.isFinite(ex.lat) && Number.isFinite(ex.lng) &&
      haversineKm(ex.lat, ex.lng, z.lat, z.lng) < minGapKm
    );
    if (tooClose) return false;
    have.add(String(z.name || '').toLowerCase());
    merged.push({ ...z, radiusKm: z.radiusKm || 2.4 });
    return true;
  };
  for (const z of allZones) pushIfUncovered(z);

  // Deterministic spatial gap-fill grid across the territory's actual bounding box
  // so sparse cities & small states/emirates never leave commercial blind spots.
  if ((needsCityGapFill || needsSparseStateFill) && merged.length < maxMerged) {
    const stepKm = needsSparseStateFill ? 3.8 : (tightCityFill ? 2.0 : 2.7);
    const dLat = stepKm / 111.0;
    const midLat = (bounds.minLat + bounds.maxLat) / 2;
    const dLng = stepKm / Math.max(25, 111.32 * Math.cos((midLat * Math.PI) / 180));
    let sectorNum = 1;
    for (let lat = bounds.minLat + dLat * 0.4; lat <= bounds.maxLat && merged.length < maxMerged; lat += dLat) {
      for (let lng = bounds.minLng + dLng * 0.4; lng <= bounds.maxLng && merged.length < maxMerged; lng += dLng) {
        if (pushIfUncovered({
          name: `${target.locationName || 'Territory'} Grid Sector ${sectorNum}`,
          displayName: `${target.locationName || 'Territory'} Commercial Zone`,
          lat: Number(lat.toFixed(5)),
          lng: Number(lng.toFixed(5)),
          radiusKm: needsSparseStateFill ? 4.5 : 2.0,
          stage: 'grid_fill',
          isInternalGrid: true,
          internalTileId: `tile_m_${sectorNum}`,
          tileDepth: 0
        })) {
          sectorNum += 1;
        }
      }
    }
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
  const rawQueries = cleanQuery
    ? (isLeafMode && (!Array.isArray(explicitSubcategories) || explicitSubcategories.length === 0)
      ? [cleanQuery, ...expandedPhrases]
      : [...expandedPhrases, ...activeSubvectors])
    : [];
  // One query per meaning: "Hospitals" and "hospitals " are the same sweep.
  const seen = new Set();
  const unique = [];
  for (const q of rawQueries) {
    const text = String(q || '').trim();
    if (!text) continue;
    const key = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(text);
  }
  // Full unique list: the per-zone cap is applied later, after the window is
  // rotated, so every sub-category is reachable somewhere in the city.
  return { cleanQuery, specificity, queriesToRun: unique };
}

function territoryMatchesMeta(territory, locationMeta) {
  if (!territory || !locationMeta) return Boolean(territory);
  const metaLat = Number(locationMeta.lat);
  const metaLng = Number(locationMeta.lng);
  if (Number.isFinite(metaLat) && Number.isFinite(metaLng) && territory.center?.lat && territory.center?.lng) {
    if (haversineKm(metaLat, metaLng, territory.center.lat, territory.center.lng) > 120) return false;
  }
  const mState = String(locationMeta.state || '').trim().toLowerCase();
  const tState = String(territory.stateName || '').trim().toLowerCase();
  if (mState && tState && !tState.includes(mState) && !mState.includes(tState)) return false;
  return true;
}

async function resolveTargetZones({ location, country = 'IN', scope = 'auto', zoneMode = 'all', isMaster = false, locationMeta = null } = {}) {
  const cc = assertCountryEnabled(country || 'IN');
  const cleanLoc = String(location || '').trim();
  if (!cleanLoc) throw Object.assign(new Error('location is required'), { statusCode: 400 });
  const mState = String(locationMeta?.state || '').trim();
  const qualifiedLoc = (mState && !cleanLoc.includes(',') && mState.toLowerCase() !== cleanLoc.toLowerCase())
    ? `${cleanLoc}, ${mState}`
    : cleanLoc;

  const normalizedScope = String(scope || 'auto').toLowerCase();
  if (normalizedScope === 'district' || normalizedScope === 'state' || isMaster) {
    const masterQuery = normalizedScope === 'district' ? qualifiedLoc : cleanLoc;
    const master = await resolveMasterTerritoryAsync(masterQuery, cc, { instantStateFast: true });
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
      }, zoneMode);
    }
    if (normalizedScope === 'state' || normalizedScope === 'district') {
      // Fall back gracefully if auto wasn't used or suggest parent
      if (normalizedScope === 'state') {
        const stored = zoneTopologyStore.getTerritory({ scope: 'state', country: cc, name: cleanLoc });
        if (stored) {
          return withCoverageGuarantee({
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
          }, zoneMode);
        }
      }
    }
  }

  if (normalizedScope === 'auto') {
    // City first: an emirate like Dubai is also a city, and users searching
    // "Dubai" want Dubai zones, not the whole emirate. A name that only exists
    // as a state/district (Andhra Pradesh, Harris County) still resolves below.
    const rawCityHit = zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: qualifiedLoc })
      || zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: cleanLoc });
    const cityHit = territoryMatchesMeta(rawCityHit, locationMeta) ? rawCityHit : null;
    const isAdminArea = ADMIN_AREA_NAMES.has(String(cleanLoc || '').toLowerCase().trim());
    const hasCuratedHub = Boolean(require('../geo/countryPolicyRegistry').loadCuratedCityHub(cleanLoc, cc));
    const hasHubTier = Array.isArray(cityHit?.allZones) && cityHit.allZones.some((z) => Number(z?.hubTier) === 1);
    const hasPolluted = Array.isArray(cityHit?.allZones) && cityHit.allZones.some((z) => /\b(?:HO|TS|SO|BO|AV|RS)\b/.test(String(z?.name || '')));
    if (!isAdminArea && cityHit?.allZones?.length > 0 && (!hasCuratedHub || hasHubTier) && !hasPolluted) {
      return withCoverageGuarantee({
        scope: 'city',
        country: cc,
        locationName: cityHit.locationName || cleanLoc,
        stateName: cityHit.stateName || '',
        districtName: '',
        hqCity: cityHit.locationName || cleanLoc,
        center: cityHit.center,
        bounds: cityHit.bounds,
        counts: cityHit.counts || {},
        zones: cityHit.allZones,
        cached: true,
        progressiveHydrating: false
      }, zoneMode);
    }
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
      }, zoneMode);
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
      }, zoneMode);
    }
  }

  const cityRes = await geo.resolveZonesAsync(qualifiedLoc, cc, {
    zoneMode,
    lockCountry: true,
    locationMeta,
    includeOutskirts: Boolean(isMaster)
  });
  return withCoverageGuarantee({
    scope: 'city',
    country: cc,
    locationName: cityRes.cityName || cleanLoc,
    stateName: cityRes.state || '',
    districtName: cityRes.district || '',
    hqCity: cityRes.cityName || cleanLoc,
    center: cityRes.center,
    bounds: cityRes.bounds,
    corridors: cityRes.corridors || [],
    hierarchyLabels: cityRes.hierarchyLabels || null,
    counts: { total: cityRes.zones?.length || 0, smart: cityRes.smartCount || 0 },
    zones: cityRes.zones || [],
    cached: Boolean(cityRes.resolutionMeta?.cached),
    progressiveHydrating: false
  }, zoneMode);
}

async function prepareCategoryZoneDispatch({
  query = '',
  subcategories = [],
  location = '',
  country = 'IN',
  scope = 'auto',
  zoneMode = 'all',
  selectedZones = [],
  isMaster: explicitMaster = false,
  locationMeta = null,
  maxZones = 0
} = {}) {
  const t0 = Date.now();
  const reqCc = assertCountryEnabled(country || 'IN');
  const norm = normalizeScrapeIntent({ query: String(query || '').trim(), location: String(location || '').trim(), country: reqCc });
  const cc = assertCountryEnabled(norm.country || reqCc);
  const cleanLoc = norm.location || String(location || '').trim();
  const cleanCatInput = norm.query || String(query || '').trim();

  const target = await resolveTargetZones({ location: cleanLoc, country: cc, scope, zoneMode, isMaster: Boolean(explicitMaster), locationMeta });
  const baseZones = maxZones > 0 ? target.zones.slice(0, maxZones) : target.zones;
  const selNames = Array.isArray(selectedZones) && selectedZones.length > 0
    ? new Set(selectedZones.map((z) => String(typeof z === 'string' ? z : (z?.name || '')).trim().toLowerCase()).filter(Boolean))
    : null;
  const filteredZones = selNames && selNames.size > 0
    ? baseZones.filter((z) => selNames.has(String(z?.name || '').trim().toLowerCase()))
    : baseZones;
  const zones = filteredZones.length > 0 ? filteredZones : baseZones;
  const catPlan = buildCategoryPlan(cleanCatInput, cc, subcategories);

  const profile = HardwareSafetyEngine.getProfile();
  const effectiveGb = Number(profile.totalGb) || 1;
  const isMaster = target.scope === 'district' || target.scope === 'state';
  const hasExplicit = Array.isArray(subcategories) && subcategories.length > 0;
  const queries = catPlan.queriesToRun.length > 0 ? catPlan.queriesToRun : (cleanCatInput ? [cleanCatInput] : ['Businesses']);

  const compactContainer = effectiveGb <= 1.2;
  const fullPerZone = !compactContainer || hasExplicit;
  const packets = zones.map((z, idx) => {
    // On localhost / non-compact RAM profiles, EVERY zone receives 100% of
    // categories & subcategories so no zone ever misses a subcategory.
    // On 512 MB cloud containers, rotate an 8-query window for RAM safety.
    let zoneQueries = queries;
    if (!fullPerZone && queries.length > MAX_QUERIES_PER_ZONE) {
      const offset = idx % queries.length;
      zoneQueries = offset === 0
        ? queries.slice(0, MAX_QUERIES_PER_ZONE)
        : [...queries.slice(offset), ...queries.slice(0, offset)].slice(0, MAX_QUERIES_PER_ZONE);
    }
    const plan = buildZoneExecutionPlan({
      zonesCount: zones.length,
      zoneIndex: idx,
      zoneStage: z.stage || '',
      zoneMode,
      allQueries: zoneQueries,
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
    hqCity: target.hqCity || '',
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
