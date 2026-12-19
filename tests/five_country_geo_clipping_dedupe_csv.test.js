'use strict';

const assert = require('assert');
const { passesGeoBoundaryGate, packCompactBounds, unpackCompactBounds } = require('../server/src/services/geoBoundaryGate');
const { resolveJustdialCities, parseJustdialRow } = require('../server/src/engines/justdial');
const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
const { sanitizeCsvCell } = require('../server/src/middleware/security');
const { signJobToken, verifyJobToken } = require('../server/src/services/jobToken');
const { getQueueLimits, drainWebsiteBatchForExport } = require('../server/src/services/leadEnricher');
const store = require('../server/src/store');

async function run() {
  const sikkimBounds = { minLat: 27.08, maxLat: 28.13, minLng: 88.01, maxLng: 88.92 };
  const sikkimTarget = { country: 'IN', targetCity: 'Sikkim', targetState: 'Sikkim', scope: 'state', bounds: sikkimBounds };

  // 1. IN: Sikkim accepts genuine Sikkim hospitals & rejects WB/Mumbai/Nepal/other-state leaks
  assert.strictEqual(passesGeoBoundaryGate({
    name: 'STNM Hospital Gangtok', address: 'Sochakgang, Gangtok, Sikkim 737101', pincode: '737101', lat: 27.325, lng: 88.613, country: 'IN'
  }, sikkimTarget).ok, true, 'Sikkim Gangtok must pass');

  assert.strictEqual(passesGeoBoundaryGate({
    name: 'Siliguri Nursing Home', address: 'Sevoke Road, Siliguri, West Bengal 734001', pincode: '734001', lat: 26.727, lng: 88.431, country: 'IN'
  }, sikkimTarget).ok, false, 'Siliguri WB must fail Sikkim gate');

  assert.strictEqual(passesGeoBoundaryGate({
    name: 'Kalimpong Subdivisional Hospital', address: 'Kalimpong, West Bengal 734301', pincode: '734301', lat: 27.066, lng: 88.469, country: 'IN'
  }, sikkimTarget).ok, false, 'Border Kalimpong inside box pad must fail Sikkim gate');

  assert.strictEqual(passesGeoBoundaryGate({
    name: 'Kankai Hospital', address: 'Birtamode, Nepal', lat: 26.64, lng: 87.99, country: 'IN'
  }, sikkimTarget).ok, false, 'Nepal border hospital must fail');

  assert.strictEqual(passesGeoBoundaryGate({
    name: 'SevenHills Hospital', address: 'Andheri East, Mumbai, Sikkim', platformLink: 'https://www.justdial.com/comp/mumbai/123', country: 'IN'
  }, sikkimTarget).ok, false, 'JustDial Mumbai slug leak must fail');

  assert.strictEqual(passesGeoBoundaryGate({
    name: 'Apollo Speciality Hospital', address: 'Pinakini Nagar, Nellore, Andhra Pradesh 524004', pincode: '524004', country: 'IN'
  }, sikkimTarget).ok, false, 'Coordless Nellore national leak must fail');

  // Verify West Bengal Master STILL accepts Siliguri
  const wbTarget = { country: 'IN', targetCity: 'West Bengal', targetState: 'West Bengal', scope: 'state', bounds: { minLat: 21.5, maxLat: 27.2, minLng: 85.8, maxLng: 89.9 } };
  assert.strictEqual(passesGeoBoundaryGate({
    name: 'Siliguri Medicare', address: 'Sevoke Rd, Siliguri, West Bengal 734001', pincode: '734001', lat: 26.727, lng: 88.431, country: 'IN'
  }, wbTarget).ok, true, 'West Bengal state search must accept Siliguri');

  // Mysore Client rejects Goa/Sikkim/Belgaum & noise names while Karnataka State accepts Belgaum; Sikkim zones exclude WB towns
  const mysTarget = { country: 'IN', targetCity: 'Mysore', targetState: 'Karnataka', scope: 'city', bounds: { minLat: 12.13, maxLat: 12.48, minLng: 76.48, maxLng: 76.83 } };
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Apollo Proton Therapy', address: 'Belgaum 590001', country: 'IN' }, mysTarget).ok, false, 'Mysore city must drop Belgaum');
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Gynoveda', address: 'Margao, Pajifond 403601', country: 'IN' }, mysTarget).ok, false, 'Mysore must drop Goa');
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Facebook', address: 'Kurgahalli, Mysuru', country: 'IN' }, mysTarget).ok, false, 'Generic Facebook title must fail');
  assert.strictEqual(passesGeoBoundaryGate({ name: 'KLE Hospital', address: 'Belgaum, Karnataka 590010', pincode: '590010', country: 'IN' }, { country: 'IN', targetCity: 'Karnataka', targetState: 'Karnataka', scope: 'state' }).ok, true);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Tulip Health Care', address: 'Chalsa Road Chalsa, Gangtok', lat: 26.882, lng: 88.801, country: 'IN' }, sikkimTarget).ok, false, 'South-of-border Chalsa coords must fail Sikkim');
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Fertility Centre Siliguri', address: 'Pache, Gangtok', country: 'IN' }, sikkimTarget).ok, false, 'Siliguri in name must fail Sikkim');

  // 2. US, GB, AU, AE 5-country geo-clipping
  const txTarget = { country: 'US', targetCity: 'Austin', targetState: 'Texas', scope: 'city', bounds: { minLat: 30.05, maxLat: 30.55, minLng: -97.95, maxLng: -97.5 } };
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Seton Medical Center', address: '1201 W 38th St, Austin, TX 78705', lat: 30.305, lng: -97.745, country: 'US' }, txTarget).ok, true);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Beverly Clinic', address: '9400 Brighton Way, Beverly Hills, CA 90210', lat: 34.069, lng: -118.404, country: 'US' }, txTarget).ok, false);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Clinica Monterrey', address: 'Av Hidalgo, Monterrey, Mexico', country: 'US' }, txTarget).ok, false);

  const ediTarget = { country: 'GB', targetCity: 'Edinburgh', targetState: 'Scotland', scope: 'city', bounds: { minLat: 55.87, maxLat: 56.0, minLng: -3.45, maxLng: -3.05 } };
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Royal Infirmary', address: '51 Little France Cres, Edinburgh EH16 4SA', postalCode: 'EH16 4SA', lat: 55.921, lng: -3.136, country: 'GB' }, ediTarget).ok, true);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Belfast Clinic', address: '20 Grosvenor Rd, Belfast BT12 6BA', postalCode: 'BT12 6BA', country: 'GB' }, ediTarget).ok, false);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Mater Dublin', address: 'Eccles St, Dublin, Republic of Ireland', country: 'GB' }, ediTarget).ok, false);

  const sydTarget = { country: 'AU', targetCity: 'Sydney', targetState: 'NSW', scope: 'city', bounds: { minLat: -34.1, maxLat: -33.6, minLng: 150.7, maxLng: 151.4 } };
  assert.strictEqual(passesGeoBoundaryGate({ name: 'RPA Hospital', address: '50 Missenden Rd, Camperdown NSW 2050', postalCode: '2050', lat: -33.889, lng: 151.183, country: 'AU' }, sydTarget).ok, true);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Alfred Hospital', address: '55 Commercial Rd, Melbourne VIC 3004', postalCode: '3004', country: 'AU' }, sydTarget).ok, false);

  const dxbTarget = { country: 'AE', targetCity: 'Dubai', targetState: 'Dubai', scope: 'city', bounds: { minLat: 24.8, maxLat: 25.4, minLng: 54.9, maxLng: 55.6 } };
  assert.strictEqual(passesGeoBoundaryGate({ name: 'Rashid Hospital', address: 'Oud Metha, Dubai, UAE', lat: 25.242, lng: 55.318, country: 'AE' }, dxbTarget).ok, true);
  assert.strictEqual(passesGeoBoundaryGate({ name: 'King Faisal Specialist', address: 'Al Mathar Ash Shamali, Riyadh, Saudi Arabia', country: 'AE' }, dxbTarget).ok, false);

  // 3. JustDial hub city resolver & Mumbai contamination guard
  const jdCities = resolveJustdialCities({ city: 'Sikkim', stateName: 'Sikkim', zones: [] });
  assert(!jdCities.some((c) => c.toLowerCase() === 'sikkim'), 'Must never pass bare Sikkim to JustDial');
  assert(jdCities.includes('Gangtok'), 'Sikkim must resolve Gangtok hub for JustDial');

  const fakeMumbaiRow = new Array(25).fill('');
  fakeMumbaiRow[1] = 'Lilavati Hospital';
  fakeMumbaiRow[3] = 'Bandra Reclamation, Mumbai 400050';
  fakeMumbaiRow[12] = 'Bandra West';
  fakeMumbaiRow[19] = 'https://content.jdmagicbox.com/v2/comp/mumbai/xx/xx.jpg';
  assert.strictEqual(parseJustdialRow(fakeMumbaiRow, 'Gangtok', 'Hospital', { stateName: 'Sikkim' }), null, 'Must drop /comp/mumbai/ JustDial row');

  // 4. White-label scrubber + JobToken compact bounds
  const pubLead = sanitizePublicLead({ name: 'City Clinic (Practo)', category: 'practo Hospital', source: 'justdial_turbo', sources: ['gmap', 'practo'] });
  assert.strictEqual(/practo|justdial/i.test(JSON.stringify(pubLead)), false, 'No leaked internal engine tokens');

  const tok = signJobToken({ userId: 'u1', sessionId: 's1', folderId: 'f1', query: 'Hospitals', city: 'Sikkim', stateName: 'Sikkim', bounds: sikkimBounds, country: 'IN', scope: 'state', isMaster: true });
  const dec = verifyJobToken(tok, { expectedUserId: 'u1', expectedSessionId: 's1' });
  assert.strictEqual(dec.ok, true);
  assert.strictEqual(dec.claims.st, 'Sikkim');
  assert.deepStrictEqual(unpackCompactBounds(packCompactBounds(sikkimBounds)), { minLat: 27.08, maxLat: 28.13, minLng: 88.01, maxLng: 88.92 });

  // 5. Cross-zone phone-less dedupe (15x STNM -> 1) + zero-apostrophe CSV E.164 phones
  const stnmRows = ['Amba', 'Tadong', 'Sichey', 'Deorali', 'Namchi'].map((zone, idx) => ({
    id: `stnm_${idx}`,
    name: 'STNM Multispeciality Hospital',
    phone: '',
    mobilePhone: '',
    address: 'Sochakgang, Gangtok, Sikkim 737101',
    city: zone === 'Namchi' ? 'Namchi' : 'Gangtok',
    state: 'Sikkim',
    pincode: '737101',
    zone,
    lat: 27.325 + idx * 0.002,
    lng: 88.613 + idx * 0.002,
    country: 'IN'
  }));
  const leakRow = {
    id: 'leak_1',
    name: 'Apollo Siliguri',
    phone: '+91 9832012345',
    mobilePhone: '+91 9832012345',
    address: 'Sevoke Road, Siliguri, West Bengal 734001',
    city: 'Siliguri',
    state: 'West Bengal',
    pincode: '734001',
    country: 'IN'
  };
  const validPhoneRow = {
    id: 'ok_phone_1',
    name: 'Central Referral Hospital',
    phone: '+91 3592270534',
    mobilePhone: '+91 9832098765',
    isMobile: true,
    address: 'Tadong, Gangtok, Sikkim 737102',
    city: 'Gangtok',
    state: 'Sikkim',
    pincode: '737102',
    country: 'IN'
  };
  const csv = store.buildCsvForLeads([...stnmRows, leakRow, validPhoneRow], { country: 'IN', scope: 'state', targetState: 'Sikkim', bounds: sikkimBounds });
  const lines = csv.trim().split('\n');
  assert.strictEqual(lines.length, 3, `Expected header + 2 rows (1 STNM + 1 Central Referral), got ${lines.length - 1}`);
  assert(csv.includes('"+91 98320 98765"') || csv.includes('"+91 9832098765"'), 'Verified E.164 phone must NOT have leading apostrophe');
  assert(!csv.includes("'+91"), 'No leading apostrophe allowed on +91 phone');
  assert(!csv.includes('Siliguri'), 'Siliguri leak must be stripped at CSV export');

  assert.strictEqual(sanitizeCsvCell('+91 9876543210'), '"+91 9876543210"');
  assert.strictEqual(sanitizeCsvCell('+1-512-555-0199'), '"+1-512-555-0199"');
  assert.strictEqual(sanitizeCsvCell('=CMD|calc!A0'), '"\'=CMD|calc!A0"');

  // 6. Enricher queue limits & export batch function presence
  assert(getQueueLimits({ totalGb: 0.5, isThrottled: false }).maxWeb >= 400);
  assert(getQueueLimits({ totalGb: 8.0, isThrottled: false }).maxWeb >= 6000);
  assert.strictEqual(typeof drainWebsiteBatchForExport, 'function');

  console.log('ALL 5-COUNTRY GEO-CLIPPING, JUSTDIAL, DEDUPE, SANITIZER & CSV TESTS PASSED');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
