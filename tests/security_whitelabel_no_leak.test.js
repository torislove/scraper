'use strict';

const assert = require('assert');
const {
  sanitizePublicLead,
  sanitizePublicZones,
  sanitizeCsvCell
} = require('../server/src/services/leadSanitizer');
const store = require('../server/src/store');
const crmService = require('../server/src/services/crmService');
const { listAllManagedCountries } = require('../server/src/countryRegistry');
const siteConfigStore = require('../server/src/services/siteConfigStore');

function run() {
  // 1. Zero internal source leakage in sanitized leads & CSV exports
  const dirtyLead = {
    id: 'practo_est_123',
    name: 'Pushpanjali Hospital',
    category: 'Multi-Speciality Hospitals',
    phone: '+915624001234',
    mobilePhone: '+919876543210',
    website: 'https://www.practo.com/agra/hospital/pushpanjali',
    profileUrl: 'https://www.justdial.com/Agra/Pushpanjali',
    practoUrl: 'https://www.practo.com/agra/hospital/pushpanjali',
    practiceId: '998877',
    relationId: '445566',
    source: 'practo_registry',
    sourceKind: 'city_list',
    city: 'Agra',
    state: 'Uttar Pradesh',
    country: 'IN'
  };

  const clean = sanitizePublicLead(dirtyLead);
  const serialized = JSON.stringify(clean).toLowerCase();
  for (const forbidden of ['practo', 'justdial', 'lybrate', 'qlever', 'overpass', 'practiceid', 'relationid']) {
    assert.strictEqual(serialized.includes(forbidden), false, `Leaked forbidden token "${forbidden}" in public lead`);
  }
  assert.strictEqual(clean.source, 'Scraper Verified');
  assert.strictEqual(clean.website, '');

  const csv = store.buildCsvForLeads([dirtyLead]);
  assert.strictEqual(csv.toLowerCase().includes('practo'), false, 'CSV export must never mention practo');
  assert.strictEqual(csv.toLowerCase().includes('justdial'), false, 'CSV export must never mention justdial');

  // 2. CSV Formula Injection defense (while preserving +91 international phone numbers)
  assert.strictEqual(sanitizeCsvCell('=CMD("calc")'), '\'=CMD("calc")');
  assert.strictEqual(sanitizeCsvCell('@SUM(A1:A5)'), '\'@SUM(A1:A5)');
  assert.strictEqual(sanitizeCsvCell('+919876543210'), '+919876543210');

  // 3. Zero internal atlas metadata in public zones
  const cleanZones = sanitizePublicZones([
    { name: 'Dayal Bagh', lat: 27.2261, lng: 78.0124, radiusKm: 2.2, rawUnitName: 'INTERNAL_UNIT', stage: 'hq_wards', priority: 1 }
  ]);
  assert.deepStrictEqual(cleanZones, [{ name: 'Dayal Bagh', lat: 27.2261, lng: 78.0124, radiusKm: 2.2 }]);

  // 4. Public countries list never exposes internal engine names
  const countries = listAllManagedCountries();
  const countriesStr = JSON.stringify(countries).toLowerCase();
  assert.strictEqual(countriesStr.includes('practo'), false, 'Country catalog must not expose Practo');
  assert.strictEqual(countriesStr.includes('justdial'), false, 'Country catalog must not expose JustDial');
  assert.strictEqual(countriesStr.includes('qlever'), false, 'Country catalog must not expose QLever');

  // 5. SSRF protection on CRM / webhook endpoints
  for (const badUrl of ['http://127.0.0.1:5002/api/health', 'http://localhost:5003/health', 'http://169.254.169.254/latest/meta-data/', 'http://192.168.1.1/admin', 'file:///etc/passwd']) {
    assert.throws(() => crmService.validateOutboundEndpoint(badUrl), `SSRF URL was not blocked: ${badUrl}`);
  }

  // 6. Paid-only default: self-serve API keys start with 0 free scrape credits
  const selfKey = siteConfigStore.createApiKey({ label: 'Self Check', createdBy: 'self', editionScope: 'client' });
  assert.strictEqual(selfKey.record.scrapeCreditsRemaining, 0, 'Self-serve API keys must start with 0 free credits');
  siteConfigStore.revokeApiKey(selfKey.record.id);

  console.log('PASS: security_whitelabel_no_leak.test.js');
}

run();
