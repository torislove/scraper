'use strict';
// Zone-plan Step 0/2 suite — server/src/services/dispatchPlanner.js
// Network-free: pure planning + input validation + offline master-scope
// resolution (bundled atlas via zoneTopologyStore, zero HTTP).
// Run: node --test server/scripts/tests/dispatchPlanner.test.js
process.env.STORAGE_ROOT = require('node:path').join(
  require('node:os').tmpdir(),
  'gomandap-dispatch-test-' + process.pid
);

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCategoryPlan, resolveTargetZones, prepareCategoryZoneDispatch, detectScopeKeyword } = require('../../src/services/dispatchPlanner.js');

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

// ---------------------------------------------------------------------------
// Zone-plan Step 2: scope keyword detection — every country's naming
// ---------------------------------------------------------------------------

test('detectScopeKeyword: IN naming (district/mandal/mandalam/tehsil/taluk/ward/zone)', () => {
  const cases = [
    ['Guntur District', 'district'],
    ['Guntur mandal', 'mandal'],
    ['Vizianagaram Mandalam', 'mandalam'],
    ['Panipat Tehsil', 'tehsil'],
    ['Ernakulam Taluk', 'taluk'],
    ['Ward 12 Nagpur', 'ward'],
    ['South Zone Chennai', 'zone']
  ];
  for (const [text, expected] of cases) {
    const r = detectScopeKeyword(text, 'IN');
    assert.equal(r.hasLevel2, true, `"${text}" should be level-2 (IN)`);
    assert.equal(r.keyword, expected, `"${text}" keyword mismatch`);
  }
});

test('detectScopeKeyword: US naming (county/parish/borough)', () => {
  for (const text of ['Harris County', 'Orleans Parish', 'Bronx Borough']) {
    const r = detectScopeKeyword(text, 'US');
    assert.equal(r.hasLevel2, true, `"${text}" should be level-2 (US)`);
  }
});

test('detectScopeKeyword: GB naming (borough/city of/metropolitan)', () => {
  for (const text of ['Borough of Camden', 'City of Westminster', 'Greater Manchester']) {
    const r = detectScopeKeyword(text, 'GB');
    assert.equal(r.hasLevel2, true, `"${text}" should be level-2 (GB)`);
  }
});

test('detectScopeKeyword: AU naming (lga/shire/suburb/city)', () => {
  for (const text of ['Blue Mountains LGA', 'Somerset Shire', 'City of Parramatta']) {
    const r = detectScopeKeyword(text, 'AU');
    assert.equal(r.hasLevel2, true, `"${text}" should be level-2 (AU)`);
  }
});

test('detectScopeKeyword: AE naming (emirate/district/freezone)', () => {
  for (const text of ['Dubai Emirate', 'Abu Dhabi Region', 'JAFZA Freezone']) {
    const r = detectScopeKeyword(text, 'AE');
    assert.equal(r.hasLevel2, true, `"${text}" should be level-2 (AE)`);
  }
});

test('detectScopeKeyword: plain city names are NOT level-2 (no over-detection)', () => {
  for (const [text, cc] of [['Guntur', 'IN'], ['Mumbai', 'IN'], ['Houston', 'US'], ['London', 'GB'], ['Sydney', 'AU'], ['Dubai', 'AE']]) {
    const r = detectScopeKeyword(text, cc);
    assert.equal(r.hasLevel2, false, `"${text}" (${cc}) must not be flagged level-2`);
  }
});

test('detectScopeKeyword: diacritics tolerated (département/tehsil variants)', () => {
  const r1 = detectScopeKeyword('District de Lyon', 'FR');
  assert.equal(r1.hasLevel2, true);
  const r2 = detectScopeKeyword('Guntur Zilla', 'IN');
  assert.equal(r2.hasLevel2, true);
});

test('detectScopeKeyword: timing budget < 1ms', () => {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i++) detectScopeKeyword('Guntur District', 'IN');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 200;
  assert.ok(ms < 1, `detectScopeKeyword avg ${ms.toFixed(3)}ms (budget 1ms)`);
});

// ---------------------------------------------------------------------------
// Zone-plan Step 2: master-scope resolution + maxZones + zoneMode (offline)
// ---------------------------------------------------------------------------

test('resolveTargetZones: explicit district scope resolves offline via bundled atlas', async () => {
  const r = await resolveTargetZones({ location: 'Guntur District', country: 'IN', scope: 'district' });
  assert.equal(r.scope, 'district');
  assert.equal(r.country, 'IN');
  assert.ok(Array.isArray(r.zones) && r.zones.length > 0, 'district zones present');
  assert.ok(r.zones.every((z) => Number.isFinite(z.lat) && Number.isFinite(z.lng)), 'zones have coords');
});

test('resolveTargetZones: explicit state scope resolves offline', async () => {
  const r = await resolveTargetZones({ location: 'Andhra Pradesh', country: 'IN', scope: 'state' });
  assert.equal(r.scope, 'state');
  assert.ok(r.zones.length > 0, 'state zones present');
});

test('resolveTargetZones: auto scope with level-2 keyword picks master territory', async () => {
  const r = await resolveTargetZones({ location: 'Harris County', country: 'US', scope: 'auto' });
  assert.equal(r.scope, 'district');
  assert.ok(r.zones.length > 0);
});

test('prepareCategoryZoneDispatch: maxZones slices packets end-to-end', async () => {
  const r = await prepareCategoryZoneDispatch({
    query: 'plumbers', location: 'Guntur District', country: 'IN', scope: 'district', maxZones: 5
  });
  assert.equal(r.totalZones, 5);
  assert.equal(r.dispatchPackets.length, 5);
  assert.equal(r.zones.length, 5);
  assert.equal(r.dispatchReady, true);
});

test('prepareCategoryZoneDispatch: zoneMode=all never truncated without maxZones', async () => {
  const full = await prepareCategoryZoneDispatch({
    query: 'plumbers', location: 'Guntur District', country: 'IN', scope: 'district', zoneMode: 'all'
  });
  assert.ok(full.totalZones > 5, `expected many zones, got ${full.totalZones}`);
  const capped = await prepareCategoryZoneDispatch({
    query: 'plumbers', location: 'Guntur District', country: 'IN', scope: 'district', zoneMode: 'all', maxZones: 10
  });
  assert.equal(capped.totalZones, 10, 'maxZones still respected in all mode');
});

test('prepareCategoryZoneDispatch: every packet carries searchLocation + chunks', async () => {
  const r = await prepareCategoryZoneDispatch({
    query: 'bakeries', location: 'Guntur District', country: 'IN', scope: 'district', maxZones: 3
  });
  for (const p of r.dispatchPackets) {
    assert.ok(typeof p.searchLocation === 'string' && p.searchLocation.length > 0);
    assert.ok(Array.isArray(p.categoryChunks));
    assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lng));
  }
});

// ---------------------------------------------------------------------------
// Zone-plan Step 2: coverage guarantee — degenerate master entries expand
// ---------------------------------------------------------------------------

test('resolveTargetZones: degenerate HQ-only territory expands to sector grid (AE Umm Al Quwain)', async () => {
  const r = await resolveTargetZones({ location: 'Umm Al Quwain', country: 'AE', scope: 'auto' });
  assert.ok(r.zones.length >= 8, `expected >=8 zones, got ${r.zones.length}`);
  assert.ok(r.zones.every((z) => Number.isFinite(z.lat) && Number.isFinite(z.lng)), 'all zones have coords');
  const sectors = r.zones.filter((z) => z.placeTag === 'sector');
  assert.ok(sectors.length >= 8, 'sector-grid zones added');
});

test('resolveTargetZones: degenerate territory expands in explicit state scope (US DC)', async () => {
  const r = await resolveTargetZones({ location: 'District of Columbia', country: 'US', scope: 'state' });
  assert.ok(r.zones.length >= 8, `expected >=8 zones, got ${r.zones.length}`);
});

test('resolveTargetZones: degenerate district expands (AU City of Brisbane)', async () => {
  const r = await resolveTargetZones({ location: 'City of Brisbane', country: 'AU', scope: 'district' });
  assert.ok(r.zones.length >= 8, `expected >=8 zones, got ${r.zones.length}`);
});

test('resolveTargetZones: rich territory is NOT truncated or altered by the guard', async () => {
  const r = await resolveTargetZones({ location: 'Guntur District', country: 'IN', scope: 'district' });
  assert.ok(r.zones.length >= 500, `expected rich zone list, got ${r.zones.length}`);
  assert.ok(!r.zones.some((z) => z.placeTag === 'sector'), 'no sector fill needed');
});

test('resolveTargetZones: expanded zones still dispatch end-to-end', async () => {
  const r = await prepareCategoryZoneDispatch({
    query: 'salons', location: 'Umm Al Quwain', country: 'AE', scope: 'auto', maxZones: 6
  });
  assert.equal(r.totalZones, 6);
  assert.ok(r.dispatchReady);
  for (const p of r.dispatchPackets) {
    assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lng));
    assert.ok(p.searchLocation.length > 0);
  }
});

test('resolveTargetZones: corrupt HQ geocode does not poison expansion (King County TX)', async () => {
  // Atlas entry has 2 zones: HQ geocoded to King, NC (wrong country) + Guthrie TX
  // (the real county seat). Guard must expand around the REAL cluster, not NC.
  const r = await resolveTargetZones({ location: 'King County', country: 'US', scope: 'auto' });
  assert.ok(r.zones.length >= 8, `expected >=8 zones, got ${r.zones.length}`);
  const guthrie = r.zones.find((z) => /guthrie/i.test(String(z.name || '')));
  assert.ok(guthrie, 'real Guthrie zone preserved');
  assert.ok(Math.abs(guthrie.lat - 33.621) < 0.1 && Math.abs(guthrie.lng + 100.323) < 0.1);
  const sectors = r.zones.filter((z) => z.placeTag === 'sector');
  assert.ok(sectors.length >= 8, 'sector fill around the real cluster');
  for (const z of sectors) {
    assert.ok(Math.abs(z.lat - 33.621) < 1.0, `sector near real county, got lat ${z.lat}`);
  }
});

test('resolveTargetZones: corrupt declared center is overridden by zone cluster (Muskingum OH)', async () => {
  // 11 real OH towns + HQ point at a wrong-state fallback coordinate. >= 8 real
  // zones means no expansion needed and the corrupt point is simply ignored.
  const r = await resolveTargetZones({ location: 'Muskingum County', country: 'US', scope: 'auto' });
  assert.ok(r.zones.length >= 8);
  assert.ok(!r.zones.some((z) => z.placeTag === 'sector'), 'no sector fill for rich-enough territory');
  const zanesville = r.zones.find((z) => /zanesville/i.test(String(z.name || '')));
  assert.ok(zanesville && Math.abs(zanesville.lat - 39.94) < 0.1);
});