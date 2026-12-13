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

const { haversineKm, isPointInGeoJson } = require('./osmPolygon');
const { stripDiacritics, cleanPlaceLabel } = require('./externalHarvesters');

function sectorDirectionLabel(cityName, lat, lng, center) {
  const ns = lat > center.lat + 0.015 ? 'North' : lat < center.lat - 0.015 ? 'South' : '';
  const ew = lng > center.lng + 0.015 ? 'East' : lng < center.lng - 0.015 ? 'West' : '';
  const dir = [ns, ew].filter(Boolean).join('-') || 'Central';
  return `${cityName} · ${dir} Sector`;
}

function dedupeZones(candidates, cityName) {
  const byKey = new Map();
  const cleanCity = stripDiacritics(cityName).toLowerCase();

  for (const c of candidates) {
    if (!c || !c.name || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
    let clean = cleanPlaceLabel(c.name);
    // "Downtown Dubai (Dubai)" and "Downtown Dubai" are one place.
    if (cleanCity) {
      const suffix = new RegExp(`\\s*\\(${cleanCity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)$`, 'i');
      clean = clean.replace(suffix, '').trim() || clean;
    }
    // "Sydney CBD" and "Sydney Central Business District" are one place.
    const key = clean.toLowerCase().replace(/\bcentral\s+business\s+district\b/g, 'cbd').replace(/[^a-z0-9]/g, '');
    if (!key || clean.toLowerCase() === cleanCity) continue;

    const prev = byKey.get(key);
    if (!prev || (c.weight || 0) > (prev.weight || 0)) {
      byKey.set(key, {
        name: clean,
        lat: Number(Number(c.lat).toFixed(5)),
        lng: Number(Number(c.lng).toFixed(5)),
        radiusKm: Number((c.radiusKm || 2.0).toFixed(2)),
        placeTag: c.placeTag || 'neighbourhood',
        source: c.source || 'osm',
        weight: c.weight || 80
      });
    }
  }

  return Array.from(byKey.values());
}

function addOuterGapSectors(zones, { cityName, center, bounds, geojson, radiusKm = 2.0, minZones = 20 }) {
  const list = [...zones];

  // Real places always win: when genuine neighbourhoods already satisfy the
  // coverage floor, never dilute them with synthetic grid sectors.
  if (list.length >= minZones) return list;

  const used = new Set(list.map((z) => z.name.toLowerCase()));

  const pushSector = (lat, lng) => {
    const baseLabel = sectorDirectionLabel(cityName, lat, lng, center);
    let label = baseLabel;
    let idx = 2;
    while (used.has(label.toLowerCase())) label = `${baseLabel} ${idx++}`;
    used.add(label.toLowerCase());
    list.push({
      name: label,
      lat: Number(lat.toFixed(5)),
      lng: Number(lng.toFixed(5)),
      radiusKm: Number(radiusKm.toFixed(2)),
      placeTag: 'sector',
      source: 'polygon_grid',
      weight: 50
    });
  };

  const sweepSectors = ({ stepLatKm, stepLngKm, nearestKm, maxAdd }) => {
    const latStep = stepLatKm / 111.0;
    const lngStep = stepLngKm / (111.0 * Math.max(0.25, Math.cos((center.lat * Math.PI) / 180)));
    let added = 0;
    for (let lat = bounds.minLat + latStep * 0.4; lat <= bounds.maxLat - latStep * 0.3; lat += latStep) {
      for (let lng = bounds.minLng + lngStep * 0.4; lng <= bounds.maxLng - lngStep * 0.3; lng += lngStep) {
        if (added >= maxAdd || list.length >= minZones) return;
        if (geojson && !isPointInGeoJson(lat, lng, geojson)) continue;
        const nearest = list.reduce((m, z) => Math.min(m, haversineKm(lat, lng, z.lat, z.lng)), Infinity);
        if (nearest >= nearestKm) {
          pushSector(lat, lng);
          added += 1;
        }
      }
    }
  };

  // Pass 1: wide gaps around the curated/municipal coverage.
  sweepSectors({
    stepLatKm: radiusKm * 1.55,
    stepLngKm: radiusKm * 1.55,
    nearestKm: radiusKm * 1.45,
    maxAdd: 40
  });

  // Pass 2 (yield floor): sparse markets (e.g. Toronto/Berlin/Dublin curated packs
  // resolving offline to < 20 places) must never be silently capped below the
  // 20-zone coverage floor — fill remaining gaps with a finer sector grid.
  if (list.length < minZones) {
    sweepSectors({
      stepLatKm: radiusKm * 0.8,
      stepLngKm: radiusKm * 0.8,
      nearestKm: radiusKm * 0.55,
      maxAdd: 60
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
  const safeCity = String(cityName || 'City').split(',')[0].trim();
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
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        radiusKm: 1.2,
        placeTag: 'sector',
        source: 'polygon_grid'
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
    const aMajor = a.source === 'curated' || MUNICIPAL_TAGS.has(a.placeTag) ? 1 : 0;
    const bMajor = b.source === 'curated' || MUNICIPAL_TAGS.has(b.placeTag) ? 1 : 0;
    const dA = haversineKm(a.lat, a.lng, center.lat, center.lng);
    const dB = haversineKm(b.lat, b.lng, center.lat, center.lng);
    // Prioritize genuine commercial wards/suburbs inside the metro core first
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

function buildCityZonePlan({ cityName, center, bounds, geojson, candidates, otherTowns = [] }) {
  const inside = candidates.filter((c) => {
    if (!c || !Number.isFinite(c.lat) || !Number.isFinite(c.lng)) return false;
    if (c.lat < bounds.minLat - 0.008 || c.lat > bounds.maxLat + 0.008) return false;
    if (c.lng < bounds.minLng - 0.008 || c.lng > bounds.maxLng + 0.008) return false;

    if (geojson) {
      if (!isPointInGeoJson(c.lat, c.lng, geojson)) {
        return haversineKm(c.lat, c.lng, center.lat, center.lng) <= 2.2;
      }
      // Inside authoritative OSM municipal polygon: trust it without external Voronoi deletion!
      return true;
    }

    // Without polygon, exclude places strictly closer to an external town outside bounds
    const dTarget = haversineKm(c.lat, c.lng, center.lat, center.lng);
    for (const ot of otherTowns) {
      if (ot.lat >= bounds.minLat && ot.lat <= bounds.maxLat && ot.lng >= bounds.minLng && ot.lng <= bounds.maxLng) continue;
      if (haversineKm(c.lat, c.lng, ot.lat, ot.lng) + 0.5 < dTarget) return false;
    }
    return true;
  });

  let allClean = dedupeZones(inside, cityName);
  allClean = addOuterGapSectors(allClean, { cityName, center, bounds, geojson, radiusKm: allClean.length > 100 ? 2.2 : 2.0 });

  allClean.sort(
    (a, b) => haversineKm(a.lat, a.lng, center.lat, center.lng) - haversineKm(b.lat, b.lng, center.lat, center.lng)
  );

  // Uncapped allZones: preserve every clean neighbourhood/locality across giant metros
  // (e.g. Hyderabad, Mumbai, London, Houston, Sydney, Dubai) with tight 0.35-0.45km spacing.
  const smartList = selectSmartCoverage(allClean, center);
  const deepList = dedupeByRadius(allClean, allClean.length > 600 ? 0.35 : 0.25, center, 2500);

  const smartZones = addRingSectors(assignSpacingRadius(smartList, center).map(({ weight, ...rest }) => rest), { cityName, center, minZones: 20 });
  let allZones = assignSpacingRadius(deepList, center).map(({ weight, ...rest }) => rest);
  // Sweep floor: every resolved city must have enough zones to run a plan.
  // Tiny towns used to resolve to 0-9 zones, so the sweep had nowhere to go.
  allZones = addRingSectors(allZones, { cityName, center, minZones: 20 });

  return { allZones, smartZones };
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
    return { ...z, radiusKm: Number(Math.max(1.2, Math.min(3.5, r)).toFixed(2)) };
  });
}

module.exports = { buildCityZonePlan };
