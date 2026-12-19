'use strict';

const assert = require('assert');
const {
  recordEngineResult,
  isEngineCircuitOpen,
  getEngineHealthMatrix,
  resetEngineHealthForTests,
  EMPTY_STREAK_THRESHOLD,
  ERROR_STREAK_THRESHOLD
} = require('../../src/services/engineHealthRegistry');
const { splitGmapZoneQueries, planZoneEngineDispatch } = require('../../src/engines/engineRouter');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Engine Health Registry & Complementary Router Suite ===');

resetEngineHealthForTests();

check('Circuit stays Amber on quiet 0-lead zones and opens on error streak or explicit empty trip, then resets on healthy hit', () => {
  for (let i = 0; i < 4; i++) {
    recordEngineResult({ engine: 'yellowpages', country: 'US', latencyMs: 50, leads: 0 });
  }
  assert.strictEqual(isEngineCircuitOpen('yellowpages', 'US'), false);
  for (let i = 0; i < ERROR_STREAK_THRESHOLD; i++) {
    recordEngineResult({ engine: 'yellowpages', country: 'US', latencyMs: 50, leads: 0, error: new Error('ECONNRESET') });
  }
  assert.strictEqual(isEngineCircuitOpen('yellowpages', 'US'), true);
  assert.strictEqual(isEngineCircuitOpen('yellowpages', 'CA'), false);
  recordEngineResult({ engine: 'yellowpages', country: 'US', latencyMs: 420, leads: 12, phones: 10, websites: 8 });
  assert.strictEqual(isEngineCircuitOpen('yellowpages', 'US'), false);

  for (let i = 0; i < EMPTY_STREAK_THRESHOLD; i++) {
    recordEngineResult({ engine: 'yellowpages', country: 'AU', latencyMs: 50, leads: 0, tripCircuitOnEmpty: true });
  }
  assert.strictEqual(isEngineCircuitOpen('yellowpages', 'AU'), true);
});

check('Health matrix reports accurate rates and status', () => {
  recordEngineResult({ engine: 'gmap-batch', country: 'GB', latencyMs: 500, leads: 20, phones: 20, websites: 18 });
  const matrix = getEngineHealthMatrix();
  const gb = matrix.find((r) => r.engine === 'gmap-batch' && r.country === 'GB');
  assert.ok(gb);
  assert.strictEqual(gb.status, 'healthy');
  assert.strictEqual(gb.phoneRatePct, 100);
  assert.strictEqual(gb.websiteRatePct, 90);
});

check('splitGmapZoneQueries maximizes complementary coverage across gmapBulk and gmapDirect', () => {
  const subs = Array.from({ length: 18 }, (_, i) => `Specialty ${i + 1}`);
  const { bulkQueries, directQueries } = splitGmapZoneQueries(subs, 0, { isInnerCoreZone: true });
  const combined = new Set([...bulkQueries, ...directQueries]);
  assert.ok(combined.size >= 16, `Expected >=16 unique subcategories covered in one core zone, got ${combined.size}`);
  const overlap = bulkQueries.filter((q) => directQueries.includes(q));
  assert.strictEqual(overlap.length, 1, `Expected only the single primary anchor overlapped, got ${overlap.join(',')}`);
  assert.strictEqual(directQueries[0], subs[0]);
});

check('planZoneEngineDispatch keeps pure hospitals doctor-free and enables AE 2GIS + GB Companies House', () => {
  const hosp = planZoneEngineDispatch({ category: 'hospitals', queries: ['cardiac hospital', 'eye hospital'], countryCode: 'IN' });
  assert.strictEqual(hosp.includeDoctors, false);
  const ae = planZoneEngineDispatch({ category: 'computer stores', queries: ['computer store'], countryCode: 'AE' });
  assert.strictEqual(ae.runTwoGis, true);
  const gb = planZoneEngineDispatch({ category: 'accountants', queries: ['chartered accountant'], countryCode: 'GB' });
  assert.strictEqual(gb.companyRegistryEngine, 'companies_house');
});

console.log(`ALL ${passed} TESTS PASSED!`);
