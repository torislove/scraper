'use strict';

/**
 * server/src/geo/dynamicZones.js
 * Zero-Cost, Zero-Rate-Limit OSM + Offline GeoNames Zone Resolver ($0 forever):
 *  - Cache file: server/db/geo_cache.json (stores ALL clean parsed places so smart/all switches in <1ms)
 *  - Primary boundary: 1-call Nominatim Polygon/BBox
 *  - Primary places: QLever OSM Planet SPARQL (400-1200ms) + Offline GeoNames + Curated Anchor Merge
 *  - Fallback: Wikipedia GeoSearch CDN + Overpass mirror race + Polygon Gap Grid
 */

const fs = require('fs');
const path = require('path');
const { resolveCityBoundary, classifyCityTierLabel } = require('./osmPolygon');
const { queryNearbyPlaces, findPlaceByName } = require('./geonamesIndex');
const { findPlaceCoords5, getPlacesInBbox5 } = require('./places5Index');
const { buildCityZonePlan, filterZonesToClientUrbanRadius } = require('./coveragePlanner');
const { COUNTRY_CENTROIDS } = require('./worldCountries');
const { findCuratedPack } = require('./curatedPacks');
const zoneTopologyStore = require('./zoneTopologyStore');
const { resolveTwinCityNames } = require('./geoCanonical');
const {
  loadCuratedCityHub,
  isExcludedRuralPlace,
  getClientHierarchyLabels
} = require('./countryPolicyRegistry');

const DB_DIR = process.env.STORAGE_ROOT
  ? require('path').resolve(process.env.STORAGE_ROOT, 'db')
  : path.resolve(__dirname, '../../db');
const CACHE_FILE = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, 'cache/geo_zones.json')
  : path.resolve(__dirname, '../../../cache/geo_zones.json');
const { haversineKm } = require('./osmPolygon');
const { fetchQleverOsmZones, fetchOverpassWards, fetchWikipediaPlaces, isNoiseZoneLabel } = require('./externalHarvesters');
const GEO_CACHE_VERSION = 17;
const MAX_CACHE_ENTRIES = Number(process.env.MEMORY_LIMIT_MB || 512) <= 768 ? 10 : 32;

const memoryCache = new Map();
const inFlight = new Map();

function loadDiskCache() {
  try {
    const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (data.version !== GEO_CACHE_VERSION || !Array.isArray(data.items)) return;
    for (const [key, entry] of data.items.slice(-MAX_CACHE_ENTRIES)) {
      if (entry && Array.isArray(entry.allZones) && Array.isArray(entry.smartZones)) memoryCache.set(key, entry);
    }
  } catch (_) { /* Resolve normally on first run or damaged cache. */ }
}

function saveDiskCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: GEO_CACHE_VERSION, items: [...memoryCache].slice(-MAX_CACHE_ENTRIES) }));
    fs.renameSync(tmp, CACHE_FILE);
  } catch (_) { /* A cache failure must not stop a sweep. */ }
}

loadDiskCache();

function cacheKey(city, countryCode) {
  const c = String(city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cc = String(countryCode || 'IN').toUpperCase();
  return `${cc}:${c}`;
}

function isSyntheticZone(z) {
  if (!z) return false;
  if (z.source === 'polygon_grid' || z.isInternalGrid === true) return true;
  const n = String(z.name || '');
  const d = String(z.displayName || '');
  return /\b(?:Sector|Grid\s+Sector|Commercial\s+Zone|Urban\s+Zone)\b/i.test(n)
    || /\b(?:Commercial\s+Zone|Urban\s+Zone)\b/i.test(d);
}

/** Always remove synthetic grid/sector stubs whenever at least 1 real locality exists. */
function stripSyntheticIfCovered(list) {
  if (!Array.isArray(list) || list.length === 0) return list;
  const real = list.filter((z) => !isSyntheticZone(z));
  return real.length > 0 ? real : list.slice(0, 1);
}

function mergeCuratedIntoEntry(entry, curatedCity) {
  if (!entry) return entry;
  const allZones = [...(entry.allZones || [])];
  const smartZones = [...(entry.smartZones || [])];
  const curatedZones = Array.isArray(curatedCity?.zones) ? curatedCity.zones : [];
  const curatedOrder = new Map();
  if (curatedZones.length > 0) {
    const existingNames = new Set(allZones.map((z) => z.name.toLowerCase()));
    const smartNames = new Set(smartZones.map((z) => z.name.toLowerCase()));
    curatedZones.forEach((cz, idx) => {
      const low = String(cz?.name || '').toLowerCase();
      if (!low) return;
      if (!curatedOrder.has(low)) curatedOrder.set(low, idx);
      if (!existingNames.has(low)) {
        allZones.push({ ...cz, source: cz.source || 'curated' });
        existingNames.add(low);
      }
      if (!smartNames.has(low)) {
        smartZones.push({ ...cz, source: cz.source || 'curated' });
        smartNames.add(low);
      }
    });
  }
  const sortCuratedFirst = (list) => {
    if (curatedOrder.size === 0) return list;
    return [...list].sort((a, b) => {
      const ia = curatedOrder.get(String(a?.name || '').toLowerCase());
      const ib = curatedOrder.get(String(b?.name || '').toLowerCase());
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return 0;
    });
  };
  let bounds = entry.bounds;
  if (curatedCity?.bounds) {
    bounds = {
      minLat: Math.min(entry.bounds?.minLat ?? curatedCity.bounds.minLat, curatedCity.bounds.minLat),
      maxLat: Math.max(entry.bounds?.maxLat ?? curatedCity.bounds.maxLat, curatedCity.bounds.maxLat),
      minLng: Math.min(entry.bounds?.minLng ?? curatedCity.bounds.minLng, curatedCity.bounds.minLng),
      maxLng: Math.max(entry.bounds?.maxLng ?? curatedCity.bounds.maxLng, curatedCity.bounds.maxLng)
    };
  }
  const cleanAll = sortCuratedFirst(stripSyntheticIfCovered(allZones));
  const cleanSmart = sortCuratedFirst(stripSyntheticIfCovered(smartZones));
  // Return a copy: the cached entry must never be mutated by a curated merge,
  // otherwise stale curated zones get written back into the persistent cache.
  return {
    ...entry,
    allZones: cleanAll,
    smartZones: cleanSmart.length > 0 ? cleanSmart : cleanAll,
    bounds
  };
}

function hubPackToCuratedCity(hubPack) {
  if (!hubPack || !Array.isArray(hubPack.hubs) || hubPack.hubs.length === 0) return null;
  return {
    city: hubPack.city,
    state: hubPack.state || '',
    district: hubPack.district || '',
    country: hubPack.country || 'IN',
    center: hubPack.center,
    bounds: hubPack.bounds,
    corridors: hubPack.corridors || [],
    zones: hubPack.hubs.map((h) => ({
      name: h.name,
      lat: Number(h.lat),
      lng: Number(h.lng),
      radiusKm: Number(h.radius_km || 1.8),
      corridor: h.corridor || '',
      hubTier: Number(h.tier || 1),
      pincodes: Array.isArray(h.pincodes) ? h.pincodes : [],
      placeTag: 'suburb',
      source: 'curated',
      weight: Number(h.tier || 1) === 1 ? 105 : 98
    }))
  };
}

function formatModeResult(entry, zoneMode = 'smart', cached = false) {
  const mode = zoneMode === 'all' ? 'all' : 'smart';
  const zones = mode === 'all' ? entry.allZones : entry.smartZones;
  return {
    cityName: entry.cityName,
    state: entry.state || '',
    district: entry.district || '',
    country: entry.country,
    center: entry.center,
    bounds: entry.bounds,
    tier: entry.tier,
    mode,
    corridors: entry.corridors || [],
    hierarchyLabels: entry.hierarchyLabels || getClientHierarchyLabels(entry.country),
    totalAllPlaces: entry.allZones.length,
    smartCount: entry.smartZones.length,
    zones,
    resolutionMeta: {
      ...(entry.resolutionMeta || {}),
      cached,
      mode
    }
  };
}

const { lookupIndiaPin, getIndiaSettlementsInBbox } = require('./indiaExtrasIndex');

async function resolveDynamicCity(
  location,
  countryCode = 'IN',
  { zoneMode = 'smart', curatedCity = null, fallbackCentroid = null, pinCenter = null, state = '', includeOutskirts = false, instantCityFast = false } = {}
) {
  // Auto-resolve curated hub JSON + hand-authored pack so every entry point
  // prioritizes Tier-1 commercial hubs over rural villages or synthetic sectors.
  const hubPack = loadCuratedCityHub(location, countryCode);
  const hubCurated = hubPackToCuratedCity(hubPack);
  const packCurated = curatedCity || findCuratedPack(location, countryCode);
  if (hubCurated && packCurated) {
    const mergedHubZones = [...hubCurated.zones];
    const seenHubNames = new Set(mergedHubZones.map((z) => z.name.toLowerCase()));
    for (const pz of packCurated.zones || []) {
      const low = String(pz.name || '').toLowerCase();
      if (low && !seenHubNames.has(low)) {
        seenHubNames.add(low);
        mergedHubZones.push(pz);
      }
    }
    curatedCity = {
      ...packCurated,
      ...hubCurated,
      zones: mergedHubZones
    };
  } else {
    curatedCity = hubCurated || packCurated;
  }
  const ccUpperEarly = String(countryCode || curatedCity?.country || 'IN').toUpperCase();
  const twinCities = resolveTwinCityNames(location, ccUpperEarly);
  if (twinCities.length > 0) {
    const mergedZones = [...(curatedCity?.zones || [])];
    const seenMerged = new Set(mergedZones.map((z) => String(z?.name || '').toLowerCase()));
    let mergedBounds = curatedCity?.bounds ? { ...curatedCity.bounds } : null;
    for (const twin of twinCities) {
      const twinHub = hubPackToCuratedCity(loadCuratedCityHub(twin, ccUpperEarly));
      const twinPack = findCuratedPack(twin, ccUpperEarly);
      for (const srcPack of [twinHub, twinPack]) {
        if (!srcPack?.zones?.length) continue;
        for (const z of srcPack.zones) {
          const low = String(z?.name || '').toLowerCase();
          if (!low || seenMerged.has(low)) continue;
          seenMerged.add(low);
          mergedZones.push(z);
        }
        if (srcPack.bounds) {
          mergedBounds = mergedBounds ? {
            minLat: Math.min(mergedBounds.minLat, srcPack.bounds.minLat),
            maxLat: Math.max(mergedBounds.maxLat, srcPack.bounds.maxLat),
            minLng: Math.min(mergedBounds.minLng, srcPack.bounds.minLng),
            maxLng: Math.max(mergedBounds.maxLng, srcPack.bounds.maxLng)
          } : { ...srcPack.bounds };
        }
      }
    }
    if (mergedZones.length > (curatedCity?.zones?.length || 0)) {
      curatedCity = {
        ...(curatedCity || { city: String(location || '').trim(), country: ccUpperEarly }),
        ...(mergedBounds ? { bounds: mergedBounds } : {}),
        zones: mergedZones
      };
    }
  }
  let cleanCity = String(location || curatedCity?.city || '').trim();
  const cc = String(countryCode || curatedCity?.country || 'IN').toUpperCase();
  const rawPinMatch = cc === 'IN' ? cleanCity.match(/\b(\d{6})\b/) : null;
  const resolvedPinInfo = rawPinMatch ? lookupIndiaPin(rawPinMatch[1]) : null;
  if (resolvedPinInfo && /^\d{6}$/.test(cleanCity)) {
    cleanCity = [resolvedPinInfo.area || resolvedPinInfo.district, resolvedPinInfo.state].filter(Boolean).join(', ') || cleanCity;
  }
  const effectivePinCenter = pinCenter || (resolvedPinInfo ? { lat: resolvedPinInfo.lat, lng: resolvedPinInfo.lng } : null);
  const validPin = effectivePinCenter && Number.isFinite(Number(effectivePinCenter.lat)) && Number.isFinite(Number(effectivePinCenter.lng))
    ? { lat: Number(effectivePinCenter.lat), lng: Number(effectivePinCenter.lng) }
    : null;
  // Never inherit India's centroid for another country. Prefer verified pinCenter over generic country centroid.
  const safeFallback = validPin || fallbackCentroid || COUNTRY_CENTROIDS[cc] || { lat: 0, lng: 0 };

  if (!cleanCity) {
    return {
      cityName: 'Global',
      country: cc,
      center: safeFallback,
      bounds: null,
      tier: { id: 'tier4', label: 'Tier 4 · Compact Town' },
      mode: 'smart',
      totalAllPlaces: 1,
      smartCount: 1,
      zones: [{ name: 'Central Zone', lat: safeFallback.lat, lng: safeFallback.lng, radiusKm: 3.0 }],
      progressiveHydrating: Boolean(deferOsmToBackground),
      resolutionMeta: { cached: false, source: 'centroid' }
    };
  }

  const key = `${cacheKey(cleanCity, cc)}:${includeOutskirts ? 'out' : 'urb'}`;
  const putMemory = (entry) => {
    memoryCache.delete(key);
    memoryCache.set(key, entry);
    if (memoryCache.size > MAX_CACHE_ENTRIES) memoryCache.delete(memoryCache.keys().next().value);
  };

  const cached = memoryCache.get(key);
  const cachedHasSynthetic = Boolean(cached && Array.isArray(cached.allZones) && cached.allZones.some(isSyntheticZone));
  if (cachedHasSynthetic) memoryCache.delete(key);
  if (cached && !cachedHasSynthetic && cached.allZones?.length > 0 && (!validPin || Math.hypot((cached.center.lat - validPin.lat) * 111, (cached.center.lng - validPin.lng) * 111) < 50)) {
    return formatModeResult(mergeCuratedIntoEntry(cached, curatedCity), zoneMode, true);
  }

  const baseCityName = cleanCity.includes(',') ? cleanCity.split(',')[0].trim() : cleanCity;
  // Persistent SQLite / bundled Gzip Atlas check (<3ms across localhost & Railway deploys)
  const storedEntry = zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: cleanCity })
    || (baseCityName !== cleanCity ? zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: baseCityName }) : null);
  if (storedEntry && Array.isArray(storedEntry.allZones) && storedEntry.allZones.length > 0) {
    const storedCount = storedEntry.allZones.length;
    const p5Stored = storedCount < 55 ? (findPlaceCoords5(cleanCity, cc) || (baseCityName !== cleanCity ? findPlaceCoords5(baseCityName, cc) : null)) : null;
    const storedBoundsHeightKm = storedEntry.bounds ? Math.abs(storedEntry.bounds.maxLat - storedEntry.bounds.minLat) * 111 : 0;
    const isTinyBounds = Boolean(storedBoundsHeightKm > 0 && storedBoundsHeightKm < 12 && storedCount <= 25);
    const isSparseStored = isTinyBounds || (storedCount < 55 && (
      (p5Stored && Number(p5Stored.pop || 0) >= 100000) ||
      ((storedEntry.source === 'places5_atlas' || storedEntry.source === 'atlas') && storedCount <= 48) ||
      // Yield floor: any stored territory below the 20-zone coverage minimum is
      // stale (built before the sector-fill floor) and must rebuild fresh.
      storedCount < 20
    ));
    const storedDistKm = validPin && storedEntry?.center
      ? Math.hypot((storedEntry.center.lat - validPin.lat) * 111, (storedEntry.center.lng - validPin.lng) * 111 * Math.cos((validPin.lat * Math.PI) / 180))
      : 0;
    // A stored territory made only of synthetic sector labels is stale whenever a
    // real curated pack exists — rebuild so genuine neighbourhood names win.
    const storedOnlySynthetic = Boolean(curatedCity) && !(storedEntry.allZones || []).some(
      (z) => z && z.source !== 'polygon_grid' && !/\bSector\b/i.test(String(z.name || ''))
    );
    // Sprawl guard: a district-sized bbox once turned every village around a
    // mid-size city into a zone (Agra: 985 village zones). Genuine mega-metros
    // keep their 500+ real localities, so only smaller cities get rebuilt.
    const storedPop = Number(p5Stored?.pop || findPlaceCoords5(cleanCity, cc)?.pop || 0);
    const storedSprawl = storedCount > 500 && storedPop > 0 && storedPop < 3000000;
    const cleanRealStored = (storedEntry.allZones || []).filter((z) => {
      if (!z || !z.name || isSyntheticZone(z)) return false;
      const zn = String(z.name || '');
      if (z.source === 'wikipedia_geo' || isNoiseZoneLabel(zn, z.source || '')) return false;
      if (/\b(?:HO|TS|SO|BO|AV|RS)\b/.test(zn)) return false;
      if (!includeOutskirts && isExcludedRuralPlace(zn, cc, baseCityName, false)) return false;
      return true;
    });
    const storedMissingCuratedHubs = Boolean(hubCurated) && !cleanRealStored.some((z) => z && Number(z.hubTier) === 1);
    const storedStaleVersion = Boolean(
      (storedEntry.source === 'nominatim_offline_places' || storedEntry.source === 'offline_places')
      && Number(storedEntry?.resolutionMeta?.cacheVersion || 0) < GEO_CACHE_VERSION
    );
    const tooFewAfterClean = cleanRealStored.length < 12;
    const storedGeojson = storedEntry?.resolutionMeta?.polygon || null;
    if (!storedStaleVersion && !isSparseStored && !storedOnlySynthetic && !storedSprawl && !tooFewAfterClean && !storedMissingCuratedHubs && (!validPin || storedDistKm <= 50)) {
      let entry = mergeCuratedIntoEntry({ ...storedEntry, allZones: cleanRealStored, smartZones: cleanRealStored }, curatedCity);
      const filteredClient = filterZonesToClientUrbanRadius(
        stripSyntheticIfCovered(entry.allZones),
        entry.center,
        { cityName: entry.cityName || baseCityName, countryCode: cc, population: storedPop, includeOutskirts, bounds: entry.bounds, geojson: storedGeojson }
      );
      const clientFilteredZones = filteredClient.zones;
      const clientBounds = filteredClient.bounds || entry.bounds;
      if (!includeOutskirts && clientFilteredZones.length > 0 && (clientFilteredZones.length < entry.allZones.length || (entry.allZones || []).some(isSyntheticZone))) {
        const smartFiltered = filterZonesToClientUrbanRadius(
          stripSyntheticIfCovered(entry.smartZones),
          entry.center,
          { cityName: entry.cityName || baseCityName, countryCode: cc, population: storedPop, includeOutskirts: false, bounds: clientBounds, geojson: storedGeojson }
        ).zones;
        entry = {
          ...entry,
          bounds: clientBounds,
          allZones: clientFilteredZones,
          smartZones: smartFiltered.length > 0 ? smartFiltered : clientFilteredZones.slice(0, 60)
        };
      }
      // Strip any legacy synthetic grid/sector stubs from bundled atlas entries and apply city-tier radius
      const hasLegacySynth = (entry.allZones || []).some(isSyntheticZone);
      if (hasLegacySynth || (!includeOutskirts && storedPop > 0 && storedPop < 250000 && entry.center)) {
        const plan = buildCityZonePlan({
          cityName: entry.cityName || baseCityName,
          sectorBaseName: baseCityName,
          center: entry.center,
          bounds: clientBounds || entry.bounds || { minLat: entry.center.lat - 0.08, maxLat: entry.center.lat + 0.08, minLng: entry.center.lng - 0.08, maxLng: entry.center.lng + 0.08 },
          geojson: storedGeojson,
          candidates: stripSyntheticIfCovered(entry.allZones).map((z) => ({ ...z, weight: z.weight || 95 })),
          countryCode: cc,
          includeOutskirts,
          population: storedPop
        });
        entry = { ...entry, bounds: plan.bounds || clientBounds || entry.bounds, allZones: plan.allZones, smartZones: plan.smartZones };
      }
      putMemory(entry);
      saveDiskCache();
      return formatModeResult(entry, zoneMode, true);
    }
  }

  if (inFlight.has(key)) {
    const entry = await inFlight.get(key);
    return formatModeResult(entry, zoneMode, false);
  }

  const task = (async () => {
    const p5Meta = findPlaceCoords5(cleanCity, cc) || (baseCityName !== cleanCity ? findPlaceCoords5(baseCityName, cc) : null);
    const offlineFallbackHit = (!curatedCity?.center && !validPin)
      ? (p5Meta || findPlaceByName(cleanCity, cc))
      : null;
    const hasOfflineAnchor = Boolean(curatedCity?.center || validPin || p5Meta || offlineFallbackHit);
    const nominatimUrlRaw = String(process.env.NOMINATIM_URL || '').trim().toLowerCase();
    const isNominatimDisabled = nominatimUrlRaw === 'off' || nominatimUrlRaw === 'none' || nominatimUrlRaw === '0';
    const isLocalNominatim = Boolean(!isNominatimDisabled && nominatimUrlRaw && /127\.0\.0\.1|localhost|nominatim/i.test(nominatimUrlRaw));
    // Use local Nominatim only when explicitly configured; skip blocking dead :8089 probes when offline anchor exists.
    const rawBoundary = (!isNominatimDisabled && (!hasOfflineAnchor || isLocalNominatim))
      ? await resolveCityBoundary(cleanCity, cc)
      : null;
    if (hasOfflineAnchor && !curatedCity) {
      setTimeout(() => { resolveCityBoundary(cleanCity, cc).catch(() => {}); }, 250).unref?.();
    }
    const boundaryTooFar = Boolean(
      rawBoundary?.center && validPin &&
      (Math.hypot((rawBoundary.center.lat - validPin.lat) * 111, (rawBoundary.center.lng - validPin.lng) * 111 * Math.cos((validPin.lat * Math.PI) / 180)) > 65)
    );
    const boundary = boundaryTooFar ? null : rawBoundary;
    const offlineCenter = offlineFallbackHit && Number.isFinite(Number(offlineFallbackHit.lat)) && Number.isFinite(Number(offlineFallbackHit.lng))
      ? { lat: Number(offlineFallbackHit.lat), lng: Number(offlineFallbackHit.lng) }
      : null;
    const center = boundary?.center || curatedCity?.center || validPin || offlineCenter || safeFallback;
    const curatedBounds = curatedCity?.bounds
      ? {
        ...curatedCity.bounds,
        heightKm: Math.abs(curatedCity.bounds.maxLat - curatedCity.bounds.minLat) * 111,
        widthKm: Math.abs(curatedCity.bounds.maxLng - curatedCity.bounds.minLng) * 111 * Math.cos(((curatedCity.center?.lat || center.lat) * Math.PI) / 180)
      }
      : null;
    if (curatedBounds) {
      curatedBounds.areaKm2 = Math.round(curatedBounds.heightKm * curatedBounds.widthKm);
    }

    // If Nominatim returned a tiny inner-CBD polygon (e.g. "City of Sydney" 26km² vs Greater Sydney bounds),
    // prefer the broader metropolitan curated bounds without clipping outer suburbs to the CBD polygon!
    const useCuratedMetroBounds = Boolean(
      curatedBounds && (!boundary?.bounds || boundary.bounds.areaKm2 < curatedBounds.areaKm2 * 0.45)
    );
    const fallbackPop = Number(p5Meta?.pop || offlineFallbackHit?.pop || 0);
    const fallbackDeg = fallbackPop >= 1000000 ? 0.22 : (fallbackPop >= 500000 ? 0.18 : (fallbackPop >= 250000 ? 0.14 : 0.09));
    const fallbackKm = Math.round(fallbackDeg * 222);
    let bounds = useCuratedMetroBounds
      ? curatedBounds
      : boundary?.bounds || {
        minLat: center.lat - fallbackDeg,
        maxLat: center.lat + fallbackDeg,
        minLng: center.lng - fallbackDeg,
        maxLng: center.lng + fallbackDeg,
        heightKm: fallbackKm,
        widthKm: fallbackKm,
        areaKm2: fallbackKm * fallbackKm
      };
    const minAreaRequired = fallbackPop >= 1000000 ? 500 : (fallbackPop >= 500000 ? 450 : (fallbackPop >= 250000 ? 280 : 80));
    if (!useCuratedMetroBounds && !curatedCity?.bounds && fallbackPop >= 100000 && Number(bounds.areaKm2 || 0) < minAreaRequired) {
      const minDeg = fallbackPop >= 1000000 ? 0.20 : (fallbackPop >= 500000 ? 0.17 : (fallbackPop >= 250000 ? 0.13 : 0.05));
      bounds = {
        minLat: Math.min(bounds.minLat, center.lat - minDeg),
        maxLat: Math.max(bounds.maxLat, center.lat + minDeg),
        minLng: Math.min(bounds.minLng, center.lng - minDeg),
        maxLng: Math.max(bounds.maxLng, center.lng + minDeg)
      };
      bounds.heightKm = Math.round(Math.abs(bounds.maxLat - bounds.minLat) * 111);
      bounds.widthKm = Math.round(Math.abs(bounds.maxLng - bounds.minLng) * 111 * Math.cos((center.lat * Math.PI) / 180));
      bounds.areaKm2 = Math.round(bounds.heightKm * bounds.widthKm);
    }
    const geojson = useCuratedMetroBounds ? null : boundary?.geojson || null;

    const radiusKm = Math.max(4, Math.min(24, Math.max(bounds.heightKm || 8, bounds.widthKm || 8) * 0.55));

    const gn = await queryNearbyPlaces(cc, center.lat, center.lng, radiusKm, { maxWaitMs: 900 })
      .catch(() => ({ wards: [], otherTowns: [] }));

    // Always merge bundled offline 5-country + all-India settlements inside city bounds
    // so cloud/Docker deployments never miss neighbourhoods even if external OSM APIs fail.
    const p5BboxCandidates = getPlacesInBbox5(bounds, cc).map((p) => ({
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      placeTag: (p.pop || 0) >= 25000 ? 'suburb' : (cc !== 'IN' || (p.pop || 0) >= 5000 || !p.fcode || p.fcode === 'PPLX') ? 'neighbourhood' : 'village',
      source: 'places5',
      weight: (p.pop || 0) >= 5000 ? 86 : 74
    }));
    const rawInBbox = cc === 'IN' ? await getIndiaSettlementsInBbox(bounds).catch(() => []) : [];
    const hasCuratedUrbanCoverage = !includeOutskirts && (curatedCity?.zones?.length >= 10 || p5BboxCandidates.filter((z) => z.placeTag !== 'village').length >= 10);
    const inBboxCandidates = hasCuratedUrbanCoverage
      ? rawInBbox.filter((z) => z.fcode === 'PIN' || ['suburb', 'ward', 'quarter', 'town'].includes(z.placeTag))
      : (!includeOutskirts ? rawInBbox.filter((z) => z.placeTag !== 'village' || rawInBbox.length < 12) : rawInBbox);
    const filteredGnWards = hasCuratedUrbanCoverage
      ? (gn.wards || []).filter((w) => !String(w?.source || '').includes('geonames') && w.placeTag !== 'village')
      : (gn.wards || []);

    const twinStoredCandidates = [];
    for (const twin of twinCities) {
      const twinHit = zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: twin });
      if (Array.isArray(twinHit?.allZones)) {
        for (const tz of twinHit.allZones) {
          if (tz && tz.name && !isSyntheticZone(tz)) twinStoredCandidates.push({ ...tz, source: tz.source || 'twin_stored', weight: Math.max(92, Number(tz.weight) || 92) });
        }
      }
    }

    const curatedCandidates = Array.isArray(curatedCity?.zones)
      ? curatedCity.zones.map((z) => ({ ...z, placeTag: z.placeTag || 'suburb', source: 'curated', weight: z.weight || 100 }))
      : [];

    const initialCoreRealCount = [...curatedCandidates, ...twinStoredCandidates, ...gn.wards, ...p5BboxCandidates, ...inBboxCandidates]
      .filter((z) => z && Number.isFinite(Number(z.lat)) && haversineKm(Number(z.lat), Number(z.lng), center.lat, center.lng) <= 5.5)
      .length;
    const targetCoreThreshold = (fallbackPop >= 1000000 || twinCities.length > 0) ? 40 : 12;
    let osmCandidates = [];
    const deferOsmToBackground = Boolean(
      instantCityFast && initialCoreRealCount >= 8 && initialCoreRealCount < targetCoreThreshold && process.env.GEO_LOCAL_ONLY !== '1'
    );
    if (!deferOsmToBackground && initialCoreRealCount < targetCoreThreshold && process.env.GEO_LOCAL_ONLY !== '1') {
      osmCandidates = await fetchQleverOsmZones(bounds, baseCityName, 2500, cc, includeOutskirts).catch(() => []);
      if (osmCandidates.length < 8) {
        const ovp = await fetchOverpassWards({ bounds }, baseCityName, 2200).catch(() => []);
        if (ovp.length) osmCandidates = [...osmCandidates, ...ovp];
      }
    }
    const wikiCandidates = (!deferOsmToBackground && !curatedCity && initialCoreRealCount + osmCandidates.length < 10)
      ? await fetchWikipediaPlaces(center.lat, center.lng, 10, baseCityName, 1200).catch(() => [])
      : [];

    if (deferOsmToBackground) {
      setImmediate(async () => {
        try {
          let bgOsm = await fetchQleverOsmZones(bounds, baseCityName, 3000, cc, includeOutskirts).catch(() => []);
          if (bgOsm.length < 8) {
            const ovp = await fetchOverpassWards({ bounds }, baseCityName, 2500).catch(() => []);
            if (ovp.length) bgOsm = [...bgOsm, ...ovp];
          }
          if (!bgOsm.length) return;
          const fullCands = [...curatedCandidates, ...twinStoredCandidates, ...bgOsm, ...filteredGnWards, ...p5BboxCandidates, ...inBboxCandidates]
            .filter((c) => !isNoiseZoneLabel(c?.name, c?.source || '') && !isExcludedRuralPlace(c?.name, cc, baseCityName, includeOutskirts));
          const fullPlan = buildCityZonePlan({
            cityName: boundary?.displayName || curatedCity?.city || cleanCity,
            sectorBaseName: /[a-zA-Z]{2,}/.test(String(curatedCity?.city || baseCityName || '')) ? (curatedCity?.city || baseCityName) : cleanCity,
            center, bounds, geojson, candidates: fullCands, otherTowns: gn.otherTowns, countryCode: cc, includeOutskirts, population: fallbackPop
          });
          if (fullPlan.allZones.length > initialCoreRealCount) {
            const fullEntry = {
              cacheVersion: GEO_CACHE_VERSION,
              cityName: curatedCity?.city || cleanCity,
              state: state || curatedCity?.state || '',
              district: curatedCity?.district || '',
              country: cc,
              corridors: curatedCity?.corridors || [],
              hierarchyLabels: getClientHierarchyLabels(cc),
              center,
              bounds: !includeOutskirts && fullPlan.bounds ? fullPlan.bounds : bounds,
              tier: classifyCityTierLabel(fullPlan.allZones.length, bounds.areaKm2 || 150),
              allZones: fullPlan.allZones,
              smartZones: fullPlan.smartZones,
              progressiveHydrating: false,
              resolutionMeta: { cacheVersion: GEO_CACHE_VERSION, boundarySource: 'Wave1 Background OSM', areaKm2: Math.round(bounds.areaKm2 || 150) }
            };
            putMemory(fullEntry);
            saveDiskCache();
            zoneTopologyStore.saveTerritory({
              scope: 'city', country: cc, name: cleanCity, stateName: fullEntry.state || '', tier: fullEntry.tier,
              center: fullEntry.center, bounds: fullEntry.bounds, zones: fullEntry.allZones, smartZones: fullEntry.smartZones,
              source: 'nominatim_offline_places'
            });
          }
        } catch (_) {}
      });
    }

    const candidates = [...curatedCandidates, ...twinStoredCandidates, ...osmCandidates, ...filteredGnWards, ...p5BboxCandidates, ...inBboxCandidates, ...wikiCandidates]
      .filter((c) => !isNoiseZoneLabel(c?.name, c?.source || '') && !isExcludedRuralPlace(c?.name, cc, baseCityName, includeOutskirts));
    const resolvedDisplay = boundary?.displayName || curatedCity?.city || cleanCity;
    const latinSectorBase = /[a-zA-Z]{2,}/.test(String(curatedCity?.city || baseCityName || ''))
      ? (curatedCity?.city || baseCityName)
      : cleanCity;
    const { allZones, smartZones, bounds: tightClientBounds } = buildCityZonePlan({
      cityName: resolvedDisplay,
      sectorBaseName: latinSectorBase,
      center,
      bounds,
      geojson,
      candidates,
      otherTowns: gn.otherTowns,
      countryCode: cc,
      includeOutskirts,
      population: fallbackPop
    });
    const finalBounds = !includeOutskirts && tightClientBounds ? tightClientBounds : bounds;

    const entry = {
      cacheVersion: GEO_CACHE_VERSION,
      cityName: curatedCity?.city || (/[a-zA-Z]{2,}/.test(resolvedDisplay) ? resolvedDisplay : cleanCity),
      state: state || curatedCity?.state || '',
      district: curatedCity?.district || '',
      country: cc,
      corridors: curatedCity?.corridors || [],
      hierarchyLabels: getClientHierarchyLabels(cc),
      center,
      bounds: {
        minLat: finalBounds.minLat,
        maxLat: finalBounds.maxLat,
        minLng: finalBounds.minLng,
        maxLng: finalBounds.maxLng
      },
      tier: classifyCityTierLabel(allZones.length, bounds.areaKm2 || 150),
      allZones: allZones.length > 0 ? allZones : curatedCandidates,
      smartZones: smartZones.length > 0 ? smartZones : curatedCandidates,
      progressiveHydrating: Boolean(deferOsmToBackground),
      resolutionMeta: {
        cacheVersion: GEO_CACHE_VERSION,
        boundarySource: boundary ? (geojson ? 'OSM Municipal Relation Polygon' : 'Nominatim Urban Bounds') : 'Curated Pack',
        hasPolygon: Boolean(geojson),
        ...(geojson && JSON.stringify(geojson).length <= 65536 ? { polygon: geojson } : {}),
        areaKm2: Math.round(bounds.areaKm2 || 150),
        counts: {
          qleverOsm: osmCandidates.length,
          geoNames: gn.wards.length,
          curated: curatedCandidates.length,
          allPlaces: allZones.length,
          smartZones: smartZones.length
        }
      }
    };

    if (entry.allZones.length >= 2) {
      putMemory(entry);
      saveDiskCache();
      try {
        zoneTopologyStore.saveTerritory({
          scope: 'city',
          country: cc,
          name: cleanCity,
          stateName: entry.state || '',
          tier: entry.tier,
          center: entry.center,
          bounds: entry.bounds,
          counts: entry.resolutionMeta?.counts || {},
          resolutionMeta: entry.resolutionMeta,
          zones: entry.allZones,
          smartZones: entry.smartZones,
          source: boundary ? 'nominatim_offline_places' : 'offline_places'
        });
      } catch (_) { }
    }
    return entry;
  })();

  inFlight.set(key, task);
  try {
    const entry = await task;
    return formatModeResult(entry, zoneMode, false);
  } finally {
    inFlight.delete(key);
  }
}

function getCachedCity(location, countryCode, zoneMode = 'all', curatedCity = null) {
  const cc = String(countryCode || 'IN').toUpperCase();
  const entry = memoryCache.get(cacheKey(location, cc)) || zoneTopologyStore.getTerritory({ scope: 'city', country: cc, name: location });
  if (!entry) return null;
  const merged = mergeCuratedIntoEntry(entry, curatedCity);
  return formatModeResult(merged, zoneMode, false);
}

function clearDynamicZoneCache() {
  memoryCache.clear();
  inFlight.clear();
  try { fs.unlinkSync(CACHE_FILE); } catch (_) { }
  try { zoneTopologyStore.closeZoneTopologyStore(); } catch (_) { }
  for (const fname of ['geo_cache.json', 'master_geo_cache.json', 'zones_topology.sqlite']) {
    try {
      const f = path.join(DB_DIR, fname);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    } catch (_) { }
  }
}

module.exports = {
  resolveDynamicCity,
  getCachedCity,
  clearDynamicZoneCache
};
