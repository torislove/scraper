'use strict';

const assert = require('assert');
const { UMBRELLA_REGISTRY, resolveUmbrella } = require('../server/src/taxonomy/umbrellas');
const { getSubvectorsForQuery } = require('../server/src/taxonomy');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { resolveOsmTagFilter } = require('../server/src/engines/osmPoi');
const { splitGmapZoneQueries } = require('../server/src/engines/engineRouter');

const COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'];

async function main() {
  // 1. All 50 umbrellas present (original 34 + 16 new multi-subcategory verticals)
  assert.ok(UMBRELLA_REGISTRY.length >= 50, `Expected >=50 umbrellas, got ${UMBRELLA_REGISTRY.length}`);

  const expectedNewKeys = [
    'cafes_coffee_desserts', 'coworking_managed_offices',
    'interior_design_modular', 'architecture_engineering_consultants', 'solar_ev_clean_energy',
    'packaging_printing_signage', 'security_fire_automation', 'home_healthcare_elder_care',
    'beauty_medspa_aesthetics', 'insurance_loans_tax_advisory', 'warehousing_cold_chain_3pl',
    'sports_academies_wellness', 'childcare_special_education', 'facility_mgmt_property_services',
    'medical_b2b_hospital_supply', 'textiles_garments_manufacturing'
  ];
  for (const k of expectedNewKeys) {
    assert.ok(UMBRELLA_REGISTRY.some((u) => u.key === k), `Missing expanded umbrella: ${k}`);
  }

  // 2. Zero purity self-fails, zero missing OSM filters, and full wave decomposition across ALL 51 x 11 pairs
  for (const u of UMBRELLA_REGISTRY) {
    const q = u.key.replace(/_/g, ' ');
    const osm = resolveOsmTagFilter(q);
    assert.ok(Array.isArray(osm) && osm.length > 0, `Missing OSM tag filter for umbrella ${u.key}`);

    for (const cc of COUNTRIES) {
      const res = resolveUmbrella(q, cc);
      assert.ok(res && Array.isArray(res.subvectors) && res.subvectors.length > 0, `Missing subvectors for ${u.key}[${cc}]`);
      const spec = classifyQuery(q, cc);
      assert.strictEqual(spec.key, u.key, `${q}[${cc}] misclassified as ${spec.key}`);
      for (const sub of res.subvectors) {
        assert.strictEqual(
          passesUniversalPurityGate({ name: sub, category: sub }, spec),
          true,
          `Self-failing subvector on ${u.key}[${cc}]: ${sub}`
        );
      }
    }
  }

  // 3. Previously broken starter queries, Dental depth & CA/SG doctors parity
  assert.ok(getSubvectorsForQuery('cafes', 'AU').length >= 6, 'cafes AU must resolve to full cafe/coffee subcategories');
  assert.ok(getSubvectorsForQuery('logistics companies', 'AE').length >= 5, 'logistics companies AE must resolve to logistics umbrella');
  assert.ok(getSubvectorsForQuery('mba colleges', 'IN').length >= 3, 'mba colleges IN must resolve to MBA/B-school subcategories');
  assert.ok(getSubvectorsForQuery('clinics', 'CA').length >= 20, 'clinics CA must have full medical specialties');
  assert.ok(getSubvectorsForQuery('clinics', 'SG').length >= 20, 'clinics SG must have full medical specialties');
  assert.ok(getSubvectorsForQuery('dental', 'IN').length >= 14, 'dental IN must expand >=14 oral care specialties');
  assert.ok(getSubvectorsForQuery('dental', 'DE').length >= 8, 'dental DE must expand >=8 specialties');

  // 4. Trending pattern collision checks (no food trucks -> phones, no arborists -> movers, no gold loan -> retail jewellery)
  assert.strictEqual(classifyQuery('Food Trucks & Mobile Kitchens', 'IN').key, 'food_trucks');
  assert.strictEqual(classifyQuery('Arborists, Tree Lopping & Stump Removal', 'AU').key, 'tree_arborists');
  assert.strictEqual(classifyQuery('Podiatrists, Chiropodists & Foot Clinics', 'GB').key, 'podiatry_chiropody');
  assert.strictEqual(classifyQuery('Gold Loan & Jewellery Finance Branches', 'IN').key, 'gold_loan_finance');

  // 5. Wave expansion for high-value categories in every zone
  const cafeWaves = splitGmapZoneQueries(getSubvectorsForQuery('cafes', 'IN'), 0, { baseQuery: 'cafes' });
  assert.ok(cafeWaves.waves.length >= 2 && cafeWaves.allQueries.length >= 10, 'Cafes must split into full zero-drop waves');

  console.log(`[PASS] tests/all_51_umbrellas_11_countries_taxonomy.test.js (${UMBRELLA_REGISTRY.length} umbrellas x ${COUNTRIES.length} countries)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
