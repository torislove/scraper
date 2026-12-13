'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-instant-save-'));
process.env.STORAGE_ROOT = TMP_ROOT;

const express = require('../server/node_modules/express');
const { createLeadUplink } = require('../local-engine/leadUplink');
const { registerLocalUplinkRoutes } = require('../server/src/routes/localUplinkRoutes');
const folderStore = require('../server/src/folderStore');
const store = require('../server/src/store');

async function run() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerLocalUplinkRoutes(app);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Loopback localhost uplink MUST auto-enable WITHOUT MASTER_KEY or bearerToken
    const uplink = createLeadUplink({ serverUrl: baseUrl, masterKey: '', bearerToken: '' });
    assert.strictEqual(uplink.getStats().enabled, true, 'Loopback localhost uplink must auto-enable without token');

    // Remote non-loopback uplink without token MUST stay disabled
    const remoteNoAuth = createLeadUplink({ serverUrl: 'https://api.scraper.co.in', masterKey: '', bearerToken: '' });
    assert.strictEqual(remoteNoAuth.getStats().enabled, false, 'Remote uplink without auth must stay disabled');

    // 2. Init session with zonesSnapshot
    const sid = `local_instant_${Date.now()}`;
    const zonesSnapshot = [
      { name: 'Dayal Bagh', lat: 27.2261, lng: 78.0124 },
      { name: 'Shahganj', lat: 27.1767, lng: 77.9810 },
      { name: 'Kamla Nagar', lat: 27.2102, lng: 78.0260 }
    ];
    const initRes = await uplink.initRemoteSession({
      sessionId: sid,
      query: 'Hospitals',
      city: 'Agra',
      country: 'IN',
      totalZones: 3,
      zonesSnapshot,
      ownerUserId: 'usr_local_1'
    });
    assert.strictEqual(initRes.ok, true);
    assert.ok(initRes.folderId);

    // 3. Enqueue leads for Zone 0 and flush immediately -> saved instantaneously to store + folderStore
    uplink.enqueueLead({
      id: 'hosp_z0_1',
      name: 'Pushpanjali Hospital',
      category: 'Multi-Speciality Hospitals',
      phone: '+915624001234',
      city: 'Agra',
      zone: 'Dayal Bagh',
      country: 'IN',
      ownerUserId: 'usr_local_1'
    });
    const flush0 = await uplink.flush({
      progress: { sessionId: sid, status: 'running', completedZones: 1, completedZoneIndex: 0, totalZones: 3 }
    });
    assert.strictEqual(flush0.ok, true);
    assert.strictEqual(flush0.uploaded, 1);

    // 4. Flush Zone 2 (out-of-order) -> completedZoneIndices must preserve [0, 2] so Zone 1 is resumed
    uplink.enqueueLead({
      id: 'hosp_z2_1',
      name: 'Kamla Nagar Eye Hospital',
      category: 'Eye Hospitals & Eye Clinics',
      phone: '+915624009999',
      city: 'Agra',
      zone: 'Kamla Nagar',
      country: 'IN',
      ownerUserId: 'usr_local_1'
    });
    await uplink.flush({
      progress: { sessionId: sid, status: 'stopped', completedZones: 2, completedZoneIndex: 2, totalZones: 3 }
    });

    const savedLeads = store.getVendorsBySession(sid);
    assert.strictEqual(savedLeads.length, 2, 'Both leads must be saved immediately in store');

    const detail = folderStore.getFolderDetail(initRes.folderId);
    assert.ok(detail && detail.folder);
    assert.deepStrictEqual(detail.folder.completedZoneIndices, [0, 2], 'Exact completedZoneIndices must be checkpointed for resume');
    assert.strictEqual(detail.folder.zonesSnapshot.length, 3, 'zonesSnapshot must be preserved for exact resume');
    assert.strictEqual(detail.leads.length, 2, 'Folder detail must return all saved leads immediately');

    console.log('PASS: instant_zone_save_and_resume.test.js');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
