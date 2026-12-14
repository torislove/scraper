'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-bug-hunter-'));
process.env.STORAGE_ROOT = TMP_ROOT;
process.env.ENFORCE_LOCAL_QUOTA = '1';
process.env.MEMORY_LIMIT_MB = '512';
process.env.GEO_LOCAL_ONLY = '1';

const express = require('../server/node_modules/express');
const auth = require('../server/src/auth');
const store = require('../server/src/store');
const folderStore = require('../server/src/folderStore');
const sse = require('../server/src/sse');
const orchestrator = require('../server/src/orchestrator');
const searchUsage = require('../server/src/services/searchUsage');
const { registerUserRamRoutes } = require('../server/src/routes/userRamRoutes');
const { resolveDynamicCity } = require('../server/src/geo/dynamicZones');

async function main() {
  let srv;
  try {
    // 1. User-RAM ingest rejects spoofed x-user-id / unauthenticated requests
    const app = express();
    app.use(express.json());
    registerUserRamRoutes(app);
    srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;

    const spoofResp = await fetch(`${baseUrl}/api/scrape/client-ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'victim_user' },
      body: JSON.stringify({ query: 'plumbers', city: 'Delhi', leads: [{ name: 'Spoofed Biz' }] })
    });
    assert.strictEqual(spoofResp.status, 401, 'Spoofed x-user-id without authenticated req.user must fail with 401');

    const unauthIngest = await fetch(`${baseUrl}/api/scrape/client-ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'plumbers', city: 'Delhi', leads: [{ name: 'Test Plumber' }] })
    });
    assert.strictEqual(unauthIngest.status, 401, 'Unauthenticated client-ingest must fail with 401');

    // 2. SSE loopback must NOT escalate a non-admin user to isAdmin when strict quota is active
    orchestrator.activeSessions.set('sess_user_b', {
      id: 'sess_user_b', status: 'running', ownerUserId: 'usr_B', query: 'plumbers', location: 'Delhi'
    });
    sse.registerActiveSessionResolver((id) => orchestrator.activeSessions.get(id) || null);
    const chunks = [];
    sse.addClient({
      user: { id: 'usr_A', role: 'user' },
      query: { sessionId: 'sess_user_b' },
      headers: { origin: 'http://localhost:5173' },
      socket: { remoteAddress: '127.0.0.1' },
      on() {}
    }, {
      writeHead() {},
      write(c) { chunks.push(String(c)); },
      end() {},
      on() {}
    });
    assert.ok(chunks.join('').includes('event: session_expired'), 'Non-admin on loopback must NEVER view another user session via SSE');

    // 3. Strictly 1 active scrape per account + 0-cost resume of stopped scrape
    orchestrator.activeSessions.set('sess_active_A', {
      id: 'sess_active_A', status: 'running', ownerUserId: 'usr_one_at_a_time', query: 'salons', location: 'Mumbai', folderId: 'fld_A'
    });
    const active = orchestrator.findActiveSessionForUser('usr_one_at_a_time');
    assert.strictEqual(active?.id, 'sess_active_A');

    // Stop active session -> unlocks account and allows 0-cost resume
    orchestrator.activeSessions.delete('sess_active_A');
    assert.strictEqual(orchestrator.findActiveSessionForUser('usr_one_at_a_time'), null);

    const reg = auth.register({ name: 'OneScrape', email: `one_${Date.now()}@test.local`, password: 'Password123!' });
    searchUsage.activatePaidPlan(reg.user.id, 'pack_5_scrapes');
    auth.updateUser(reg.user.id, { plan: 'pack_5_scrapes', planSelected: true, scrapesRemaining: 5 });
    const paidUser = auth.getUserById(reg.user.id) || reg.user;
    const k1 = `one_${Date.now()}`;
    const r1 = searchUsage.reserve(paidUser, { edition: 'client', idempotencyKey: k1 });
    assert.strictEqual(r1.remaining, 4);
    searchUsage.complete(reg.user.id, k1, { sessionId: 'sess_stopped_1' });
    const folder = folderStore.startFolder({ sessionId: 'sess_stopped_1', query: 'salons', city: 'Mumbai', country: 'IN', totalZones: 10, completedZones: 4, ownerUserId: reg.user.id });
    folderStore.updateFolderProgress('sess_stopped_1', { status: 'stopped', stopReason: 'user_stopped', completedZones: 4, totalZones: 10 });
    const resResume = searchUsage.reserveResume(paidUser, {
      edition: 'client',
      idempotencyKey: `resume_${Date.now()}`,
      sourceSessionId: 'sess_stopped_1',
      sourceFolder: folderStore.getFolderDetail(folder.id).folder,
      isSessionLive: false
    });
    assert.strictEqual(resResume.resume, true);
    const usageRow = searchUsage.getUsage(reg.user.id, paidUser);
    const remainingAfterResume = usageRow ? usageRow.client_remaining : Number(auth.getUserById(reg.user.id)?.scrapesRemaining);
    assert.strictEqual(remainingAfterResume, 4, 'Resuming the present stopped sweep must consume 0 extra scrapes');

    // 4. 512MB hot+cold lead retention keeps 100% of live session leads intact.
    // RAM-safe design: with MEMORY_LIMIT_MB=512 the hot cap is 200 and overflow
    // from a giant live sweep spills to SQLite automatically during ingestion,
    // so the explicit eviction pass is a cap-respecting no-op once hot is full.
    const sid512 = 'sess_512_retention';
    store.markSessionActive(sid512, true);
    for (let i = 0; i < 460; i++) {
      store.saveVendor({ name: `Bright Frame ${i} Studio`, city: 'Chennai', country: 'IN', category: 'cafes', phone: `+9198${String(31000000 + i * 17)}`, ownerUserId: reg.user.id }, sid512);
    }
    const beforeEvict = store.getVendorsBySession(sid512).length;
    assert.ok(beforeEvict >= 400, `Expected >= 400 saved live leads, got ${beforeEvict}`);
    const stats512 = store.getStoreStats();
    assert.ok(stats512.hotLeads <= stats512.maxHotLeads, `Expected hot set within 512MB RAM cap (${stats512.maxHotLeads}), got ${stats512.hotLeads}`);
    assert.ok(stats512.coldLeads >= 100, `Expected overflow spilled to coldStore SQLite, got ${stats512.coldLeads}`);
    const evictedCount = store.evictOverflowLeads(250);
    assert.ok(store.getStoreStats().hotLeads <= stats512.maxHotLeads, `Explicit eviction pass must respect the RAM cap (evicted ${evictedCount})`);
    const retained = store.getVendorsBySession(sid512);
    assert.strictEqual(retained.length, beforeEvict, `Expected all ${beforeEvict} live leads retained across hot+cold SQLite, got ${retained.length}`);

    // 5. All 11 countries Client resolution works without sparse-metro collapse
    for (const [city, cc] of [
      ['Bengaluru', 'IN'], ['New York', 'US'], ['Birmingham', 'GB'], ['Sydney', 'AU'],
      ['Toronto', 'CA'], ['Berlin', 'DE'], ['Paris', 'FR'], ['Dubai', 'AE'],
      ['Singapore', 'SG'], ['Auckland', 'NZ'], ['Dublin', 'IE']
    ]) {
      const z = await resolveDynamicCity(city, cc, { zoneMode: 'all' });
      assert.ok((z.zones?.length || 0) >= 20, `${city} (${cc}) must have >= 20 zones, got ${z.zones?.length}`);
    }

    console.log('[PASS] tests/bug_hunter_security_and_concurrency.test.js');
  } finally {
    if (srv) await new Promise((r) => srv.close(r));
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
