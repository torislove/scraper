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
process.env.DISABLE_BACKGROUND_ENRICHER = '1';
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

    // 6. Stop /api/scrape/jobs/stop-all on uram_* User-RAM session returns 200 and blocks late zone-fetch (409 session_stopped)
    const stopRes = await reqJson(srvUrl, 'POST', '/api/scrape/jobs/stop-all', { sessionId: initAll.data.sessionId });
    assert.strictEqual(stopRes.status, 200, `Expected 200 on stop-all for uram_* session, got ${stopRes.status}`);
    assert.strictEqual(stopRes.data.status, 'stopped');

    const blockedZoneFetch = await reqJson(srvUrl, 'POST', '/api/scrape/zone-fetch', {
      jobToken: initAll.data.jobToken,
      sessionId: initAll.data.sessionId,
      zoneIndex: 1,
      zone: { name: 'Tajganj', lat: 27.16, lng: 78.04, radiusKm: 1.5 },
      queries: ['Hospitals'],
      city: 'Agra',
      country: 'IN'
    });
    assert.strictEqual(blockedZoneFetch.status, 409, `Expected 409 for stopped session zone-fetch, got ${blockedZoneFetch.status}`);
    assert.strictEqual(blockedZoneFetch.data.error, 'session_stopped');

    const leStopRes = await fetch(`${leUrl}/api/local-engine/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ sessionId: initAll.data.sessionId })
    });
    assert.strictEqual(leStopRes.status, 200);
    const blockedLeFetch = await fetch(`${leUrl}/api/local-engine/zone-fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ sessionId: initAll.data.sessionId, zoneIndex: 1, zone: { name: 'Tajganj', lat: 27.16, lng: 78.04, radiusKm: 1.5 }, queries: ['Hospitals'], city: 'Agra', country: 'IN' })
    });
    assert.strictEqual(blockedLeFetch.status, 409, `Expected 409 from local-engine on stopped session, got ${blockedLeFetch.status}`);

    // Resume-plan clears stopped gate & preserves completedZoneIndices + existing leads at 0 credits
    const resumeAfterStop = await reqJson(srvUrl, 'GET', `/api/folders/${encodeURIComponent(initAll.data.folderId)}/resume-plan`);
    assert.strictEqual(resumeAfterStop.status, 200);
    assert.deepStrictEqual(resumeAfterStop.data.completedZoneIndices, [0]);
    const resumedFetch = await fetch(`${srvUrl}/api/scrape/zone-fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobToken: resumeAfterStop.data.jobToken,
        sessionId: resumeAfterStop.data.sessionId,
        zoneIndex: 1,
        zone: { name: 'Tajganj', lat: 27.16, lng: 78.04, radiusKm: 1.5 },
        queries: ['Hospitals'],
        city: 'Agra',
        country: 'IN'
      }),
      signal: AbortSignal.timeout(4000)
    }).catch(() => null);
    if (resumedFetch) {
      assert.notStrictEqual(resumedFetch.status, 409, 'Resumed session should clear 409 stop gate');
      await resumedFetch.body?.cancel().catch(() => {});
    }

    const { folderToSweepProgress, canResumeFolderState } = await import('../shared/folders/resumeHelper.js');
    const prog = folderToSweepProgress({ id: 'f1', totalZones: 10, completedZones: 2, completedZoneIndices: [0, 3], status: 'stopped', sessionIds: ['s1'] }, 42);
    assert.deepStrictEqual(prog.completedZoneIndices, [0, 3]);
    const staleProg = folderToSweepProgress({ id: 'f2', totalZones: 12, completedZones: 3, status: 'running', sessionIds: ['uram_old1'] }, 18);
    assert.strictEqual(staleProg.status, 'stopped', 'Non-live stale running folder must normalize to stopped');
    assert.deepStrictEqual(staleProg.completedZoneIndices, [0, 1, 2], 'Missing completedZoneIndices must seed from completedZones');
    assert.strictEqual(canResumeFolderState(staleProg, 'f2', false), true, 'Stale incomplete folder must be resumable');

    // Empty zonesSnapshot + completedZones>0 recovery via resume-plan + folderId stop-all
    const folderStore = require('../server/src/folderStore');
    const legacyFolder = folderStore.startFolder({
      sessionId: 'uram_empty_snap',
      query: 'Hospitals',
      city: 'Agra',
      country: 'IN',
      totalZones: 5,
      completedZones: 2,
      zonesSnapshot: [],
      ownerUserId: 'default'
    });
    const legacyResume = await reqJson(srvUrl, 'GET', `/api/folders/${encodeURIComponent(legacyFolder.id)}/resume-plan`);
    assert.strictEqual(legacyResume.status, 200);
    assert(Array.isArray(legacyResume.data.zonesSnapshot) && legacyResume.data.zonesSnapshot.length >= 5, 'resume-plan must auto-recover empty zonesSnapshot');
    assert.deepStrictEqual(legacyResume.data.completedZoneIndices, [0, 1], 'resume-plan must seed completedZoneIndices from completedZones');

    const fidStopRes = await reqJson(srvUrl, 'POST', '/api/scrape/jobs/stop-all', { folderId: legacyFolder.id });
    assert.strictEqual(fidStopRes.status, 200);
    assert.strictEqual(fidStopRes.data.status, 'stopped');

    const { normalizeLead } = require('../server/src/engines/contract');
    const normEntity = normalizeLead({ name: 'People&#39;s Heritage Hospital', city: 'Agra', country: 'IN', phone: '+919876543210' }, 'gmap_direct_rpc');
    assert.strictEqual(normEntity.name, "People's Heritage Hospital", 'Numeric HTML entities must decode cleanly');

    const { gmapBulkSemaphore } = require('../server/src/services/concurrency');
    assert(gmapBulkSemaphore.stats().limit >= 6, `Local engine semaphore should scale cleanly, got ${gmapBulkSemaphore.stats().limit}`);

    const leResumeClear = await fetch(`${leUrl}/api/local-engine/resume-clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ sessionId: initAll.data.sessionId })
    });
    assert.strictEqual(leResumeClear.status, 200);
    const resumedLeFetch = await fetch(`${leUrl}/api/local-engine/zone-fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ sessionId: initAll.data.sessionId, zoneIndex: 1, zone: { name: 'Tajganj', lat: 27.16, lng: 78.04, radiusKm: 1.5 }, queries: ['Hospitals'], city: 'Agra', country: 'IN' }),
      signal: AbortSignal.timeout(4000)
    }).catch(() => null);
    if (resumedLeFetch) {
      assert.notStrictEqual(resumedLeFetch.status, 409, 'local-engine resume-clear must unblock subsequent zone-fetch');
      await resumedLeFetch.body?.cancel().catch(() => {});
    }

    // Master stop on uram_* returns 200 (never 404) and triggers session_stopped gate
    const masterStopRes = await reqJson(srvUrl, 'POST', '/api/master/scrape/stop', { sessionId: initAll.data.sessionId });
    assert.strictEqual(masterStopRes.status, 200, `Expected 200 on /api/master/scrape/stop, got ${masterStopRes.status}`);
    assert.strictEqual(masterStopRes.data.status, 'stopped');

    // 7. Verified job-init across all 5 sovereign countries (IN, US, GB, AU, AE)
    for (const [cc, city] of [['IN', 'Hyderabad'], ['US', 'Austin'], ['GB', 'Manchester'], ['AU', 'Sydney'], ['AE', 'Dubai']]) {
      const mRes = await reqJson(srvUrl, 'POST', '/api/scrape/job-init', {
        query: 'Hospitals',
        location: city,
        country: cc,
        scope: 'city'
      });
      assert.strictEqual(mRes.status, 201, `Expected 201 for ${cc}/${city}, got ${mRes.status}`);
      assert(mRes.data.totalZones >= 5, `Expected >= 5 zones for ${cc}/${city}, got ${mRes.data.totalZones}`);
    }

    // 8. NDJSON streaming header check on local-engine zone-fetch?stream=1
    const ndRes = await fetch(`${leUrl}/api/local-engine/zone-fetch?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ zoneIndex: 0, zone: { name: 'Test Zone', lat: 17.38, lng: 78.48, radiusKm: 1.5 }, queries: ['Hospitals'], city: 'Hyderabad', country: 'IN' }),
      signal: AbortSignal.timeout(4000)
    }).catch(() => null);
    if (ndRes) {
      assert(String(ndRes.headers.get('content-type') || '').includes('ndjson'), 'Expected application/x-ndjson stream header');
      await ndRes.body?.cancel().catch(() => {});
    }

    console.log('PASS: tests/server_ram_auth_and_cors.test.js');
  } finally {
    await new Promise((r) => srv.close(r));
    await new Promise((r) => leSrv.close(r));
    try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  }
})();
