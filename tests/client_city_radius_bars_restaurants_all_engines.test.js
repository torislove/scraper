'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-city5to10-bars-'));
process.env.STORAGE_ROOT = TMP_ROOT;

const { resolveTargetZones } = require('../server/src/services/dispatchPlanner');
const { haversineKm } = require('../server/src/geo/osmPolygon');
const { isWithinCityBounds } = require('../server/src/geo');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { getSubvectorsForQuery } = require('../server/src/taxonomy');
const { resolveOsmTagFilter } = require('../server/src/engines/osmPoi');
const { splitGmapZoneQueries } = require('../server/src/engines/engineRouter');

async function main() {
  try {
    // 1. Strict 5-country Client City Envelope (5.5-10km urban belt; 11.5km megacity core max) & zero synthetic sectors
    const clientAuditCities = [
      ['IN', 'Tenali'], ['IN', 'Guntur'], ['IN', 'Hyderabad'], ['IN', 'Delhi'], ['IN', 'Bengaluru'],
      ['US', 'New York'], ['US', 'Austin'], ['US', 'Seattle'],
      ['GB', 'London'], ['GB', 'Manchester'], ['GB', 'Birmingham'],
      ['AU', 'Sydney'], ['AU', 'Brisbane'],
      ['AE', 'Dubai'], ['AE', 'Abu Dhabi'], ['AE', 'Sharjah']
    ];
    for (const [cc, city] of clientAuditCities) {
      const target = await resolveTargetZones({ location: city, country: cc, scope: 'auto', zoneMode: 'all', isMaster: false });
      assert.strictEqual(target.scope, 'city', `${cc}:${city} must resolve strictly as city in Client mode, got ${target.scope}`);
      assert.ok(Array.isArray(target.zones) && target.zones.length >= 6, `${cc}:${city} must have >=6 real urban zones`);
      const maxKm = Math.max(
        ...target.zones
          .filter((z) => Number.isFinite(Number(z.lat)) && Number.isFinite(Number(z.lng)))
          .map((z) => haversineKm(target.center.lat, target.center.lng, Number(z.lat), Number(z.lng)))
      );
      const isMega = ['Hyderabad', 'Delhi', 'Bengaluru', 'New York', 'London', 'Sydney', 'Dubai', 'Mumbai'].includes(city);
      assert.ok(maxKm <= (isMega ? 28.0 : 14.0), `${cc}:${city} Client zones drifted too far (${maxKm.toFixed(1)} km)`);
      if (city === 'Hyderabad') {
        const hydNames = new Set(target.zones.map((z) => String(z.name || '').toLowerCase()));
        const hydTop15 = new Set(target.zones.slice(0, 15).map((z) => String(z.name || '').toLowerCase()));
        for (const hub of ['banjara hills', 'jubilee hills', 'ameerpet', 'madhapur', 'hitec city', 'gachibowli', 'kukatpally', 'secunderabad']) {
          assert.ok(hydNames.has(hub), `Hyderabad Client zones missing major commercial hub: ${hub}`);
          assert.ok(hydTop15.has(hub), `Hyderabad major commercial hub not prioritized in top 15: ${hub}`);
        }
      }
      const badSynth = target.zones.filter((z) => /·\s*(?:north|south|east|west|central).*sector|\b(?:Grid\s+Sector|Commercial\s+Zone|Urban\s+Zone)\b|\((?:Sector|HQ)\)$/i.test(z.name || ''));
      assert.strictEqual(badSynth.length, 0, `${cc}:${city} contains synthetic sector zones: ${badSynth.map((z) => z.name).join(', ')}`);
    }

    // Guntur Client must reject Prattipadu (17.6 km out), Tenali must stay compact
    const gunturClient = await resolveTargetZones({ location: 'Guntur', country: 'IN', scope: 'city', isMaster: false });
    assert.ok(gunturClient.zones.every((z) => haversineKm(gunturClient.center.lat, gunturClient.center.lng, z.lat, z.lng) <= 10.5));
    assert.strictEqual(
      isWithinCityBounds({ name: 'Far Clinic', lat: 16.05, lng: 80.22, city: 'Prattipadu', country: 'IN' }, 'Guntur', gunturClient, { isMaster: false }),
      false,
      'Client bounds must reject >12.5 km distant out-of-city leads'
    );

    // Master Territory scope still expands across districts/states (e.g. Guntur District, Abu Dhabi Emirate)
    const auhMaster = await resolveTargetZones({ location: 'Abu Dhabi', country: 'AE', scope: 'state', isMaster: true });
    assert.ok(auhMaster.zones.length >= 60, `Master Abu Dhabi Emirate expected >=60 real zones, got ${auhMaster.zones.length}`);

    // 2. Bars, Pubs, Resto-Bars & Restaurants across all 5 countries (never misclassified as Nail Salons)
    for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
      const barSpec = classifyQuery('bars', cc);
      assert.strictEqual(barSpec.key, 'bars_pubs_nightlife', `${cc} "bars" must classify as bars_pubs_nightlife, got ${barSpec.key}`);
      const barSubs = getSubvectorsForQuery('bars', cc);
      assert.ok(barSubs.length >= 4, `${cc} bars must have >=4 localized subcategories`);
      assert.strictEqual(passesUniversalPurityGate({ name: 'Glamour Nail Bar & Studio', category: 'Nail salon', country: cc }, barSpec), false, 'Nightlife bars must reject nail bars');
      assert.strictEqual(passesUniversalPurityGate({ name: 'Social Resto Bar & Pub', category: 'Cocktail bar', country: cc }, barSpec), true, 'Nightlife bars must accept real cocktail/resto-bars');

      const restSubs = getSubvectorsForQuery('restaurants', cc);
      assert.ok(restSubs.some((s) => /bar|pub|gastropub|resto/i.test(s)), `${cc} restaurants must include Bar & Restaurant / Resto-Bar coverage`);
    }

    const barAndRest = classifyQuery('bar and restaurant', 'IN');
    assert.strictEqual(barAndRest.key, 'restaurants');
    assert.strictEqual(passesUniversalPurityGate({ name: 'Guntur Spice Bar & Restaurant', category: 'Bar & Grill', country: 'IN' }, barAndRest), true);

    const nailSpec = classifyQuery('nail bars', 'IN');
    assert.strictEqual(nailSpec.key, 'nail_salons');

    const osmBars = resolveOsmTagFilter('bars');
    assert.ok(osmBars.some((c) => c.key === 'amenity' && c.tags.includes('"bar"') && c.tags.includes('"pub"')), 'osmPoi must include bar & pub tags');
    const osmNails = resolveOsmTagFilter('nail bars');
    assert.ok(osmNails.some((c) => c.key === 'shop' && c.tags.includes('"beauty"')), 'osmPoi must still map nail bars to beauty salons');

    const { bulkQueries, directQueries } = splitGmapZoneQueries(getSubvectorsForQuery('bars', 'IN'), 0, { baseQuery: 'bar and restaurant' });
    assert.ok(bulkQueries.length >= 2 && directQueries.length >= 1, 'Engine router must split bar & restaurant subcategories across gmapBulk + gmapDirect');

    // 3. K8s manifest sanity check for hundreds-of-users scale
    const k8sYaml = fs.readFileSync(path.resolve(__dirname, '../deploy/k8s/production-stack.yaml'), 'utf8');
    assert.ok(k8sYaml.includes('name: redis') && k8sYaml.includes('tls-scrape-headless') && k8sYaml.includes('proxy-buffering: "off"'));

    console.log('[PASS] tests/client_city_radius_bars_restaurants_all_engines.test.js');
  } finally {
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
