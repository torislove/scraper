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
const { buildCityZonePlan, filterZonesToClientUrbanRadius } = require('../geo/coveragePlanner');
const { findPlaceCoords5 } = require('../geo/places5Index');
const { US_STATE_NAMES, AU_STATE_NAMES, IN_CITY_STATE_MAP } = require('./addressParser');

const CITY_STATE_HOMONYMS = new Set([
  'new york', 'delhi', 'new delhi', 'dubai', 'abu dhabi', 'sharjah', 'ajman', 'washington', 'singapore'
]);
const redisScheduler = require('./redisScheduler');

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

function isFakeSyntheticZone(z) {
  if (!z) return true;
  if (z.isInternalGrid === true || z.source === 'polygon_grid' || z.stage === 'grid_fill') return true;
  const n = String(z.name || '');
  const d = String(z.displayName || '');
  return /·\s*(?:north|south|east|west|central).*sector/i.test(n)
    || /\b(?:Grid\s+Sector|Commercial\s+Zone|Urban\s+Zone|\d+\s*km\s+Sector)\b/i.test(n)
    || /\((?:Sector|HQ)\)$/i.test(n)
    || /\b(?:Commercial\s+Zone|Urban\s+Zone)\b/i.test(d);
}

function withCoverageGuarantee(rawTarget) {
  const target = sanitizeTerritoryTarget(rawTarget);
  const rawZones = Array.isArray(target.zones) ? target.zones : [];
  const isCityClient = target.scope === 'city' && !target.includeOutskirts;

  // 100% REAL NAMED LOCALITIES ONLY: strip every fake Sector / Commercial Zone / Urban Zone stub,
  // reject >100km corrupt coordinates (e.g. 13,000km stale cross-hemisphere pins), and clip Client city radius.
  const seenNames = new Set();
  const realZones = [];
  const cLat = Number(target.center?.lat);
  const cLng = Number(target.center?.lng);
  const hasCenter = Number.isFinite(cLat) && Number.isFinite(cLng);
  for (const z of rawZones) {
    if (!z || !z.name || isFakeSyntheticZone(z)) continue;
    const zLat = Number(z.lat);
    const zLng = Number(z.lng);
    if (hasCenter && Number.isFinite(zLat) && Number.isFinite(zLng)) {
      const dist = haversineKm(cLat, cLng, zLat, zLng);
      const outlierCapKm = target.scope === 'state' ? 1200 : (target.scope === 'district' ? 220 : 80);
      if (dist > outlierCapKm) continue;
    }
    const normKey = String(z.name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!normKey || seenNames.has(normKey)) continue;
    seenNames.add(normKey);
    realZones.push({ ...z, radiusKm: Number(z.radiusKm || 2.2) });
  }

  if (realZones.length > 0) {
    if (isCityClient && hasCenter) {
      const p5 = findPlaceCoords5(target.locationName || target.hqCity || '', target.country || 'IN');
      const clipped = filterZonesToClientUrbanRadius(realZones, target.center, {
        cityName: target.locationName || target.hqCity || '',
        countryCode: target.country || 'IN',
        population: Number(p5?.pop || target.population || 0),
        includeOutskirts: false,
        bounds: target.bounds
      });
      return {
        ...target,
        bounds: clipped.bounds || target.bounds,
        zones: clipped.zones,
        counts: { ...(target.counts || {}), total: clipped.zones.length }
      };
    }
    return {
      ...target,
      zones: realZones,
      counts: { ...(target.counts || {}), total: realZones.length }
    };
  }

  // Only if a remote settlement has literally ZERO real places in OSM/Atlas, emit 1 clean center zone.
  const anchor = clusterAnchor(rawZones, target.center, target.bounds);
  const c = anchor?.center || target.center;
  if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
    const fallbackZone = [{
      name: String(target.locationName || 'City Center').trim(),
      lat: Number(c.lat.toFixed(5)),
      lng: Number(c.lng.toFixed(5)),
      radiusKm: 2.5,
      stage: target.scope || 'city'
    }];
    return { ...target, zones: fallbackZone, counts: { ...(target.counts || {}), total: 1 } };
  }
  return target;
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
      let masterZones = (Array.isArray(master.zones) ? master.zones : []).filter((z) => !isFakeSyntheticZone(z));
      let mCenter = master.center;
      let mBounds = master.bounds;
      if (master.scope === 'state' && masterZones.length < 60 && cc === 'AE' && /abu\s*dhabi/i.test(String(master.locationName || ''))) {
        for (const [subScope, subName] of [['city', 'abudhabi'], ['city', 'alaincityabudhabi'], ['district', 'abudhabimunicipality'], ['district', 'alainmunicipality']]) {
          const hit = zoneTopologyStore.getTerritory({ scope: subScope, country: 'AE', name: subName });
          if (hit?.allZones?.length) masterZones = [...masterZones, ...hit.allZones.filter((z) => !isFakeSyntheticZone(z))];
        }
      }
      if (master.scope === 'district' && masterZones.length < 4) {
        const cleanBase = String(master.hqCity || master.locationName || cleanLoc)
          .replace(/^(?:city|shire|town|municipality|borough|county|district)\s+of\s+/i, '')
          .replace(/\s+(?:district|county|borough|lga|shire|municipality|metro(?:politan)?)$/i, '')
          .trim();
        if (cleanBase) {
          const altDistrict = zoneTopologyStore.getTerritory({ scope: 'district', country: cc, name: cleanBase });
          const altDistZones = (altDistrict?.allZones || []).filter((z) => !isFakeSyntheticZone(z));
          if (altDistZones.length > masterZones.length) {
            masterZones = [...masterZones, ...altDistZones];
            if (altDistrict.center?.lat) mCenter = altDistrict.center;
            if (altDistrict.bounds) mBounds = altDistrict.bounds;
          } else {
            const citySub = await geo.resolveZonesAsync(cleanBase, cc, { zoneMode: 'all', lockCountry: true, includeOutskirts: true }).catch(() => null);
            const cleanCitySub = (citySub?.zones || []).filter((z) => !isFakeSyntheticZone(z));
            if (cleanCitySub.length > masterZones.length) {
              masterZones = [...masterZones, ...cleanCitySub];
              if (citySub.center?.lat) mCenter = citySub.center;
              if (citySub.bounds) mBounds = citySub.bounds;
            }
          }
        }
      }
      return withCoverageGuarantee({
        scope: master.scope || normalizedScope,
        includeOutskirts: true,
        country: cc,
        locationName: master.locationName || cleanLoc,
        stateName: master.stateName || '',
        districtName: master.scope === 'district' ? (master.locationName || cleanLoc) : '',
        hqCity: master.hqCity || '',
        center: mCenter,
        bounds: mBounds,
        counts: master.counts || {},
        zones: masterZones,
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
    const cleanLow = String(cleanLoc || '').toLowerCase().trim();
    const isCityStateHomonym = CITY_STATE_HOMONYMS.has(cleanLow);
    const rawCityHit = zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: qualifiedLoc })
      || zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: cleanLoc });
    const cityHit = territoryMatchesMeta(rawCityHit, locationMeta) ? rawCityHit : null;
    const isAdminArea = !isCityStateHomonym && ADMIN_AREA_NAMES.has(cleanLow);
    const hasCuratedHub = Boolean(require('../geo/countryPolicyRegistry').loadCuratedCityHub(cleanLoc, cc));
    const curatedPack = geo.findCuratedCityPack(cleanLoc, cc);
    const hasHubTier = Array.isArray(cityHit?.allZones) && cityHit.allZones.some((z) => Number(z?.hubTier) === 1);
    const hasPolluted = Array.isArray(cityHit?.allZones) && cityHit.allZones.some((z) => /\b(?:HO|TS|SO|BO|AV|RS)\b/.test(String(z?.name || '')));
    if (!isAdminArea && cityHit?.allZones?.length > 0 && (!hasCuratedHub || hasHubTier) && !hasPolluted) {
      let mergedZones = cityHit.allZones;
      if (curatedPack?.zones?.length) {
        const seenZ = new Set(mergedZones.map((z) => String(z?.name || '').toLowerCase().trim()));
        mergedZones = [
          ...curatedPack.zones.map((cz) => ({ ...cz, source: 'curated', hubTier: cz.hubTier || 1 })),
          ...mergedZones.filter((z) => !seenZ.has(String(z?.name || '').toLowerCase().trim()) || true)
        ];
      }
      return withCoverageGuarantee({
        scope: 'city',
        includeOutskirts: Boolean(isMaster),
        country: cc,
        locationName: cityHit.locationName || cleanLoc,
        stateName: cityHit.stateName || '',
        districtName: '',
        hqCity: cityHit.locationName || cleanLoc,
        center: cityHit.center,
        bounds: cityHit.bounds,
        counts: cityHit.counts || {},
        zones: mergedZones,
        cached: true,
        progressiveHydrating: false
      }, zoneMode);
    }
    if (!isCityStateHomonym && (isMaster || !hasCuratedHub)) {
      const stateHit = zoneTopologyStore.getTerritory({ scope: 'state', country: cc, name: cleanLoc });
      if (stateHit && stateHit.allZones?.length > 0) {
        return withCoverageGuarantee({
          scope: 'state',
          includeOutskirts: true,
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
    }
    const masterCheck = !isCityStateHomonym
      ? await resolveMasterTerritoryAsync(cleanLoc, cc, { instantStateFast: true }).catch(() => null)
      : null;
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
    includeOutskirts: Boolean(isMaster),
    instantCityFast: true
  });
  return withCoverageGuarantee({
    scope: 'city',
    includeOutskirts: Boolean(isMaster),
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
    progressiveHydrating: Boolean(cityRes.progressiveHydrating)
  }, zoneMode);
}

function normZoneToken(val = '') {
  return String(val || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function extractSingleSubLocalityIntent(cleanLoc = '', cc = 'IN', locationMeta = null, explicitMaster = false, scope = 'auto') {
  if (explicitMaster || scope === 'district' || scope === 'state') return null;
  if (locationMeta?.isSubLocality && (locationMeta?.locality || locationMeta?.name) && locationMeta?.parentCity) {
    return {
      locality: String(locationMeta.locality || locationMeta.name).trim(),
      parentCity: String(locationMeta.parentCity).trim(),
      lat: Number(locationMeta.lat),
      lng: Number(locationMeta.lng)
    };
  }
  const raw = String(cleanLoc || '').trim();
  if (!raw.includes(',')) return null;
  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  const [locPart, parentPart] = parts;
  const locNorm = normZoneToken(locPart);
  const parentNorm = normZoneToken(parentPart);
  if (!locNorm || !parentNorm || locNorm === parentNorm || ADMIN_AREA_NAMES.has(parentNorm)) return null;
  if (CITY_STATE_HOMONYMS.has(parentNorm) && locNorm === parentNorm) return null;
  const parentCityKey = geo.resolveCityKey(parentPart, cc);
  const p5Parent = findPlaceCoords5(parentPart, cc);
  if (!parentCityKey && !p5Parent) return null;
  return {
    locality: locPart,
    parentCity: p5Parent?.name || parentPart,
    lat: Number(locationMeta?.lat),
    lng: Number(locationMeta?.lng)
  };
}

function narrowTargetToSingleLocality(target, subIntent) {
  if (!target || !subIntent?.locality) return target;
  const zones = Array.isArray(target.zones) ? target.zones : [];
  const want = normZoneToken(subIntent.locality);
  const wantCompact = want.replace(/\s+/g, '');
  let matched = zones.filter((z) => {
    const zn = normZoneToken(z?.name || '');
    const zc = zn.replace(/\s+/g, '');
    return zn === want || zc === wantCompact;
  });
  if (matched.length === 0) {
    matched = zones.filter((z) => {
      const zn = normZoneToken(z?.name || '');
      return zn && (zn.includes(want) || want.includes(zn));
    }).slice(0, 1);
  }
  if (matched.length === 0 && Number.isFinite(subIntent.lat) && Number.isFinite(subIntent.lng)) {
    const cLat = Number(target.center?.lat);
    const cLng = Number(target.center?.lng);
    const okDist = !Number.isFinite(cLat) || !Number.isFinite(cLng) || haversineKm(subIntent.lat, subIntent.lng, cLat, cLng) <= 35;
    if (okDist) {
      matched = [{
        name: subIntent.locality,
        lat: Number(subIntent.lat.toFixed(5)),
        lng: Number(subIntent.lng.toFixed(5)),
        radiusKm: 2.5,
        placeTag: 'locality',
        source: 'single_zone'
      }];
    }
  }
  if (matched.length === 0) return target;
  const narrowed = matched.map((z) => ({
    ...z,
    radiusKm: Number(Math.max(2.2, Number(z.radiusKm) || 2.5).toFixed(2)),
    hubTier: 1
  }));
  return {
    ...target,
    singleZoneTarget: true,
    zones: narrowed,
    counts: { ...(target.counts || {}), total: narrowed.length }
  };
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

  const subIntent = extractSingleSubLocalityIntent(cleanLoc, cc, locationMeta, explicitMaster, scope);
  const resolveLoc = subIntent ? subIntent.parentCity : cleanLoc;
  const zonePlanKey = `geo:zones:v6:${cc.toLowerCase()}:${resolveLoc.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${String(scope || 'auto').toLowerCase()}:${String(zoneMode || 'all').toLowerCase()}:${explicitMaster ? 'm' : 'c'}`;
  let target = await redisScheduler.getCachedZonePlan(zonePlanKey);
  if (!target) {
    target = await resolveTargetZones({ location: resolveLoc, country: cc, scope, zoneMode, isMaster: Boolean(explicitMaster), locationMeta: subIntent ? null : locationMeta });
    if (target && Array.isArray(target.zones) && target.zones.length > 0 && !target.progressiveHydrating) {
      redisScheduler.setCachedZonePlan(zonePlanKey, target).catch(() => {});
    }
  } else {
    target = { ...target, cached: true };
  }
  if (subIntent) {
    target = narrowTargetToSingleLocality(target, subIntent);
  }
  const baseZones = maxZones > 0 ? target.zones.slice(0, maxZones) : target.zones;
  const selNames = Array.isArray(selectedZones) && selectedZones.length > 0
    ? new Set(selectedZones.map((z) => normZoneToken(typeof z === 'string' ? z : (z?.name || ''))).filter(Boolean))
    : null;
  const filteredZones = selNames && selNames.size > 0
    ? baseZones.filter((z) => selNames.has(normZoneToken(z?.name || '')))
    : baseZones;
  const zones = filteredZones.length > 0 ? filteredZones : baseZones;
  const catPlan = buildCategoryPlan(cleanCatInput, cc, subcategories);

  const profile = HardwareSafetyEngine.getProfile();
  const effectiveGb = Number(profile.totalGb) || 1;
  const isMaster = target.scope === 'district' || target.scope === 'state';
  const hasExplicit = Array.isArray(subcategories) && subcategories.length > 0;
  const queries = catPlan.queriesToRun.length > 0 ? catPlan.queriesToRun : (cleanCatInput ? [cleanCatInput] : ['Businesses']);

  const compactContainer = effectiveGb <= 1.2 && !(process.env.WORKER_INTERNAL_URL || process.env.ROLE === 'worker');
  const fullPerZone = !compactContainer || hasExplicit;
  const packets = zones.map((z, idx) => {
    // Pass 100% of resolved subcategories per zone on non-compact runtimes; only
    // non-hub rural/village catch-alls rotate on strict <=512MB micro containers.
    const isTier1OrUrban = idx < 64 || Number(z.hubTier) === 1 || z.source === 'curated' || String(z.stage || '') !== 'villages';
    let zoneQueries = queries;
    if (!fullPerZone && !isTier1OrUrban && queries.length > MAX_QUERIES_PER_ZONE) {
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

const TOP_PREWARM_TARGETS = [
  { location: 'Tenali', country: 'IN', isMaster: false },
  { location: 'Guntur', country: 'IN', isMaster: false },
  { location: 'Hyderabad', country: 'IN', isMaster: false },
  { location: 'Guntur District', country: 'IN', isMaster: true },
  { location: 'Bengaluru', country: 'IN', isMaster: false },
  { location: 'Mumbai', country: 'IN', isMaster: false },
  { location: 'Delhi', country: 'IN', isMaster: false },
  { location: 'Austin', country: 'US', isMaster: false },
  { location: 'New York', country: 'US', isMaster: false },
  { location: 'Manchester', country: 'GB', isMaster: false },
  { location: 'London', country: 'GB', isMaster: false },
  { location: 'Sydney', country: 'AU', isMaster: false },
  { location: 'Melbourne', country: 'AU', isMaster: false },
  { location: 'Dubai', country: 'AE', isMaster: false },
  { location: 'Abu Dhabi', country: 'AE', isMaster: false }
];

async function prewarmTopZonePlans({ targets = TOP_PREWARM_TARGETS, concurrency = 2 } = {}) {
  let warmed = 0;
  for (let i = 0; i < targets.length; i += concurrency) {
    const slice = targets.slice(i, i + concurrency);
    await Promise.all(slice.map(async (t) => {
      try {
        const res = await prepareCategoryZoneDispatch({
          query: 'hospitals',
          location: t.location,
          country: t.country,
          scope: t.isMaster ? 'district' : 'city',
          isMaster: Boolean(t.isMaster)
        });
        if (res?.ok && res.totalZones > 0) warmed += 1;
      } catch (_) {}
    }));
  }
  return { warmed, total: targets.length };
}

module.exports = {
  buildCategoryPlan,
  resolveTargetZones,
  prepareCategoryZoneDispatch,
  detectScopeKeyword,
  prewarmTopZonePlans,
  TOP_PREWARM_TARGETS
};
