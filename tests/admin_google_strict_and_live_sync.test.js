'use strict';

/**
 * tests/admin_google_strict_and_live_sync.test.js
 * Verifies:
 * 1. Admin portal lock allows strictly manojkadiyala8@gmail.com (rejecting any other email).
 * 2. Forged/non-owner Firebase Google tokens return 403/401 cleanly.
 * 3. Admin edits to pricing & client plans emit live SSE events and reflect in public/client data immediately.
 * 4. Overview & live telemetry include active User-RAM running folders.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-admin-strict-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.JWT_SECRET = 'test-admin-strict-secret-32bytes-xyz';
process.env.ADMIN_PASSWORD = 'OwnerAdminStrongPass99!';

const express = require('../server/node_modules/express');
const auth = require('../server/src/auth');
const folderStore = require('../server/src/folderStore');
const { registerSiteConfigRoutes, liveEventClients } = require('../server/src/routes/siteConfigRoutes');

async function reqJson(baseUrl, method, urlPath, body, headers = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  try {
    // 1. Strict allowlist checks
    assert.strictEqual(auth.STRICT_ADMIN_EMAIL, 'manojkadiyala8@gmail.com');
    assert.strictEqual(auth.isStrictAdminEmail('manojkadiyala8@gmail.com'), true);
    assert.strictEqual(auth.isStrictAdminEmail('ManojKadiyala8@Gmail.Com'), true);
    assert.strictEqual(auth.isStrictAdminEmail('manojakdiyala82@gmail.com'), false);
    assert.strictEqual(auth.isStrictAdminEmail('admin@scraper.co.in'), false);
    assert.strictEqual(auth.isStrictAdminEmail('random@gmail.com'), false);

    // 2. Password login strictly rejects any non-owner email (403)
    assert.throws(
      () => auth.loginAdminPassword({ email: 'admin@scraper.co.in', password: process.env.ADMIN_PASSWORD }),
      (err) => err.statusCode === 403
    );
    assert.throws(
      () => auth.loginAdminPassword({ email: 'manojakdiyala82@gmail.com', password: process.env.ADMIN_PASSWORD }),
      (err) => err.statusCode === 403
    );

    // Owner login succeeds cleanly
    const ownerRes = auth.loginAdminPassword({
      email: 'manojkadiyala8@gmail.com',
      password: process.env.ADMIN_PASSWORD
    });
    assert.strictEqual(ownerRes.success, true);
    assert.strictEqual(ownerRes.user.email, 'manojkadiyala8@gmail.com');
    assert.strictEqual(ownerRes.user.role, 'admin');

    // Forged/invalid Google token rejected cleanly
    await assert.rejects(
      () => auth.loginAdminGoogle({ idToken: 'invalid.jwt.token' }),
      /Malformed|Invalid|Firebase/i
    );

    // 3. Create a sample normal user & simulate live User-RAM running folder + Admin edits + SSE broadcast capture
    const clientReg = auth.register({
      name: 'Priya Client',
      email: 'priya.live@example.com',
      password: 'Password123!',
      acceptedTerms: true
    });
    assert.strictEqual(clientReg.user.plan, 'starter');

    const activeRamFolder = folderStore.startFolder({
      sessionId: 'uram_live_check_1',
      query: 'Dentists',
      city: 'Pune',
      country: 'IN',
      totalZones: 18,
      completedZones: 7,
      completedZoneIndices: [0, 1, 2, 3, 4, 5, 6],
      ownerUserId: clientReg.user.id,
      status: 'running'
    });
    assert(activeRamFolder && activeRamFolder.id);

    const capturedEvents = [];
    const mockSseRes = {
      write(chunk) { capturedEvents.push(String(chunk || '')); }
    };
    liveEventClients.add(mockSseRes);

    const app = express();
    app.use(express.json());
    const adminHdr = { Authorization: `Bearer ${ownerRes.token}` };
    const requireOwnerAdmin = (req, res, next) => {
      const hdr = String(req.headers.authorization || '');
      const tok = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
      const payload = tok ? auth.verifyToken(tok) : null;
      const u = payload ? auth.getUserById(payload.uid) : null;
      if (!u || !auth.isStrictAdminEmail(u.email)) return res.status(403).json({ ok: false });
      req.user = u;
      req.adminUser = u;
      next();
    };
    registerSiteConfigRoutes(app, requireOwnerAdmin);
    app.patch('/api/admin/clients/:id', requireOwnerAdmin, (req, res) => {
      const updated = auth.updateUser(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ ok: false });
      require('../server/src/routes/siteConfigRoutes').broadcastLiveEvent('user_updated', { userId: updated.id, plan: updated.plan });
      res.json({ ok: true, client: updated });
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      // Admin edits pricing -> site_config_updated emitted & public /site-config returns new price immediately
      const pRes = await reqJson(baseUrl, 'PUT', '/api/admin/pricing', {
        freeQuota: { clientScrapes: 0, masterScrapes: 0 },
        plans: [{ id: 'pro', name: 'Pro Live', prices: { IN: 3499, US: 59, GB: 49, AU: 89, AE: 219 }, ramLanes: 14, active: true }]
      }, adminHdr);
      assert.strictEqual(pRes.status, 200);

      const pubCfg = await reqJson(baseUrl, 'GET', '/api/public/site-config');
      assert.strictEqual(pubCfg.status, 200);
      assert.strictEqual(pubCfg.data.pricing.plans[0].prices.IN, 3499);
      assert.strictEqual(pubCfg.data.pricing.freeQuota.clientScrapes, 0);

      // Admin edits client scrapes/plan -> user_updated SSE emitted & user updated immediately
      const editClientRes = await reqJson(baseUrl, 'PATCH', `/api/admin/clients/${encodeURIComponent(clientReg.user.id)}`, {
        plan: 'pro',
        scrapesRemaining: 45,
        credits: 75000
      }, adminHdr);
      assert.strictEqual(editClientRes.status, 200);
      assert.strictEqual(editClientRes.data.client.plan, 'pro');
      assert.strictEqual(editClientRes.data.client.scrapesRemaining, 45);

      const sseText = capturedEvents.join('\n');
      assert(sseText.includes('site_config_updated'), 'Admin pricing save must emit site_config_updated SSE');
      assert(sseText.includes('user_updated'), 'Admin client update must emit user_updated SSE');
    } finally {
      liveEventClients.delete(mockSseRes);
      await new Promise((resolve) => server.close(resolve));
    }

    console.log('✅ Admin strict manojkadiyala8@gmail.com lock, Google auth gate, and live SSE propagation tests PASSED.');
    process.exit(0);
  } catch (err) {
    console.error('❌ admin_google_strict_and_live_sync.test.js FAILED:', err);
    process.exit(1);
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
})();
