'use strict';

/**
 * Full-Parity Verification Suite:
 *  1. 100% of UMBRELLA_REGISTRY (33 umbrellas) synced in universalBrain & taxonomyClient.js.
 *  2. 100% of TRENDING_5_COUNTRY_NICHES (46 niches) synced in universalBrain & taxonomyClient.js (zero UI passthrough drop).
 *  3. Preserved test invariants: business schools -> direct_passthrough, resolveOsmTagFilter('driving schools') -> [].
 *  4. Fixed underscore OSM tags for educational_institutions, iti_vocational & agriculture_agro.
 *  5. Search Autocomplete (/api/suggest) + City & Master Dispatch across expanded sectors & 5 countries.
 */

const assert = require('assert');
const { UMBRELLA_REGISTRY } = require('../server/src/taxonomy/umbrellas');
const { MASTER_ENTRIES, resolveQuerySync } = require('../server/src/taxonomy/universalBrain');
const { TRENDING_5_COUNTRY_NICHES } = require('../server/src/taxonomy/trendingNiches');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { resolveOsmTagFilter } = require('../server/src/engines/osmPoi');
const { suggest } = require('../server/src/services/searchSuggest');
const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');

(async () => {
  const fe = await import('../shared/data/taxonomyClient.js');
  const brainKeys = new Set(MASTER_ENTRIES.map((e) => e.key));
  const feKeys = new Set(fe.UMBRELLA_TAXONOMY.map((u) => u.key));

  // 1. 100% Umbrella parity across Backend, UniversalBrain FTS5, and Frontend UI
  for (const u of UMBRELLA_REGISTRY) {
    assert.strictEqual(brainKeys.has(u.key), true, `Umbrella ${u.key} missing from universalBrain.js`);
    assert.strictEqual(feKeys.has(u.key), true, `Umbrella ${u.key} missing from taxonomyClient.js`);
    assert.ok(resolveQuerySync(u.key.replace(/_/g, ' '), 'IN'), `resolveQuerySync(${u.key}) returned null`);
  }

  // 2. 100% Trending 46 niches parity across Backend FTS5 & Frontend UI
  for (const t of TRENDING_5_COUNTRY_NICHES) {
    assert.strictEqual(brainKeys.has(t.key), true, `Trending ${t.key} missing from universalBrain.js`);
    const sample = t.key.replace(/_/g, ' ');
    const feRes = fe.classifyClientQuery(sample, 'IN');
    assert.notStrictEqual(feRes.mode, 'passthrough', `Trending ${t.key} fell to FE passthrough in taxonomyClient.js`);
  }

  // 3. Critical invariants preserved
  assert.strictEqual(classifyQuery('business schools', 'IN').mode, 'direct_passthrough');
  assert.deepStrictEqual(resolveOsmTagFilter('driving schools'), []);

  // 4. Underscore & new-sector OSM POI tag lookup
  assert.ok(resolveOsmTagFilter('educational_institutions').length > 0, 'educational_institutions OSM tags missing');
  assert.ok(resolveOsmTagFilter('iti_vocational').length > 0, 'iti_vocational OSM tags missing');
  assert.ok(resolveOsmTagFilter('agriculture_agro').length > 0, 'agriculture_agro OSM tags missing');

  // 5. Purity & Search Autocomplete across expanded categories & 5 countries
  const agriSpec = classifyQuery('agriculture', 'IN');
  assert.strictEqual(agriSpec.key, 'agriculture_agro');
  assert.strictEqual(passesUniversalPurityGate({ name: 'Kisan Agro Seeds & Fertilizer', category: 'Fertilizer store', source: 'gmap_bulk_rpc', placeId: 'a1' }, agriSpec), true);
  assert.strictEqual(passesUniversalPurityGate({ name: 'Lakme Beauty Salon', category: 'Beauty salon', source: 'gmap_bulk_rpc', placeId: 'a2' }, agriSpec), false);

  const s1 = await suggest({ q: 'agricultre in guntur', country: 'IN' });
  assert.ok(s1.suggestions.length >= 2 && /Agriculture/i.test(JSON.stringify(s1)), 'Search suggest must recognize typo agricultre in guntur');

  const s2 = await suggest({ q: 'conveyancing in london', country: 'GB' });
  assert.ok(s2.suggestions.some((x) => x.country === 'GB'), 'Search suggest must switch/target GB for London');

  const s3 = await suggest({ q: 'guntur', country: 'IN' });
  assert.ok(s3.suggestions.some((x) => /Educational Institutions/i.test(x.text)), 'Bare IN city quick picks must include Educational Institutions');

  // 6. Client & Master dispatch across expanded sectors
  const clientAgri = await prepareCategoryZoneDispatch({ query: 'Agriculture', location: 'Guntur', country: 'IN', zoneMode: 'all' });
  assert.strictEqual(clientAgri.dispatchReady, true);
  assert.ok(clientAgri.queriesToRun.some((q) => /APMC Mandis|Seeds|Tractors/i.test(q)));

  const masterTravel = await prepareCategoryZoneDispatch({ query: 'Travel Agencies', location: 'Dubai', country: 'AE', scope: 'district', isMaster: true, zoneMode: 'all' });
  assert.strictEqual(masterTravel.dispatchReady, true);
  assert.ok(masterTravel.queriesToRun.some((q) => /Desert Safari|Tour Operators/i.test(q)));

  console.log(`All ${UMBRELLA_REGISTRY.length} umbrellas & ${TRENDING_5_COUNTRY_NICHES.length} trending niches synced across Backend, Brain, OSM & Search UI!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
