'use strict';

const assert = require('assert');
const { planZoneEngineDispatch, isPureHospitalsQuery } = require('../server/src/engines/engineRouter');
const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
const { resolveCanonicalSubcategory, SUBCATEGORY_HINT_RULES } = require('../server/src/services/canonicalSubcategory');
const { prepareCategoryZoneDispatch, TOP_PREWARM_TARGETS } = require('../server/src/services/dispatchPlanner');

async function main() {
  // 1. Strict Hospitals vs Doctors separation
  assert.strictEqual(isPureHospitalsQuery('hospitals'), true);
  assert.strictEqual(isPureHospitalsQuery('multispeciality hospitals'), true);
  assert.strictEqual(isPureHospitalsQuery('nursing homes'), true);
  assert.strictEqual(isPureHospitalsQuery('dental hospitals'), false);
  assert.strictEqual(isPureHospitalsQuery('eye hospitals'), false);
  assert.strictEqual(isPureHospitalsQuery('doctors'), false);
  assert.strictEqual(isPureHospitalsQuery('hospitals with doctors'), false);

  const hospPlan = planZoneEngineDispatch({ category: 'hospitals', queries: ['hospitals'], countryCode: 'IN' });
  assert.strictEqual(hospPlan.includeDoctors, false, 'Pure hospitals MUST set includeDoctors=false');
  const dentalPlan = planZoneEngineDispatch({ category: 'dental hospitals', queries: ['dental hospitals'], countryCode: 'IN' });
  assert.strictEqual(dentalPlan.includeDoctors, true, 'Specialty dental hospitals MUST include specialty-filtered doctors');
  const docPlan = planZoneEngineDispatch({ category: 'doctors', queries: ['doctors'], countryCode: 'IN' });
  assert.strictEqual(docPlan.includeDoctors, true, 'Doctors search MUST include doctors');

  // 2. Canonical entityType preserved & inferred cleanly through sanitizePublicLead
  const docClean = sanitizePublicLead({ name: 'Dr. Ramesh Kumar', entityType: 'individual', city: 'Guntur', country: 'IN' });
  assert.strictEqual(docClean.entityType, 'doctor');
  const drEstabClean = sanitizePublicLead({ name: 'Dr. Agarwals Eye Hospital', city: 'Hyderabad', country: 'IN' });
  assert.strictEqual(drEstabClean.entityType, 'establishment', 'Dr.-named hospital must remain establishment');
  const drPersonClean = sanitizePublicLead({ name: 'Dr. Anitha Rao', city: 'Tenali', country: 'IN' });
  assert.strictEqual(drPersonClean.entityType, 'doctor', 'Bare Dr. name must classify as doctor');
  const hospClean = sanitizePublicLead({ name: 'Apollo Spectra Hospitals', entityType: 'establishment', city: 'Hyderabad', country: 'IN' });
  assert.strictEqual(hospClean.entityType, 'establishment');

  // 3. Expanded SUBCATEGORY_HINT_RULES covers 12+ global umbrellas cleanly
  const coveredKeys = new Set(SUBCATEGORY_HINT_RULES.map((r) => r.key));
  for (const k of ['hospitals', 'colleges', 'electrical_trades', 'dental', 'doctors', 'schools', 'plumbers', 'lawyers', 'accountants', 'restaurants', 'hotels', 'real_estate', 'photographers', 'software_it', 'salons', 'automotive']) {
    assert.ok(coveredKeys.has(k), `SUBCATEGORY_HINT_RULES missing umbrella: ${k}`);
  }

  assert.strictEqual(
    resolveCanonicalSubcategory(
      { name: 'Smile Align Orthodontic & Braces Studio', category: 'Dental clinic' },
      { key: 'dental', subvectors: ['Dental Clinics', 'Orthodontists & Braces', 'Dental Implants & Root Canal'] },
      'dental clinics'
    ),
    'Orthodontists & Braces'
  );
  assert.strictEqual(
    resolveCanonicalSubcategory(
      { name: 'Apex Heart Cardiologist', category: 'Doctor' },
      { key: 'doctors', subvectors: ['General Physician', 'Cardiology Specialists', 'Orthopedic Specialists'] },
      'doctors'
    ),
    'Cardiology Specialists'
  );
  assert.strictEqual(
    resolveCanonicalSubcategory(
      { name: 'Delhi Public CBSE School', category: 'School' },
      { key: 'schools', subvectors: ['High Schools', 'CBSE Schools', 'Preschools & Montessori'] },
      'schools'
    ),
    'CBSE Schools'
  );
  assert.strictEqual(
    resolveCanonicalSubcategory(
      { name: 'LexCorp Corporate Law Chambers', category: 'Lawyer' },
      { key: 'lawyers', subvectors: ['Civil Advocates', 'Corporate & Startup Lawyers', 'Criminal Defense'] },
      'lawyers'
    ),
    'Corporate & Startup Lawyers'
  );
  assert.strictEqual(
    resolveCanonicalSubcategory(
      { name: 'Roast & Bean Coffee Cafe', category: 'Restaurant' },
      { key: 'restaurants', subvectors: ['Family Restaurants', 'Cafes & Coffee Houses', 'Bakeries'] },
      'restaurants'
    ),
    'Cafes & Coffee Houses'
  );

  // 4. Prewarm targets cover all 5 core countries and >=15 global cities/districts
  assert.ok(TOP_PREWARM_TARGETS.length >= 15, 'Must define >=15 top global prewarm targets');
  const ccSet = new Set(TOP_PREWARM_TARGETS.map((t) => t.country));
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
    assert.ok(ccSet.has(cc), `TOP_PREWARM_TARGETS missing country ${cc}`);
  }

  // 5. Real named City vs Master zone plans (0 fake stubs, 0 duplicate names)
  const FAKE_ZONE_RE = /\b(?:commercial\s+zone|urban\s+zone|grid\s+sector|north\s+zone\s*\d+|south\s+zone\s*\d+)\b/i;
  for (const [loc, cc, isMaster] of [
    ['Tenali', 'IN', false],
    ['Guntur', 'IN', false],
    ['Guntur District', 'IN', true]
  ]) {
    const plan = await prepareCategoryZoneDispatch({
      query: 'hospitals',
      location: loc,
      country: cc,
      scope: isMaster ? 'district' : 'city',
      isMaster
    });
    assert.ok(plan.ok && plan.totalZones >= 5, `${loc} should resolve >=5 real zones (got ${plan.totalZones})`);
    const seenNames = new Set();
    for (const z of plan.zones) {
      assert.ok(!FAKE_ZONE_RE.test(z.name), `Synthetic zone leaked in ${loc}: ${z.name}`);
      const k = z.name.toLowerCase();
      assert.ok(!seenNames.has(k), `Duplicate zone in ${loc}: ${z.name}`);
      seenNames.add(k);
    }
  }

  console.log('global_taxonomy_hospitals_vs_doctors_zones: PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
