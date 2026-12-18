'use strict';

/**
 * server/scripts/tests/engine_routing_and_all_vendors.test.js
 * Comprehensive verification matrix for:
 *  1. Live, CSV & canonical searched sub-category visibility (never overwritten by container "Hospital"/"College"/"Electrician").
 *  2. 32+ Hospital sub-categories & inpatient vs retail/doctor-only clinic purity across 5 markets.
 *  3. Specialized college taxonomies (Pharmacy, Nursing, Dental, AYUSH, Hotel Management, Medical, PU, Degree) & customer niche routing.
 *  4. Intent-aware engineRouter (gmapBulk vs gmapDirect split, AE 2GIS, GB Companies House, AU ABR, pure-hospitals doctor exclusion, socialDorks gating).
 *  5. Secondary engine hardening (OSM hostel/event splits, generic office removal, Photon generic tag guard).
 *  6. 0/33 umbrella subvector self-rejections across IN/US/GB/AU/AE + cross-domain boundary probes.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const { resolveCanonicalSubcategory } = require('../../src/services/canonicalSubcategory');
const { UMBRELLA_REGISTRY, HOSPITAL_SUBS_BY_COUNTRY, resolveUmbrella } = require('../../src/taxonomy/umbrellas');
const { classifyQuery, passesUniversalPurityGate } = require('../../src/taxonomy/classifier');
const { resolveOsmTagFilter } = require('../../src/engines/osmPoi');
const {
  isPureHospitalsQuery,
  shouldRunSocialDorks,
  shouldRunTwoGis,
  shouldRunCompanyRegistry,
  splitGmapZoneQueries,
  planZoneEngineDispatch
} = require('../../src/engines/engineRouter');

async function loadSharedTaxonomyModule() {
  return import(pathToFileURL(path.resolve(__dirname, '../../../shared/data/leadDisplayTaxonomy.js')).href);
}

describe('Engine Routing, Sub-Category Visibility & All-Vendor Taxonomy Suite', () => {
  it('1. Preserves searched sub-categories over generic container category (Hospitals / Colleges / Electricians)', async () => {
    const { getLeadDisplayTaxonomy } = await loadSharedTaxonomyModule();

    const specHosp = classifyQuery('hospitals', 'IN');
    const subHosp = resolveCanonicalSubcategory(
      { name: 'Lotus Heart Institute & Hospital', category: 'Hospital' },
      specHosp,
      'hospitals',
      'Cardiac & Heart Care Hospitals'
    );
    assert.strictEqual(subHosp, 'Cardiac & Heart Care Hospitals');

    const tax = getLeadDisplayTaxonomy(
      {
        name: 'Lotus Heart Institute & Hospital',
        query: 'hospitals',
        category: 'Hospital',
        matchedSubcategory: 'Cardiac & Heart Care Hospitals',
        subcategory: 'Cardiac & Heart Care Hospitals'
      },
      'hospitals'
    );
    assert.strictEqual(tax.umbrellaLabel, 'Hospitals');
    assert.strictEqual(tax.businessIntent, 'Hospitals');
    assert.strictEqual(tax.subcategory, 'Cardiac & Heart Care Hospitals');
    assert.strictEqual(tax.category, 'Hospital');

    const colTax = getLeadDisplayTaxonomy(
      {
        name: 'Deccan School of Pharmacy',
        query: 'colleges',
        category: 'College',
        matchedSubcategory: 'Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)'
      },
      'colleges'
    );
    assert.strictEqual(colTax.umbrellaLabel, 'Colleges & Universities');
    assert.strictEqual(colTax.subcategory, 'Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)');
    assert.strictEqual(colTax.category, 'College');
  });

  it('2. Expands 32+ Hospital sub-categories & enforces inpatient hospital purity', () => {
    for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
      assert.ok(Array.isArray(HOSPITAL_SUBS_BY_COUNTRY[cc]), `Missing HOSPITAL_SUBS_BY_COUNTRY[${cc}]`);
      assert.ok(HOSPITAL_SUBS_BY_COUNTRY[cc].length >= 16, `Expected comprehensive hospital specialties in ${cc}`);
    }
    assert.ok(HOSPITAL_SUBS_BY_COUNTRY.IN.length >= 30, 'India hospitals should cover 30+ specialties');

    const hospSpec = classifyQuery('hospitals', 'IN');
    assert.strictEqual(hospSpec.key, 'hospitals');

    // Accept genuine specialty & teaching hospitals
    assert.strictEqual(passesUniversalPurityGate({ name: 'Kunte Maternity and Nursing Home', category: 'Hospital', source: 'gmap_bulk_rpc', placeId: 'h1' }, hospSpec), true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Sarojini Naidu Medical College & Hospital', category: 'Medical school', source: 'gmap_bulk_rpc', placeId: 'h2' }, hospSpec), true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Saraswat Eye & Dental Hospital', category: 'Eye care center', source: 'gmap_bulk_rpc', placeId: 'h3' }, hospSpec), true);

    // Reject stores, bare single-room clinics & bare doctors
    assert.strictEqual(passesUniversalPurityGate({ name: 'M.L.J Aayurvedic Store', category: 'General hospital', source: 'gmap_bulk_rpc', placeId: 'h4' }, hospSpec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Azad Ortho Clinic', category: 'Sexologist', source: 'gmap_bulk_rpc', placeId: 'h5' }, hospSpec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Dr. Ashish Gupta', category: 'Dentist', source: 'gmap_bulk_rpc', placeId: 'h6' }, hospSpec), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Agra Dental Clinic', category: 'Dental clinic', source: 'gmap_bulk_rpc', placeId: 'h7' }, hospSpec), false);
  });

  it('3. Separates particular college disciplines & respects customer specificity (no widening or brand drop)', () => {
    const pharmSpec = classifyQuery('pharmacy colleges', 'IN');
    assert.strictEqual(pharmSpec.key, 'pharmacy_colleges');
    assert.strictEqual(pharmSpec.isParticular, true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Deccan College of Pharmacy', category: 'Pharmacy college', source: 'gmap_bulk_rpc', placeId: 'c1' }, pharmSpec), true);
    assert.strictEqual(passesUniversalPurityGate({ name: 'MedPlus Medical Store', category: 'Pharmacy', source: 'gmap_bulk_rpc', placeId: 'c2' }, pharmSpec), false);

    assert.strictEqual(classifyQuery('nursing colleges', 'IN').key, 'nursing_colleges');
    assert.strictEqual(classifyQuery('dental colleges', 'IN').key, 'dental_colleges');
    assert.strictEqual(classifyQuery('ayush colleges', 'IN').key, 'ayush_colleges');
    assert.strictEqual(classifyQuery('hotel management colleges', 'IN').key, 'hotel_management_colleges');

    // Particular Title-Case customer searches are not misclassified as brand names
    const eyeSpec = classifyQuery('Eye Hospitals', 'IN');
    assert.strictEqual(eyeSpec.isParticular, true);
    assert.strictEqual(eyeSpec.subvectors.length >= 1, true);
    assert.strictEqual(classifyQuery('House Painters', 'IN').isParticular, true);
  });

  it('4. Routes engines cleanly via engineRouter.js & hardens OSM tags', () => {
    const allSubs = HOSPITAL_SUBS_BY_COUNTRY.IN;
    const split = splitGmapZoneQueries(allSubs, 1, { compactServer: true, isInnerCoreZone: true });
    assert.ok(split.bulkQueries.length <= 7 && split.directQueries.length <= 6);
    assert.strictEqual(split.bulkQueries[0], allSubs[0]);
    assert.strictEqual(split.directQueries[0], allSubs[0]);
    const bulkTail = new Set(split.bulkQueries.slice(2));
    const hasComplementaryTail = split.directQueries.slice(2).some((q) => !bulkTail.has(q));
    assert.ok(hasComplementaryTail, 'gmapDirect should cover complementary unpicked tail subcategories');

    assert.strictEqual(isPureHospitalsQuery('hospitals'), true);
    assert.strictEqual(isPureHospitalsQuery('Nursing Homes'), true);
    assert.strictEqual(isPureHospitalsQuery('doctors'), false);
    assert.strictEqual(isPureHospitalsQuery('orthopedic doctor'), false);

    assert.strictEqual(shouldRunTwoGis('AE'), true);
    assert.strictEqual(shouldRunTwoGis('US'), false);
    assert.strictEqual(shouldRunCompanyRegistry('GB', 'software companies', { sector: 'professional' }), 'companies_house');
    assert.strictEqual(shouldRunCompanyRegistry('AU', 'electrical contractors', { sector: 'construction' }), 'au_abr');
    assert.strictEqual(shouldRunCompanyRegistry('IN', 'hospitals', {}), null);

    const hospPlan = planZoneEngineDispatch({ category: 'hospitals', queries: allSubs, zoneIndex: 0, countryCode: 'AE', specificity: classifyQuery('hospitals', 'AE') });
    assert.strictEqual(hospPlan.includeDoctors, false);
    assert.strictEqual(hospPlan.runSocialDorks, false);
    assert.strictEqual(hospPlan.runTwoGis, true);

    assert.strictEqual(shouldRunSocialDorks('photographers', classifyQuery('photographers', 'IN')), true);
    assert.strictEqual(shouldRunSocialDorks('colleges', classifyQuery('colleges', 'IN')), false);

    // OSM hotel/hostel & event/banquet & cleaning isolation
    const hotelTags = resolveOsmTagFilter('hotels');
    assert.ok(!JSON.stringify(hotelTags).includes('"hostel"'));
    const cleaningTags = resolveOsmTagFilter('deep cleaning');
    assert.ok(!cleaningTags.some((c) => c.key === 'office' && c.tags.includes('"company"')));
  });

  it('5. Zero self-failing umbrella subvectors across all 33 umbrellas x 5 markets + 4 cross-domain probes', () => {
    const sampleQueries = {
      hospitals: 'hospitals', clinics: 'doctors', dental: 'dentists', educational_institutions: 'educational institutions',
      preschools: 'preschools', schools: 'schools', colleges: 'colleges', iti_vocational: 'iti colleges',
      contractors: 'contractors', lawyers: 'lawyers', restaurants: 'restaurants', hotels: 'hotels',
      travel_tourism: 'travel agencies', automotive: 'automotive', salons: 'salons', real_estate: 'real estate',
      financial: 'financial services', manufacturing: 'manufacturing', wholesale: 'wholesalers',
      pharmacies: 'pharmacies', diagnostics: 'diagnostic centers', retail: 'retail stores',
      it_software: 'it software', logistics: 'logistics', fitness: 'gyms', events: 'event planners',
      photography: 'photographers', catering: 'catering', banquet_halls: 'banquet halls',
      tent_house: 'tent house', kirana: 'kirana stores', veterinary: 'veterinary', agriculture_agro: 'agriculture'
    };

    const failures = [];
    for (const u of UMBRELLA_REGISTRY) {
      const q = sampleQueries[u.key] || u.key;
      const spec = classifyQuery(q, 'IN');
      for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
        const res = resolveUmbrella(q, cc);
        assert.ok(res && res.subvectors.length > 0, `Missing subvectors for ${u.key} (${cc})`);
        for (const sub of res.subvectors) {
          if (!passesUniversalPurityGate({ name: sub, category: sub }, spec)) {
            failures.push(`${u.key}[${cc}]: ${sub}`);
          }
        }
      }
    }
    assert.deepStrictEqual(failures, [], `Self-consistency failures detected: ${failures.join('; ')}`);

    // Cross-domain purity boundaries
    assert.strictEqual(passesUniversalPurityGate({ name: 'SRL Diagnostics', category: 'Diagnostic center' }, classifyQuery('doctors', 'IN')), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Little Millennium Playschool', category: 'Preschool' }, classifyQuery('schools', 'IN')), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'MRF Tyres Showroom', category: 'Tire shop' }, classifyQuery('auto repair', 'IN')), false);
    assert.strictEqual(passesUniversalPurityGate({ name: 'Bikaner Sweet House', category: 'Indian sweets shop' }, classifyQuery('restaurants', 'IN')), true);
  });
});
