'use strict';

/**
 * Exhaustive Regression Suite:
 *  1. Macro "Educational Institutions" umbrella across 11 sovereign countries.
 *  2. India State-Wide +2 / Pre-University / School designations (Karnataka PU,
 *     AP/TS Junior & ZPHS/Gurukulam, TN/KL HSS & VHSE, UP/BR Inter Colleges,
 *     Delhi Sarvodaya, KV, JNV, Sainik, CM Rise, SAGES, OAV).
 *  3. All 16 college/school tiers: Engineering, Medical/Dental/Nursing/Pharmacy/AYUSH,
 *     Degree, MBA, Law, ITI/Vocational, B.Ed Teacher Training, Agriculture/Vet,
 *     Design/Media, Preschools, Special Education, Religious Seminaries, Coaching.
 *  4. OSM POI tag lookup + Shared Client Taxonomy UI parity + City & Master Dispatch.
 */

const assert = require('assert');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { getSubvectorsForQuery } = require('../server/src/taxonomy');
const { resolveQuerySync } = require('../server/src/taxonomy/universalBrain');
const { normalizeScrapeIntent } = require('../server/src/services/queryNormalizer');
const { resolveOsmTagFilter } = require('../server/src/engines/osmPoi');
const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');

(async () => {
  // 1. Typo & intent normalization parity across backend & frontend
  const n1 = normalizeScrapeIntent({ query: 'educatiosnl eintituitons in bngalore', country: 'IN' });
  assert.strictEqual(n1.query, 'educational institutions');
  assert.strictEqual(n1.location, 'Bengaluru');

  const n2 = normalizeScrapeIntent({ query: 'engenenring coolges in ballri', country: 'IN' });
  assert.strictEqual(n2.query, 'engineering colleges');
  assert.strictEqual(n2.location, 'Ballari');

  // 2. Macro "educational institutions" across all 5 core + 6 extended countries
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG']) {
    const spec = classifyQuery('educational institutions', cc);
    assert.strictEqual(spec.key, 'educational_institutions', `country=${cc} expected educational_institutions, got ${spec.key}`);
    assert.strictEqual(spec.intentType, 'venue', `country=${cc} must classify as venue`);
    assert.ok(Array.isArray(spec.subvectors) && spec.subvectors.length >= 3, `country=${cc} missing subvectors`);
  }

  // "educational institutions" accepts BOTH K-12 schools and PU/Engineering/ITI/Universities,
  // while rejecting bookstore / computer shop / driving school / rice wholesaler noise.
  const eduSpec = classifyQuery('educational institutions', 'IN');
  assert.strictEqual(passesUniversalPurityGate({ name: 'Delhi Public School', category: 'CBSE School', source: 'gmap_bulk_rpc', placeId: '1' }, eduSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'National PU College', category: 'Pre-University College', source: 'gmap_bulk_rpc', placeId: '2' }, eduSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Govt ITI Institute', category: 'Industrial Training Institute', source: 'gmap_bulk_rpc', placeId: '3' }, eduSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'RV College of Engineering', category: 'Engineering College', source: 'gmap_bulk_rpc', placeId: '4' }, eduSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Sri Sai Book Store', category: 'Book store', source: 'gmap_bulk_rpc', placeId: '5' }, eduSpec), false);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Maruti Driving School', category: 'Driving school', source: 'gmap_bulk_rpc', placeId: '6' }, eduSpec), false);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Dell Exclusive Store', category: 'Computer store', source: 'gmap_bulk_rpc', placeId: '7' }, eduSpec), false);

  // 3. India state-wide +2 / Pre-University & School systems
  const puSpec = classifyQuery('pu colleges', 'IN');
  assert.strictEqual(puSpec.key, 'intermediate_colleges');
  assert.strictEqual(passesUniversalPurityGate({ name: 'MES PU College', category: 'Pre-University College', source: 'gmap_bulk_rpc', placeId: 'p1' }, puSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Narayana Junior College', category: 'Junior College', source: 'gmap_bulk_rpc', placeId: 'p2' }, puSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Govt VHSE Plus Two School', category: 'Higher Secondary School', source: 'gmap_bulk_rpc', placeId: 'p3' }, puSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Little Kids Playschool', category: 'Preschool', source: 'gmap_bulk_rpc', placeId: 'p4' }, puSpec), false);

  const govtResSpec = classifyQuery('kendriya vidyalaya', 'IN');
  assert.strictEqual(govtResSpec.key, 'residential_govt_schools');
  assert.strictEqual(passesUniversalPurityGate({ name: 'Kendriya Vidyalaya No. 1', category: 'Central School', source: 'gmap_bulk_rpc', placeId: 'k1' }, govtResSpec), true);
  assert.ok(classifyQuery('sainik school', 'IN').key === 'residential_govt_schools');
  assert.ok(classifyQuery('sarvodaya vidyalaya', 'IN').key === 'residential_govt_schools');
  assert.ok(classifyQuery('zphs', 'IN').key === 'residential_govt_schools');
  assert.ok(classifyQuery('cm rise school', 'IN').key === 'residential_govt_schools');
  assert.ok(classifyQuery('swami atmanand school', 'IN').key === 'residential_govt_schools');

  // 4. All specialized college & school disciplines + Universal Brain FTS5 lookup
  const expectedKeys = [
    ['preschools', 'preschools'],
    ['engineering colleges', 'engineering_colleges'],
    ['medical colleges', 'medical_colleges'],
    ['ayush college', 'medical_colleges'],
    ['nursing colleges', 'medical_colleges'],
    ['pharmacy colleges', 'medical_colleges'],
    ['degree colleges', 'degree_colleges'],
    ['law colleges', 'law_colleges'],
    ['mba colleges', 'mba_colleges'],
    ['iti colleges', 'iti_vocational'],
    ['b.ed college', 'teacher_training_colleges'],
    ['agricultural college', 'agricultural_vet_colleges'],
    ['fashion design college', 'design_media_arts_colleges'],
    ['special education school', 'special_education_schools'],
    ['gurukuls', 'religious_seminaries']
  ];
  for (const [q, expKey] of expectedKeys) {
    const cls = classifyQuery(q, 'IN');
    assert.strictEqual(cls.key, expKey, `classifyQuery("${q}") expected "${expKey}", got "${cls.key}"`);
    const brain = resolveQuerySync(q, 'IN');
    assert.ok(brain && brain.subvectors.length > 0, `universalBrain("${q}") missing subvectors`);
  }

  // Country-specific subvector checks
  const usCols = getSubvectorsForQuery('colleges', 'US').join(' ');
  assert.ok(/Community.*Junior Colleges/i.test(usCols) && /HBCU|Liberal Arts/i.test(usCols), 'US colleges localization missing');
  const gbSch = getSubvectorsForQuery('schools', 'GB').join(' ');
  assert.ok(/Grammar/i.test(gbSch) && /Sixth Form/i.test(gbSch), 'GB schools localization missing');
  const auVoc = getSubvectorsForQuery('iti colleges', 'AU').join(' ');
  assert.ok(/TAFE/i.test(auVoc) && /RTO/i.test(auVoc), 'AU TAFE/RTO localization missing');
  const aeSch = getSubvectorsForQuery('schools', 'AE').join(' ');
  assert.ok(/British/i.test(aeSch) && /MOE/i.test(aeSch), 'AE MOE/British localization missing');

  // 5. OSM POI tags preserve 'schools' & map new education categories
  const flatTags = (clauses) => (Array.isArray(clauses) ? clauses.flatMap((c) => c.tags || []) : []);
  const osmSch = flatTags(resolveOsmTagFilter('schools', 'venue'));
  assert.strictEqual(osmSch.includes('"school"'), true);
  assert.strictEqual(osmSch.includes('"college"'), false);

  const osmEdu = flatTags(resolveOsmTagFilter('educational institutions', 'venue'));
  assert.ok(osmEdu.includes('"school"') && osmEdu.includes('"college"') && osmEdu.includes('"university"'));

  const osmPu = flatTags(resolveOsmTagFilter('pu colleges', 'venue'));
  assert.ok(osmPu.includes('"college"') && osmPu.includes('"school"'));

  // 6. Client & Master Dispatch Plan for PU Colleges & Educational Institutions
  const clientDispatch = await prepareCategoryZoneDispatch({
    query: 'Educational Institutions',
    location: 'Bengaluru',
    country: 'IN',
    zoneMode: 'all'
  });
  assert.strictEqual(clientDispatch.dispatchReady, true);
  assert.ok(clientDispatch.queriesToRun.some((q) => /PU Colleges/i.test(q)), 'Client IN Educational Institutions must include PU Colleges');

  const masterDispatch = await prepareCategoryZoneDispatch({
    query: 'PU Colleges',
    location: 'Ballari District',
    country: 'IN',
    scope: 'district',
    isMaster: true,
    zoneMode: 'all'
  });
  assert.strictEqual(masterDispatch.dispatchReady, true);
  assert.ok(masterDispatch.totalZones >= 20, 'Master Ballari PU Colleges dispatch expected >=20 zones');

  // 7. Shared Frontend Taxonomy parity check
  const feTax = await import('../shared/data/taxonomyClient.js');
  assert.strictEqual(feTax.classifyClientQuery('educational institutions', 'IN').umbrella.key, 'educational_institutions');
  assert.strictEqual(feTax.classifyClientQuery('pu colleges', 'IN').umbrella.key, 'intermediate_colleges');
  assert.strictEqual(feTax.classifyClientQuery('b.ed colleges', 'IN').umbrella.key, 'teacher_training_colleges');
  assert.strictEqual(feTax.classifyClientQuery('iti colleges', 'IN').umbrella.key, 'iti_vocational');

  console.log('India state-wide + all-country Education & Colleges E2E tests PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
