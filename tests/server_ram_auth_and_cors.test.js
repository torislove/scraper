'use strict';

/**
 * tests/server_ram_auth_and_cors.test.js
 * Boots the REAL server/server.js (with real requireAuth middleware) and REAL
 * local-engine/index.js on ephemeral ports to verify:
 * 1. Loopback localhost dev POST /api/scrape/job-init returns 201 + zones (never 401)
 * 2. selectedZones filtering and Master scope='auto' resolution work via job-init
 * 3. local-engine CORS sets Allow-Origin + Allow-Credentials: true for :5173/:5174
 * 4. client-ingest and GET /api/folders/:id/resume-plan work through real server auth
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-real-dispatch-'));
process.env.STORAGE_ROOT = TMP_ROOT;
process.env.NODE_ENV = 'development';
process.env.JWT_SECRET = 'test-real-server-dispatch-secret-32b';
delete process.env.ENFORCE_LOCAL_QUOTA;
delete process.env.ENFORCE_LOCAL_AUTH;

const app = require('../server/server');
const { createLocalEngineApp } = require('../local-engine');

async function reqJson(baseUrl, method, urlPath, body, headers = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

(async () => {
  const srv = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const { app: leApp } = createLocalEngineApp();
  const leSrv = await new Promise((resolve) => { const s = leApp.listen(0, '127.0.0.1', () => resolve(s)); });
  const srvUrl = `http://127.0.0.1:${srv.address().port}`;
  const leUrl = `http://127.0.0.1:${leSrv.address().port}`;

  try {
    // 1. Real server requireAuth + loopback bypass -> job-init returns 201 + Agra zones (never 401)
    const initAll = await reqJson(srvUrl, 'POST', '/api/scrape/job-init', {
      query: 'Hospitals',
      location: 'Agra',
      country: 'IN',
      scope: 'city',
      zoneMode: 'all'
    });
    assert.strictEqual(initAll.status, 201, `Expected 201 on loopback job-init, got ${initAll.status}: ${JSON.stringify(initAll.data)}`);
    assert(initAll.data.jobToken, 'job-init must issue signed jobToken');
    assert(initAll.data.totalZones >= 10, `Expected >= 10 Agra zones, got ${initAll.data.totalZones}`);

    // 2. selectedZones narrowing inside prepareCategoryZoneDispatch
    const pickNames = initAll.data.zones.slice(0, 2).map((z) => z.name);
    const initSel = await reqJson(srvUrl, 'POST', '/api/scrape/job-init', {
      query: 'Hospitals',
      location: 'Agra',
      country: 'IN',
      scope: 'city',
      selectedZones: pickNames
    });
    assert.strictEqual(initSel.status, 201);
    assert.strictEqual(initSel.data.totalZones, 2, `Expected 2 filtered selectedZones, got ${initSel.data.totalZones}`);

    // 3. Master auto scope resolves Agra District
    const initMaster = await reqJson(srvUrl, 'POST', '/api/scrape/job-init', {
      query: 'Hospitals',
      location: 'Agra District',
      country: 'IN',
      scope: 'auto',
      isMaster: true
    });
    assert.strictEqual(initMaster.status, 201);
    assert.strictEqual(initMaster.data.isMaster, true);
    assert(initMaster.data.totalZones >= 5, `Expected Master district zones >= 5, got ${initMaster.data.totalZones}`);

    // 4. Local Engine CORS headers for Vite localhost dev (:5173) + reject unknown origin
    const corsHealth = await fetch(`${leUrl}/health`, { headers: { Origin: 'http://localhost:5173' } });
    assert.strictEqual(corsHealth.status, 200);
    assert.strictEqual(corsHealth.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.strictEqual(corsHealth.headers.get('access-control-allow-credentials'), 'true');
    const badCors = await fetch(`${leUrl}/health`, { headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(badCors.status, 403);

    // 5. Real server client-ingest + 0-credit resume-plan through requireAuth
    const ingest = await reqJson(srvUrl, 'POST', '/api/scrape/client-ingest', {
      jobToken: initAll.data.jobToken,
      sessionId: initAll.data.sessionId,
      folderId: initAll.data.folderId,
      query: 'Hospitals',
      city: 'Agra',
      country: 'IN',
      completedZoneIndices: [0],
      leads: [{ name: 'Agra Care Hospital', city: 'Agra', country: 'IN', phone: '+91 9811112233' }]
    });
    assert.strictEqual(ingest.status, 200);
    assert.strictEqual(ingest.data.ingested, 1);

    const resumePlan = await reqJson(srvUrl, 'GET', `/api/folders/${encodeURIComponent(initAll.data.folderId)}/resume-plan`);
    assert.strictEqual(resumePlan.status, 200);
    assert.strictEqual(resumePlan.data.freeResume, true);
    assert(resumePlan.data.existingLeadsCount >= 1);
    assert(Array.isArray(resumePlan.data.existingLeads) && resumePlan.data.existingLeads.length >= 1);

    console.log('PASS: tests/server_ram_auth_and_cors.test.js');
  } finally {
    await new Promise((r) => srv.close(r));
    await new Promise((r) => leSrv.close(r));
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  }
})();
