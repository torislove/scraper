'use strict';
/**
 * Google Maps + Taxonomy coverage check across ALL categories, umbrellas, Client & Master modes.
 *   Part A (offline): every umbrella & 5-country category/subcategory resolves & passes purity gate.
 *   Part B (live, needs TLS sidecar :5003): Client categories + trades/B2B + Master district sweeps across 5 nations.
 * Usage: node scripts/verify/gmap_all_categories_live.js [--offline]
 */
const tax = require('../../server/src/taxonomy');
const { UMBRELLA_REGISTRY } = require('../../server/src/taxonomy/umbrellas');
const { classifyQuery, passesUniversalPurityGate } = require('../../server/src/taxonomy/classifier');
const { runGmapBulkZoneBatch, buildZoneQuery } = require('../../server/src/engines/gmapBulk');
const { scrapeDirectGoogleMapsBatch, buildDirectZoneQuery } = require('../../server/src/engines/gmapDirect');
const { resolveMasterTerritoryAsync } = require('../../server/src/master/masterGeoEngine');
const { getEnabledCountryCodes } = require('../../server/src/countryRegistry');

const offlineOnly = process.argv.includes('--offline');
let failures = 0;

(async () => {
  console.log('== Part A: All umbrellas & 5-country taxonomy resolution + purity ==');
  let umbChecked = 0;
  let subChecked = 0;
  for (const u of UMBRELLA_REGISTRY) {
    umbChecked += 1;
    const subs = tax.getSubvectorsForQuery(u.key, 'IN');
    const spec = classifyQuery(u.key, 'IN');
    const ok = subs.length > 0 && passesUniversalPurityGate({
      name: `Apex ${subs[0]}`, category: subs[0], country: 'IN', city: 'Agra', source: 'gmap_bulk_rpc', placeId: 'ChIJumb'
    }, spec);
    if (!ok) { failures += 1; console.log(`FAIL UMBRELLA: ${u.key} -> ${subs[0]}`); }
  }
  for (const cc of getEnabledCountryCodes()) {
    let names = [];
    try {
      const all = tax.getAllCategoriesForCountry(cc) || {};
      for (const s of all.sectors || []) {
        for (const c of s.categories || []) {
          names.push(c.category);
          for (const sub of c.subcategories || []) {
            subChecked += 1;
            const resSubs = tax.getSubvectorsForQuery(sub, cc);
            const spec = classifyQuery(sub, cc);
            const ok = resSubs.length > 0 && passesUniversalPurityGate({
              name: `Prime ${sub}`, category: sub, country: cc, city: 'Test', source: 'gmap_bulk_rpc', placeId: 'ChIJsub'
            }, spec);
            if (!ok) { failures += 1; console.log(`FAIL SUB (${cc} ${c.category}): ${sub}`); }
          }
        }
      }
    } catch (_) {}
    names = names.filter(Boolean);
    const empty = names.filter((n) => !(tax.getSubvectorsForQuery(n, cc) || []).length);
    console.log(`${cc}: ${names.length} categories (${empty.length} unresolved)`);
    if (empty.length) { failures += empty.length; console.log('   unresolved:', empty.slice(0, 8).join(' | ')); }
  }
  console.log(`Checked ${umbChecked} umbrellas + ${subChecked} subcategories, failures=${failures}`);
  if (offlineOnly) return;

  console.log('\n== Part B: Live Google Maps (Client Categories + Non-Medical + Master Districts) ==');
  const clientSample = [
    ['IN', 'Agra', 27.1767, 78.0081, ['hospitals', 'doctors', 'dentists', 'clinics', 'contractors', 'plumbers', 'lawyers', 'restaurants', 'hotels', 'schools', 'real estate', 'salons']],
    ['IN', 'Kolkata', 22.5726, 88.3639, ['hospitals', 'doctors', 'restaurants']],
    ['IN', 'Hyderabad', 17.385, 78.4867, ['hospitals', 'doctors', 'real estate']],
    ['US', 'Dallas', 32.7767, -96.797, ['hospitals', 'dentists', 'contractors', 'lawyers']],
    ['GB', 'London', 51.5072, -0.1276, ['hospitals', 'dentists', 'builders']],
    ['AU', 'Sydney', -33.8688, 151.2093, ['hospitals', 'dentists', 'tradies']],
    ['AE', 'Dubai', 25.2048, 55.2708, ['hospitals', 'dentists', 'real estate']]
  ];
  for (const [cc, city, lat, lng, queries] of clientSample) {
    for (const q of queries) {
      const zone = { name: city, lat, lng, radiusKm: 6 };
      const subs = (tax.getSubvectorsForQuery(q, cc) || []).slice(0, 2);
      const qs = subs.length ? subs : [q];
      const t0 = Date.now();
      let bulk = [];
      let direct = [];
      try { bulk = await runGmapBulkZoneBatch({ queries: qs, zone, baseCity: city, countryCode: cc, radius: 9000, depth: 4, concurrency: 4, timeoutMs: 30000 }); } catch (e) { console.log('  bulk error', e.message); }
      try { direct = await scrapeDirectGoogleMapsBatch({ queries: qs, zone, baseCity: city, countryCode: cc, radius: 9000, maxPages: 2, secondaryMaxPages: 1, concurrency: 3 }); } catch (e) { console.log('  direct error', e.message); }
      const all = [...bulk, ...direct];
      const spec = classifyQuery(q, cc);
      const pure = all.filter((l) => passesUniversalPurityGate(l, spec)).length;
      const phones = all.filter((l) => l.phone || l.mobilePhone).length;
      const ok = all.length > 0 && pure > 0;
      if (!ok) failures += 1;
      console.log(`${ok ? 'OK  ' : 'FAIL'} CLIENT ${cc} ${city} "${q}" bulk=${bulk.length} direct=${direct.length} pure=${pure} phones=${phones} ${Date.now() - t0}ms`);
    }
  }

  console.log('\n== Part C: Live Master Territory Google Maps (HQ + Towns/Mandals) ==');
  const masterSample = [
    ['IN', 'Agra District', 'hospitals'],
    ['IN', 'Agra District', 'doctors'],
    ['US', 'Harris County', 'hospitals'],
    ['GB', 'Greater London', 'dentists']
  ];
  for (const [cc, loc, q] of masterSample) {
    const t0 = Date.now();
    const territory = await resolveMasterTerritoryAsync(loc, cc, { instantStateFast: true });
    const z = (territory?.zones || [])[0] || { name: loc, lat: territory?.center?.lat, lng: territory?.center?.lng, radiusKm: 5 };
    const zBase = z.searchLocation || territory?.locationName || loc;
    const bulkQ = buildZoneQuery(q, z.name, zBase);
    const dirQ = buildDirectZoneQuery(q, z.name, zBase);
    if (bulkQ.includes(`${z.name}, ${z.name}`) || dirQ.includes(`${z.name}, ${z.name}`)) {
      failures += 1;
      console.log(`FAIL MASTER QUERY DUP: "${bulkQ}" / "${dirQ}"`);
    }
    const qs = (tax.getSubvectorsForQuery(q, cc) || [q]).slice(0, 2);
    const bulk = await runGmapBulkZoneBatch({ queries: qs, zone: z, baseCity: zBase, countryCode: cc, radius: 8000, depth: 3, concurrency: 4, timeoutMs: 25000 }).catch(() => []);
    const spec = classifyQuery(q, cc);
    const pure = bulk.filter((l) => passesUniversalPurityGate(l, spec)).length;
    const ok = Boolean(territory?.ok && bulk.length > 0 && pure > 0);
    if (!ok) failures += 1;
    console.log(`${ok ? 'OK  ' : 'FAIL'} MASTER ${cc} "${loc}" z="${z.name}" q="${q}" zones=${territory?.zones?.length || 0} bulk=${bulk.length} pure=${pure} ${Date.now() - t0}ms`);
  }
})().then(() => {
  console.log(failures ? `\nRESULT: ${failures} gap(s)` : '\nRESULT: all green');
  process.exit(failures ? 1 : 0);
});
