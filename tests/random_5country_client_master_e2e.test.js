'use strict';

/**
 * E2E Regression Suite: 5-Country Random Client Cities, Master Territories,
 * Search -> locationMeta -> Dispatch Handoff, Zone 0 Noise Filtering, and Al Ain AE Guard.
 */

const assert = require('assert');
const { normalizeScrapeIntent } = require('../server/src/services/queryNormalizer');
const { suggest } = require('../server/src/services/searchSuggest');
const { resolveZonesAsync } = require('../server/src/geo');
const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');
const { dedupeZones } = require('../server/src/geo/coveragePlanner');
const { cleanPlaceLabel, isCleanPlaceName } = require('../server/src/geo/externalHarvesters');

const ZONE_NOISE_RE = /\b(battle\s+of|siege\s+of|castle|museum|entertainment\s+cent(?:er|re)|m\s*corp|cum\s+[a-z]+)\b/i;

(async () => {
  // 1. Frontend & Backend Search Normalizer parity ("computr stores in bngalore" -> Bengaluru)
  const feMod = await import('../shared/data/searchNormalize.js');
  const feParsed = feMod.strictParseSearchIntent('computr stores in bngalore');
  assert.strictEqual(feParsed.q, 'computer stores');
  assert.strictEqual(feParsed.c, 'Bengaluru');

  const beParsed = normalizeScrapeIntent({ query: 'computr stores in bngalore', country: 'IN' });
  assert.strictEqual(beParsed.query, 'computer stores');
  assert.strictEqual(beParsed.location, 'Bengaluru');

  // 2. Al Ain (AE) zero Rajasthan / Arain cross-country leakage + fast resolution
  const alAinAeSug = await suggest({ q: 'hospitals in al ain', country: 'AE' });
  const sugBlobAe = JSON.stringify(alAinAeSug).toLowerCase();
  assert.ok(!sugBlobAe.includes('rajasthan'), 'Al Ain (AE) suggest must never leak Rajasthan');
  assert.ok(!sugBlobAe.includes('arain'), 'Al Ain (AE) suggest must never leak Indian town Arain');
  assert.ok(alAinAeSug.suggestions.some((s) => s.country === 'AE'), 'Al Ain suggest must target AE');

  const alAinFromIn = await suggest({ q: 'hospitals in al ain', country: 'IN' });
  const alAinTopCc = alAinFromIn.detectedCountryMismatch?.detectedCountry || alAinFromIn.suggestions?.[0]?.country;
  assert.strictEqual(alAinTopCc, 'AE', 'Typing Al Ain from IN selector must switch to AE');
  assert.ok(!JSON.stringify(alAinFromIn).toLowerCase().includes('arain'), 'Al Ain from IN must not match Arain');

  const alAinZones = await resolveZonesAsync('Al Ain', 'AE', { zoneMode: 'all', lockCountry: true });
  assert.ok((alAinZones.zones || []).length >= 8, `Al Ain zones expected >=8, got ${alAinZones.zones?.length}`);
  assert.ok(alAinZones.center.lat > 24.0 && alAinZones.center.lat < 24.5, 'Al Ain lat must be in UAE');
  assert.ok(alAinZones.center.lng > 55.4 && alAinZones.center.lng < 56.1, 'Al Ain lng must be in UAE');

  // 3. Census suffix stripping & Wikipedia event/castle/museum noise filtering
  assert.strictEqual(cleanPlaceLabel('Cuttack M Corp P S'), 'Cuttack');
  assert.strictEqual(cleanPlaceLabel('Dhanbad Cum Kenduadih Cum Jagata'), 'Dhanbad');
  assert.strictEqual(isCleanPlaceName('Battle of Aberdeen', 'Aberdeen'), false);
  assert.strictEqual(isCleanPlaceName('Swansea Castle', 'Swansea'), false);
  assert.strictEqual(isCleanPlaceName('Darwin Entertainment Centre', 'Darwin'), false);
  assert.strictEqual(isCleanPlaceName('National Museum of Ras Al Khaimah', 'Ras Al Khaimah'), false);

  const cleanedZones = dedupeZones([
    { name: 'Cuttack M Corp P S', lat: 20.46, lng: 85.88, weight: 95 },
    { name: 'Cuttack District', lat: 20.47, lng: 85.88, weight: 95 },
    { name: 'Badambadi', lat: 20.46, lng: 85.87, weight: 90 }
  ], 'Cuttack');
  assert.deepStrictEqual(cleanedZones.map((z) => z.name), ['Badambadi']);

  const cleanedOxford = dedupeZones([
    { name: 'Oxford District', lat: 51.75, lng: -1.25, weight: 95 },
    { name: 'Battle of Aberdeen', lat: 57.15, lng: -2.09, weight: 95 },
    { name: 'Headington', lat: 51.76, lng: -1.21, weight: 88 }
  ], 'Oxford');
  assert.deepStrictEqual(cleanedOxford.map((z) => z.name), ['Headington']);

  // 4. End-to-End locationMeta homonym disambiguation (Arlington VA vs Arlington TX)
  const arlVa = await prepareCategoryZoneDispatch({
    query: 'Hospitals',
    location: 'Arlington',
    country: 'US',
    locationMeta: { name: 'Arlington', state: 'Virginia', lat: 38.88, lng: -77.11, country: 'US' }
  });
  assert.strictEqual(arlVa.dispatchReady, true);
  assert.ok(arlVa.center.lat > 38.0 && arlVa.center.lat < 39.5, `Arlington VA center lat expected ~38.88, got ${arlVa.center.lat}`);

  const arlTx = await prepareCategoryZoneDispatch({
    query: 'Hospitals',
    location: 'Arlington',
    country: 'US',
    locationMeta: { name: 'Arlington', state: 'Texas', lat: 32.7357, lng: -97.1081, country: 'US' }
  });
  assert.strictEqual(arlTx.dispatchReady, true);
  assert.ok(arlTx.center.lat > 32.0 && arlTx.center.lat < 33.5, `Arlington TX center lat expected ~32.74, got ${arlTx.center.lat}`);

  // 5. Random 5-Country Client Cities dispatch & Zone 0 quality check
  const sampleClientCities = [
    { city: 'Tezpur', country: 'IN' },
    { city: 'Cuttack', country: 'IN' },
    { city: 'Belagavi', country: 'IN' },
    { city: 'Frisco', country: 'US' },
    { city: 'Raleigh', country: 'US' },
    { city: 'Oxford', country: 'GB' },
    { city: 'Aberdeen', country: 'GB' },
    { city: 'Hobart', country: 'AU' },
    { city: 'Darwin', country: 'AU' },
    { city: 'Al Ain', country: 'AE' },
    { city: 'Ras Al Khaimah', country: 'AE' }
  ];

  for (const c of sampleClientCities) {
    const plan = await prepareCategoryZoneDispatch({
      query: 'Computer Stores',
      location: c.city,
      country: c.country,
      zoneMode: 'all'
    });
    assert.strictEqual(plan.dispatchReady, true, `${c.city} (${c.country}) must be dispatchReady`);
    assert.ok(plan.totalZones >= 4, `${c.city} (${c.country}) expected >=4 real zones, got ${plan.totalZones}`);
    const z0 = plan.dispatchPackets[0]?.zoneName || '';
    assert.ok(!ZONE_NOISE_RE.test(z0), `${c.city} (${c.country}) Zone 0 contains noise: "${z0}"`);
  }

  // 6. Random 5-Country Master Territories dispatch check
  const sampleMasterTerritories = [
    { location: 'Ballari District', country: 'IN', scope: 'district' },
    { location: 'Kamrup Metropolitan', country: 'IN', scope: 'district' },
    { location: 'Harris County', country: 'US', scope: 'district' },
    { location: 'Greater Manchester', country: 'GB', scope: 'district' },
    { location: 'City of Gold Coast', country: 'AU', scope: 'district' },
    { location: 'Dubai', country: 'AE', scope: 'district' }
  ];

  for (const m of sampleMasterTerritories) {
    const plan = await prepareCategoryZoneDispatch({
      query: 'Hospitals',
      location: m.location,
      country: m.country,
      scope: m.scope,
      isMaster: true,
      zoneMode: 'all'
    });
    assert.strictEqual(plan.dispatchReady, true, `Master ${m.location} (${m.country}) must be dispatchReady`);
    assert.ok(plan.totalZones >= 10, `Master ${m.location} (${m.country}) expected >=10 zones, got ${plan.totalZones}`);
    assert.ok(plan.dispatchPackets[0]?.searchLocation, `Master ${m.location} missing searchLocation`);
  }

  console.log('5-country random Client + Master E2E + Search locationMeta tests PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
