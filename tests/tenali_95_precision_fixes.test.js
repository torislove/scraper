'use strict';

const assert = require('assert');
const { sanitizeSocialUrl } = require('../server/src/taxonomy/safetyFilter');
const { isNonLocalAggregatorIvrPhone, formatInMobileConsistent } = require('../server/src/engines/phoneUtils');
const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
const { resolveCleanClientZone, stripZoneStreetAndRepeatNoise } = require('../server/src/services/localityMapper');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const store = require('../server/src/store');

console.log('=== Tenali 9.5/10 Data Precision Regression Suite ===');

// 1. SERP false-positive social handle guards
assert.strictEqual(sanitizeSocialUrl('https://instagram.com/kamalaharris', 'instagram', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://instagram.com/thv', 'instagram', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://youtube.com/@sri', 'youtube', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://youtube.com/@itsarunasmusic', 'youtube', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://youtube.com/@MusicByNavya', 'youtube', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://youtube.com/channel/UCFqldK305KOVQXbAIGi-flg', 'youtube', { isSerpDiscovered: true }), '');
assert.strictEqual(sanitizeSocialUrl('https://instagram.com/parthadentalcare', 'instagram', { isSerpDiscovered: true }), 'https://instagram.com/parthadentalcare');
assert.strictEqual(sanitizeSocialUrl('https://instagram.com/care_dental_tenali', 'instagram', { isSerpDiscovered: true }), 'https://instagram.com/care_dental_tenali');
assert.strictEqual(sanitizeSocialUrl('https://youtube.com/@AswiniHospitalsTenali', 'youtube', { isSerpDiscovered: true }), 'https://youtube.com/@AswiniHospitalsTenali');
console.log('  [PASS] SERP social noise & <=3-char handles rejected; genuine clinic handles kept');

// 2. Non-local aggregator virtual IVR STD stripping + consistent +91 XXXXX XXXXX mobile spacing
assert.strictEqual(isNonLocalAggregatorIvrPhone('080 3732 1409', 'Tenali', 'IN'), true);
assert.strictEqual(isNonLocalAggregatorIvrPhone('0731 711 7081', 'Tenali', 'IN'), true);
assert.strictEqual(isNonLocalAggregatorIvrPhone('086442 23232', 'Tenali', 'IN'), false);
assert.strictEqual(isNonLocalAggregatorIvrPhone('080 3732 1409', 'Bengaluru', 'IN'), false);
assert.strictEqual(formatInMobileConsistent('+919849739105'), '+91 98497 39105');

const sanLead = sanitizePublicLead({
  name: 'Dr. Jaya Chandra Manne',
  city: 'Tenali',
  country: 'IN',
  mobilePhone: '+919849739105',
  landlinePhone: '080 3732 1409',
  zone: 'Road Road Ganganammapeta'
});
assert.strictEqual(sanLead.mobilePhone, '+91 98497 39105');
assert.strictEqual(sanLead.landlinePhone, '');
assert.strictEqual(sanLead.zone, 'Ganganamma Peta');
console.log('  [PASS] Aggregator virtual IVR stripped, mobile spaced +91 XXXXX XXXXX, local STD preserved');

// 3. Cross-specialty dental purity (reject AKSHRA ENT CLINIC, keep Partha Dental Skin & Hair Clinic)
const dentalSpec = classifyQuery('dental clinics', 'IN');
assert.strictEqual(passesUniversalPurityGate({ name: 'AKSHRA ENT CLINIC', category: 'Dental clinic', city: 'Tenali', country: 'IN' }, dentalSpec), false);
assert.strictEqual(passesUniversalPurityGate({ name: 'Partha Dental Skin & Hair Clinic', category: 'Dental Clinics', city: 'Tenali', country: 'IN' }, dentalSpec), true);
assert.strictEqual(passesUniversalPurityGate({ name: "Aswini Children's & Dental Hospital", category: 'Hospital', city: 'Tenali', country: 'IN' }, dentalSpec), true);
console.log('  [PASS] Cross-specialty ENT clinic rejected; mixed dental clinics kept');

// 4. Zone string cleanup (street prefixes, repeated words, neighboring city leak)
assert.strictEqual(stripZoneStreetAndRepeatNoise('Road Road Ganganammapeta'), 'Ganganamma Peta');
assert.strictEqual(stripZoneStreetAndRepeatNoise('Vari Street Ganganammapeta'), 'Ganganamma Peta');
assert.strictEqual(stripZoneStreetAndRepeatNoise('Reddy Street Ganganammapeta'), 'Ganganamma Peta');
assert.strictEqual(stripZoneStreetAndRepeatNoise('Prakasam Road Ithanagar'), 'Ithanagar');
const gunturInTenali = resolveCleanClientZone({
  name: 'Safa Multispecialty Dental Clinic',
  zone: 'Guntur',
  address: '6JJX+FM5, 3rd Line, Muttemsetti Palem, Sambasiva Pet, Guntur, Tenali, Andhra Pradesh 522201',
  city: 'Tenali',
  country: 'IN'
}, { cityName: 'Tenali', countryCode: 'IN' });
assert.notStrictEqual(gunturInTenali.zone.toLowerCase(), 'guntur');
console.log('  [PASS] Street-prefixed & neighboring-city zone strings cleaned:', gunturInTenali.zone);

// 5. Cross-engine clinic dedup (merge Maps + Directory duplicates, preserve distinct Dr. leads)
const deduped = store.dedupeLeadsForExport([
  { id: '1', name: 'Siri Dental Tenali', mobilePhone: '+91 80965 51100', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', mapsLink: 'https://www.google.com/maps/search/?api=1&query=Siri', reviewsCount: 262 },
  { id: '2', name: 'Siri Dental Tenali', mobilePhone: '+91 80965 51100', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', placeId: 'ChIJ7y3duWMHSjoRIXUR9EkTqQY', mapsLink: 'https://www.google.com/maps/place/?q=place_id:ChIJ7y3duWMHSjoRIXUR9EkTqQY', pincode: '522201', reviewsCount: 641 },
  { id: '3', name: 'Dr. Anil Kumar Narayanam', mobilePhone: '+91 99499 48094', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', category: 'Dentist' },
  { id: '4', name: 'Dr. N Ramya Sravanthi', mobilePhone: '+91 99499 48094', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', category: 'Dentist' },
  { id: '5', name: 'Partha Dental Tenali', mobilePhone: '+91 95735 28604', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', website: 'https://parthadental.com/', email: 'online@parthadental.com' },
  { id: '6', name: 'Partha Dental Skin & Hair Clinic', mobilePhone: '+91 92811 19616', isMobile: true, city: 'Tenali', state: 'Andhra Pradesh', country: 'IN', reviewsCount: 556 }
], { country: 'IN', targetCity: 'Tenali', targetState: 'Andhra Pradesh', scope: 'city' });

assert.strictEqual(deduped.filter((x) => /siri dental/i.test(x.name)).length, 1, 'Siri Dental duplicates must merge into 1');
assert.ok(deduped.find((x) => /siri dental/i.test(x.name)).placeId === 'ChIJ7y3duWMHSjoRIXUR9EkTqQY', 'Must keep Maps place_id');
assert.strictEqual(deduped.filter((x) => /^Dr\./i.test(x.name)).length, 2, 'Distinct doctors sharing clinic phone must both be preserved');
assert.strictEqual(deduped.filter((x) => /partha dental/i.test(x.name)).length, 1, 'Partha Dental variants in same city must merge into 1');
console.log('  [PASS] Cross-engine clinic dedup merged duplicates & preserved distinct doctors');

// 6. Tenali city zone purity: real municipal wards only, zero outside rural villages / distant town leaks
(async () => {
  const geo = require('../server/src/geo');
  const tenaliGeo = await geo.resolveZonesAsync('Tenali', 'IN', { zoneMode: 'all', bypassCache: true });
  const tNames = (tenaliGeo.zones || []).map((z) => String(z.name || ''));
  assert.ok(tNames.length >= 16, `Expected >=16 Tenali urban zones, got ${tNames.length}`);
  for (const required of ['Kothapet', 'Bose Road', 'Chenchupet', 'Ramalingeswara Pet', 'Morrispet', 'Pinapadu', 'Chinaravuru']) {
    assert.ok(tNames.includes(required), `Missing Tenali urban ward: ${required}`);
  }
  for (const forbidden of ['Burripalem', 'Kollipara', 'Tsundur', 'Gudivada', 'Tangellamudi', 'Telaprolu', 'Vemuru Road']) {
    assert.ok(!tNames.includes(forbidden), `Outside village/fake zone must not be in Tenali city zones: ${forbidden}`);
  }
  console.log('  [PASS] Tenali city zones purified (' + tNames.length + ' inside wards, 0 outside village leaks)');
  console.log('ALL 6 PRECISION REGRESSION GROUPS PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
