'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-mumbai-h3-cache-'));
process.env.STORAGE_ROOT = TMP_ROOT;

const { resolveDynamicCity } = require('../server/src/geo/dynamicZones');
const { isNoiseZoneLabel } = require('../server/src/geo/externalHarvesters');
const { minDistanceToGeoJsonKm } = require('../server/src/geo/osmPolygon');
const { filterZonesToClientUrbanRadius } = require('../server/src/geo/coveragePlanner');
const redisScheduler = require('../server/src/services/redisScheduler');

async function main() {
  // 1. Purity check: zero Wikipedia disasters, riots, plane crashes, monorail/metro stations, consulates
  const badSamples = [
    ['July 2003 Mumbai bombing', 'wikipedia_geo'],
    ['Parsi–Muslim riots', 'wikipedia_geo'],
    ['2024 Mumbai crowd crush', 'wikipedia_geo'],
    ['Air India Flight 403', 'wikipedia_geo'],
    ['Ghatkopar metro station', 'wikipedia_geo'],
    ['Chakalametro station', 'wikipedia_geo'],
    ['Mumbai Monorail', 'wikipedia_geo'],
    ['Consulate General of Sweden', 'wikipedia_geo'],
    ['KidZania Mumbai', 'wikipedia_geo'],
    ['Mumbai Suburban District', 'geonames_ADM3']
  ];
  for (const [label, src] of badSamples) {
    assert.strictEqual(isNoiseZoneLabel(label, src), true, `Must reject noise label: ${label}`);
  }
  for (const clean of ['Bandra West', 'Colaba', 'Powai', 'Borivali West', 'Hyde Park', 'Bondi Beach', 'Cantonment']) {
    assert.strictEqual(isNoiseZoneLabel(clean, 'curated'), false, `Must preserve genuine locality: ${clean}`);
  }

  // 2. Mumbai full municipal corridor coverage + zero junk + cross-spelling deduplication
  const mumbai = await resolveDynamicCity('Mumbai', 'IN', { zoneMode: 'all', includeOutskirts: false });
  const names = (mumbai.zones || []).map((z) => z.name);
  assert.ok(names.length >= 60, `Expected >=60 real Mumbai zones, got ${names.length}`);
  for (const reqHub of ['Colaba', 'Fort', 'Bandra West', 'Andheri West', 'Powai', 'Malad West', 'Kandivali West', 'Borivali West', 'Mulund West']) {
    assert.ok(names.includes(reqHub), `Mumbai must include ${reqHub}`);
  }
  const junk = names.filter((n) => isNoiseZoneLabel(n, ''));
  assert.strictEqual(junk.length, 0, `Mumbai still has noise: ${junk.join(', ')}`);
  assert.ok(!(names.includes('Santa Cruz') && names.includes('Santacruz')), 'Cross-spelling Santa Cruz / Santacruz must dedupe');

  // 3. Polygon + <=10 km collar distance gate
  const rectPoly = {
    type: 'Polygon',
    coordinates: [[[72.80, 19.00], [72.90, 19.00], [72.90, 19.15], [72.80, 19.15], [72.80, 19.00]]]
  };
  assert.strictEqual(minDistanceToGeoJsonKm(19.08, 72.85, rectPoly), 0, 'Point inside polygon has distance 0');
  const filteredPoly = filterZonesToClientUrbanRadius(
    [
      { name: 'Inside Hub', lat: 19.08, lng: 72.85, placeTag: 'suburb' },
      { name: 'Collar 5km Hub', lat: 19.19, lng: 72.85, placeTag: 'suburb' },
      { name: 'Far Village 28km', lat: 19.42, lng: 72.85, placeTag: 'suburb' }
    ],
    { lat: 19.08, lng: 72.85 },
    { cityName: 'Mumbai', population: 12000000, geojson: rectPoly }
  );
  assert.deepStrictEqual(filteredPoly.zones.map((z) => z.name), ['Inside Hub', 'Collar 5km Hub']);

  // 4. Local SQLite zone-cache fallback when Redis is offline (localhost SPEED parity)
  const key = redisScheduler.buildZoneCacheKey({ country: 'IN', city: 'Mumbai', category: 'dental clinics', zone: 'Bandra West' });
  const saved = await redisScheduler.setCachedZoneLeads(key, [{ name: 'Smile Care Dental', phone: '+91 98200 12345' }], 3600);
  assert.strictEqual(saved, true, 'Local SQLite zone cache must save cleanly without Redis');
  const hit = await redisScheduler.getCachedZoneLeads(key);
  assert.ok(Array.isArray(hit) && hit.length === 1 && hit[0].name === 'Smile Care Dental', 'Local SQLite cache must replay leads cleanly');

  // 5. H3 >16 cap removal & local-engine H3 + concurrency checks
  const workerSrc = fs.readFileSync(path.resolve(__dirname, '../shared/workers/scrapeOrchestratorWorker.js'), 'utf8');
  assert.ok(!workerSrc.includes('dynamicSubdivCap = 16'), 'Must not cap city H3 subdivisions at 16');
  const localIdxSrc = fs.readFileSync(path.resolve(__dirname, '../local-engine/index.js'), 'utf8');
  assert.ok(localIdxSrc.includes('needsSubdivision') && localIdxSrc.includes('bootProfile.gmapBulkConcurrency'), 'local-engine must wire H3 subdivision and hardware concurrency');
  const orchSrc = fs.readFileSync(path.resolve(__dirname, '../shared/utils/userRamOrchestrator.js'), 'utf8');
  assert.ok(!orchSrc.includes('localEngineAvailable: false'), 'userRamOrchestrator must probe :5055 before locking hardware profile');

  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  console.log('[PASS] tests/clean_mumbai_polygon_h3_localhost_speed.test.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
