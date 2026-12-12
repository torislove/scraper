'use strict';

/**
 * Parser unit tests for the exhaustive registry engines.
 * These run offline: no network, no Practo/Lybrate requests.
 */

const assert = require('assert');
const path = require('path');

const practo = require(path.join(__dirname, '../server/src/engines/registries/practoEngine'));
const lybrate = require(path.join(__dirname, '../server/src/engines/registries/lybrateEngine'));

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`   ✅ ${name}`);
  } catch (err) {
    console.error(`   ❌ ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log('\n1. Practo slug resolution');
check('dentist maps to dentist slug', () => {
  assert.strictEqual(practo.resolvePractoSlug('Dentists in Bangalore'), 'dentist');
});
check('hospital maps to hospitals listing', () => {
  assert.strictEqual(practo.resolvePractoSlug('best hospital in pune'), 'hospitals');
});
check('unknown category falls back to doctors', () => {
  assert.strictEqual(practo.resolvePractoSlug('welding services'), 'doctors');
});

console.log('\n2. Practo listing-card HTML extraction');
const listingHtml = `
<div class="c-estb-card listing-doctor-card u-cursor--pointer">
  <a href="/bengaluru/doctor/dr-anita-rao-dentist?from=list">profile</a>
  <h2 class="doctor-name">Dr. Anita Rao</h2>
  <span data-qa-id="doctor_specialisation">Dentist</span>
  <span data-qa-id="doctor_clinic_name">Smile Care Clinic</span>
  <span data-qa-id="practice_locality">Jayanagar</span>
  <div>₹ 400</div>
  <div>12 years experience</div>
</div>
<div class="c-estb-card listing-doctor-card">
  <a href="https://www.practo.com/bengaluru/clinic/smile-studio">profile</a>
  <h2 class="doctor-name">Smile Studio</h2>
  <span data-qa-id="doctor_specialisation">Dental Clinic</span>
  <span data-qa-id="doctor_clinic_name">Smile Studio</span>
  <span data-qa-id="practice_locality">Indiranagar</span>
</div>`;
check('extracts every card with name, specialty, locality', () => {
  const leads = practo.parseListingCards(listingHtml, { city: 'Bengaluru', category: 'dentist' });
  assert.strictEqual(leads.length, 2);
  assert.strictEqual(leads[0].name, 'Dr. Anita Rao');
  assert.strictEqual(leads[0].locality, 'Jayanagar');
  assert.ok(leads[0].category.includes('Dentist'));
  assert.strictEqual(leads[0].consultationFee, '₹400');
  assert.ok(leads[1].practoUrl.includes('/clinic/'));
});

console.log('\n3. Practo schema.org JSON-LD fallback');
const ldHtml = `<script type="application/ld+json">
[{"@type":"Physician","name":"Dr. B Kumar","medicalSpecialty":{"name":"Dermatologist"},
 "address":{"streetAddress":"12 MG Road","addressLocality":"Bengaluru","addressRegion":"Karnataka"},
 "telephone":"+91 98450 12345","url":"https://www.practo.com/bengaluru/doctor/dr-b-kumar",
 "aggregateRating":{"ratingValue":4.6,"reviewCount":112}}]
</script>`;
check('parses physician JSON-LD with phone and rating', () => {
  const leads = practo.parseJsonLdDoctors(ldHtml, { city: 'Bengaluru', category: 'dermatologist' });
  assert.strictEqual(leads.length, 1);
  assert.strictEqual(leads[0].name, 'Dr. B Kumar');
  assert.strictEqual(leads[0].rating, 4.6);
  assert.ok(leads[0].practoUrl.includes('/doctor/'));
});

console.log('\n4. Practo search-index discovery decoding');
const serpHtml = `
<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.practo.com%2Fbengaluru%2Fdoctor%2Fdr-s-kiran-dermatologist-cosmetologist&rut=x">
  Dr. S. Kiran - Dermatologist in Kukatpally , Hyderabad - Book Appointment</a>
<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.practo.com%2Fbengaluru%2Fdentist&rut=y">Bengaluru Dentists</a>`;
check('decodes practo profile URL and skips listing pages', () => {
  const items = practo.parseSerpProfiles(serpHtml);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].url, 'https://www.practo.com/bengaluru/doctor/dr-s-kiran-dermatologist-cosmetologist');
});
check('builds a lead with name, specialty and locality from a result title', () => {
  const [item] = practo.parseSerpProfiles(serpHtml);
  const lead = practo.leadFromSerpProfile(item, 'Bengaluru', 'dermatologist');
  assert.ok(lead, 'lead must be created');
  assert.strictEqual(lead.name, 'Dr. S. Kiran');
  assert.ok(lead.category.includes('Dermatologist'));
  assert.strictEqual(lead.locality, 'Kukatpally');
});

console.log('\n5. Lybrate JSON-LD + area walk');
const lybHtml = `<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Physician","name":"Tejas Melkote",
 "url":"https://www.lybrate.com/hyderabad/doctor/dr-tejas-melkote-dentist",
 "medicalSpecialty":{"@type":"MedicalSpecialty","name":"Dentist"},
 "address":[{"@type":"PostalAddress","addressLocality":"Kondapur","addressRegion":"Hyderabad",
 "postalCode":"500084","streetAddress":"3rd Floor, Above Trends"}],
 "geo":{"@type":"GeoCoordinates","latitude":"17.465","longitude":"78.344"},
 "priceRange":"1000 at Clinic"}
</script>
<a href="/hyderabad/dentist/gachibowli-hyderabad">Gachibowli</a>
<a href="/hyderabad/dentist/kondapur-hyderabad">Kondapur</a>`;
check('parses physician with geo, pincode and fee', () => {
  const leads = lybrate.parseLybrateJsonLd(lybHtml, { city: 'Hyderabad', category: 'dentist' });
  assert.strictEqual(leads.length, 1);
  assert.strictEqual(leads[0].name, 'Tejas Melkote');
  assert.strictEqual(leads[0].pincode, '500084');
  assert.strictEqual(leads[0].lat, 17.465);
  assert.strictEqual(leads[0].consultationFee, '₹1000');
  assert.strictEqual(leads[0].entityType, 'individual');
});
check('extracts area sub-listing URLs', () => {
  const areas = lybrate.parseLybrateAreaLinks(lybHtml, 'hyderabad', 'dentist');
  assert.deepStrictEqual(areas, [
    'https://www.lybrate.com/hyderabad/dentist/gachibowli-hyderabad',
    'https://www.lybrate.com/hyderabad/dentist/kondapur-hyderabad'
  ]);
});
check('lybrate specialty slug resolution', () => {
  assert.strictEqual(lybrate.resolveLybrateSlug('paediatric dentist'), 'dentist');
  assert.strictEqual(lybrate.resolveLybrateSlug('skin specialist'), 'general-physician');
});

console.log('\n6. Full specialty catalogues');
check('practo ships an exhaustive specialty catalogue', () => {
  assert.ok(practo.PRACTO_SPECIALTIES.length >= 30);
  assert.ok(practo.PRACTO_SPECIALTIES.includes('dentist'));
  assert.ok(practo.PRACTO_SPECIALTIES.includes('hospitals'));
  assert.ok(practo.PRACTO_LISTING_KINDS.includes('clinics'));
});
check('lybrate ships a specialty catalogue', () => {
  assert.ok(lybrate.LYBRATE_SPECIALTIES.length >= 15);
});

console.log('\n7. Contract pass-through for registry fields');
const { normalizeLead } = require('../server/src/engines/contract');
check('fee, experience, profile url and clinic survive normalization', () => {
  const raw = practo.parseListingCards(listingHtml, { city: 'Bengaluru', category: 'dentist' })[0];
  const lead = normalizeLead(raw, 'practo_registry');
  assert.strictEqual(lead.consultationFee, '₹400');
  assert.strictEqual(lead.experience, '12 years experience');
  assert.ok(lead.profileUrl.includes('/doctor/dr-anita-rao-dentist'));
  assert.strictEqual(lead.clinicAffiliation, 'Smile Care Clinic');
  assert.strictEqual(lead.entityType, 'individual');
});

console.log(`\n${passed} parser checks passed`);
