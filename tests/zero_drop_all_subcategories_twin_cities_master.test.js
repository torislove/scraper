'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const { splitGmapZoneQueries, decomposeDisplaySubcategoriesToSearchTerms, planZoneEngineDispatch } = require('../server/src/engines/engineRouter');
const { getSubvectorsForQuery } = require('../server/src/taxonomy');
const { resolveTwinCityNames, areTwinCities } = require('../server/src/geo/geoCanonical');
const { COUNTRY_BOXES, passesGeoBoundaryGate } = require('../server/src/services/geoBoundaryGate');
const redisScheduler = require('../server/src/services/redisScheduler');
const geo = require('../server/src/geo');
const { resolveMasterTerritoryAsync } = require('../server/src/master/masterGeoEngine');

async function main() {
  // 1. 100% Zero-Drop Subcategory Waves + Head-Noun Preservation across categories
  const hospSubs = getSubvectorsForQuery('hospitals', 'IN');
  assert.ok(hospSubs.length >= 30, `Expected >=30 hospital subvectors, got ${hospSubs.length}`);
  const decomposedHosp = decomposeDisplaySubcategoriesToSearchTerms(hospSubs, 'hospitals');
  assert.ok(decomposedHosp.some((q) => /cardiac hospitals/i.test(q)), `Expected head-noun expansion "Cardiac Hospitals", got ${decomposedHosp.slice(0, 12).join(', ')}`);
  assert.ok(decomposedHosp.some((q) => /eye hospitals/i.test(q)), 'Expected Eye Hospitals preserved in terms');

  const splitHosp = splitGmapZoneQueries(hospSubs, 3, { baseQuery: 'hospitals', isInnerCoreZone: true });
  assert.ok(Array.isArray(splitHosp.waves) && splitHosp.waves.length >= 4, `Expected >=4 full waves for hospitals, got ${splitHosp.waves?.length}`);
  const flatWaveTerms = new Set(splitHosp.waves.flatMap((w) => w.bulkQueries));
  assert.strictEqual(flatWaveTerms.size, splitHosp.allQueries.length, 'Every single hospital subcategory term MUST appear in waves (0 dropped)');

  const restSplit = splitGmapZoneQueries(getSubvectorsForQuery('restaurants', 'US'), 0, { baseQuery: 'restaurants' });
  const flatRest = new Set(restSplit.waves.flatMap((w) => w.bulkQueries));
  assert.strictEqual(flatRest.size, restSplit.allQueries.length, 'Every restaurant subcategory term MUST appear in waves');

  const dispatchSample = planZoneEngineDispatch({ category: 'hospitals', queries: hospSubs, zoneIndex: 25, countryCode: 'IN' });
  assert.ok(Array.isArray(dispatchSample.waves) && dispatchSample.waves.length >= 4, 'Zone 25 must still receive complete subcategory waves');

  // 2. Twin Cities & All 11 Country Boxes in GeoBoundaryGate
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG']) {
    assert.ok(COUNTRY_BOXES[cc], `COUNTRY_BOXES must include ${cc}`);
  }
  assert.strictEqual(areTwinCities('Hyderabad', 'Secunderabad', 'IN'), true);
  assert.strictEqual(areTwinCities('Mumbai', 'Navi Mumbai', 'IN'), true);
  assert.strictEqual(areTwinCities('Kolkata', 'Howrah', 'IN'), true);
  assert.strictEqual(areTwinCities('Dallas', 'Fort Worth', 'US'), true);
  assert.ok(resolveTwinCityNames('Hyderabad', 'IN').includes('secunderabad'));

  assert.strictEqual(
    passesGeoBoundaryGate(
      { name: 'KIMS Hospital', city: 'Secunderabad', state: 'Telangana', pincode: '500003', country: 'IN', lat: 17.4399, lng: 78.4983 },
      { country: 'IN', targetCity: 'Hyderabad', targetState: 'Telangana', scope: 'city' }
    ).ok,
    true,
    'Hyderabad Client search must accept Twin City Secunderabad (500003)'
  );
  assert.strictEqual(
    passesGeoBoundaryGate(
      { name: 'Apollo Hospital Navi Mumbai', city: 'Navi Mumbai', state: 'Maharashtra', pincode: '410210', country: 'IN', lat: 19.033, lng: 73.0297 },
      { country: 'IN', targetCity: 'Mumbai', targetState: 'Maharashtra', scope: 'city' }
    ).ok,
    true,
    'Mumbai Client search must accept Twin City Navi Mumbai (410210)'
  );
  assert.strictEqual(
    passesGeoBoundaryGate(
      { name: 'Howrah Super Speciality', city: 'Howrah', state: 'West Bengal', pincode: '711101', country: 'IN', lat: 22.5958, lng: 88.2636 },
      { country: 'IN', targetCity: 'Kolkata', targetState: 'West Bengal', scope: 'city' }
    ).ok,
    true,
    'Kolkata Client search must accept Twin City Howrah (711101)'
  );
  assert.strictEqual(
    passesGeoBoundaryGate(
      { name: 'Toronto General Hospital', city: 'Toronto', state: 'Ontario', country: 'CA', lat: 43.6596, lng: -79.3886 },
      { country: 'CA', targetCity: 'Toronto', scope: 'city' }
    ).ok,
    true,
    'Toronto CA lead must pass CA country box'
  );
  assert.strictEqual(
    passesGeoBoundaryGate(
      { name: 'Foreign Leak', city: 'Berlin', country: 'DE', lat: 10.0, lng: 10.0 },
      { country: 'DE', targetCity: 'Berlin', scope: 'city' }
    ).ok,
    false,
    'Coordinates outside DE country box must be rejected'
  );

  // 3. Cache Key Bump & Twin City Hyderabad Resolution
  assert.ok(redisScheduler.buildZoneCacheKey({ country: 'IN', city: 'Hyderabad', category: 'hospitals', zone: 'Ameerpet' }).startsWith('zone:v2:'));
  const hyd = await geo.resolveZonesAsync('Hyderabad', 'IN', { zoneMode: 'all' });
  assert.ok(hyd.zones.length >= 60, `Expected >=60 zones for Hyderabad metro + twin Secunderabad, got ${hyd.zones.length}`);
  assert.ok(hyd.zones.some((z) => /secunderabad/i.test(z.name)), 'Hyderabad zones must include Secunderabad twin hub');
  assert.ok(hyd.zones.every((z) => !/Commercial Zone|Grid Sector/i.test(z.name)), 'Hyderabad zones must remain 100% real names');

  // 4. Master District Resolution (HQ + Major Towns + Mandals)
  const gunturDist = await resolveMasterTerritoryAsync('Guntur District, Andhra Pradesh', 'IN');
  assert.strictEqual(gunturDist.ok, true);
  assert.ok(gunturDist.zones.some((z) => /Tenali/i.test(z.name)), 'Guntur District must include Tenali major town zones');
  assert.ok((gunturDist.counts?.mandals || 0) >= 8, `Expected >=8 mandal zones in Guntur District, got ${gunturDist.counts?.mandals}`);

  // 5. Code Contracts: No silent 26s zSignal trap, registries include Practo Doctors+Lybrate, Master hydration polls full lifecycle
  const ramRoutesSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/routes/userRamRoutes.js'), 'utf8');
  assert.ok(!ramRoutesSrc.includes('AbortSignal.timeout(Math.min(26000'), 'Must not silently abort zones at 26s without marking timedOut');
  assert.ok(ramRoutesSrc.includes('gmapTotal >= 20'), 'Outer saturated hubs must trigger H3 subdivision too');

  const regSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/registries/index.js'), 'utf8');
  assert.ok(regSrc.includes('includeDoctors: !isPureHospitalsOnly'), 'Practo establishments must exclude solo doctors on pure hospitals sweeps');
  assert.ok(regSrc.includes('!isPureHospitalsOnly') && regSrc.includes("runSafe('practo'"), 'Must keep Practo/Lybrate doctors active for doctor/clinic sweeps while keeping pure hospitals clean');

  const workerSrc = fs.readFileSync(path.resolve(__dirname, '../shared/workers/scrapeOrchestratorWorker.js'), 'utf8');
  assert.ok(workerSrc.includes('hydratingDone') && workerSrc.includes('t < 60'), 'Worker must await full Master progressiveHydrating completion');

  console.log('[PASS] tests/zero_drop_all_subcategories_twin_cities_master.test.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
