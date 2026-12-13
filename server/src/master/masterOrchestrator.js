'use strict';

/**
 * server/src/master/masterOrchestrator.js
 * Coordinates Master Fleet Sweeps (District & State only across 11 countries).
 * Enforces District HQ Urban Wards -> Towns -> Mandals ordering, and
 * delegates execution to the shared PolyglotOrchestrator with Master geo bounds.
 */

const orchestrator = require('../orchestrator');
const folderStore = require('../folderStore');
const { assertCountryEnabled } = require('../countryRegistry');
const { normalizeScrapeIntent } = require('../services/queryNormalizer');
const {
  validateMasterLocationAsync,
  suggestMasterLocations,
  resolveMasterTerritoryAsync
} = require('./masterGeoEngine');

async function startMasterSweep({
  query,
  location,
  country = 'IN',
  subcategories,
  selectedZones,
  resumeSessionId,
  resumeFolderId = '',
  maxLeads = 0,
  depth = 6,
  extractEmails = true,
  startZoneIndex = 0,
  maxStateDistricts = 0,
  ownerUserId = 'default'
}) {
  const rawQuery = String(query || '').trim();
  const rawLocation = String(location || '').trim();
  const rawCc = String(country || 'IN').toUpperCase();
  const norm = normalizeScrapeIntent({ query: rawQuery, location: rawLocation, country: rawCc });
  const cleanQuery = norm.query || rawQuery;
  const cleanLocation = norm.location || rawLocation;
  const cc = assertCountryEnabled(norm.country || rawCc);

  if (!cleanQuery || !cleanLocation) {
    throw new Error('Both category query and District/State location are required for Master Fleet.');
  }

  const existingFolder = (resumeFolderId || resumeSessionId)
    ? folderStore.getFolderDetail(resumeFolderId || resumeSessionId)?.folder
    : null;
  const savedZones = Array.isArray(existingFolder?.zonesSnapshot) && existingFolder.zonesSnapshot.length > 0
    ? existingFolder.zonesSnapshot
    : null;

  let territory = null;
  let effectiveZones = savedZones;
  if (savedZones) {
    // Instant 0ms Master resume: hydrate directly from persisted zonesSnapshot without slow re-resolution.
    const lats = savedZones.map((z) => Number(z?.lat)).filter(Number.isFinite);
    const lngs = savedZones.map((z) => Number(z?.lng)).filter(Number.isFinite);
    const pad = 0.12;
    const snapBounds = lats.length && lngs.length
      ? { minLat: Math.min(...lats) - pad, maxLat: Math.max(...lats) + pad, minLng: Math.min(...lngs) - pad, maxLng: Math.max(...lngs) + pad }
      : null;
    territory = {
      ok: true,
      scope: existingFolder?.scope || 'district',
      locationName: existingFolder?.city || cleanLocation,
      stateName: '',
      hqCity: existingFolder?.city || cleanLocation,
      center: lats.length && lngs.length ? { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 } : null,
      bounds: snapBounds,
      zones: savedZones,
      counts: { total: savedZones.length },
      districts: [],
      labels: null
    };
  } else {
    territory = await resolveMasterTerritoryAsync(cleanLocation, cc, { maxStateDistricts });
    if (!territory.ok) {
      const err = new Error(territory.error || 'Master Fleet accepts only District or State names.');
      err.statusCode = 400;
      err.code = territory.code || 'INVALID_MASTER_LOCATION';
      err.suggestions = territory.suggestions || [];
      throw err;
    }
    effectiveZones = territory.zones;
  }
  const geoOverride = {
    isMaster: true,
    scope: territory.scope,
    cityName: territory.locationName,
    locationName: territory.locationName,
    stateName: territory.stateName,
    hqCity: territory.hqCity,
    center: territory.center,
    bounds: territory.bounds,
    zones: effectiveZones,
    totalAllPlaces: effectiveZones.length,
    mode: existingFolder?.zoneMode || `master_${territory.scope}`,
    counts: territory.counts,
    districts: territory.districts,
    labels: territory.labels
  };

  const result = await orchestrator.startSweep({
    query: cleanQuery,
    location: territory.locationName,
    country: cc,
    subcategories,
    zoneMode: `master_${territory.scope}`,
    selectedZones,
    resumeSessionId,
    resumeFolderId,
    maxLeads,
    depth,
    extractEmails,
    startZoneIndex,
    geoOverride,
    ownerUserId
  });

  return {
    ...result,
    isMaster: true,
    scope: territory.scope,
    stateName: territory.stateName,
    hqCity: territory.hqCity,
    counts: territory.counts,
    labels: territory.labels,
    districts: territory.districts
  };
}

module.exports = {
  validateMasterLocationAsync,
  suggestMasterLocations,
  resolveMasterTerritoryAsync,
  startMasterSweep
};
