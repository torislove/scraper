'use strict';

/**
 * server/src/geo.js
 * Sovereign 11-Nation Municipal Zone Resolver & Strict Geographic Boundary Gate.
 * Merges Authoritative 11-Nation Packs with Zero-Cost QLever OSM Planet + Nominatim Polygons.
 */

const { KNOWN_CITIES, findCuratedPack } = require('./geo/curatedPacks');
const { resolveDynamicCity, getCachedCity } = require('./geo/dynamicZones');
const { haversineKm } = require('./geo/osmPolygon');
const { parseAddress, US_STATE_NAMES, AU_STATE_NAMES } = require('./services/addressParser');
const { WORLD_COUNTRIES, ALL_COUNTRY_CODES, COUNTRY_CENTROIDS, getCountry } = require('./geo/worldCountries');
const { findPlaceByName } = require('./geo/geonamesIndex');
const { getEnabledCountryCodes, isCountryEnabled, assertCountryEnabled } = require('./countryRegistry');
const { findPlaceCoords5 } = require('./geo/places5Index');

const ACTIVE_MARKETS = ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'];

function normalizeLocSafe(rawLocation, countryCode = '') {
  try {
    const { normalizeLocation } = require('./services/queryNormalizer');
    const norm = countryCode ? normalizeLocation(rawLocation, countryCode) : normalizeLocation(rawLocation);
    return norm?.value || rawLocation;
  } catch (_) {
    return rawLocation;
  }
}

function resolveCityKey(rawLocation, countryCode = '') {
  if (!rawLocation) return null;
  const rawStr = String(normalizeLocSafe(rawLocation, countryCode) || rawLocation).trim();
  const firstSegment = rawStr.split(',')[0].trim();
  const firstClean = firstSegment.toLowerCase().replace(/[^a-z0-9]/g, '');
  const fullClean = rawStr.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!firstClean && !fullClean) return null;
  const ccFilter = countryCode ? String(countryCode).toUpperCase() : '';
  const enabledSet = new Set(getEnabledCountryCodes());

  // 1. Exact match on first segment (checks explicit ccFilter first even for secondary markets like CA/DE)
  for (const [key, conf] of Object.entries(KNOWN_CITIES)) {
    if (!ccFilter && !enabledSet.has(conf.country)) continue;
    if (ccFilter && conf.country !== ccFilter) continue;
    const cityClean = conf.city.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (firstClean === key || firstClean === cityClean) return key;
  }

  // 2. Exact match on full string
  for (const [key, conf] of Object.entries(KNOWN_CITIES)) {
    if (!ccFilter && !enabledSet.has(conf.country)) continue;
    if (ccFilter && conf.country !== ccFilter) continue;
    const cityClean = conf.city.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (fullClean === key || fullClean === cityClean) return key;
  }

  // 3. Substring match on first segment
  for (const [key, conf] of Object.entries(KNOWN_CITIES)) {
    if (ccFilter && conf.country !== ccFilter) continue;
    const cityClean = conf.city.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (firstClean.includes(cityClean)) return key;
  }

  // 4. Substring match on full string only when single-segment OR part1 matches a zone of that city
  // (prevents "Troy, New York" state suffix from wrongly matching New York City!)
  if (!String(rawLocation || '').includes(',')) {
    for (const [key, conf] of Object.entries(KNOWN_CITIES)) {
      if (ccFilter && conf.country !== ccFilter) continue;
      const cityClean = conf.city.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (fullClean.includes(cityClean)) return key;
    }
  } else {
    for (const [key, conf] of Object.entries(KNOWN_CITIES)) {
      if (ccFilter && conf.country !== ccFilter) continue;
      const cityClean = conf.city.toLowerCase().replace(/[^a-z0-9]/g, '');
      const hasFirstZone = Array.isArray(conf.zones) && conf.zones.some((z) => {
        const zClean = String(z.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return zClean && (zClean === firstClean || firstClean.includes(zClean));
      });
      if (hasFirstZone && fullClean.includes(cityClean)) return key;
    }
  }

  // Tier 2: Offline GeoNames Global Index (state-qualified lookup so Troy, MI != Troy, WV)
  const gnPlace = findPlaceByName(rawLocation, ccFilter || 'IN') || findPlaceByName(firstSegment, ccFilter || 'IN');
  if (gnPlace) {
    const stateSlug = String(gnPlace.state || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const gnKey = stateSlug
      ? `gn_${gnPlace.name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${stateSlug}`
      : `gn_${gnPlace.name.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    if (!KNOWN_CITIES[gnKey]) {
      const radiusKm = gnPlace.pop > 100000 ? 12 : gnPlace.pop > 30000 ? 8 : 5;
      const degPad = radiusKm / 111.0;
      KNOWN_CITIES[gnKey] = {
        city: gnPlace.state ? `${gnPlace.name}, ${gnPlace.state}` : gnPlace.name,
        state: gnPlace.state || '',
        country: ccFilter || 'IN',
        center: { lat: gnPlace.lat, lng: gnPlace.lng },
        bounds: {
          minLat: gnPlace.lat - degPad,
          maxLat: gnPlace.lat + degPad,
          minLng: gnPlace.lng - degPad * 1.3,
          maxLng: gnPlace.lng + degPad * 1.3
        },
        radiusKm,
        isGeoNames: true,
        zones: [
          { name: gnPlace.name, lat: gnPlace.lat, lng: gnPlace.lng, radiusKm, isCentral: true }
        ]
      };
    }
    return gnKey;
  }

  return null;
}

function prioritizeTargetWard(zones, location) {
  const locLower = String(location || '').toLowerCase();
  const list = [...(zones || [])];
  const idx = list.findIndex(
    (z) => z && z.source !== 'polygon_grid' && z.placeTag !== 'sector' &&
      (locLower.includes(z.name.toLowerCase()) || z.name.toLowerCase().includes(locLower))
  );
  if (idx > 0) {
    const [matched] = list.splice(idx, 1);
    list.unshift(matched);
  }
  return list;
}

/**
 * Synchronous zone resolver (reads disk/memory OSM cache first, then KNOWN_CITIES fallback).
 */
function resolveZones(location, countryCode = 'IN', zoneMode = 'smart') {
  const normCountry = String(countryCode || 'IN').toUpperCase();
  const key = resolveCityKey(location, normCountry) || resolveCityKey(location);
  const cityData = key ? KNOWN_CITIES[key] : null;

  // 1. Check dynamic disk/memory cache FIRST! Returns rich municipal wards (e.g. 107 for Vijayawada, 81 for Guntur)
  const targetName = cityData?.city || String(location || '').trim();
  const cached = getCachedCity(targetName, normCountry, zoneMode, cityData);
  if (cached && cached.zones?.length > 0) {
    return {
      ...cached,
      district: cached.district || cityData?.district || '',
      rejectTerms: cityData?.rejectTerms || cached.rejectTerms || [],
      zones: prioritizeTargetWard(cached.zones, location)
    };
  }

  // 2. Offline fallback to curated pack only if dynamic cache is not yet generated
  if (cityData && !cityData.isGeoNames && Array.isArray(cityData.zones) && cityData.zones.length > 0) {
    return {
      cityName: cityData.city,
      district: cityData.district || '',
      state: cityData.state || '',
      country: cityData.country || normCountry,
      center: cityData.center,
      bounds: cityData.bounds,
      mode: zoneMode,
      totalAllPlaces: cityData.zones.length,
      smartCount: cityData.zones.length,
      rejectTerms: cityData.rejectTerms || [],
      zones: prioritizeTargetWard(cityData.zones, location)
    };
  }

  const cleanLoc = String(location || '').trim();
  const centroid = COUNTRY_CENTROIDS[normCountry] || { lat: 0, lng: 0 };
  return {
    cityName: cleanLoc || 'Global',
    country: normCountry,
    center: centroid,
    mode: zoneMode,
    totalAllPlaces: 1,
    smartCount: 1,
    zones: [{ name: cleanLoc || 'Central Zone', lat: centroid.lat, lng: centroid.lng, radiusKm: 4.0, isCustom: true }]
  };
}

/**
 * Full Async Zero-Cost OSM Planet + Nominatim Polygon + Offline GeoNames resolver.
 * Merges authoritative curated landmark seeds with full municipal QLever OSM + GeoNames coverage.
 */
async function resolveZonesAsync(location, countryCode = 'IN', { zoneMode = 'smart', lockCountry = false, locationMeta = null, includeOutskirts = false, instantCityFast = false } = {}) {
  const cleanInputLoc = normalizeLocSafe(location, countryCode) || location;
  const metaCc = locationMeta?.country && isCountryEnabled(locationMeta.country)
    ? String(locationMeta.country).toUpperCase()
    : '';
  let normCountry = assertCountryEnabled(metaCc || countryCode || 'IN');
  const hasExplicitSuffix = /,\s*[A-Za-z]{2,}\s*$/.test(String(cleanInputLoc || ''));
  const sameCountryKey = resolveCityKey(cleanInputLoc, normCountry);
  const globalKey = sameCountryKey || (!lockCountry && !hasExplicitSuffix ? resolveCityKey(cleanInputLoc) : null);
  const matchedPack = globalKey ? KNOWN_CITIES[globalKey] : null;
  if (!sameCountryKey && matchedPack?.country && isCountryEnabled(matchedPack.country) && !lockCountry && !hasExplicitSuffix && !metaCc) {
    normCountry = matchedPack.country;
  }

  const metaLat = Number(locationMeta?.lat);
  const metaLng = Number(locationMeta?.lng);
  const stateQualLoc = (locationMeta?.state && !String(cleanInputLoc || '').includes(','))
    ? `${cleanInputLoc}, ${locationMeta.state}`
    : (String(location || '').includes(',') ? location : cleanInputLoc);
  const gazMatch = findPlaceCoords5(stateQualLoc, normCountry) || findPlaceCoords5(cleanInputLoc, normCountry);
  if (!metaCc && (!matchedPack || matchedPack.isGeoNames) && gazMatch?.country && isCountryEnabled(gazMatch.country) && hasExplicitSuffix) {
    normCountry = gazMatch.country;
  }
  const pinCenter = (Number.isFinite(metaLat) && Number.isFinite(metaLng))
    ? { lat: metaLat, lng: metaLng }
    : (gazMatch ? { lat: gazMatch.lat, lng: gazMatch.lng } : (matchedPack?.center || null));
  const resolvedState = String(locationMeta?.state || gazMatch?.state || matchedPack?.state || '').trim();
  const resolvedDistrict = String(locationMeta?.district || matchedPack?.district || gazMatch?.district || '').trim();

  // Never let a generic GeoNames centroid mask explicit pinCenter or qualified State names
  const curatedCity = matchedPack && (!matchedPack.isGeoNames || !pinCenter) ? matchedPack : null;
  const queryCity = curatedCity?.city || String(cleanInputLoc || '').trim();
  const centroid = COUNTRY_CENTROIDS[normCountry] || COUNTRY_CENTROIDS.IN;

  const resolved = await resolveDynamicCity(queryCity, normCountry, {
    zoneMode,
    curatedCity,
    pinCenter,
    state: resolvedState,
    fallbackCentroid: pinCenter || centroid,
    includeOutskirts: Boolean(includeOutskirts),
    instantCityFast: Boolean(instantCityFast)
  });

  const finalZones = prioritizeTargetWard(resolved.zones, cleanInputLoc).map((z) => {
    if (normCountry !== 'AE' || (z.stateName && z.city && !/^AE$/i.test(z.stateName))) return z;
    const zLat = Number(z.lat);
    const zLng = Number(z.lng);
    let em = z.stateName || z.city || '';
    if ((!em || /^AE$/i.test(em)) && Number.isFinite(zLat) && Number.isFinite(zLng)) {
      if (zLat >= 24.88 && zLat <= 25.38 && zLng >= 54.9 && zLng <= 55.55) em = 'Dubai';
      else if (zLat >= 25.3 && zLat <= 25.44 && zLng >= 55.34 && zLng <= 55.9) em = 'Sharjah';
      else if (zLat >= 25.38 && zLat <= 25.46 && zLng >= 55.42 && zLng <= 55.65) em = 'Ajman';
      else if (zLat >= 25.6 && zLng >= 55.8) em = 'Ras Al Khaimah';
      else if (zLng >= 56.2) em = 'Fujairah';
      else if (zLat >= 25.48 && zLat <= 25.65 && zLng >= 55.5 && zLng <= 55.85) em = 'Umm Al Quwain';
      else em = 'Abu Dhabi';
    }
    return em ? { ...z, city: z.city && !/^AE$/i.test(z.city) ? z.city : em, stateName: em } : z;
  });

  const cleanCityOut = /^(?:IN|US|GB|UK|AU|AE|UAE)$/i.test(String(resolved.city || queryCity || '').trim())
    ? ''
    : (resolved.city || curatedCity?.city || queryCity);
  const cleanStateOut = /^(?:IN|US|GB|UK|AU|AE|UAE)$/i.test(String(resolved.state || resolvedState || '').trim())
    ? ''
    : (resolved.state || resolvedState);

  return {
    ...resolved,
    city: cleanCityOut,
    district: resolved.district || resolvedDistrict,
    state: cleanStateOut,
    country: resolved.country || normCountry,
    corridors: resolved.corridors || [],
    hierarchyLabels: resolved.hierarchyLabels || null,
    rejectTerms: curatedCity?.rejectTerms || [],
    cached: Boolean(resolved.resolutionMeta?.cached),
    progressiveHydrating: Boolean(resolved.progressiveHydrating),
    zones: finalZones
  };
}

const COUNTRY_BOUNDS = {
  IN: { minLat: 6.5, maxLat: 35.8, minLng: 68.0, maxLng: 97.5 },
  US: { minLat: 18.9, maxLat: 71.5, minLng: -179.0, maxLng: -66.8 },
  GB: { minLat: 49.8, maxLat: 60.9, minLng: -8.7, maxLng: 1.8 },
  AU: { minLat: -43.7, maxLat: -10.5, minLng: 112.8, maxLng: 153.7 },
  AE: { minLat: 22.6, maxLat: 26.2, minLng: 51.5, maxLng: 56.5 },
  CA: { minLat: 41.6, maxLat: 83.2, minLng: -141.0, maxLng: -52.6 },
  DE: { minLat: 47.2, maxLat: 55.1, minLng: 5.8, maxLng: 15.1 },
  FR: { minLat: 41.3, maxLat: 51.1, minLng: -5.2, maxLng: 9.6 },
  IE: { minLat: 51.4, maxLat: 55.4, minLng: -10.7, maxLng: -5.9 },
  NZ: { minLat: -47.4, maxLat: -34.3, minLng: 166.4, maxLng: 178.6 },
  SG: { minLat: 1.15, maxLat: 1.48, minLng: 103.6, maxLng: 104.1 }
};

const STATE_BOUNDS = {
  TX: { minLat: 25.83, maxLat: 36.50, minLng: -106.65, maxLng: -93.50 },
  CA: { minLat: 32.53, maxLat: 42.01, minLng: -124.48, maxLng: -114.13 },
  FL: { minLat: 24.52, maxLat: 31.00, minLng: -87.64, maxLng: -80.03 },
  NY: { minLat: 40.49, maxLat: 45.02, minLng: -79.77, maxLng: -71.85 },
  IL: { minLat: 36.97, maxLat: 42.51, minLng: -91.52, maxLng: -87.01 }
};

// Big-city names that must never appear in another city's text-only lead.
const OTHER_CITY_RE = /\b(?:bengaluru|bangalore|mysuru|mysore|mangaluru|mangalore|hubballi|hubli|belagavi|belgaum|kalaburagi|gulbarga|mumbai|thane|navi\s*mumbai|pune|nagpur|nashik|aurangabad|delhi|new\s*delhi|noida|gurugram|gurgaon|ghaziabad|faridabad|chennai|coimbatore|madurai|kolkata|howrah|siliguri|hyderabad|secunderabad|warangal|visakhapatnam|vijayawada|guntur|tirupati|nellore|kurnool|ahmedabad|surat|vadodara|rajkot|jaipur|jodhpur|udaipur|kota|lucknow|kanpur|varanasi|allahabad|prayagraj|meerut|mathura|firozabad|bareilly|aligarh|moradabad|indore|bhopal|jabalpur|gwalior|patna|ranchi|cuttack|bhubaneswar|raipur|guwahati|chandigarh|ludhiana|amritsar|kochi|cochin|thiruvananthapuram|trivandrum|kozhikode|calicut)\b/i;

function isWithinCityBounds(lead, targetLocation, resolvedGeo = null, opts = {}) {
  const targetCc = String(resolvedGeo?.country || lead?.country || '').toUpperCase();
  const isMaster = Boolean(opts.isMaster || opts.scope === 'district' || opts.scope === 'state' || resolvedGeo?.scope === 'district' || resolvedGeo?.scope === 'state');
  const key = resolveCityKey(targetLocation, targetCc);
  const keyPack = key ? KNOWN_CITIES[key] : null;
  const conf = (keyPack && (!keyPack.isGeoNames || !resolvedGeo)) ? keyPack : (resolvedGeo || keyPack);

  const addr = String(lead.address || '').toLowerCase();
  const cityField = String(lead.city || '').toLowerCase();
  const targetLocLow = String(targetLocation || '').trim().toLowerCase();
  const targetStatePart = targetLocLow.includes(',') ? targetLocLow.split(',').slice(1).join(' ').trim() : '';
  const expectedUsState = US_STATE_NAMES[targetLocLow] || US_STATE_NAMES[targetStatePart] || (conf?.state && US_STATE_NAMES[String(conf.state).toLowerCase()]) || '';

  const lat = Number(lead.latitude || lead.lat);
  const lng = Number(lead.longitude || lead.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);

  // Fail-closed Country coordinate check
  if (hasCoords && COUNTRY_BOUNDS[targetCc]) {
    const cb = COUNTRY_BOUNDS[targetCc];
    if (lat < cb.minLat || lat > cb.maxLat || lng < cb.minLng || lng > cb.maxLng) {
      return false;
    }
  }

  // Fail-closed State coordinate + address state check (prevents OK/LA/NM/MX bleed into Texas sweeps)
  if (targetCc === 'US' && expectedUsState) {
    if (hasCoords && STATE_BOUNDS[expectedUsState]) {
      const sb = STATE_BOUNDS[expectedUsState];
      if (lat < sb.minLat || lat > sb.maxLat || lng < sb.minLng || lng > sb.maxLng) return false;
    }
    if (lead.address) {
      const parsed = parseAddress(lead.address, 'US', lead.city || '');
      if (parsed.state && parsed.state !== expectedUsState) return false;
      if (/\b(?:mexico|tamaulipas|chihuahua|coahuila|nuevo leon)\b/i.test(addr)) return false;
    }
  }

  // Cross-state / Cross-border isolation for AU, IN, GB, AE
  if (targetCc === 'AU' && conf?.state && lead.address) {
    const parsedAu = parseAddress(lead.address, 'AU', lead.city || '');
    const confStateCode = AU_STATE_NAMES[String(conf.state).toLowerCase()] || String(conf.state).toUpperCase();
    const parsedStateCode = AU_STATE_NAMES[String(parsedAu.state).toLowerCase()] || String(parsedAu.state).toUpperCase();
    if (parsedStateCode && confStateCode && parsedStateCode !== confStateCode) return false;
  }
  const expectedInState = String(conf?.state || keyPack?.state || '').trim();
  if (targetCc === 'IN' && lead.address) {
    const parsedIn = parseAddress(lead.address, 'IN', lead.city || '');
    const targetLow = String(conf?.city || targetLocation || '').toLowerCase();
    const isDelhiSearch = /\b(?:new\s+)?delhi\b/i.test(targetLow);
    if (expectedInState && parsedIn.state) {
      const pStateLow = parsedIn.state.toLowerCase();
      const eStateLow = expectedInState.toLowerCase();
      const allowedNcrNeighbour = isDelhiSearch && (pStateLow === 'haryana' || pStateLow === 'uttar pradesh');
      if (pStateLow !== eStateLow && !allowedNcrNeighbour) return false;
    }
  }
  if (targetCc === 'GB' && lead.address) {
    if (/\b(?:republic\s+of\s+ireland|dublin|galway|cork|limerick)\b/i.test(addr)) return false;
  }
  if (targetCc === 'AE' && lead.address) {
    if (/\b(?:saudi\s*arabia|riyadh|jeddah|dammam|qatar|doha|bahrain|manama|oman|muscat|kuwait)\b/i.test(addr)) return false;
  }

  if (!conf) return true;
  const rawTargetLow = String(targetLocation || '').toLowerCase().trim();
  const primaryTarget = rawTargetLow.split(',')[0].trim();
  const targetCityLower = String(conf.city || conf.cityName || rawTargetLow).toLowerCase();
  const { resolveCityAliases } = require('./geo/geoCanonical');
  const cityAliases = resolveCityAliases(targetCityLower);
  const hayCombined = `${addr} ${cityField}`.toLowerCase();
  const hayClean = hayCombined.replace(/[^a-z0-9]/g, '');
  const hasAliasMatch = cityAliases.some((al) => al && (hayCombined.includes(al) || hayClean.includes(al)));
  const hasVariantMatch = (targetCityLower === 'chilakaluripet' && /chilakal?ur[iu]peta?/i.test(hayCombined)) || hasAliasMatch;
  const hasPrimaryLocality = Boolean(primaryTarget && primaryTarget !== targetCityLower && (addr.includes(primaryTarget) || cityField.includes(primaryTarget)));
  const hasTargetCity = (targetCityLower && (addr.includes(targetCityLower) || cityField.includes(targetCityLower))) ||
    (rawTargetLow && (addr.includes(rawTargetLow) || cityField.includes(rawTargetLow))) ||
    hasVariantMatch ||
    hasPrimaryLocality;

  // No coordinates: the text is the only evidence. If it names a different big
  // city, drop the lead. This closes the cross-city leak where a lead with no
  // lat/lng (JustDial, Practo, social) passed every check and showed up in the
  // wrong city's results.
  if (!hasCoords) {
    const hay = `${addr} ${cityField}`.trim();
    if (hay && !hasTargetCity && OTHER_CITY_RE.test(hay)) return false;
  }

  if (!hasTargetCity && Array.isArray(conf.rejectTerms)) {
    const isExplicitSubTarget = rawTargetLow && conf.rejectTerms.some((t) => rawTargetLow.includes(t));
    if (!isExplicitSubTarget) {
      for (const term of conf.rejectTerms) {
        if (addr.includes(term)) {
          if (hasCoords && conf.center) {
            const cLat = Number(conf.center.lat);
            const cLng = Number(conf.center.lng);
            const maxRejectKm = (isMaster || hasPrimaryLocality) ? 45 : 10;
            if (Number.isFinite(cLat) && Number.isFinite(cLng) && haversineKm(lat, lng, cLat, cLng) <= maxRejectKm) {
              continue;
            }
          }
          return false;
        }
      }
    }
  }

  if (hasCoords && conf.bounds && !hasPrimaryLocality) {
    const { minLat, maxLat, minLng, maxLng } = conf.bounds;
    const pad = isMaster ? 0.18 : 0.045;
    if (lat < minLat - pad || lat > maxLat + pad || lng < minLng - pad || lng > maxLng + pad) {
      return false;
    }
  } else if (hasCoords && conf.center && !STATE_BOUNDS[expectedUsState]) {
    const cLat = Number(conf.center.lat);
    const cLng = Number(conf.center.lng);
    if (Number.isFinite(cLat) && Number.isFinite(cLng) && (cLat !== 0 || cLng !== 0)) {
      const radialCapKm = (isMaster || hasPrimaryLocality) ? 75 : 14;
      if (haversineKm(lat, lng, cLat, cLng) > radialCapKm) return false;
    }
  }
  return true;
}

/**
 * Resolve a real curated municipal pack (hand-authored zone clusters) for a
 * city. Returns null for GeoNames-synthesised single-zone stubs so callers can
 * prefer genuine neighbourhood coverage over synthetic centroids.
 */
function findCuratedCityPack(cityName, countryCode = '') {
  try {
    const key = resolveCityKey(cityName, countryCode) || resolveCityKey(cityName);
    const pack = key ? KNOWN_CITIES[key] : null;
    if (pack && !pack.isGeoNames && Array.isArray(pack.zones) && pack.zones.length > 0) return pack;
    return findCuratedPack(cityName, countryCode);
  } catch (_) {
    return null;
  }
}

module.exports = {
  ACTIVE_MARKETS,
  KNOWN_CITIES,
  COUNTRY_CENTROIDS,
  resolveCityKey,
  resolveZones,
  resolveZonesAsync,
  findCuratedCityPack,
  isWithinCityBounds
};
