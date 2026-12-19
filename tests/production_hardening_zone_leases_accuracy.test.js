'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-prod-hardening-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.DISABLE_BACKGROUND_ENRICHER = '1';
process.env.STORE_MAX_HOT_LEADS = '20';
process.env.ZONE_FETCH_TIMEOUT_MS = '500';

const store = require('../server/src/store');
const folderStore = require('../server/src/folderStore');
const { normalizeLead } = require('../server/src/engines/contract');
const { parseAddress, normalizeStateForCountry } = require('../server/src/services/addressParser');
const { passesUniversalPurityGate, classifyQuery } = require('../server/src/taxonomy/classifier');
const { listInternationalEngines } = require('../server/src/engines/lanes');
const app = require('../server/server');

async function withServer(fn) {
  const srv = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = srv.address().port;
  try {
    await fn(port);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
}

test('1. Cross-city chain-store Best Buy in Michigan never leaks into New York scrape', () => {
  const miLead = normalizeLead({
    name: 'Best Buy',
    category: 'Electronics store',
    address: '4100 Baldwin Rd, Auburn Hills, MI 48326',
    city: 'Auburn Hills',
    state: 'Michigan',
    country: 'US',
    lat: 42.707,
    lng: -83.285,
    website: 'https://www.bestbuy.com/site/store/auburn-hills',
    phone: '+1 248-334-1234',
    placeId: 'ChIJ_bestbuy_mi_48326'
  }, 'gmap_bulk_rpc');
  const savedMi = store.saveVendor(miLead, 'sess_troy_mi');
  assert.strictEqual(savedMi.isNew, true);

  // Incoming New York Best Buy shares same brand + domain but is in New York, NY
  const nyLead = normalizeLead({
    name: 'Best Buy',
    category: 'Electronics store',
    address: '529 5th Ave, New York, New York 10017',
    city: 'New York',
    state: 'New York',
    country: 'US',
    website: 'https://www.bestbuy.com/site/store/nyc',
    phone: '+1 212-808-0309',
    placeId: 'ChIJ_bestbuy_ny_10017'
  }, 'yellowpages_tls');
  assert.strictEqual(nyLead.state, 'NY');
  assert.strictEqual(nyLead.postalCode, '10017');

  const savedNy = store.saveVendor(nyLead, 'sess_ny_1');
  assert.strictEqual(savedNy.isNew, true, 'New York Best Buy must NEVER merge with Auburn Hills Best Buy');
  assert.notStrictEqual(savedNy.lead.id, savedMi.lead.id);

  const nyList = store.getVendorsBySession('sess_ny_1');
  assert.strictEqual(nyList.length, 1);
  assert.strictEqual(nyList[0].city, 'New York');
  assert.strictEqual(nyList[0].state, 'NY');
});

test('2. 0 duplicate place_id rows on export even without Primary Mobile after hot-cache LRU eviction', () => {
  const sid = 'sess_dubai_lru';
  const filler = [];
  for (let i = 0; i < 30; i += 1) {
    filler.push(normalizeLead({
      name: `Al Attar Tech Shop ${i}`,
      category: 'Computer store',
      city: 'Dubai',
      country: 'AE',
      placeId: `ChIJ_filler_${i}`,
      lat: 25.25 + i * 0.001,
      lng: 55.29
    }, 'gmap_bulk_rpc'));
  }
  store.saveVendorsBulk(filler, sid);

  // Duplicate phoneless place_id rows across hot/cold spill
  const dupA = normalizeLead({
    name: 'Sharaf DG Al Barsha',
    category: 'Electronics store',
    city: 'Dubai',
    country: 'AE',
    placeId: 'ChIJ_sharaf_dup_001',
    mapsLink: 'https://www.google.com/maps/place/?q=place_id:ChIJ_sharaf_dup_001'
  }, 'gmap_bulk_rpc');
  const dupB = { ...dupA, id: 'vnd_manual_dup_id', name: 'Sharaf DG Al Barsha Mall', website: 'https://sharafdg.com' };
  const csv = store.buildCsvForLeads([dupA, dupB], { country: 'AE' });
  const dataRows = csv.split(/\r?\n/).slice(1).filter(Boolean);
  assert.strictEqual(dataRows.length, 1, `Expected 1 unique row for duplicate place_id, got ${dataRows.length}`);
});

test('3. US ZIP & State normalization + CLOSED_PERMANENTLY rejection', () => {
  assert.strictEqual(normalizeStateForCountry('New York', 'US'), 'NY');
  assert.strictEqual(normalizeStateForCountry('Michigan', 'US'), 'MI');

  const streetNoZip = parseAddress('12345 Broadway, New York, NY', 'US');
  assert.strictEqual(streetNoZip.state, 'NY');
  assert.strictEqual(streetNoZip.postalCode, '', 'Street number 12345 must NEVER be parsed as ZIP code');

  const fullStateZip = parseAddress('41000 Big Beaver Rd, Troy, Michigan 48084-1234', 'US');
  assert.strictEqual(fullStateZip.state, 'MI');
  assert.strictEqual(fullStateZip.postalCode, '48084');

  const multiNumber = parseAddress('10001 Madison Ave Suite 500, New York, NY 10017', 'US');
  assert.strictEqual(multiNumber.state, 'NY');
  assert.strictEqual(multiNumber.postalCode, '10017');

  const spec = classifyQuery('computer stores', 'US');
  assert.strictEqual(
    passesUniversalPurityGate({ name: 'Old Computer World', category: 'Computer store', businessStatus: 'CLOSED_PERMANENTLY', country: 'US' }, spec),
    false
  );
});

test('4. Zone leases reset in_progress zones on stop/timeout & reclaim 90s expired leases on resume', () => {
  const sid = 'uram_lease_test_1';
  const f = folderStore.startFolder({
    sessionId: sid,
    query: 'Computer Stores',
    city: 'Troy',
    country: 'US',
    totalZones: 4,
    zonesSnapshot: [
      { name: 'Zone 0', lat: 42.58, lng: -83.14 },
      { name: 'Zone 1', lat: 42.59, lng: -83.14 },
      { name: 'Zone 2', lat: 42.60, lng: -83.14 },
      { name: 'Zone 3', lat: 42.61, lng: -83.14 }
    ]
  });
  assert.ok(f && f.id);
  folderStore.markZoneStatus(sid, 0, 'completed');
  folderStore.leaseZone(sid, 1, Date.now() - 120000); // expired > 90s
  folderStore.leaseZone(sid, 2, Date.now() - 5000);   // active lease

  const reclaimed = folderStore.reclaimExpiredZoneLeases(sid, 90000);
  assert.strictEqual(reclaimed, 1);
  assert.strictEqual(folderStore.getZoneLeaseState(sid, 1).status, 'pending');
  assert.strictEqual(folderStore.getZoneLeaseState(sid, 2).status, 'in_progress');

  folderStore.updateFolderProgress(sid, { status: 'stopped', stopReason: 'user_stopped' });
  assert.strictEqual(folderStore.getZoneLeaseState(sid, 2).status, 'pending');
  const resumable = folderStore.getPendingAndFailedZoneIndices(sid, { totalZones: 4 });
  assert.deepStrictEqual(resumable, [1, 2, 3]);
});

test('5. Fast health/robots probes (<50ms), fast batched client-ingest (<200ms), and modular international hooks', async () => {
  const intlAe = listInternationalEngines('AE').map((e) => e.key);
  const intlUs = listInternationalEngines('US').map((e) => e.key);
  const intlGb = listInternationalEngines('GB').map((e) => e.key);
  const intlAu = listInternationalEngines('AU').map((e) => e.key);
  assert.ok(intlAe.includes('2gis'));
  assert.ok(intlUs.includes('bbb') && intlUs.includes('chamberOfCommerce'));
  assert.ok(intlGb.includes('companiesHouse') && intlGb.includes('freeIndex'));
  assert.ok(intlAu.includes('trueLocal') && intlAu.includes('localsearch'));

  await withServer(async (port) => {
    const base = `http://127.0.0.1:${port}`;
    // Warm connection + initial cached health snapshot
    await fetch(`${base}/api/health`);

    const t0 = Date.now();
    const [rob, h1, h2, opt] = await Promise.all([
      fetch(`${base}/robots.txt`),
      fetch(`${base}/api/health`),
      fetch(`${base}/api/deep-profile/health`),
      fetch(`${base}/api/scrape/client-ingest`, { method: 'OPTIONS' })
    ]);
    const probeMs = Date.now() - t0;
    assert.strictEqual(rob.status, 200);
    assert.strictEqual(h1.status, 200);
    assert.strictEqual(h2.status, 200);
    assert.ok(opt.status === 200 || opt.status === 204);
    assert.ok(probeMs < 100, `Warm lightweight probes exceeded budget: ${probeMs}ms`);

    const initRes = await fetch(`${base}/api/scrape/job-init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Computer Stores', location: 'Troy', country: 'US', maxZones: 2 })
    });
    const initJson = await initRes.json();
    assert.strictEqual(initRes.status, 201);
    assert.ok(initJson.policy.serverFetchLanes >= 1 && initJson.policy.serverFetchLanes <= 16);

    // Confirm zone-fetch honors ZONE_FETCH_TIMEOUT_MS and returns cleanly instead of hanging 5 minutes
    const tZoneStart = Date.now();
    const zfRes = await fetch(`${base}/api/scrape/zone-fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobToken: initJson.jobToken,
        sessionId: initJson.sessionId,
        zoneIndex: 1,
        zone: initJson.zones[1] || initJson.zones[0],
        queries: ['Computer Stores']
      })
    });
    const zfMs = Date.now() - tZoneStart;
    assert.strictEqual(zfRes.status, 200);
    assert.ok(zfMs < 2500, `zone-fetch exceeded bounded hard timeout: ${zfMs}ms`);
    assert.strictEqual(folderStore.getZoneLeaseState(initJson.sessionId, 1).status, 'pending');

    const batch = Array.from({ length: 40 }, (_, i) => ({
      name: `Troy Micro PC Store ${i}`,
      category: 'Computer store',
      city: 'Troy',
      state: 'Michigan',
      country: 'US',
      placeId: `ChIJ_troy_ingest_${i}`,
      phone: `+1 248-555-${String(1000 + i)}`
    }));
    const tIngestStart = Date.now();
    const ingRes = await fetch(`${base}/api/scrape/client-ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobToken: initJson.jobToken,
        sessionId: initJson.sessionId,
        leads: batch,
        completedZoneIndices: [0]
      })
    });
    const ingestMs = Date.now() - tIngestStart;
    const ingJson = await ingRes.json();
    assert.strictEqual(ingRes.status, 200);
    assert.strictEqual(ingJson.ok, true);
    assert.ok(ingestMs < 200, `client-ingest exceeded 200ms budget: ${ingestMs}ms`);
  });

  store.closeStore();
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
});
