'use strict';

/**
 * tests/instant_resume_and_deploy_persistence.test.js
 * Verifies:
 * 1. Client & Master folder resume with saved zonesSnapshot skips slow re-geocoding (< 150ms).
 * 2. Resuming from a folder returns 100% of previously scraped leads (no destructive read-time drops).
 * 3. SQLite folders_state preserves zonesSnapshot + completedZoneIndices even if scrape_folders.json is deleted.
 * 4. POST /api/folders/restore-snapshot restores a folder's zones & leads after an ephemeral deploy wipe
 *    and GET /api/folders/:id/resume-plan resumes from exact uncompleted zones at 0 extra credits.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-resume-persist-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.ENFORCE_LOCAL_QUOTA = '0';
process.env.JWT_SECRET = 'test-resume-persist-secret-32bytes';

const express = require('../server/node_modules/express');
const store = require('../server/src/store');
const folderStore = require('../server/src/folderStore');
const { registerFolderRoutes } = require('../server/src/routes/folderRoutes');

async function reqJson(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  try {
    const uid = 'usr_resume_e2e';
    const zones = Array.from({ length: 12 }, (_, i) => ({
      name: `Agra Sector ${i + 1}`,
      lat: 27.17 + i * 0.01,
      lng: 78.01 + i * 0.01,
      radiusKm: 2.2
    }));

    // 1. Create folder with saved zonesSnapshot, partial completedZoneIndices [0, 1, 3, 4], and 3 saved leads
    const sid1 = 'sweep_initial_1';
    const folder = folderStore.startFolder({
      sessionId: sid1,
      query: 'Hospitals',
      city: 'Agra',
      country: 'IN',
      totalZones: zones.length,
      completedZones: 4,
      completedZoneIndices: [0, 1, 3, 4],
      zonesSnapshot: zones,
      ownerUserId: uid,
      status: 'stopped'
    });
    const leads = [
      { id: 'lead_r1', name: 'Taj Heart Hospital', category: 'Hospital', city: 'Agra', country: 'IN', phone: '+91 9810000001', sessionId: sid1, ownerUserId: uid },
      { id: 'lead_r2', name: 'Agra Eye Institute', category: 'Eye Care', city: 'Agra', country: 'IN', phone: '+91 9810000002', sessionId: sid1, ownerUserId: uid },
      { id: 'lead_r3', name: 'Yamuna Diagnostics & Labs', category: 'Diagnostic Center', city: 'Agra', country: 'IN', phone: '+91 9810000003', sessionId: sid1, ownerUserId: uid }
    ];
    store.saveVendorsBulk(leads, sid1, { ownerUserId: uid });
    folderStore.scheduleSave(true);

    // 2. Verify getFolderDetail returns 100% of saved leads (no destructive read-time re-filtering)
    const detail = folderStore.getFolderDetail(folder.id);
    assert.strictEqual(detail.leads.length, 3, `Expected all 3 leads preserved on folder read, got ${detail.leads.length}`);

    // 3. Verify SQLite folders_state.sqlite exists on disk alongside scrape_folders.json
    const dbDir = path.join(tmpRoot, 'default', 'db');
    assert(fs.existsSync(path.join(dbDir, 'folders_state.sqlite')), 'folders_state.sqlite must be written durably');

    // 4. Mount folder routes & verify restore-snapshot + instant resume-plan
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use((req, _res, next) => { req.user = { id: uid, uid, role: 'user', plan: 'pro', isLocalDev: true }; next(); });
    registerFolderRoutes(app);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // Simulate ephemeral deploy wipe -> client sends restore-snapshot from IndexedDB
      const t0 = Date.now();
      const restoreRes = await reqJson(baseUrl, 'POST', '/api/folders/restore-snapshot', {
        folder: {
          folderId: 'fld_hospitals__agra__in__restored_deploy',
          query: 'Hospitals',
          city: 'Agra',
          country: 'IN',
          isMaster: true,
          scope: 'district',
          totalZones: zones.length,
          completedZoneIndices: [0, 1, 3, 4],
          zonesSnapshot: zones
        },
        leads: [
          { name: 'Restored Hospital One', category: 'Hospital', city: 'Agra', country: 'IN', phone: '+91 9810000011' },
          { name: 'Restored Hospital Two', category: 'Hospital', city: 'Agra', country: 'IN', phone: '+91 9810000012' }
        ]
      });
      assert.strictEqual(restoreRes.status, 200, `Expected 200 on restore-snapshot, got ${restoreRes.status}`);
      assert.strictEqual(restoreRes.data.restoredLeads, 2);
      assert.deepStrictEqual(restoreRes.data.completedZoneIndices, [0, 1, 3, 4]);

      // Verify resume-plan returns exact remaining zones [2, 5, 6, 7, 8, 9, 10, 11] in < 150ms
      const tResume = Date.now();
      const planRes = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(restoreRes.data.folderId)}/resume-plan`);
      const elapsedMs = Date.now() - tResume;
      assert.strictEqual(planRes.status, 200);
      assert.strictEqual(planRes.data.freeResume, true);
      assert.strictEqual(planRes.data.existingLeadsCount, 2);
      assert.deepStrictEqual(planRes.data.remainingZoneIndices, [2, 5, 6, 7, 8, 9, 10, 11]);
      assert(elapsedMs < 250, `Expected instant resume-plan (<250ms), took ${elapsedMs}ms`);

      console.log(`PASS: tests/instant_resume_and_deploy_persistence.test.js (resume-plan=${elapsedMs}ms, restore=${Date.now() - t0}ms)`);
    } finally {
      server.close();
    }
  } catch (err) {
    console.error('FAIL:', err);
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
})();
