#!/usr/bin/env node
'use strict';

/**
 * scripts/geo/purify-atlases.js
 * Deterministic 5-country atlas purifier & GeoNames/Curated hydrator:
 *  - Strips all `wikipedia_geo` POI/disaster/station/institution stubs across IN/US/GB/AU/AE
 *  - Strips synthetic `polygon_grid` filler zones inside cities that already have curated/real wards
 *  - Removes `STRICT_NOISE_RE` items (bombings, riots, crashes, metro/monorail/railway stations, consulates, districts)
 *  - Deduplicates cross-spelling variants (Santa Cruz <-> Santacruz, Vesava <-> Versova, Kothapeta <-> Kothapet)
 *  - Hydrates Tier-1 curated hubs + clean offline GeoNames India PPLX suburbs inside city bounds
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { isNoiseZoneLabel, stripDiacritics, cleanPlaceLabel } = require('../../server/src/geo/externalHarvesters');
const { isSyntheticBanlistedLabel, isExcludedRuralPlace, loadCuratedCityHub } = require('../../server/src/geo/countryPolicyRegistry');
const { queryNearbyPlaces } = require('../../server/src/geo/geonamesIndex');
const { haversineKm } = require('../../server/src/geo/osmPolygon');

const ATLAS_DIR = path.resolve(__dirname, '../../server/data/atlas');
const COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE'];

const VARIANT_ALIAS_REPAIRS = [
  [/^santa\s+cruz$/i, 'Santacruz'],
  [/^vesava$/i, 'Versova'],
  [/^vile\s*parla$/i, 'Vile Parle'],
  [/^shot\s+bandar$/i, ''],
  [/^arundal\s*pet$/i, 'Arundelpet'],
  [/^mahalakshmi$/i, 'Mahalaxmi'],
  [/^mazagaon$/i, 'Mazgaon'],
  [/^girgaum$/i, 'Girgaon']
];

function canonicalLocalityName(rawName, cc, cityName) {
  let clean = cleanPlaceLabel(rawName, cc, cityName);
  for (const [pat, rep] of VARIANT_ALIAS_REPAIRS) {
    if (pat.test(clean)) clean = rep;
  }
  return clean.trim();
}

function foldVariantKey(name) {
  return stripDiacritics(name)
    .toLowerCase()
    .replace(/\bcentral\s+business\s+district\b/g, 'cbd')
    .replace(/peta\b/g, 'pet')
    .replace(/santacruz/g, 'santacruz')
    .replace(/mahalakshmi/g, 'mahalaxmi')
    .replace(/mazagaon/g, 'mazgaon')
    .replace(/girgaum/g, 'girgaon')
    .replace(/[^a-z0-9]/g, '');
}

function isBadZoneObject(z, cityName, cc) {
  if (!z || !z.name) return true;
  const src = String(z.source || '');
  const name = String(z.name || '').trim();
  if (/^[A-Z]{2,3}$/.test(name) && !['BKC', 'CBD'].includes(name)) return true;
  if (src === 'wikipedia_geo') return true;
  if (src === 'geonames_ADM3' || src === 'geonames_ADM4') return true;
  if (isNoiseZoneLabel(name, src)) return true;
  if (cityName && isSyntheticBanlistedLabel(name, cc, cityName)) return true;
  if (cityName && isExcludedRuralPlace(name, cc, cityName, false)) return true;
  if (/\b(?:HO|TS|SO|BO|AV|RS)\b/.test(name)) return true;
  return false;
}

function purifyCountry(cc) {
  const fp = path.join(ATLAS_DIR, `${cc}_zones.json.gz`);
  if (!fs.existsSync(fp)) return;
  const atlas = JSON.parse(zlib.gunzipSync(fs.readFileSync(fp)).toString('utf8'));
  const entries = atlas.entries || {};
  let removedNoise = 0;
  let removedWiki = 0;
  let removedGrid = 0;
  let addedCurated = 0;
  let totalKept = 0;

  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || !Array.isArray(entry.zones)) continue;
    const cityName = String(entry.cityName || key.split(':').pop() || '').trim();
    const curatedHub = loadCuratedCityHub(cityName, cc);
    const hasCurated = Boolean(curatedHub?.hubs?.length);

    const realCandidates = [];
    const synthCandidates = [];
    for (const z of entry.zones) {
      if (!z || !z.name) continue;
      if (z.source === 'wikipedia_geo') {
        removedWiki++;
        continue;
      }
      if (z.source === 'polygon_grid' || /\bSector\b/i.test(String(z.name || ''))) {
        synthCandidates.push(z);
        continue;
      }
      const normName = canonicalLocalityName(z.name, cc, cityName);
      if (!normName || isBadZoneObject({ ...z, name: normName }, cityName, cc)) {
        removedNoise++;
        continue;
      }
      realCandidates.push({ ...z, name: normName });
    }

    if (hasCurated) {
      for (const h of curatedHub.hubs) {
        if (!Number.isFinite(Number(h.lat)) || !Number.isFinite(Number(h.lng))) continue;
        realCandidates.push({
          name: h.name,
          lat: Number(Number(h.lat).toFixed(5)),
          lng: Number(Number(h.lng).toFixed(5)),
          radiusKm: Number(h.radius_km || 1.8),
          placeTag: 'suburb',
          source: 'curated',
          hubTier: h.tier || 1,
          ...(h.corridor ? { corridor: h.corridor } : {}),
          ...(Array.isArray(h.pincodes) ? { pincodes: h.pincodes } : {}),
          weight: 100
        });
        addedCurated++;
      }
    }

    // Hydrate major IN metros from offline 29MB GeoNames PPLX/PPL cleanly inside curated/entry bounds
    if (cc === 'IN' && entry.center && (realCandidates.length >= 15 || hasCurated)) {
      const spanKm = entry.bounds
        ? Math.max(12, Math.min(28, Math.abs(entry.bounds.maxLat - entry.bounds.minLat) * 65))
        : 15;
      const gn = queryNearbyPlaces('IN', Number(entry.center.lat), Number(entry.center.lng), spanKm);
      for (const w of gn?.wards || []) {
        if (w.source === 'geonames_ADM3') continue;
        const normName = canonicalLocalityName(w.name, cc, cityName);
        if (!normName || isBadZoneObject({ ...w, name: normName }, cityName, cc)) continue;
        if (entry.bounds && (w.lat < entry.bounds.minLat - 0.02 || w.lat > entry.bounds.maxLat + 0.02 || w.lng < entry.bounds.minLng - 0.02 || w.lng > entry.bounds.maxLng + 0.02)) {
          continue;
        }
        realCandidates.push({
          name: normName,
          lat: Number(Number(w.lat).toFixed(5)),
          lng: Number(Number(w.lng).toFixed(5)),
          radiusKm: 1.8,
          placeTag: w.source === 'geonames_PPLX' ? 'suburb' : 'locality',
          source: w.source,
          weight: w.source === 'geonames_PPLX' ? 94 : 80
        });
      }
    }

    // Keep real zones only whenever >= 4 real localities exist (purge legacy polygon_grid stubs!)
    if (realCandidates.length >= 4) {
      removedGrid += synthCandidates.length;
    }

    const deduped = new Map();
    const pool = realCandidates.length >= 4 ? realCandidates : [...realCandidates, ...synthCandidates.slice(0, 4)];
    for (const item of pool) {
      const fk = foldVariantKey(item.name);
      if (!fk) continue;
      if (cityName && fk === foldVariantKey(cityName)) continue;
      const prev = deduped.get(fk);
      const itemScore = (item.source === 'curated' ? 1000 : 0) + (item.weight || 0) + (item.hubTier === 1 ? 50 : 0);
      const prevScore = prev ? ((prev.source === 'curated' ? 1000 : 0) + (prev.weight || 0) + (prev.hubTier === 1 ? 50 : 0)) : -1;
      if (!prev || itemScore > prevScore) {
        const cleanItem = { ...item };
        delete cleanItem.weight;
        deduped.set(fk, cleanItem);
      }
    }

    const cleanList = Array.from(deduped.values());
    if (entry.center && Number.isFinite(Number(entry.center.lat))) {
      cleanList.sort((a, b) =>
        haversineKm(Number(a.lat), Number(a.lng), Number(entry.center.lat), Number(entry.center.lng)) -
        haversineKm(Number(b.lat), Number(b.lng), Number(entry.center.lat), Number(entry.center.lng))
      );
    }

    entry.zones = cleanList;
    if (curatedHub?.bounds) entry.bounds = curatedHub.bounds;
    if (curatedHub?.center) entry.center = curatedHub.center;
    if (entry.counts) {
      entry.counts.allPlaces = cleanList.length;
      entry.counts.smartZones = Math.min(cleanList.length, entry.counts.smartZones || cleanList.length);
    }
    totalKept += cleanList.length;
  }

  atlas.purifiedAt = new Date().toISOString();
  fs.writeFileSync(fp, zlib.gzipSync(JSON.stringify(atlas)));
  console.log(`[purify:${cc}] kept=${totalKept} | -wiki=${removedWiki} -noise=${removedNoise} -grid=${removedGrid} | +curated=${addedCurated}`);
}

for (const cc of COUNTRIES) purifyCountry(cc);
