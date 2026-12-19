'use strict';

/**
 * server/src/geo/coveragePlanner.js
 * Builds clean, deduplicated, zero-overlap and full-place zone plans:
 *  - Filters strictly inside OSM Polygon / Bounding Box
 *  - Fixes Voronoi bug: never excludes suburbs/boroughs inside the target polygon
 *  - Strips diacritics so 'Bhavānipuram' and 'Bhavanipuram' merge cleanly
 *  - Computes BOTH:
 *      * allZones  ('all' mode: every clean OSM/curated neighborhood, e.g. Guntur 65, Vijayawada 87, Mumbai 816, Hyderabad 980)
 *      * smartZones ('smart' mode: all places if <= 120, or 0.8km de-clustered coverage for giant metros)
 *  - Fills any unmapped outer polygon gaps via geometric sector coordinates (no Photon calls).
 */

const { haversineKm, isPointInGeoJson, minDistanceToGeoJsonKm } = require('./osmPolygon');
const { stripDiacritics, cleanPlaceLabel, STRICT_NOISE_RE, isNoiseZoneLabel } = require('./externalHarvesters');
const {
  isExcludedRuralPlace,
  isSyntheticBanlistedLabel
} = require('./countryPolicyRegistry');

function cleanSectorBaseName(rawName = '') {
  const first = String(rawName || '').split(',')[0].trim();
  const asciiOnly = stripDiacritics(first).replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim();
  return asciiOnly && /[a-zA-Z]{2,}/.test(asciiOnly) ? asciiOnly : 'City';
}

function sectorDirectionLabel(cityName, lat, lng, center) {
  const ns = lat > center.lat + 0.015 ? 'North' : lat < center.lat - 0.015 ? 'South' : '';
  const ew = lng > center.lng + 0.015 ? 'East' : lng < center.lng - 0.015 ? 'West' : '';
  const dir = [ns, ew].filter(Boolean).join('-') || 'Central';
  return `${cleanSectorBaseName(cityName)} · ${dir} Sector`;
}

function dedupeZones(candidates, cityName, countryCode = 'IN', includeOutskirts = false) {
  const byKey = new Map();
  const cleanCity = stripDiacritics(cityName).toLowerCase();

  for (const c of candidates) {
    if (!c || !c.name || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
    let clean = cleanPlaceLabel(c.name, countryCode, cityName);
    // "Downtown Dubai (Dubai)" and "Downtown Dubai" are one place.
    if (cleanCity) {
      const suffix = new RegExp(`\\s*\\(${cleanCity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)$`, 'i');
      clean = clean.replace(suffix, '').trim() || clean;
    }
    const lowClean = clean.toLowerCase();
    // Fold cross-spelling locality variants (Sydney CBD, Santacruz/Santa Cruz, Mahalaxmi/Mahalakshmi, etc.)
    const key = lowClean
      .replace(/\bcentral\s+business\s+district\b/g, 'cbd')
      .replace(/\bsanta\s+cruz\b/g, 'santacruz')
      .replace(/\bmahalakshmi\b/g, 'mahalaxmi')
      .replace(/\bmazagaon\b/g, 'mazgaon')
      .replace(/\bgirgaum\b/g, 'girgaon')
      .replace(/\bvesava\b/g, 'versova')
      .replace(/\bambarpet\b/g, 'amberpet')
      .replace(/\bamirpet\b/g, 'ameerpet')
      .replace(/\bkotapeta?\b/g, 'kothapet')
      .replace(/\bkothapeta\b/g, 'kothapet')
      .replace(/\bganganammapeta?\b/g, 'ganganammapet')
      .replace(/\barundalpet\b/g, 'arundelpet')
      .replace(/\bbowanpalli\b/g, 'bowenpally')
      .replace(/\bpeta\b/g, 'pet')
      .replace(/[^a-z0-9]/g, '');
    if (!key || lowClean === cleanCity) continue;
    if (cleanCity && (lowClean === `${cleanCity} district` || lowClean === `${cleanCity} city`)) continue;
    if (isNoiseZoneLabel(clean, c.source || '') || (STRICT_NOISE_RE && STRICT_NOISE_RE.test(clean))) continue;
    if (c.source !== 'polygon_grid' && isSyntheticBanlistedLabel(clean, countryCode, cityName)) continue;
    if (isExcludedRuralPlace(clean, countryCode, cityName, includeOutskirts)) continue;

    const prev = byKey.get(key);
    if (!prev || (c.weight || 0) > (prev.weight || 0)) {
      byKey.set(key, {
        name: clean,
        lat: Number(Number(c.lat).toFixed(5)),
        lng: Number(Number(c.lng).toFixed(5)),
        radiusKm: Number((c.radiusKm || 2.0).toFixed(2)),
        placeTag: c.placeTag || 'neighbourhood',
        source: c.source || 'osm',
        weight: c.weight || 80,
        ...(c.corridor ? { corridor: c.corridor } : {}),
        ...(c.hubTier ? { hubTier: c.hubTier } : {}),
        ...(Array.isArray(c.pincodes) && c.pincodes.length ? { pincodes: c.pincodes } : {})
      });
    }
  }

  return Array.from(byKey.values());
}

function addOuterGapSectors(zones, { cityName, sectorBaseName = '', center, bounds, geojson, radiusKm = 2.0, minZones = 20, coreRadiusKm = 4.5 }) {
  const list = [...zones];
  const labelBase = cleanSectorBaseName(sectorBaseName || cityName);
  const used = new Set(list.map((z) => z.name.toLowerCase()));

  let gridCounter = 0;
  const pushSector = (lat, lng, rKm, weight = 58) => {
    const baseLabel = sectorDirectionLabel(labelBase, lat, lng, center);
    let label = baseLabel;
    let idx = 2;
    while (used.has(label.toLowerCase())) label = `${baseLabel} ${idx++}`;
    used.add(label.toLowerCase());
    gridCounter += 1;
    list.push({
      name: label,
      displayName: `${labelBase} Urban Zone`,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      radiusKm: Number(rKm.toFixed(2)),
      placeTag: 'sector',
      source: 'polygon_grid',
      isInternalGrid: true,
      internalTileId: `tile_g_${gridCounter}`,
      tileDepth: 0,
      weight
    });
  };

  const sweepGrid = ({ box, stepKm, nearestKm, rKm, maxAdd, maxDistFromCenterKm = Infinity, weight = 58 }) => {
    const latStep = stepKm / 111.0;
    const lngStep = stepKm / (111.0 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)));
    let added = 0;
    for (let lat = box.minLat + latStep * 0.35; lat <= box.maxLat - latStep * 0.25; lat += latStep) {
      for (let lng = box.minLng + lngStep * 0.35; lng <= box.maxLng - lngStep * 0.25; lng += lngStep) {
        if (added >= maxAdd) return;
        if (maxDistFromCenterKm < Infinity && haversineKm(lat, lng, center.lat, center.lng) > maxDistFromCenterKm) continue;
        if (geojson && !isPointInGeoJson(lat, lng, geojson)) continue;
        const nearest = list.reduce((m, z) => Math.min(m, haversineKm(lat, lng, z.lat, z.lng)), Infinity);
        if (nearest >= nearestKm) {
          pushSector(lat, lng, rKm, weight);
          added += 1;
        }
      }
    }
  };

  // Pass 1 (Universal Urban Core Coverage): distance-driven 1.35 km lattice around city core.
  // Dense metros with <1.25 km real suburbs add 0; Tier-2/3 cities get zero-blind-spot urban coverage.
  const coreDegLat = coreRadiusKm / 111.0;
  const coreDegLng = coreRadiusKm / (111.0 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)));
  const coreBox = {
    minLat: Math.max(bounds.minLat, center.lat - coreDegLat),
    maxLat: Math.min(bounds.maxLat, center.lat + coreDegLat),
    minLng: Math.max(bounds.minLng, center.lng - coreDegLng),
    maxLng: Math.min(bounds.maxLng, center.lng + coreDegLng)
  };
  sweepGrid({
    box: coreBox,
    stepKm: 1.35,
    nearestKm: 1.25,
    rKm: 1.2,
    maxAdd: 28,
    maxDistFromCenterKm: coreRadiusKm + 0.3,
    weight: 76
  });

  // Pass 2: Outer municipal bounds gap-fill (always fills >2.3 km voids regardless of count)
  sweepGrid({
    box: bounds,
    stepKm: Math.max(2.3, radiusKm * 1.3),
    nearestKm: 2.15,
    rKm: radiusKm,
    maxAdd: 26,
    weight: 52
  });

  // Pass 3 (Yield floor): ensure even compact towns reach at least minZones (20).
  if (list.length < minZones) {
    const need = minZones - list.length;
    sweepGrid({
      box: bounds,
      stepKm: 1.15,
      nearestKm: 0.75,
      rKm: 1.1,
      maxAdd: Math.max(20, need + 6),
      weight: 50
    });
  }

  return list;
}

/**
 * Last-resort coverage: real places are empty or too few (4-9 zones). Add a
 * ring of named sectors around the city centre so the sweep can always start.
 * Only used when the real list is below the floor, so real names always win.
 */
function addRingSectors(zones, { cityName, center, minZones = 20 }) {
  const list = [...zones];
  if (list.length >= minZones || !center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return list;
  const used = new Set(list.map((z) => String(z.name || '').toLowerCase()));
  const safeCity = cleanSectorBaseName(cityName);
  for (const km of [1.6, 3.0, 4.5]) {
    for (let i = 0; i < 8 && list.length < minZones; i += 1) {
      const ang = (i * 2 * Math.PI) / 8;
      const lat = center.lat + (km / 111) * Math.cos(ang);
      const lng = center.lng + (km / (111 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)))) * Math.sin(ang);
      const base = `${safeCity} · ${km} km Sector ${i + 1}`;
      let label = base;
      let n = 2;
      while (used.has(label.toLowerCase())) label = `${base} ${n++}`;
      used.add(label.toLowerCase());
      list.push({
        name: label,
        displayName: `${safeCity} Urban Zone`,
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        radiusKm: 1.2,
        placeTag: 'sector',
        source: 'polygon_grid',
        isInternalGrid: true,
        internalTileId: `tile_r_${list.length + 1}`,
        tileDepth: 0
      });
    }
    if (list.length >= minZones) break;
  }
  return list;
}

const MUNICIPAL_TAGS = new Set(['suburb', 'borough', 'ward', 'quarter']);

function dedupeByRadius(zones, minDistKm, center, maxKeep = 220) {
  const rankOrder = [...zones].sort((a, b) => {
    const wDiff = (b.weight || 80) - (a.weight || 80);
    if (wDiff !== 0) return wDiff;
    return haversineKm(a.lat, a.lng, center.lat, center.lng) - haversineKm(b.lat, b.lng, center.lat, center.lng);
  });

  const kept = [];
  for (const cand of rankOrder) {
    if (kept.length >= maxKeep) break;
    if (kept.every((k) => haversineKm(cand.lat, cand.lng, k.lat, k.lng) >= minDistKm)) {
      kept.push({ ...cand, radiusKm: Number((cand.radiusKm || 2.0).toFixed(2)) });
    }
  }
  return kept.sort((a, b) => {
    const aMajor = a.source !== 'polygon_grid' && (a.source === 'curated' || MUNICIPAL_TAGS.has(a.placeTag) || (a.weight || 0) >= 82) ? 1 : 0;
    const bMajor = b.source !== 'polygon_grid' && (b.source === 'curated' || MUNICIPAL_TAGS.has(b.placeTag) || (b.weight || 0) >= 82) ? 1 : 0;
    const dA = haversineKm(a.lat, a.lng, center.lat, center.lng);
    const dB = haversineKm(b.lat, b.lng, center.lat, center.lng);
    // Prioritize genuine commercial wards/suburbs inside the urban core first ahead of sectors
    if (dA <= 8 && dB <= 8 && aMajor !== bMajor) return bMajor - aMajor;
    return dA - dB;
  });
}

function selectSmartCoverage(allZones, center) {
  const majorMunicipal = allZones.filter((z) => z.source === 'curated' || MUNICIPAL_TAGS.has(z.placeTag));

  // Major metros (e.g. Hyderabad ~135 suburbs, Mumbai, Bengaluru, London): keep ALL genuine
  // municipal suburbs/wards/quarters (deduping sub-450m overlaps) without 900+ residential lanes.
  if (majorMunicipal.length >= 25) {
    const kept = dedupeByRadius(majorMunicipal, 0.45, center, 320);
    for (const z of allZones) {
      if (kept.length >= 350) break;
      if (z.source === 'curated' || MUNICIPAL_TAGS.has(z.placeTag)) continue;
      if (kept.every((k) => haversineKm(z.lat, z.lng, k.lat, k.lng) >= 1.2)) {
        kept.push({ ...z, radiusKm: Number((z.radiusKm || 2.0).toFixed(2)) });
      }
    }
    return kept.sort(
      (a, b) => haversineKm(a.lat, a.lng, center.lat, center.lng) - haversineKm(b.lat, b.lng, center.lat, center.lng)
    );
  }

  // Smaller cities & towns where OSM relies on neighbourhood/locality pins
  if (allZones.length <= 120) {
    return dedupeByRadius(allZones, 0.35, center, 120);
  }
  return dedupeByRadius(allZones, 0.65, center, 220);
}

function isSyntheticGridZone(z) {
  if (!z) return false;
  if (z.source === 'polygon_grid' || z.isInternalGrid === true) return true;
  const n = String(z.name || '');
  const d = String(z.displayName || '');
  return /·\s*(?:north|south|east|west|central).*sector/i.test(n)
    || /\b(?:Grid\s+Sector|Commercial\s+Zone|Urban\s+Zone|\d+\s*km\s+Sector)\b/i.test(n)
    || /\((?:Sector|HQ)\)$/i.test(n)
    || /\b(?:Commercial\s+Zone|Urban\s+Zone)\b/i.test(d);
}

function dedupeByNormalizedName(zones = []) {
  const seen = new Set();
  const out = [];
  for (const z of zones) {
    if (!z || !z.name) continue;
    const key = String(z.name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(z);
  }
  return out;
}

const MEGA_METRO_RE = /\b(?:mumbai|delhi|new\s*delhi|bengaluru|bangalore|hyderabad|chennai|kolkata|pune|new\s*york|los\s*angeles|chicago|houston|london|sydney|melbourne|dubai)\b/i;

function resolveCityTierLimits({ cityName = '', countryCode = 'IN', population = 0, realCount = 0, spanKm = 14, includeOutskirts = false } = {}) {
  const pop = Number(population || 0);
  const isNamedMega = MEGA_METRO_RE.test(String(cityName || ''));
  if (includeOutskirts) {
    if (pop >= 1200000 || realCount >= 75 || spanKm >= 26) {
      return { tier: 'metro', maxUrbanRadiusKm: 32, minSpacingKm: 0.40, maxSmart: 180, maxAll: 320 };
    }
    if ((pop >= 250000 && pop < 1200000) || (realCount >= 22 && realCount < 75)) {
      return { tier: 'city', maxUrbanRadiusKm: 13.5, minSpacingKm: 0.35, maxSmart: 60, maxAll: 110 };
    }
    return { tier: 'town', maxUrbanRadiusKm: 6.5, minSpacingKm: 0.25, maxSmart: 22, maxAll: 32 };
  }
  // Client urban envelope: compact Tier-2/3 cities keep strict municipal bounds,
  // while Tier-2 cities (11.5km) and Mega/Twin metros (up to 28-32km) capture every contiguous corridor.
  if (isNamedMega || pop >= 3000000 || realCount >= 140) {
    return { tier: 'metro', maxUrbanRadiusKm: 26.5, minSpacingKm: 0.35, maxSmart: 220, maxAll: 460 };
  }
  if (pop >= 1200000 || realCount >= 75) {
    return { tier: 'metro', maxUrbanRadiusKm: 13.5, minSpacingKm: 0.35, maxSmart: 160, maxAll: 300 };
  }
  if ((pop >= 250000 && pop < 1200000) || (realCount >= 22 && realCount < 75)) {
    return { tier: 'city', maxUrbanRadiusKm: 9.5, minSpacingKm: 0.30, maxSmart: 75, maxAll: 135 };
  }
  // Compact Tier-3 town (e.g. Tenali 5km tight municipal core; spread oasis/intl towns like Al Ain 7.5km).
  return { tier: 'town', maxUrbanRadiusKm: String(countryCode || 'IN').toUpperCase() === 'IN' ? 5.0 : 7.5, minSpacingKm: 0.25, maxSmart: 26, maxAll: 44 };
}

function tightenClientBounds(center, zones = [], maxRadiusKm = 10.0) {
  if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return null;
  const rKm = Math.max(4.5, Math.min(28.0, Number(maxRadiusKm) || 10.0));
  const cosLat = Math.max(0.25, Math.cos((center.lat * Math.PI) / 180));
  let minLat = center.lat;
  let maxLat = center.lat;
  let minLng = center.lng;
  let maxLng = center.lng;
  for (const z of zones) {
    if (!z || !Number.isFinite(Number(z.lat)) || !Number.isFinite(Number(z.lng))) continue;
    const zLat = Number(z.lat);
    const zLng = Number(z.lng);
    if (haversineKm(zLat, zLng, center.lat, center.lng) > rKm + 0.5) continue;
    minLat = Math.min(minLat, zLat);
    maxLat = Math.max(maxLat, zLat);
    minLng = Math.min(minLng, zLng);
    maxLng = Math.max(maxLng, zLng);
  }
  const padLat = Math.min(0.025, (rKm * 0.25) / 111.0);
  const padLng = padLat / cosLat;
  const maxDLat = rKm / 111.0;
  const maxDLng = maxDLat / cosLat;
  return {
    minLat: Math.max(center.lat - maxDLat, minLat - padLat),
    maxLat: Math.min(center.lat + maxDLat, maxLat + padLat),
    minLng: Math.max(center.lng - maxDLng, minLng - padLng),
    maxLng: Math.min(center.lng + maxDLng, maxLng + padLng)
  };
}

function isZoneInsideCityOrCollar(zLat, zLng, cLat, cLng, { geojson = null, bounds = null, collarKm = 10.0, maxUrbanRadiusKm = 11.5, isWideMetro = false } = {}) {
  if (geojson) {
    if (isPointInGeoJson(zLat, zLng, geojson)) return true;
    const edgeKm = minDistanceToGeoJsonKm(zLat, zLng, geojson);
    return edgeKm <= collarKm;
  }
  if (isWideMetro && bounds && zLat >= bounds.minLat - 0.04 && zLat <= bounds.maxLat + 0.04 && zLng >= bounds.minLng - 0.04 && zLng <= bounds.maxLng + 0.04) {
    // Allow full municipal corridor (e.g. Mumbai Colaba->Dahisar 38km) within city bounds + collar, capped at 26km from center
    return haversineKm(zLat, zLng, cLat, cLng) <= Math.max(maxUrbanRadiusKm, 26.0);
  }
  return haversineKm(zLat, zLng, cLat, cLng) <= maxUrbanRadiusKm;
}

function filterZonesToClientUrbanRadius(zones = [], center = null, { cityName = '', countryCode = 'IN', population = 0, includeOutskirts = false, bounds = null, geojson = null } = {}) {
  if (!Array.isArray(zones)) return { zones: [], limits: resolveCityTierLimits({ population, includeOutskirts }), bounds };
  const cleanReal = zones.filter((z) => z && z.name && !isSyntheticGridZone(z) && !isNoiseZoneLabel(z.name, z.source || ''));
  if (includeOutskirts || !center || !Number.isFinite(Number(center.lat)) || !Number.isFinite(Number(center.lng))) {
    const limits = resolveCityTierLimits({ population, realCount: cleanReal.length, includeOutskirts: true });
    const bounded = center && Number.isFinite(Number(center.lat))
      ? cleanReal.filter((z) => !Number.isFinite(Number(z.lat)) || haversineKm(Number(z.lat), Number(z.lng), Number(center.lat), Number(center.lng)) <= 120)
      : cleanReal;
    return { zones: bounded, limits, bounds };
  }
  const cLat = Number(center.lat);
  const cLng = Number(center.lng);
  const core10Count = cleanReal.filter((z) => Number.isFinite(Number(z.lat)) && haversineKm(Number(z.lat), Number(z.lng), cLat, cLng) <= 10.5).length;
  const spanKm = bounds ? Math.max(Math.abs(bounds.maxLat - bounds.minLat) * 111, Math.abs(bounds.maxLng - bounds.minLng) * 95) : 14;
  const limits = resolveCityTierLimits({ cityName, countryCode, population, realCount: core10Count || cleanReal.length, spanKm, includeOutskirts: false });
  const isWideMetro = Boolean(limits.tier === 'metro' && MEGA_METRO_RE.test(String(cityName || '')));
  const collarKm = 5.0;
  const within = cleanReal.filter((z) => {
    const zLat = Number(z.lat);
    const zLng = Number(z.lng);
    if (!Number.isFinite(zLat) || !Number.isFinite(zLng)) return false;
    const d = haversineKm(zLat, zLng, cLat, cLng);
    if (!isZoneInsideCityOrCollar(zLat, zLng, cLat, cLng, { geojson, bounds, collarKm, maxUrbanRadiusKm: limits.maxUrbanRadiusKm, isWideMetro })) {
      return false;
    }
    if ((limits.tier === 'town' || limits.tier === 'city') && (z.placeTag === 'village' || z.placeTag === 'hamlet') && d > (limits.tier === 'town' ? 3.5 : 5.0)) return false;
    return true;
  });
  const kept = within.length > 0 ? within : cleanReal.filter((z) => Number.isFinite(Number(z.lat)) && haversineKm(Number(z.lat), Number(z.lng), cLat, cLng) <= 12).slice(0, 12);
  const tightCapKm = (geojson || isWideMetro) ? Math.max(limits.maxUrbanRadiusKm, 26.0) : limits.maxUrbanRadiusKm;
  const tightBounds = tightenClientBounds({ lat: cLat, lng: cLng }, kept, tightCapKm);
  return { zones: kept, limits, bounds: tightBounds || bounds };
}

function buildCityZonePlan({ cityName, sectorBaseName = '', center, bounds, geojson, candidates, otherTowns = [], countryCode = 'IN', includeOutskirts = false, population = 0 }) {
  const realRaw = (Array.isArray(candidates) ? candidates : []).filter((c) => !isSyntheticGridZone(c));
  const spanKm = bounds ? Math.max(Math.abs(bounds.maxLat - bounds.minLat) * 111, Math.abs(bounds.maxLng - bounds.minLng) * 95) : 14;
  const roughCoreCount = realRaw.filter((c) => c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && haversineKm(c.lat, c.lng, center.lat, center.lng) <= 10.5).length;
  const limits = resolveCityTierLimits({ cityName, countryCode, population, realCount: roughCoreCount, spanKm, includeOutskirts });
  const isWideMetro = Boolean(limits.tier === 'metro' && MEGA_METRO_RE.test(String(cityName || '')));
  const collarKm = 5.0;

  const inside = realRaw.filter((c) => {
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return false;
    const dTarget = haversineKm(c.lat, c.lng, center.lat, center.lng);

    if (!includeOutskirts) {
      if (!isZoneInsideCityOrCollar(c.lat, c.lng, center.lat, center.lng, { geojson, bounds, collarKm, maxUrbanRadiusKm: limits.maxUrbanRadiusKm, isWideMetro })) {
        return false;
      }
      if ((limits.tier === 'town' || limits.tier === 'city') && (c.placeTag === 'village' || c.placeTag === 'hamlet') && dTarget > (limits.tier === 'town' ? 3.5 : 5.0)) return false;
    }

    if (c.lat < bounds.minLat - 0.04 || c.lat > bounds.maxLat + 0.04) return false;
    if (c.lng < bounds.minLng - 0.04 || c.lng > bounds.maxLng + 0.04) return false;
    return true;
  });

  const coreRadiusKm = Math.max(2.8, Math.min(limits.maxUrbanRadiusKm * 0.55, spanKm * 0.36));

  let allClean = dedupeByNormalizedName(dedupeZones(inside, cityName, countryCode, includeOutskirts));

  // Core-first priority ordering: curated commercial/hospital hubs run FIRST (#1..#42), then inner municipal suburbs/wards, then outer localities.
  allClean.sort((a, b) => {
    const aCurated = a.source === 'curated' ? 1 : 0;
    const bCurated = b.source === 'curated' ? 1 : 0;
    if (aCurated !== bCurated) return bCurated - aCurated;
    const dA = haversineKm(a.lat, a.lng, center.lat, center.lng);
    const dB = haversineKm(b.lat, b.lng, center.lat, center.lng);
    const aMajor = (MUNICIPAL_TAGS.has(a.placeTag) || Number(a.hubTier) === 1 || (a.weight || 0) >= 88) ? 1 : 0;
    const bMajor = (MUNICIPAL_TAGS.has(b.placeTag) || Number(b.hubTier) === 1 || (b.weight || 0) >= 88) ? 1 : 0;
    const aInCore = dA <= coreRadiusKm ? 1 : 0;
    const bInCore = dB <= coreRadiusKm ? 1 : 0;
    if (aInCore !== bInCore) return bInCore - aInCore;
    if (aInCore && bInCore && aMajor !== bMajor) return bMajor - aMajor;
    return dA - dB;
  });

  // ZERO fake "Commercial Zone" / "Urban Zone" / "Grid Sector" stubs!
  // Only if a remote place has ZERO real OSM/atlas localities worldwide, return 1 clean city center zone.
  if (allClean.length === 0 && center && Number.isFinite(center.lat) && Number.isFinite(center.lng)) {
    const cleanCityLabel = cleanSectorBaseName(sectorBaseName || cityName) || 'City';
    allClean = [{
      name: cleanCityLabel,
      lat: Number(center.lat.toFixed(5)),
      lng: Number(center.lng.toFixed(5)),
      radiusKm: 2.5,
      placeTag: 'town',
      source: 'center_fallback',
      weight: 90
    }];
  }

  const smartList = dedupeByNormalizedName(selectSmartCoverage(allClean, center)).slice(0, limits.maxSmart);
  const deepList = dedupeByNormalizedName(dedupeByRadius(allClean, limits.minSpacingKm, center, limits.maxAll));

  const smartSpaced = assignSpacingRadius(smartList, center).map(({ weight, ...rest }) => rest);
  const deepSpaced = assignSpacingRadius(deepList, center).map(({ weight, ...rest }) => rest);
  const tightCapKm = (geojson || isWideMetro) ? Math.max(limits.maxUrbanRadiusKm, 26.5) : limits.maxUrbanRadiusKm;
  const tightBounds = !includeOutskirts ? tightenClientBounds(center, deepSpaced, tightCapKm) : bounds;
  const effectiveBounds = tightBounds || bounds;
  const smartZones = attachUncoveredSubCells(smartSpaced, { center, bounds: effectiveBounds, geojson, maxUrbanRadiusKm: limits.maxUrbanRadiusKm });
  const allZones = attachUncoveredSubCells(deepSpaced, { center, bounds: effectiveBounds, geojson, maxUrbanRadiusKm: limits.maxUrbanRadiusKm });

  return { allZones, smartZones, bounds: effectiveBounds, maxUrbanRadiusKm: limits.maxUrbanRadiusKm };
}

/**
 * Attaches uncovered urban spatial pockets (>1.9km from any named zone) as internal
 * `subCells` on the nearest real parent zone so gmapBulk sweeps every street/nook
 * without inventing synthetic "Commercial Zone" / "Grid Sector" UI labels.
 */
function attachUncoveredSubCells(zones = [], { center = null, bounds = null, geojson = null, maxUrbanRadiusKm = 12 } = {}) {
  if (!Array.isArray(zones) || zones.length === 0 || !center || !bounds) return zones;
  if (zones.length > 600) return zones;
  const cLat = Number(center.lat);
  const cLng = Number(center.lng);
  if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) return zones;
  const out = zones.map((z) => ({ ...z }));
  const stepKm = 2.3;
  const dLat = stepKm / 111.0;
  const dLng = stepKm / (111.0 * Math.max(0.25, Math.cos((cLat * Math.PI) / 180)));
  const maxCheckDistKm = Math.max(4.5, Math.min(28, Number(maxUrbanRadiusKm) || 12));
  let totalAdded = 0;
  for (let lat = Math.max(bounds.minLat, cLat - maxCheckDistKm / 111.0); lat <= Math.min(bounds.maxLat, cLat + maxCheckDistKm / 111.0); lat += dLat) {
    for (let lng = bounds.minLng; lng <= bounds.maxLng; lng += dLng) {
      if (totalAdded >= 48) return out;
      if (haversineKm(lat, lng, cLat, cLng) > maxCheckDistKm) continue;
      if (geojson && !isPointInGeoJson(lat, lng, geojson)) continue;
      let nearestIdx = -1;
      let nearestKm = Infinity;
      for (let i = 0; i < out.length; i += 1) {
        const zLat = Number(out[i]?.lat);
        const zLng = Number(out[i]?.lng);
        if (!Number.isFinite(zLat) || !Number.isFinite(zLng)) continue;
        const km = haversineKm(lat, lng, zLat, zLng);
        if (km < nearestKm) {
          nearestKm = km;
          nearestIdx = i;
        }
      }
      if (nearestIdx >= 0 && nearestKm > 1.9 && nearestKm <= 5.5) {
        const host = out[nearestIdx];
        const list = Array.isArray(host.subCells) ? host.subCells : (host.subCells = []);
        if (list.length < 3) {
          list.push({ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), radiusKm: 1.5 });
          totalAdded += 1;
        }
      }
    }
  }
  return out;
}

/**
 * Radius follows the gap to the next zone, so two sweeps do not both cover the
 * same shops. Clamped to 1.2-3.5 km: small enough to stay local, wide enough
 * that a zone alone still fills the Maps page.
 */
function assignSpacingRadius(zones, center) {
  if (!Array.isArray(zones) || zones.length < 2) return zones;
  if (zones.length > 1500) {
    return zones.map((z) => ({ ...z, radiusKm: 2.2 }));
  }
  return zones.map((z) => {
    let nearest = Infinity;
    for (const o of zones) {
      if (o === z) continue;
      const d = haversineKm(z.lat, z.lng, o.lat, o.lng);
      if (d < nearest) nearest = d;
    }
    const r = Number.isFinite(nearest) ? nearest / 2 : (Number(z.radiusKm) || 2.2);
    return { ...z, radiusKm: Number(Math.max(1.0, Math.min(3.5, r)).toFixed(2)) };
  });
}

module.exports = {
  buildCityZonePlan,
  dedupeZones,
  resolveCityTierLimits,
  filterZonesToClientUrbanRadius,
  tightenClientBounds,
  isSyntheticGridZone
};
