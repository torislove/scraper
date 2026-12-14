'use strict';

/**
 * tests/navigation_back_wal_zero_drop_resume.test.js
 * Verifies zero-drop Back/return navigation, folderTotalLeads sync,
 * compact-RAM folder_zones rehydration on GET /api/folders/:id/leads,
 * opaque fp hashing + cross-session folder reconciliation.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-nav-zero-drop-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.ENFORCE_LOCAL_QUOTA = '0';
process.env.JWT_SECRET = 'test-nav-zero-drop-secret-32bytes';
process.env.RAILWAY_ENVIRONMENT = 'production';
process.env.MEMORY_LIMIT_MB = '512';

const express = require('../server/node_modules/express');
const store = require('../server/src/store');
const folderStore = require('../server/src/folderStore');
const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
const { registerFolderRoutes } = require('../server/src/routes/folderRoutes');
const { registerUserRamRoutes } = require('../server/src/routes/userRamRoutes');

async function reqJson(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function testOpaqueFingerprintAndSanitizer() {
  const pub1 = sanitizePublicLead({
    id: 'v_fp_1',
    name: 'Apollo Diagnostics',
    category: 'Diagnostics',
    city: 'Hyderabad',
    country: 'IN',
    phone: '+91 9848012345',
    placeId: 'ChIJ_SECRET_PLACE_ID_001'
  });
  const pub2 = sanitizePublicLead({
    id: 'v_fp_2',
    name: 'Apollo Diagnostics Jubilee',
    category: 'Diagnostics',
    city: 'Hyderabad',
    country: 'IN',
    placeId: 'ChIJ_SECRET_PLACE_ID_001'
  });
  assert.strictEqual(pub1.placeId, undefined, 'placeId must never be exposed in public payload');
  assert(typeof pub1.fp === 'string' && /^[0-9a-f]{12}$/.test(pub1.fp), 'fp must be 12-char opaque hex hash');
  assert.strictEqual(pub1.fp, pub2.fp, 'Identical placeId must emit identical opaque fp hash');
}

async function testUploaderOnAckWithFolderTotalLeads() {
  const { createCoalescedUploader } = await import('../shared/workers/workerEtaAndIngest.js');
  const ackTotals = [];
  let uploadedCount = 0;
  const uploader = createCoalescedUploader({
    batchSize: 50,
    uploadSlots: 2,
    sendChunk: async ({ leads }) => {
      uploadedCount += leads.length;
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, folderTotalLeads: uploadedCount + 100 };
    },
    onAck: (_zones, res) => {
      if (Number.isFinite(res?.folderTotalLeads)) ackTotals.push(res.folderTotalLeads);
    }
  });
  uploader.enqueue({
    leads: Array.from({ length: 12 }, (_, idx) => ({ id: `l_${idx}`, name: `Clinic ${idx}` })),
    completedZoneIndices: []
  });
  await uploader.drain();
  assert.strictEqual(uploadedCount, 12, 'All buffered partial leads must finish uploading on drain');
  assert(ackTotals.includes(112), `Expected onAck to receive folderTotalLeads even when zones=[], got ${ackTotals}`);
}

async function testCompactRamFolderRehydrationAndMultiSessionTotal() {
  const uid = 'usr_nav_zero_drop';
  const zones = Array.from({ length: 10 }, (_, idx) => ({
    name: `Hyderabad Zone ${idx + 1}`,
    lat: 17.38 + idx * 0.01,
    lng: 78.48 + idx * 0.01,
    radiusKm: 2
  }));

  const sid1 = 'sweep_nav_run_1';
  const folder = folderStore.startFolder({
    sessionId: sid1,
    query: 'Hospitals',
    city: 'Hyderabad',
    country: 'IN',
    totalZones: zones.length,
    completedZones: 2,
    completedZoneIndices: [0, 1],
    zonesSnapshot: zones,
    ownerUserId: uid,
    status: 'stopped'
  });

  store.saveVendorsBulk([
    { id: 'v_n1', name: 'Care Hospital Banjara', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000001', sessionId: sid1, ownerUserId: uid },
    { id: 'v_n2', name: 'KIMS Kondapur', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000002', sessionId: sid1, ownerUserId: uid },
    { id: 'v_n3', name: 'Yashoda Somajiguda', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000003', sessionId: sid1, ownerUserId: uid }
  ], sid1, { ownerUserId: uid });
  folderStore.scheduleSave(true);

  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use((req, _res, next) => { req.user = { id: uid, uid, role: 'user', plan: 'pro' }; next(); });
  registerFolderRoutes(app);
  registerUserRamRoutes(app);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Verify GET /api/folders/:id/leads rehydrates zonesSnapshot even under 512MB compact RAM
    const loadRes = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folder.id)}/leads`);
    assert.strictEqual(loadRes.status, 200);
    assert.strictEqual(loadRes.data.leads.length, 3);
    assert(Array.isArray(loadRes.data.folder?.zonesSnapshot) && loadRes.data.folder.zonesSnapshot.length === 10,
      `Expected rehydrated zonesSnapshot length 10 under 512MB compact RAM, got ${loadRes.data.folder?.zonesSnapshot?.length}`);

    // Issue 0-credit resume plan -> links cleanly to existing session so IDB WAL matches + 0 credits charged
    const resumePlan = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folder.id)}/resume-plan`);
    assert.strictEqual(resumePlan.status, 200);
    assert(resumePlan.data.jobToken, 'Resume plan must issue fresh jobToken');
    assert.strictEqual(resumePlan.data.sessionId, sid1, 'Resume plan reuses latest sessionId so unsynced WAL keys replay cleanly');
    assert.deepStrictEqual(resumePlan.data.completedZoneIndices, [0, 1]);
    assert.deepStrictEqual(resumePlan.data.remainingZoneIndices, [2, 3, 4, 5, 6, 7, 8, 9]);

    // Ingest 2 new leads on resumed session + mark zones [2, 3] complete -> verify folderTotalLeads=5
    const ingestRes = await reqJson(baseUrl, 'POST', '/api/scrape/client-ingest', {
      jobToken: resumePlan.data.jobToken,
      sessionId: resumePlan.data.sessionId,
      folderId: folder.id,
      query: 'Hospitals',
      city: 'Hyderabad',
      country: 'IN',
      completedZoneIndices: [2, 3],
      leads: [
        { name: 'Continental Hospitals Gachibowli', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000004', placeId: 'pid_hyd_4' },
        { name: 'Sunshine Hospitals Secunderabad', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000005', placeId: 'pid_hyd_5' }
      ]
    });
    assert.strictEqual(ingestRes.status, 200);
    assert.strictEqual(ingestRes.data.folderTotalLeads, 5,
      `Expected folderTotalLeads=5 across initial+resumed batch, got ${ingestRes.data.folderTotalLeads}`);

    // Also verify multi-session folder aggregation (when folder.sessionIds contains multiple runs [sid1, sid2])
    const sid2 = 'sweep_nav_run_2';
    folderStore.startFolder({
      sessionId: sid2,
      folderId: folder.id,
      query: 'Hospitals',
      city: 'Hyderabad',
      country: 'IN',
      totalZones: zones.length,
      ownerUserId: uid,
      status: 'running'
    });
    const resumePlan2 = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folder.id)}/resume-plan`);
    assert.strictEqual(resumePlan2.status, 200);
    const ingestRes2 = await reqJson(baseUrl, 'POST', '/api/scrape/client-ingest', {
      jobToken: resumePlan2.data.jobToken,
      sessionId: resumePlan2.data.sessionId,
      folderId: folder.id,
      query: 'Hospitals',
      city: 'Hyderabad',
      country: 'IN',
      completedZoneIndices: [4],
      leads: [
        { name: 'AIG Hospitals Gachibowli', category: 'Hospital', city: 'Hyderabad', country: 'IN', phone: '+91 9849000006', placeId: 'pid_hyd_6' }
      ]
    });
    assert.strictEqual(ingestRes2.status, 200);
    assert.strictEqual(ingestRes2.data.folderTotalLeads, 6,
      `Expected folderTotalLeads=6 across sid1+sid2 sessions, got ${ingestRes2.data.folderTotalLeads}`);

    // Simulate returning Back later and opening full folder leads + resume plan
    const reloadAfterBack = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folder.id)}/leads`);
    assert.strictEqual(reloadAfterBack.status, 200);
    assert.strictEqual(reloadAfterBack.data.leads.length, 6, 'Returning back must display all 6 leads across both sessions');
    assert.deepStrictEqual(reloadAfterBack.data.folder.completedZoneIndices, [0, 1, 2, 3, 4]);
    assert.strictEqual(reloadAfterBack.data.folder.zonesSnapshot.length, 10);

    const resumeAfterBack = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(folder.id)}/resume-plan`);
    assert.strictEqual(resumeAfterBack.status, 200);
    assert.deepStrictEqual(resumeAfterBack.data.completedZoneIndices, [0, 1, 2, 3, 4]);
    assert.deepStrictEqual(resumeAfterBack.data.remainingZoneIndices, [5, 6, 7, 8, 9]);

    // Verify POST /api/folders/:id/resume-plan unions browser IndexedDB knownCompletedZoneIndices [5, 6, 7]
    const postResume = await reqJson(baseUrl, 'POST', `/api/folders/${encodeURIComponent(folder.id)}/resume-plan`, {
      knownCompletedZoneIndices: [5, 6, 7, 999]
    });
    assert.strictEqual(postResume.status, 200);
    assert.deepStrictEqual(postResume.data.completedZoneIndices, [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.deepStrictEqual(postResume.data.remainingZoneIndices, [8, 9]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testUploaderRetryAndUniversalSearch() {
  const { createCoalescedUploader } = await import('../shared/workers/workerEtaAndIngest.js');
  const { getOrLearnCategory } = require('../server/src/taxonomy/adaptiveLearner');
  const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');

  // 1. Uploader must retry failed batches and deliver 100% of leads + cumulative zones on recovery
  let attempts = 0;
  let ackedLeadsLen = 0;
  let ackedZones = [];
  const uploader = createCoalescedUploader({
    batchSize: 50,
    uploadSlots: 1,
    maxRetries: 3,
    getCumulativeZones: () => [0, 1, 2],
    sendChunk: async ({ leads }) => {
      attempts += 1;
      if (attempts <= 2) throw new Error('Simulated transient HTTP 503');
      return { ok: true, ingested: leads.length, folderTotalLeads: 99 };
    },
    onAck: (zones, _meta, sentLeads) => {
      ackedZones = zones;
      ackedLeadsLen += Array.isArray(sentLeads) ? sentLeads.length : 0;
    }
  });
  uploader.enqueue({ leads: [{ id: 'r_1', name: 'Apollo Lab' }, { id: 'r_2', name: 'MedPlus Lab' }], completedZoneIndices: [2] });
  await uploader.drain();
  assert.strictEqual(attempts, 3, 'Uploader must retry transient failures automatically');
  assert.strictEqual(ackedLeadsLen, 2, 'Zero leads dropped after retry recovery');
  assert.deepStrictEqual(ackedZones, [0, 1, 2], 'Cumulative completed zones synced cleanly');

  // 2. Arbitrary capitalized 2-word categories ("Cold Storage", "Solar Panels") must learn & accept valid primary leads across 5 countries
  const learnedCold = getOrLearnCategory('Cold Storage', 'IN');
  assert(learnedCold && Array.isArray(learnedCold.subvectors) && learnedCold.subvectors.length >= 2, 'Cold Storage must learn semantic subvectors');
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
    const spec = classifyQuery('Solar Panels', cc);
    assert(passesUniversalPurityGate({
      name: 'SunPower Renewable Solutions',
      category: 'Solar energy equipment supplier',
      source: 'gmap_bulk_rpc',
      country: cc
    }, spec), `Expected custom Solar Panels lead to pass in ${cc}`);
  }
}

(async () => {
  try {
    await testOpaqueFingerprintAndSanitizer();
    await testUploaderOnAckWithFolderTotalLeads();
    await testCompactRamFolderRehydrationAndMultiSessionTotal();
    await testUploaderRetryAndUniversalSearch();
    console.log('✅ All navigation Back, WAL drain, retry recovery, universal search & exact resume tests PASSED.');
    process.exit(0);
  } catch (err) {
    console.error('❌ navigation_back_wal_zero_drop_resume.test.js FAILED:', err);
    process.exit(1);
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
})();
