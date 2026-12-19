'use strict';

/**
 * tests/strtree_h3_subcategories_no_extension.test.js
 * Verifies:
 *  1. 100% browser extension purge (zero extension dirs/files remain).
 *  2. Universal zone snapper (`snapLeadsToCleanZonesBatch`) snaps non-curated Guntur coordinates
 *     to clean Level-5 localities (zero Plus Codes / landmark fragments).
 *  3. Adaptive H3 subdivision (`requestH3SubdivisionZones`) emits uniquely named child zones
 *     ONLY on saturated zones (zero duplicates, zero subdivision when hits < 17).
 *  4. Tier-1 hubs in `dispatchPlanner` run ALL subcategories without MAX_QUERIES_PER_ZONE=8 truncation.
 *  5. Long-tail unlisted categories receive clean subvectors + universal negative-category guards.
 *  6. `geoBoundaryGate` rejects cross-district PIN leaks (517xxx inside 522xxx Guntur).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { snapLeadsToCleanZonesBatch, requestH3SubdivisionZones } = require('../server/src/services/localityMapper');
const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');
const { getOrLearnCategory } = require('../server/src/taxonomy/adaptiveLearner');
const { passesGeoBoundaryGate } = require('../server/src/services/geoBoundaryGate');

(async () => {
  // 1. Zero browser extensions remain
  for (const rel of [
    'deploy/extensions',
    'dist/extensions',
    'scripts/package-extension.mjs',
    'shared/utils/extensionBridge.js'
  ]) {
    assert.strictEqual(fs.existsSync(path.join(ROOT, rel)), false, `Extension artifact must be deleted: ${rel}`);
  }
  const pillSrc = fs.readFileSync(path.join(ROOT, 'shared/cockpit/DesktopTurboPill.jsx'), 'utf8');
  assert.strictEqual(/extensionBridge|Companion Extension/i.test(pillSrc), false, 'DesktopTurboPill must be 100% extension-free');

  // 2. Universal spatial zone snapping on non-curated Tier-2 city (Guntur)
  const gunturZones = [
    { name: 'Brodipet', lat: 16.3067, lng: 80.4365, radiusKm: 1.5 },
    { name: 'Lakshmipuram', lat: 16.3142, lng: 80.4158, radiusKm: 1.5 },
    { name: 'Arundelpet', lat: 16.3039, lng: 80.4436, radiusKm: 1.5 }
  ];
  const rawLeads = [
    { name: 'Smile Care Dental', lat: 16.3071, lng: 80.4362, zone: 'opp. Apollo pharmacy', locality: '8FG7+88X', area: 'is MRF TYRES' },
    { name: 'Apex Dental Studio', lat: 16.3145, lng: 80.4161, zone: 'Guntur Urban Area', locality: '', area: '' }
  ];
  const snapped = await snapLeadsToCleanZonesBatch(rawLeads, { cityName: 'Guntur', countryCode: 'IN', zones: gunturZones });
  assert.strictEqual(snapped[0].zone, 'Brodipet', `Expected Brodipet, got ${snapped[0].zone}`);
  assert.strictEqual(snapped[1].zone, 'Lakshmipuram', `Expected Lakshmipuram, got ${snapped[1].zone}`);

  // 3. Adaptive H3 subdivision triggers ONLY when saturated & emits unique names
  const noSplit = await requestH3SubdivisionZones(gunturZones[0], { cityName: 'Guntur', countryCode: 'IN', uniqueHits: 8, zones: gunturZones });
  assert.strictEqual(noSplit.length, 0, 'Unsaturated zone must not subdivide');
  const split = await requestH3SubdivisionZones(gunturZones[0], { cityName: 'Guntur', countryCode: 'IN', uniqueHits: 48, zones: gunturZones, maxChildren: 4 });
  assert.ok(split.length >= 2 && split.length <= 4, `Expected 2-4 child zones, got ${split.length}`);
  assert.strictEqual(new Set(split.map((z) => z.name.toLowerCase())).size, split.length, 'Child zones must have 100% unique names');
  assert.ok(split.every((z) => z.tileDepth === 1), 'Child zones must increment tileDepth');

  // 4. Tier-1 hub runs ALL expanded subcategories (zero 8-query truncation)
  const plan = await prepareCategoryZoneDispatch({ query: 'Hospitals', location: 'Guntur', country: 'IN', zoneMode: 'all' });
  assert.ok(plan.queriesToRun.length > 10, `Expected >10 Hospital subcategories, got ${plan.queriesToRun.length}`);
  const tier1FlatQueries = (plan.dispatchPackets[0]?.categoryChunks || []).flat();
  assert.strictEqual(tier1FlatQueries.length, plan.queriesToRun.length, `Tier-1 hub must not truncate subcategories (${tier1FlatQueries.length} vs ${plan.queriesToRun.length})`);

  // 5. Long-tail unlisted category synthesis + universal negative-category guard
  const learned = getOrLearnCategory('hydroponic saffron consultants', 'IN');
  assert.ok(learned && Array.isArray(learned.subvectors) && learned.subvectors.length >= 4, 'Must synthesize 4+ subvectors');
  assert.ok(learned.rejectRe instanceof RegExp && learned.rejectRe.test('SBI ATM & Petrol Pump'), 'Must reject ATM / Petrol Pump noise');

  // 6. City-level PIN prefix guard rejects 517xxx Madanapalle inside 522xxx Guntur
  const badPin = passesGeoBoundaryGate(
    { name: 'Some College', address: 'Madanapalle, Andhra Pradesh 517325', city: 'Madanapalle', state: 'Andhra Pradesh', pincode: '517325', country: 'IN' },
    { country: 'IN', targetCity: 'Guntur', targetState: 'Andhra Pradesh', scope: 'city' }
  );
  assert.strictEqual(badPin.ok, false, '517325 Madanapalle PIN must be rejected in Guntur (522xxx) city sweep');

  console.log('PASS: tests/strtree_h3_subcategories_no_extension.test.js');
})();
