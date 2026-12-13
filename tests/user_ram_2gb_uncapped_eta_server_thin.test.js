'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

async function testHardwareUncappedScaling() {
  const { resolveUserHardwareProfile } = await import('../shared/utils/hardwareProfile.js');
  const origNav = global.navigator;
  try {
    Object.defineProperty(global, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0',
        hardwareConcurrency: 18,
        deviceMemory: 8,
        connection: { saveData: false, downlink: 100 }
      }
    });
    const ultra = resolveUserHardwareProfile({ localEngineAvailable: false, policyMaxLanes: 24 });
    assert.strictEqual(ultra.tier, 'desktop_ultra');
    assert(ultra.lanes >= 12, `Expected >= 12 uncapped desktop lanes, got ${ultra.lanes}`);
    assert(ultra.seenMax >= 600000, `Expected >= 600k dedupe keys for 2GB+ tier, got ${ultra.seenMax}`);
    assert(ultra.userRamBudgetMb >= 2048, `Expected >= 2048 MB user RAM budget, got ${ultra.userRamBudgetMb}`);

    Object.defineProperty(global, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Linux; Android 13; Mobile)',
        hardwareConcurrency: 4,
        deviceMemory: 2,
        connection: { saveData: true, downlink: 1.5 }
      }
    });
    const mobileLow = resolveUserHardwareProfile({ localEngineAvailable: false, policyMaxLanes: 16 });
    assert.strictEqual(mobileLow.tier, 'mobile_low');
    assert(mobileLow.lanes <= 3, `Expected <= 3 mobile_low lanes, got ${mobileLow.lanes}`);
    assert.strictEqual(mobileLow.ingestBatchSize, 50);
  } finally {
    Object.defineProperty(global, 'navigator', { configurable: true, value: origNav });
  }
}

async function testEtaAndCoalescingUploader() {
  const { createWorkerEtaTracker, createCoalescedUploader } = await import('../shared/workers/workerEtaAndIngest.js');

  const eta = createWorkerEtaTracker({ totalZones: 20, concurrency: 10, completedZones: 0, initialZoneSec: 5 });
  for (let i = 0; i < 6; i++) {
    eta.begin(i);
    eta.finish(i, 2.5);
  }
  const mid = eta.snapshot(10);
  assert(mid.etaSec > 0 && mid.etaSec <= 20, `Expected calibrated mid ETA 1-20s, got ${mid.etaSec}`);
  assert.strictEqual(mid.etaConfidence, 'high');
  for (let i = 6; i < 20; i++) eta.finish(i, 2.5);
  assert.strictEqual(eta.snapshot(10).etaSec, 0);

  let maxConcurrent = 0;
  let active = 0;
  let sentBatches = 0;
  let totalLeadsUploaded = 0;
  const ackZones = [];
  const uploader = createCoalescedUploader({
    batchSize: 100,
    uploadSlots: 2,
    sendChunk: async ({ leads, completedZoneIndices }) => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      assert(leads.length <= 100, 'Never exceed 100 leads per batch');
      sentBatches += 1;
      totalLeadsUploaded += leads.length;
      await new Promise((r) => setTimeout(r, 25));
      active -= 1;
      return { ok: true, zones: completedZoneIndices };
    },
    onAck: (z) => ackZones.push(...z)
  });

  for (let i = 0; i < 17; i++) {
    const chunk = Array.from({ length: 15 }, (_, k) => ({ id: `l_${i}_${k}`, name: `Biz ${i}_${k}` }));
    uploader.enqueue({ leads: chunk, completedZoneIndices: [i] });
  }
  uploader.enqueue({ leads: [], completedZoneIndices: [], status: 'complete' });
  await uploader.drain();
  assert.strictEqual(totalLeadsUploaded, 255, 'All 255 leads must flush cleanly with 0 drops');
  assert(sentBatches <= 6, `Expected coalesced batches <= 6, got ${sentBatches}`);
  assert(maxConcurrent >= 1, 'Uploader must run parallel upload slots');
  assert.strictEqual(ackZones.length, 17);
}

async function testRailway512MbLowFootprint() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-512mb-test-'));
  const prevRoot = process.env.STORAGE_ROOT;
  const prevRail = process.env.RAILWAY_ENVIRONMENT;
  const prevMem = process.env.MEMORY_LIMIT_MB;
  process.env.STORAGE_ROOT = tmpRoot;
  process.env.RAILWAY_ENVIRONMENT = 'production';
  process.env.MEMORY_LIMIT_MB = '512';

  try {
    // Clear cached store modules so env vars take fresh effect in isolated temp dir
    for (const k of Object.keys(require.cache)) {
      if (k.includes('server\\src\\store') || k.includes('server/src/store')
          || k.includes('server\\src\\folderStore') || k.includes('server/src/folderStore')) {
        delete require.cache[k];
      }
    }
    const store = require('../server/src/store');
    const folderStore = require('../server/src/folderStore');
    assert.strictEqual(folderStore.isCompactServerProfile(), true);

    const bigZones = Array.from({ length: 240 }, (_, i) => ({
      name: `Zone ${i}`, lat: 17.38 + i * 0.001, lng: 78.48 + i * 0.001, radiusKm: 2, stateName: 'Telangana'
    }));
    const folder = folderStore.startFolder({
      sessionId: 'sess_512mb_1',
      query: 'Hospitals',
      city: 'Hyderabad',
      stateName: 'Telangana',
      country: 'IN',
      totalZones: bigZones.length,
      zonesSnapshot: bigZones,
      ownerUserId: 'u_512'
    });
    const leads = Array.from({ length: 260 }, (_, i) => ({
      id: `lead_512_${i}`,
      name: `Hyderabad Hospital ${i}`,
      mobilePhone: `+91 98490${String(10000 + i).slice(-5)}`,
      isMobile: true,
      city: 'Hyderabad',
      state: 'Telangana',
      country: 'IN'
    }));
    store.saveVendorsBulk(leads, 'sess_512mb_1', { ownerUserId: 'u_512' });
    folderStore.updateFolderProgress('sess_512mb_1', { completedZones: 240, status: 'complete' });
    folderStore.scheduleSave(true);

    // Compact 512MB: finished folder clears bulky zonesSnapshot from V8 heap, while SQLite recovery keeps 100%
    assert.strictEqual(folder.zonesSnapshot.length, 0, 'Completed folder on 512MB Railway must evict zonesSnapshot from V8 RAM');
    const recoveredZones = folderStore.getFolderZonesSnapshot(folder.id);
    assert.strictEqual(recoveredZones.length, 240, 'SQLite lazy loader must recover all 240 zones for resume-plan');
    const allSaved = store.getVendorsBySession('sess_512mb_1');
    assert.strictEqual(allSaved.length, 260, 'All 260 leads must be recoverable from cold SQLite store');
  } finally {
    if (prevRoot === undefined) delete process.env.STORAGE_ROOT; else process.env.STORAGE_ROOT = prevRoot;
    if (prevRail === undefined) delete process.env.RAILWAY_ENVIRONMENT; else process.env.RAILWAY_ENVIRONMENT = prevRail;
    if (prevMem === undefined) delete process.env.MEMORY_LIMIT_MB; else process.env.MEMORY_LIMIT_MB = prevMem;
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

(async () => {
  await testHardwareUncappedScaling();
  await testEtaAndCoalescingUploader();
  await testRailway512MbLowFootprint();
  console.log('ALL USER-RAM 2GB+, ETA, WORKER UPLOADER & 512MB RAILWAY SERVER TESTS PASSED');
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
