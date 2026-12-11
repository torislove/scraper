'use strict';
// Zone-plan Step 0 suite — server/src/services/dispatchPlanner.js
// Network-free: only pure planning + input-validation paths are exercised.
// Run: node --test server/scripts/tests/dispatchPlanner.test.js
process.env.STORAGE_ROOT = require('node:path').join(
  require('node:os').tmpdir(),
  'gomandap-dispatch-test-' + process.pid
);

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCategoryPlan, resolveTargetZones, prepareCategoryZoneDispatch } = require('../../src/services/dispatchPlanner.js');

test('buildCategoryPlan: explicit subcategories are used verbatim and deduped', () => {
  const p = buildCategoryPlan('plumbing services', 'US', ['pipe fitters', 'drain cleaning', 'pipe fitters']);
  assert.equal(p.cleanQuery, 'plumbing services');
  assert.ok(p.queriesToRun.includes('pipe fitters'));
  assert.ok(p.queriesToRun.includes('drain cleaning'));
  assert.equal(new Set(p.queriesToRun).size, p.queriesToRun.length, 'queriesToRun deduped');
});

test('buildCategoryPlan: empty query yields no queries', () => {
  const p = buildCategoryPlan('', 'IN', []);
  assert.equal(p.cleanQuery, '');
  assert.deepEqual(p.queriesToRun, []);
});

test('buildCategoryPlan: non-empty query always yields at least one runnable query', () => {
  for (const [q, cc] of [['plumbers', 'IN'], ['hotels', 'US'], ['estate agents', 'GB'], ['cafes', 'AU'], ['clinics', 'AE']]) {
    const p = buildCategoryPlan(q, cc, []);
    assert.ok(p.queriesToRun.length >= 1, `"${q}" (${cc}) produced no queries`);
    assert.ok(p.queriesToRun.every((s) => typeof s === 'string' && s.trim().length > 0));
  }
});

test('buildCategoryPlan: specificity is attached for every country', () => {
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
    const p = buildCategoryPlan('dentists', cc, []);
    assert.ok(p.specificity, `specificity missing for ${cc}`);
    assert.ok(typeof p.specificity === 'object');
  }
});

test('resolveTargetZones: empty location rejects with 400', async () => {
  await assert.rejects(
    () => resolveTargetZones({ location: '', country: 'IN' }),
    (err) => err.statusCode === 400 || /location is required/i.test(err.message)
  );
});

test('resolveTargetZones: disabled/unknown country rejects', async () => {
  await assert.rejects(() => resolveTargetZones({ location: 'Guntur', country: 'ZZ' }));
});

test('prepareCategoryZoneDispatch: rejects invalid country before any IO', async () => {
  await assert.rejects(() =>
    prepareCategoryZoneDispatch({ query: 'plumbers', location: 'Guntur', country: 'QQ' })
  );
});

test('timing budget: buildCategoryPlan < 100ms', () => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 5; i++) buildCategoryPlan('dental implants clinics', 'IN', []);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 5;
  assert.ok(ms < 100, `buildCategoryPlan avg ${ms.toFixed(1)}ms (budget 100ms)`);
});