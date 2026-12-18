'use strict';

const assert = require('assert');
const { getCachedDomainContacts, setCachedDomainContacts } = require('../../src/services/domainContactCache');
const { foldCampusSubEntities } = require('../../src/services/subEntityFolder');
const { computeQualityScore } = require('../../src/services/localityMapper');
const { resolveCanonicalSubcategory } = require('../../src/services/canonicalSubcategory');
const { classifyQuery } = require('../../src/taxonomy/classifier');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Final Hardening Suite (SQLite Cache, Sub-Entity Fold, Honest Score) ===');

check('7-day domain contact cache stores & retrieves emails/phones/socials', () => {
  const dom = `test-${Date.now()}.example.ac.in`;
  setCachedDomainContacts(dom, {
    emails: ['info@' + dom],
    mobilePhone: '+91 98495 19527',
    instagram: 'https://instagram.com/testcollege'
  });
  const got = getCachedDomainContacts('www.' + dom);
  assert.ok(got);
  assert.strictEqual(got.emails[0], 'info@' + dom);
  assert.strictEqual(got.mobilePhone, '+91 98495 19527');
  assert.strictEqual(got.instagram, 'https://instagram.com/testcollege');
});

check('foldCampusSubEntities inherits phone from Vignan U- Block & VVIT: S & H Block then drops noise', () => {
  const res = foldCampusSubEntities([
    { name: 'Vignan University', lat: 16.233, lng: 80.550, phone: '', landlinePhone: '', website: 'https://vignan.ac.in' },
    { name: 'Vignan U- Block', lat: 16.2335, lng: 80.5505, phone: '0863 234 4700', landlinePhone: '0863 234 4700' },
    { name: 'VVIT University', lat: 16.344, lng: 80.525, phone: '', landlinePhone: '' },
    { name: 'VVIT: S & H Block', lat: 16.3444, lng: 80.5252, phone: '0863 229 3336', landlinePhone: '0863 229 3336' },
    { name: 'ANU South (Lh) Gate', lat: 16.375, lng: 80.526, phone: '' }
  ]);
  assert.strictEqual(res.kept.length, 2);
  assert.strictEqual(res.droppedCount, 3);
  assert.strictEqual(res.foldedCount, 2);
  const vignan = res.kept.find((l) => /vignan/i.test(l.name));
  const vvit = res.kept.find((l) => /vvit/i.test(l.name));
  assert.strictEqual(vignan.landlinePhone, '0863 234 4700');
  assert.strictEqual(vvit.landlinePhone, '0863 229 3336');
});

check('Honest Quality Score never gives mobileVerified="No" bonus points or inflated 80 without email/mobile', () => {
  const shallow = computeQualityScore({
    name: 'Some College',
    mobileVerified: 'No',
    phone: '0863 234 4700',
    landlinePhone: '0863 234 4700',
    website: 'https://example.ac.in',
    address: 'Guntur, AP',
    pincode: '522001',
    rating: 4.2,
    reviewsCount: 35
  });
  assert.ok(shallow < 55, `Expected honest score <55 without mobile/email/socials, got ${shallow}`);
  const full = computeQualityScore({
    name: 'Top College',
    mobilePhone: '+91 98495 19527',
    mobileVerified: 'Yes',
    email: 'info@top.ac.in',
    website: 'https://top.ac.in',
    instagram: 'https://instagram.com/top',
    facebook: 'https://facebook.com/top',
    linkedin: 'https://linkedin.com/company/top',
    youtube: 'https://youtube.com/@top',
    address: 'Brodipet, Guntur',
    pincode: '522002',
    rating: 4.8,
    reviewsCount: 150
  });
  assert.strictEqual(full, 92);
});

check('resolveCanonicalSubcategory overrides mismatched query label when business name states exact specialty', () => {
  const collegesSpec = classifyQuery('Colleges');
  const jr = resolveCanonicalSubcategory(
    { name: 'B.H Hindu Girls jr College', category: 'University' },
    collegesSpec, 'Colleges', 'University'
  );
  assert.match(jr, /intermediate|junior/i, `Expected Junior/Intermediate, got: ${jr}`);

  const pharm = resolveCanonicalSubcategory(
    { name: 'Vignan Pharmacy College', category: 'College' },
    collegesSpec, 'Colleges', 'University'
  );
  assert.match(pharm, /pharmacy/i, `Expected Pharmacy, got: ${pharm}`);

  const engg = resolveCanonicalSubcategory(
    { name: 'Narayana Engineering College', category: 'College' },
    collegesSpec, 'Colleges', 'University'
  );
  assert.match(engg, /engineering/i, `Expected Engineering, got: ${engg}`);

  const univ = resolveCanonicalSubcategory(
    { name: 'Vignan University', category: 'University' },
    collegesSpec, 'Colleges', 'University'
  );
  assert.match(univ, /universit/i, `Expected Universities, got: ${univ}`);

  const hospSpec = classifyQuery('Hospitals');
  const eye = resolveCanonicalSubcategory(
    { name: 'City Eye Hospital', category: 'Hospital' },
    hospSpec, 'Hospitals', 'Multi-Speciality Hospitals'
  );
  assert.match(eye, /eye|ophthalm/i, `Expected Eye Hospital, got: ${eye}`);
});

console.log(`ALL ${passed} TESTS PASSED!`);
