'use strict';

const assert = require('assert');
const { sanitizeCsvCell, sanitizePublicZone } = require('../../src/services/leadSanitizer');
const { passesGeoBoundaryGate } = require('../../src/services/geoBoundaryGate');
const { passesUniversalPurityGate, classifyQuery } = require('../../src/taxonomy/classifier');
const { resolveCanonicalSubcategory } = require('../../src/services/canonicalSubcategory');
const { normalizeLead } = require('../../src/engines/contract');
const { resolveCleanClientZone } = require('../../src/services/localityMapper');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Universal Guntur Audit Regression Suite ===');

// 1. Multi-phone CSV formula-injection guard
check('Multi-phone cell has no leading apostrophe', () => {
  assert.strictEqual(sanitizeCsvCell('+91 84648 00029, +91 90591 11944'), '+91 84648 00029, +91 90591 11944');
  assert.strictEqual(sanitizeCsvCell('+91 98495 19527'), '+91 98495 19527');
});
check('Actual formula injection is still neutralized', () => {
  assert.strictEqual(sanitizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.strictEqual(sanitizeCsvCell('+cmd|calc'), "'+cmd|calc");
  assert.strictEqual(sanitizeCsvCell('@HYPERLINK("http://x")'), "'@HYPERLINK(\"http://x\")");
});

// 2. Education Subcategory Classification (Pharmacy vs Nursing, Jr College, Fallback)
const colSpec = classifyQuery('colleges', 'IN');
check('Pharmacy college maps to Pharmacy Colleges (never Nursing)', () => {
  const sub = resolveCanonicalSubcategory({ name: 'Vignan Pharmacy College', category: 'College' }, colSpec, 'colleges');
  assert.match(sub, /pharmacy/i);
  assert.doesNotMatch(sub, /nursing/i);
});
check('St. Xavier Institute of Pharmacy & CLPT map to Pharmacy Colleges', () => {
  assert.match(resolveCanonicalSubcategory({ name: 'St. Xavier Institute of Pharmacy', category: 'College' }, colSpec, 'colleges'), /pharmacy/i);
  assert.match(resolveCanonicalSubcategory({ name: 'CLPT Guntur', category: 'College' }, colSpec, 'colleges'), /pharmacy/i);
});
check('B.H Hindu Girls jr College maps to Intermediate/Junior Colleges (never Universities)', () => {
  const sub = resolveCanonicalSubcategory({ name: 'B.H Hindu Girls jr College', category: 'College' }, colSpec, 'colleges');
  assert.match(sub, /intermediate|junior/i);
  assert.doesNotMatch(sub, /universit/i);
});
check('Guntur Engineering College maps to Engineering', () => {
  const sub = resolveCanonicalSubcategory({ name: 'Guntur Engineering College', category: 'College' }, colSpec, 'colleges');
  assert.match(sub, /engineering/i);
});
check('Unclassified college never defaults blindly to Universities', () => {
  const sub = resolveCanonicalSubcategory({ name: "ST. MARY'S GROUP", category: 'College' }, colSpec, 'colleges');
  assert.doesNotMatch(sub, /universit/i);
});

// 3. Strict 3-digit PIN / District Geo-Fence
check('Madanapalle 517325 & East Godavari 533449 rejected for Guntur city sweep', () => {
  const g1 = passesGeoBoundaryGate(
    { name: 'Naidu College', address: 'Naidu Colony, Madanapalle, Andhra Pradesh 517325', pincode: '517325', state: 'Andhra Pradesh', country: 'IN' },
    { country: 'IN', targetCity: 'Guntur', targetState: 'Andhra Pradesh', scope: 'city' }
  );
  assert.strictEqual(g1.ok, false);
  const g2 = passesGeoBoundaryGate(
    { name: 'Chebrolu College', address: 'Chebrolu, East Godavari, Andhra Pradesh 533449', pincode: '533449', state: 'Andhra Pradesh', country: 'IN' },
    { country: 'IN', targetCity: 'Guntur', targetState: 'Andhra Pradesh', scope: 'city' }
  );
  assert.strictEqual(g2.ok, false);
  const gOk = passesGeoBoundaryGate(
    { name: 'Vignan University', address: 'Vadlamudi, Guntur, Andhra Pradesh 522213', pincode: '522213', state: 'Andhra Pradesh', country: 'IN' },
    { country: 'IN', targetCity: 'Guntur', targetState: 'Andhra Pradesh', scope: 'city' }
  );
  assert.strictEqual(gOk.ok, true);
});

// 4. SERP Listicles, Non-Colleges & Campus Sub-Entity Rejection
const badTitles = [
  { name: '20+ Colleges near me in Chowdavaram', category: 'College' },
  { name: 'India .All states, Districts,Villages,Schools,Colleges,Maps', category: 'College' },
  { name: 'Top Business Schools', category: 'College' },
  { name: 'Schools & Colleges in Enamadala, Guntur', category: 'College' },
  { name: 'College Road (Guntur 01) Sub Post Office', category: 'Post office' },
  { name: 'SBI Branch Jkc College Road', category: 'Bank' },
  { name: 'RTO GUNTUR/ RTA GUNTUR', category: 'Department of motor vehicles' },
  { name: 'Suzuki Motorcycle', category: 'Two wheeler dealer' },
  { name: 'Vignan U- Block', category: 'University' },
  { name: 'ANU South (Lh) Gate', category: 'University' },
  { name: 'Open Air Theatre', category: 'Auditorium' },
  { name: 'Herbal Garden', category: 'Garden' },
  { name: 'ANU Guest House', category: 'Guest house' },
  { name: 'ECE DEPARTMENT OF KHIT', category: 'College' },
  { name: 'Guntur Medical College mens hostel', category: 'Student dormitory' },
  { name: 'ABROAD CAMPUS | Overseas Education Consultant', category: 'Educational consultant' }
];
for (const item of badTitles) {
  check(`Rejects noise: ${item.name}`, () => {
    assert.strictEqual(passesUniversalPurityGate(item, colSpec), false);
  });
}

// 5. Redirect URL unwrap & leading address junk cleanup
check('Unwraps google.com/url?sa=t redirect and strips leading quote-dash in address', () => {
  const lead = normalizeLead({
    name: 'Test College',
    website: 'https://www.google.com/url?sa=t&url=https%3A%2F%2Fexample.ac.in%2F',
    address: "'-Chennai Highway Chowdavaram, Guntur, Andhra Pradesh 522019",
    city: 'Guntur',
    country: 'IN'
  }, 'gmap_direct_rpc');
  assert.strictEqual(lead.website, 'https://example.ac.in/');
  assert.ok(!lead.address.startsWith("'-"), `Bad address: ${lead.address}`);
});

// 6. Zone / Ward cleanup (Plus Codes, landmarks, Arabic/Urdu, Commercial Zone stub)
check('Cleans Plus Codes, landmarks, Urdu script, and eliminates Commercial Zone stub', () => {
  const z1 = resolveCleanClientZone({ locality: '8FG7+88X', area: 'near janasena party office', city: 'Guntur', country: 'IN' }, { cityName: 'Guntur', countryCode: 'IN' });
  assert.strictEqual(z1.zone, 'Guntur Urban Area');
  const z2 = resolveCleanClientZone({ locality: 'انگالو', area: 'Amaravati Rd', city: 'Guntur', country: 'IN' }, { cityName: 'Guntur', countryCode: 'IN' });
  assert.strictEqual(z2.zone, 'Guntur Urban Area');
  const z3 = sanitizePublicZone({ name: 'Grid Sector 3', isInternalGrid: true, country: 'IN' });
  assert.notStrictEqual(z3.name, 'Commercial Zone');
});

console.log(`ALL ${passed} TESTS PASSED!`);
