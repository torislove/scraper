'use strict';

/**
 * Regression suite:
 *  1. Search normalizer multi-word typos & 5-country places5 fuzzy resolution.
 *  2. Google-like autocomplete (/api/suggest) bare city & cross-country detection.
 *  3. Ballari/Bellary + 5-country distance-driven urban core grid & split PINs.
 *  4. Practo, Lybrate, JustDial, Sulekha legacy aliases & sector query cleanup.
 *  5. Geo bounds acceptance for Bellary <-> Ballari aliases.
 */

const assert = require('assert');
const { normalizeScrapeIntent } = require('../server/src/services/queryNormalizer');
const { suggest } = require('../server/src/services/searchSuggest');
const { getLegacyDirectoryAlias } = require('../server/src/geo/geoCanonical');
const { getIndiaSettlementsInBbox } = require('../server/src/geo/indiaExtrasIndex');
const { resolveZonesAsync, isWithinCityBounds } = require('../server/src/geo');
const { passesGeoBoundaryGate } = require('../server/src/services/geoBoundaryGate');
const { citySlug: practoCitySlug } = require('../server/src/engines/registries/practoJsonEngine');
const { buildJustdialSsrUrl } = require('../server/src/engines/justdial/ssrFetch');
const { buildZoneQuery } = require('../server/src/engines/gmapBulk');
const { buildDirectZoneQuery } = require('../server/src/engines/gmapDirect');

function minDistKm(lat, lng, zones) {
  let min = Infinity;
  for (const z of zones) {
    const dLat = (lat - z.lat) * 111;
    const dLng = (lng - z.lng) * 111 * Math.cos((lat * Math.PI) / 180);
    const d = Math.hypot(dLat, dLng);
    if (d < min) min = d;
  }
  return min;
}

(async () => {
  // 1. Typo & multi-word normalizer
  const t1 = normalizeScrapeIntent({ query: 'hospitls in ballri', country: 'IN' });
  assert.strictEqual(t1.query, 'hospitals');
  assert.strictEqual(t1.location, 'Ballari');
  assert.strictEqual(t1.correctedQuery, true);

  const t2 = normalizeScrapeIntent({ query: 'computr stores in bngalore', country: 'IN' });
  assert.strictEqual(t2.query, 'computer stores');
  assert.strictEqual(t2.location, 'Bengaluru');

  const t3 = normalizeScrapeIntent({ query: 'doctrs in belary', country: 'IN' });
  assert.strictEqual(t3.query, 'doctors');
  assert.strictEqual(t3.location, 'Ballari');

  // Ensure Geelong (exact AU city) is NEVER fuzzy-overwritten to UK town
  const tAu = normalizeScrapeIntent({ query: 'dentists in Geelong', country: 'AU' });
  assert.strictEqual(tAu.location, 'Geelong');

  // 2. Google-like /api/suggest bare misspelled city & cross-country mismatch
  const sBallri = await suggest({ q: 'ballri', country: 'IN' });
  assert(sBallri.suggestions.some((s) => /Businesses in Ballari/i.test(s.text) && /Karnataka/i.test(s.subtitle || '')));
  assert(sBallri.suggestions.some((s) => /Hospitals in Ballari, Karnataka/i.test(s.text)));
  assert(sBallri.suggestions.every((s) => !s.text.startsWith(' in ')), 'No blank leading " in " on bare city');

  const sLondon = await suggest({ q: 'plumbers in london', country: 'IN' });
  assert.strictEqual(sLondon.detectedCountryMismatch?.detectedCountry, 'GB');

  // 3. Split comma-joined Indian PIN localities (583101 & 583104)
  const balPinSettlements = await getIndiaSettlementsInBbox({ minLat: 15.06, maxLat: 15.22, minLng: 76.84, maxLng: 77.01 });
  const pinNames = balPinSettlements.map((x) => x.name.toLowerCase());
  assert(pinNames.includes('patel nagar'), '583101 Patel Nagar preserved');
  assert(pinNames.includes('satyanarayanapet'), '583101 Satyanarayanapet split cleanly');
  assert(pinNames.includes('sanjay gandhi nagar'), '583104 Sanjay Gandhi Nagar preserved');
  assert(pinNames.includes('cantonment'), '583104 Bellary Cantonment split cleanly');

  // 4. Full real + grid coverage for Ballari/Bellary and all 5 countries
  const balZones = await resolveZonesAsync('Ballari', 'IN', { zoneMode: 'all' });
  const belZones = await resolveZonesAsync('Bellary', 'IN', { zoneMode: 'all' });
  assert.strictEqual(balZones.cityName, 'Ballari');
  assert.strictEqual(balZones.zones.length, belZones.zones.length);
  assert(balZones.zones.length >= 20, `Expected >= 20 real Ballari zones, got ${balZones.zones.length}`);
  assert.strictEqual(balZones.zones.every((z) => z.source !== 'polygon_grid'), true, 'All Ballari zones must be real named localities (no synthetic grid stubs)');
  for (const expectedWard of ['Brucepettah', 'Gandhi Nagar', 'Patel Nagar', 'Satyanarayanapet', 'Cantonment', 'Cowl Bazar']) {
    assert(balZones.zones.some((z) => z.name.toLowerCase() === expectedWard.toLowerCase()), `Missing Ballari ward ${expectedWard}`);
  }
  // Check interior core 2.5km north/south/east/west around Ballari center has real ward coverage
  for (const [dLat, dLng] of [[0.015, 0], [-0.015, 0], [0, 0.015], [0, -0.015]]) {
    assert(minDistKm(15.1421 + dLat, 76.924 + dLng, balZones.zones) <= 3.2, 'Interior Ballari core must have real ward coverage within 3.2 km');
  }

  for (const [c, cc] of [['Troy', 'US'], ['Bath', 'GB'], ['Geelong', 'AU'], ['Al Ain', 'AE']]) {
    const r = await resolveZonesAsync(c, cc, { zoneMode: 'all' });
    assert(r.zones.length >= 10, `${cc}:${c} expected >=10 real zones, got ${r.zones.length}`);
    assert(r.zones.every((z) => !/[\u0600-\u06FF]/.test(z.name)), `${cc}:${c} zone labels must stay Latin/clean`);
  }
  const gee = await resolveZonesAsync('Geelong', 'AU', { zoneMode: 'all' });
  assert(gee.cityName === 'Geelong' && gee.zones.some((z) => /Geelong West/i.test(z.name)), 'Geelong atlas suburbs must stay intact');

  // 5. Legacy aliases & clean Google Maps / JustDial sector query formatting
  assert.strictEqual(getLegacyDirectoryAlias('Ballari'), 'bellary');
  assert.strictEqual(practoCitySlug('Ballari'), 'bellary');
  assert.strictEqual(practoCitySlug('Kalaburagi'), 'gulbarga');

  assert.strictEqual(
    buildJustdialSsrUrl({ category: 'Hospitals', city: 'Ballari', zoneName: 'Ballari · Central Sector', ncatid: 10253670, page: 2 }),
    'https://www.justdial.com/Ballari/Hospitals/nct-10253670?page=2'
  );
  assert.strictEqual(
    buildZoneQuery('Hospitals', 'Ballari · South-West Sector 2', 'Ballari', { placeTag: 'sector', source: 'polygon_grid' }),
    'Hospitals in Ballari'
  );
  assert.strictEqual(
    buildDirectZoneQuery('Computer Stores', 'Al Ain · Central Sector', 'Al Ain', { placeTag: 'sector', source: 'polygon_grid' }),
    'Computer Stores in Al Ain'
  );

  // 6. Bellary address accepted for Ballari sweep across both geo gates
  assert.strictEqual(
    isWithinCityBounds({ name: 'City Care Hospital', address: 'Gandhi Nagar, Bellary, Karnataka 583101', city: 'Bellary', country: 'IN', lat: 15.145, lng: 76.935 }, 'Ballari', balZones),
    true
  );
  assert.strictEqual(
    passesGeoBoundaryGate({ name: 'Jindal Sanjeevani', address: 'Bellary, Karnataka 583101', city: 'Bellary', country: 'IN', lat: 15.14, lng: 76.93 }, { country: 'IN', targetCity: 'Ballari', targetState: 'Karnataka', scope: 'city', bounds: balZones.bounds }).ok,
    true
  );

  console.log('ALL ballari_search_zones_practo_jd_5countries assertions PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
