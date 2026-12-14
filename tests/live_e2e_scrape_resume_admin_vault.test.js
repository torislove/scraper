'use strict';

/**
 * tests/live_e2e_scrape_resume_admin_vault.test.js
 * REAL LIVE E2E verification:
 * 1. Boots real Express server + Python TLS sidecar on isolated temp storage.
 * 2. Paid user runs a REAL LIVE scrape (Hospitals in Agra, IN) -> real zones & real leads saved.
 * 3. Stops mid-sweep -> calls POST /api/folders/:id/resume -> verifies instant response,
 *    0 extra credits consumed, and 100% of prior leads preserved.
 * 4. User deletes their folder -> verifies Admin Panel (/api/admin/vault/leads,
 *    /api/admin/data/leads, /api/admin/vault/tree, /api/admin/folders/all) STILL holds
 *    100% of the user's scraped leads with zero misses and zero white-label leaks.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-live-e2e-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.ENFORCE_LOCAL_QUOTA = '1';
process.env.JWT_SECRET = 'live-e2e-jwt-secret-32bytes-secure';
process.env.ADMIN_EMAIL = 'admin@live-e2e.local';
process.env.ADMIN_PASSWORD = 'AdminPassword#2026!';
process.env.MASTER_KEY = 'live-e2e-master-key-32bytes';

const app = require('../server/server');
const auth = require('../server/src/auth');
const searchUsage = require('../server/src/services/searchUsage');
const orchestrator = require('../server/src/orchestrator');

async function reqJson(baseUrl, method, urlPath, { token = '', headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    // Boot/verify Python TLS sidecar if available
    await app.ensureSidecarRunning?.().catch(() => {});

    // 1. Register real customer + activate pack_5_scrapes (5 paid credits)
    const reg = await reqJson(baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Live Buyer', email: 'buyer@live-e2e.test', password: 'BuyerPassword#2026!' }
    });
    assert.strictEqual(reg.status, 200, `Register failed: ${JSON.stringify(reg.data)}`);
    const userToken = reg.data.token;
    const userId = reg.data.user.id;

    // Exhaust the 1 free Client allowance, then confirm subsequent unpaid scrape is blocked (402/403)
    const freeRes = searchUsage.reserve(auth.getUserById(userId), { edition: 'client', idempotencyKey: 'live_free_1' });
    searchUsage.complete(userId, freeRes.idempotencyKey, { sessionId: 'sess_free_consumed' });
    const unpaidBlock = await reqJson(baseUrl, 'POST', '/api/scrape/start', {
      token: userToken,
      headers: { 'Idempotency-Key': 'live_unpaid_1' },
      body: { query: 'Hospitals', location: 'Agra', country: 'IN' }
    });
    assert(unpaidBlock.status === 402 || unpaidBlock.status === 403, `Unpaid user must be blocked after 1 free scrape, got ${unpaidBlock.status}`);

    // Activate pack_5_scrapes (5 credits)
    searchUsage.activatePaidPlan(userId, 'pack_5_scrapes');
    auth.updateUser(userId, { plan: 'pack_5_scrapes', planSelected: true, scrapesRemaining: 5 });

    // Login as Admin
    const adminLogin = await reqJson(baseUrl, 'POST', '/api/auth/login', {
      body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }
    });
    assert.strictEqual(adminLogin.status, 200, `Admin login failed: ${JSON.stringify(adminLogin.data)}`);
    const adminToken = adminLogin.data.token;

    // 2. Start REAL LIVE SCRAPE (Hospitals in Agra, IN)
    const startRes = await reqJson(baseUrl, 'POST', '/api/scrape/start', {
      token: userToken,
      headers: { 'Idempotency-Key': 'live_agra_hosp_1' },
      body: { query: 'Hospitals', location: 'Agra', country: 'IN', zoneMode: 'all' }
    });
    assert.strictEqual(startRes.status, 200, `Live scrape start failed: ${JSON.stringify(startRes.data)}`);
    const sessionId = startRes.data.sessionId;
    const folderId = startRes.data.folderId;
    assert(sessionId && folderId, 'Must return sessionId and folderId');
    assert(Number(startRes.data.totalZones) >= 25, `Expected >=25 Agra zones, got ${startRes.data.totalZones}`);
    console.log(`[LIVE] Started Agra Hospitals sweep: folder=${folderId}, zones=${startRes.data.totalZones}`);

    // Wait up to 22s for real live leads to stream in
    let liveLeads = 0;
    for (let i = 0; i < 22; i += 1) {
      await new Promise((r) => setTimeout(r, 1000));
      const det = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folderId)}/leads`, { token: userToken });
      liveLeads = Array.isArray(det.data?.leads) ? det.data.leads.length : 0;
      if (liveLeads >= 5) break;
    }
    console.log(`[LIVE] Harvested ${liveLeads} real live Agra Hospital leads before mid-sweep stop`);
    assert(liveLeads > 0, 'Expected >0 real live leads harvested from Agra Hospitals');

    // 3. Stop mid-sweep
    const stopRes = await reqJson(baseUrl, 'POST', '/api/scrape/stop', {
      token: userToken,
      body: { sessionId }
    });
    assert.strictEqual(stopRes.status, 200, `Stop failed: ${JSON.stringify(stopRes.data)}`);
    await new Promise((r) => setTimeout(r, 400));

    // Record exact lead count right before resume
    const beforeDet = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folderId)}/leads`, { token: userToken });
    const countBeforeResume = Array.isArray(beforeDet.data?.leads) ? beforeDet.data.leads.length : 0;
    const userBeforeResume = auth.getUserById(userId);
    const creditsBeforeResume = Number(userBeforeResume?.scrapesRemaining ?? 4);

    // 4. INSTANT RESUME from folder (must skip re-geocoding, preserve 100% leads, cost 0 credits)
    const tResume = Date.now();
    const resumeRes = await reqJson(baseUrl, 'POST', `/api/folders/${encodeURIComponent(folderId)}/resume`, {
      token: userToken
    });
    const resumeMs = Date.now() - tResume;
    assert.strictEqual(resumeRes.status, 200, `Resume failed: ${JSON.stringify(resumeRes.data)}`);
    assert(resumeMs < 1500, `Resume should be instant (skipping external geocode), took ${resumeMs}ms`);
    assert(resumeRes.data.existingLeadsCount >= countBeforeResume, `Resume must preserve 100% leads (${resumeRes.data.existingLeadsCount} < ${countBeforeResume})`);
    const creditsAfterResume = Number(auth.getUserById(userId)?.scrapesRemaining ?? 4);
    assert.strictEqual(creditsAfterResume, creditsBeforeResume, `Resume must cost 0 extra credits (${creditsBeforeResume} -> ${creditsAfterResume})`);
    console.log(`[LIVE] Instant Resume OK in ${resumeMs}ms | preserved=${resumeRes.data.existingLeadsCount} leads | credits=${creditsAfterResume} (0 spent)`);

    // Wait 3s for resumed sweep to stream, then stop cleanly
    await new Promise((r) => setTimeout(r, 3000));
    await reqJson(baseUrl, 'POST', '/api/scrape/stop', {
      token: userToken,
      body: { sessionId: resumeRes.data.sessionId }
    });
    await new Promise((r) => setTimeout(r, 400));

    // Check final user lead count & verify zero HTML entity or source leaks
    const finalUserDet = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folderId)}/leads`, { token: userToken });
    const finalUserLeads = Array.isArray(finalUserDet.data?.leads) ? finalUserDet.data.leads : [];
    assert(finalUserLeads.length >= countBeforeResume, 'Final folder leads must never drop below pre-resume count');
    for (const l of finalUserLeads.slice(0, 50)) {
      assert(!String(l.name || '').includes('&amp;'), `HTML entity leak in lead name: ${l.name}`);
      assert(!String(l.mapsLink || '').includes('%26amp%3B'), `Encoded &amp; leak in mapsLink: ${l.mapsLink}`);
      assert(!/practo|justdial|lybrate|qlever/i.test(String(l.source || '')), `Source leak in lead: ${l.source}`);
    }

    // 5. User deletes their folder -> verify Admin Panel STILL retains 100% of user's leads!
    const delRes = await reqJson(baseUrl, 'DELETE', `/api/folders/${encodeURIComponent(folderId)}`, { token: userToken });
    assert.strictEqual(delRes.status, 200);

    const [adminVaultLeads, adminDataLeads, adminVaultTree, adminFoldersAll] = await Promise.all([
      reqJson(baseUrl, 'GET', '/api/admin/vault/leads?limit=500', { token: adminToken }),
      reqJson(baseUrl, 'GET', '/api/admin/data/leads?limit=200', { token: adminToken }),
      reqJson(baseUrl, 'GET', '/api/admin/vault/tree', { token: adminToken }),
      reqJson(baseUrl, 'GET', '/api/admin/folders/all', { token: adminToken })
    ]);

    assert.strictEqual(adminVaultLeads.status, 200, `admin/vault/leads failed: ${adminVaultLeads.status}`);
    assert.strictEqual(adminDataLeads.status, 200, `admin/data/leads failed: ${adminDataLeads.status}`);
    assert.strictEqual(adminVaultTree.status, 200, `admin/vault/tree failed: ${adminVaultTree.status}`);
    assert.strictEqual(adminFoldersAll.status, 200, `admin/folders/all failed: ${adminFoldersAll.status}`);

    const vaultTotal = Number(adminVaultLeads.data?.total || 0);
    const dataTotal = Number(adminDataLeads.data?.total || 0);
    const treeTotalLeads = Number(adminVaultTree.data?.totalLeads || 0);
    const adminFolderHit = (adminFoldersAll.data?.folders || []).find((f) => f.id === folderId);

    assert(vaultTotal >= finalUserLeads.length, `Admin vault/leads missed leads (${vaultTotal} < ${finalUserLeads.length})`);
    assert(dataTotal >= finalUserLeads.length, `Admin data/leads missed leads (${dataTotal} < ${finalUserLeads.length})`);
    assert(treeTotalLeads >= finalUserLeads.length, `Admin vault/tree missed leads (${treeTotalLeads} < ${finalUserLeads.length})`);
    assert(adminFolderHit && adminFolderHit.ownerUserId === userId, 'Admin folders/all must retain deleted user folder with ownerUserId');

    console.log(`[LIVE] Admin Vault 100% Capture Verified: userLeads=${finalUserLeads.length}, adminVault=${vaultTotal}, adminTree=${treeTotalLeads}, owner=${adminFolderHit.ownerUserId}, userArchived=${adminFolderHit.userArchived}`);
    console.log('PASS: tests/live_e2e_scrape_resume_admin_vault.test.js');
  } catch (err) {
    console.error('FAIL:', err);
    process.exitCode = 1;
  } finally {
    try {
      for (const sid of Array.from(orchestrator.activeSessions.keys())) {
        orchestrator.stopSweep(sid, { isAdmin: true });
      }
    } catch (_) {}
    server.close();
    setTimeout(() => {
      try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
      process.exit(process.exitCode || 0);
    }, 500);
  }
})();
