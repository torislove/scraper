'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { getSubvectorsForQuery } = require('../server/src/taxonomy');
const { DOCTOR_16_BY_COUNTRY, SPECIALIST_NICHES } = require('../server/src/taxonomy/specialists');
const { resolveOsmTagFilter } = require('../server/src/engines/osmPoi');

const COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE'];

test('Computer stores exclude repair services across all 5 markets while computer repair stays service intent', () => {
  for (const cc of COUNTRIES) {
    const subs = getSubvectorsForQuery('computer stores', cc);
    assert.ok(subs.length >= 3, `${cc} missing computer store subvectors`);
    for (const sub of subs) {
      assert.ok(!/repair|support|maintenance/i.test(sub), `${cc} computer stores leaked repair subvector: ${sub}`);
    }
    const spec = classifyQuery('computer stores', cc);
    assert.strictEqual(spec.intentType, 'store');
    assert.strictEqual(passesUniversalPurityGate({ name: 'Micro Center', category: 'Computer store', source: 'gmap_bulk_rpc' }, spec), true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Quick Fix Laptop Repair', category: 'Computer repair service', source: 'gmap_bulk_rpc' }, spec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'SysNet IT Support', category: 'Computer support and services', source: 'gmap_bulk_rpc' }, spec), false);
  }

  const repairSpec = classifyQuery('laptop repair', 'US');
  assert.strictEqual(repairSpec.key, 'computer_repair');
  assert.strictEqual(repairSpec.intentType, 'service');
  assert.strictEqual(passesUniversalPurityGate({ name: 'Quick Fix Laptop Repair', category: 'Computer repair service', source: 'gmap_bulk_rpc' }, repairSpec), true);

  const osmStore = resolveOsmTagFilter('computer stores', 'store');
  assert.ok(Array.isArray(osmStore) && osmStore.some((t) => t.key === 'shop' && t.tags.includes('"computer"')));
  const osmRepair = resolveOsmTagFilter('computer repair', 'service');
  assert.ok(Array.isArray(osmRepair) && osmRepair.some((t) => t.key === 'craft' && t.tags.includes('"electronics_repair"')));
});

test('Hospitals and Doctors cover all exhaustive clinical & surgical specialties without cross-contamination across 5 countries', () => {
  for (const cc of COUNTRIES) {
    const hospSubs = getSubvectorsForQuery('hospitals', cc);
    assert.ok(hospSubs.length >= 16, `${cc} hospitals expected >= 16 hospital subvectors, got ${hospSubs.length}`);
    for (const sub of hospSubs) {
      assert.ok(!/pathology\s*lab|diagnostic\s*(?:centers?|labs)|dental\s*clinics?|dermatology\s*clinics?|physiotherapy/i.test(sub), `${cc} hospitals leaked standalone non-hospital subvector: ${sub}`);
    }

    const hospSpec = classifyQuery('hospitals', cc);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Apollo Super Speciality Hospital', category: 'Hospital', source: 'gmap_bulk_rpc' }, hospSpec), true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Dr. Reddys Dental Clinic', category: 'Dental clinic', source: 'gmap_bulk_rpc' }, hospSpec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Thyrocare Pathology Lab', category: 'Pathology lab', source: 'gmap_bulk_rpc' }, hospSpec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'MedPlus Pharmacy', category: 'Pharmacy', source: 'gmap_bulk_rpc' }, hospSpec), false);

    const docSubs = DOCTOR_16_BY_COUNTRY[cc] || [];
    assert.ok(docSubs.length >= 25, `${cc} doctors expected >= 25 specialties, got ${docSubs.length}`);
    const docQuerySubs = getSubvectorsForQuery('doctors', cc);
    assert.strictEqual(docQuerySubs.length, docSubs.length, `${cc} 'doctors' must return full exhaustive specialty list`);
  }

  const specialistQueries = [
    'general physician', 'cardiologist', 'orthopedic doctor', 'dermatologist',
    'gynecologist', 'pediatrician', 'neurologist', 'ophthalmologist',
    'ent specialist', 'gastroenterologist', 'urologist', 'oncologist',
    'diabetologist', 'pulmonologist', 'psychiatrist', 'physiotherapist',
    'plastic surgeon', 'rheumatologist', 'dietitian', 'ayurveda doctor', 'radiologist'
  ];
  for (const q of specialistQueries) {
    const spec = classifyQuery(q, 'IN');
    assert.ok(spec.key && spec.strictFilterRe, `Specialist query "${q}" missing classifier rule`);
    assert.strictEqual(passesUniversalPurityGate({ name: `Dr. Sharma ${q} Clinic`, category: q, source: 'gmap_bulk_rpc' }, spec), true, `Specialist "${q}" dropped matching lead`);
  }
  assert.ok(SPECIALIST_NICHES.length >= 15);
});

test('Real Estate Agents, Developers, Property Management, Car Dealerships & College Sub-Umbrellas distill cleanly across 5 countries', () => {
  for (const cc of COUNTRIES) {
    for (const q of ['real estate agents', 'property dealers', 'realtors', 'estate agents']) {
      const reSpec = classifyQuery(q, cc);
      assert.strictEqual(reSpec.key, 'real_estate', `${cc} "${q}" should resolve real_estate umbrella, got ${reSpec.key}`);
      assert.strictEqual(passesUniversalPurityGate({ name: 'Knight Frank Property Advisors', category: 'Real estate agency', source: 'gmap_bulk_rpc' }, reSpec), true);
      assert.strictEqual(passesUniversalPurityGate({ name: 'Sri Balaji PG Hostel', category: 'Hostel', source: 'gmap_bulk_rpc' }, reSpec), false);
      assert.strictEqual(passesUniversalPurityGate({ name: 'Asian Paints Hardware Shop', category: 'Hardware store', source: 'gmap_bulk_rpc' }, reSpec), false);
      assert.strictEqual(passesUniversalPurityGate({ name: 'HDFC Bank ATM', category: 'ATM', source: 'gmap_bulk_rpc' }, reSpec), false);
    }
  }

  assert.strictEqual(classifyQuery('real estate developers', 'IN').key, 'real_estate_developers');
  assert.strictEqual(classifyQuery('letting agents', 'GB').key, 'property_management');
  assert.strictEqual(classifyQuery('strata management', 'AU').key, 'property_management');
  assert.strictEqual(classifyQuery('commercial real estate', 'US').key, 'commercial_real_estate');

  const dealerSpec = classifyQuery('car dealership', 'US');
  assert.strictEqual(dealerSpec.key, 'car_dealerships');
  assert.strictEqual(dealerSpec.intentType, 'store');
  assert.strictEqual(passesUniversalPurityGate({ name: 'Suburban Toyota of Troy', category: 'Car dealer', source: 'gmap_bulk_rpc' }, dealerSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Quick Flash Car Wash', category: 'Car wash', source: 'gmap_bulk_rpc' }, dealerSpec), false);

  assert.strictEqual(classifyQuery('law colleges', 'IN').key, 'law_colleges');
  assert.strictEqual(classifyQuery('mba institutes', 'IN').key, 'mba_colleges');
});
