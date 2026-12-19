'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  getCountryPolicy,
  loadCuratedCityHub,
  cleanZoneLocalityName,
  isExcludedRuralPlace,
  normalizePostalForCountry,
  getClientHierarchyLabels
} = require('../server/src/geo/countryPolicyRegistry');
const { resolveDynamicCity } = require('../server/src/geo/dynamicZones');
const { sanitizePublicLead, sanitizePublicZones } = require('../server/src/services/leadSanitizer');
const { buildCsvForLeads } = require('../server/src/store');

test('Country policies load across IN, US, GB, AU, AE, and DEFAULT fallback', () => {
  for (const code of ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'SG', 'DEFAULT']) {
    const p = getCountryPolicy(code);
    assert(p.hierarchy_labels?.level1, `${code} must define level1 label`);
    assert(p.hierarchy_labels?.level5, `${code} must define level5 label`);
  }
  assert.strictEqual(getCountryPolicy('UK').country_code, 'GB');
  assert.strictEqual(getClientHierarchyLabels('AE').level2, 'Emirate');
  assert.strictEqual(normalizePostalForCountry('00000', 'AE'), '');
  assert.strictEqual(normalizePostalForCountry('SW1A1AA', 'GB'), 'SW1A 1AA');
});

test('Pune client city resolution loads Tier-1 commercial hubs and blocks rural villages & HO suffixes', async () => {
  const res = await resolveDynamicCity('Pune', 'IN', { zoneMode: 'all', includeOutskirts: false });
  const names = (res.zones || []).map((z) => z.name);
  const joined = names.join(' | ');

  assert(names.some((n) => /baner/i.test(n)), 'Pune must include Baner');
  assert(names.some((n) => /kharadi/i.test(n)), 'Pune must include Kharadi');
  assert(names.some((n) => /shivajinagar/i.test(n)), 'Pune must include Shivajinagar');
  assert(names.some((n) => /viman nagar/i.test(n)), 'Pune must include Viman Nagar');

  const masterPune = await resolveDynamicCity('Pune', 'IN', { zoneMode: 'all', includeOutskirts: true });
  assert((masterPune.zones || []).some((z) => /hinjawadi/i.test(z.name)), 'Pune Master/Corridor sweep must include outer IT hub Hinjawadi');

  assert(!/\b(velhe|sasvad|saswad|pimparkhed)\b/i.test(joined), `Rural taluka leaked into Pune client zones: ${joined}`);
  assert(!/\b(?:HO|TS|SO|BO|AV|RS)\b/.test(joined), `Postal suffix leaked into zone names: ${joined}`);

  // Master mode explicitly allows outskirts when requested
  assert.strictEqual(isExcludedRuralPlace('Velhe', 'IN', 'Pune', false), true);
  assert.strictEqual(isExcludedRuralPlace('Velhe', 'IN', 'Pune', true), false);
  assert.strictEqual(cleanZoneLocalityName('Pune HO', 'IN', 'Pune'), 'Camp / MG Road');
});

test('Global 5-country + non-primary market curated hubs & fallback resolve cleanly', async () => {
  const cases = [
    ['Visakhapatnam', 'IN', /mvp colony|gajuwaka|madhurawada/i],
    ['Dallas', 'US', /uptown|deep ellum|bishop arts/i],
    ['London', 'GB', /canary wharf|shoreditch|westminster/i],
    ['Sydney', 'AU', /parramatta|surry hills|bondi junction/i],
    ['Dubai', 'AE', /business bay|dubai marina|deira/i],
    ['Toronto', 'CA', /./],
    ['Singapore', 'SG', /./]
  ];
  for (const [city, cc, re] of cases) {
    const res = await resolveDynamicCity(city, cc, { zoneMode: 'smart', includeOutskirts: false });
    assert((res.zones || []).length >= 5, `${cc}:${city} expected >=5 zones, got ${res.zones?.length}`);
    assert(res.hierarchyLabels?.level5, `${cc}:${city} must return hierarchyLabels`);
    assert((res.zones || []).some((z) => re.test(z.name)), `${cc}:${city} missing expected hub match`);
  }
  assert(loadCuratedCityHub('Visakhapatnam', 'IN')?.hubs?.length >= 8);
});

test('Zero-Leak CI Check: internal tile telemetry, engine names, and synthetic Sector strings never escape Client API or CSV', () => {
  const leakyLead = {
    id: 'gosom_qlever_12345',
    name: 'Apex Tech Systems (qlever)',
    query: 'Computer Stores',
    category: 'Computer store (osm)',
    phone: '+971 50 123 4567',
    mobilePhone: '+971 50 123 4567',
    isMobile: true,
    mobileVerified: 'Yes',
    email: 'info@apextechdubai.ae',
    country: 'AE',
    city: 'Dubai',
    zone: 'South-West Sector 3',
    searchZone: 'Dubai · North-West Sector 2',
    locality: 'Deira HO',
    pincode: '00000',
    lat: 25.0805,
    lng: 55.1403,
    placeId: 'ChIJ_secret_123',
    h3_cell: '8843a13605fffff',
    tile_depth: 2,
    retry_count: 1,
    engine_name: 'gosom',
    source_provider: 'selectolax_qlever',
    raw_html: '<html>secret</html>',
    website: 'https://maps.google.com/place/123',
    sources: ['gmap', 'overpass', 'playwright']
  };

  const pub = sanitizePublicLead(leakyLead);
  const jsonStr = JSON.stringify(pub);

  for (const secretKey of ['h3_cell', 'h3Cell', 'tile_depth', 'retry_count', 'engine_name', 'source_provider', 'raw_html', 'placeId']) {
    assert(!(secretKey in pub), `Forbidden internal key ${secretKey} leaked into public lead!`);
  }
  for (const forbidden of ['gosom', 'qlever', 'overpass', 'nominatim', 'lightpanda', 'selectolax', 'lxml', 'playwright', 'Sector']) {
    assert(!new RegExp(`\\b${forbidden}\\b`, 'i').test(jsonStr), `Forbidden token "${forbidden}" leaked: ${jsonStr}`);
  }
  assert.strictEqual(pub.pincode, '', 'AE 00000 placeholder pincode must be scrubbed');
  assert.strictEqual(pub.zone, 'Dubai Marina', 'Coordinates must map clean Tier-1 STRtree/hub zone');
  assert(Number.isFinite(pub.quality_score) && pub.quality_score >= 40, 'quality_score must be computed');

  const sanitizedZones = sanitizePublicZones([
    { name: 'Pune · North-West Sector 4', source: 'polygon_grid', isInternalGrid: true, internalTileId: 'h3_123', h3_cell: '8843', lat: 18.52, lng: 73.85 },
    { name: 'Hinjawadi', corridor: 'West IT Belt', lat: 18.5913, lng: 73.7389 }
  ]);
  const zJson = JSON.stringify(sanitizedZones);
  assert(!/Sector|h3_cell|internalTileId|polygon_grid/i.test(zJson), `Zone list leaked internal data: ${zJson}`);

  const csv = buildCsvForLeads([leakyLead], { country: 'AE', scope: 'city', targetCity: 'Dubai' });
  for (const forbidden of ['gosom', 'qlever', 'overpass', 'Sector', '00000']) {
    assert(!new RegExp(`\\b${forbidden}\\b`, 'i').test(csv), `CSV export leaked "${forbidden}"`);
  }
});
