'use strict';

const test = require('node:test');
const assert = require('node:assert');

const tax = require('../server/src/taxonomy');
const { UMBRELLA_REGISTRY } = require('../server/src/taxonomy/umbrellas');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { getEnabledCountryCodes } = require('../server/src/countryRegistry');
const { rotateZoneQueries } = require('../server/src/services/queryNormalizer');
const { buildZoneExecutionPlan } = require('../server/src/orchestrator');
const { buildZoneQuery } = require('../server/src/engines/gmapBulk');
const { buildDirectZoneQuery } = require('../server/src/engines/gmapDirect');

test('all 29 umbrellas and 5-country categories/subcategories resolve & pass purity gate', () => {
  for (const u of UMBRELLA_REGISTRY) {
    const subs = tax.getSubvectorsForQuery(u.key, 'IN');
    assert.ok(subs.length > 0, `Umbrella ${u.key} must resolve subvectors`);
    const spec = classifyQuery(u.key, 'IN');
    const ok = passesUniversalPurityGate({
      name: `Apex ${subs[0]}`,
      category: subs[0],
      country: 'IN',
      city: 'Agra',
      source: 'gmap_bulk_rpc',
      placeId: 'ChIJ_umb_test'
    }, spec);
    assert.strictEqual(ok, true, `Umbrella ${u.key} dropped sample lead (${subs[0]})`);
  }

  for (const cc of getEnabledCountryCodes()) {
    const all = tax.getAllCategoriesForCountry(cc);
    for (const sec of all.sectors || []) {
      for (const cat of sec.categories || []) {
        assert.ok(tax.getSubvectorsForQuery(cat.category, cc).length > 0, `Category ${cc}:${cat.category} unresolved`);
        for (const sub of cat.subcategories || []) {
          assert.ok(tax.getSubvectorsForQuery(sub, cc).length > 0, `Subcategory ${cc}:${sub} unresolved`);
          const spec = classifyQuery(sub, cc);
          const ok = passesUniversalPurityGate({
            name: `Prime ${sub}`,
            category: sub,
            country: cc,
            city: 'TestCity',
            source: 'gmap_bulk_rpc',
            placeId: 'ChIJ_sub_test'
          }, spec);
          assert.strictEqual(ok, true, `Subcategory ${cc}:${cat.category}->${sub} failed purity gate (${spec.key})`);
        }
      }
    }
  }
});

test('Master buildZoneQuery & buildDirectZoneQuery never duplicate zone prefix', () => {
  assert.strictEqual(buildZoneQuery('Hospitals', 'Kiraoli', 'Kiraoli, Agra District'), 'Hospitals in Kiraoli, Agra District');
  assert.strictEqual(buildDirectZoneQuery('Doctors', 'Kiraoli', 'Kiraoli, Agra District'), 'Doctors in Kiraoli, Agra District');
  assert.strictEqual(buildZoneQuery('Hospitals', 'Shahganj', 'Agra'), 'Hospitals in Shahganj, Agra');
});

test('rotateZoneQueries & buildZoneExecutionPlan cover subcategories 10+ across zones on 512MB cloud', () => {
  const subs = Array.from({ length: 18 }, (_, i) => `Subcategory ${i + 1}`);
  const visited = new Set();
  for (let z = 0; z < 4; z++) {
    const plan = buildZoneExecutionPlan({ zonesCount: 60, zoneIndex: z, allQueries: subs, effectiveGb: 0.5 });
    assert.ok(plan.gmapZoneQueries.length <= 9, '512MB cloud must cap per-zone queries at <= 9');
    assert.strictEqual(plan.gmapZoneQueries[0], 'Subcategory 1', 'Primary query must stay pinned');
    for (const q of plan.gmapZoneQueries) visited.add(q);
  }
  assert.strictEqual(visited.size, 18, `Expected all 18 subcategories covered across zones, got ${visited.size}`);
  assert.strictEqual(rotateZoneQueries(subs, 1, 9)[0], 'Subcategory 1');
});

test('user_ram_worker structured Google Maps container lead survives client-ingest purity gate', () => {
  const hospSpec = classifyQuery('hospitals', 'IN');
  const keptHosp = passesUniversalPurityGate({
    name: 'Shanti Multi Speciality Hospital',
    category: 'Hospital',
    country: 'IN',
    city: 'Agra',
    source: 'user_ram_worker',
    placeId: 'ChIJ1234567890'
  }, hospSpec);
  assert.strictEqual(keptHosp, true, 'Structured Google Maps hospital container lead from user_ram_worker must survive client-ingest');

  const clinicSpec = classifyQuery('clinics', 'IN');
  const keptClinic = passesUniversalPurityGate({
    name: 'Shanti Medical Clinic',
    category: 'Medical Clinic',
    country: 'IN',
    city: 'Agra',
    source: 'user_ram_worker',
    placeId: 'ChIJ1234567890'
  }, clinicSpec);
  assert.strictEqual(keptClinic, true, 'Structured Google Maps clinic container lead from user_ram_worker must survive client-ingest under clinics');
});
