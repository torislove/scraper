'use strict';

/**
 * server/scripts/tests/uplink.test.js
 * Lead-Only Uplink endpoint tests (ingestion budget: 100-lead batch < 5 s):
 *   - POST /api/local-uplink/leads: end-to-end in-process HTTP, measured
 *   - X-Master-Key + Bearer token auth paths; production rejects unauthenticated
 *   - Server-side batch cap (100/request) and folder progress passthrough
 * Client-side uploader behavior (batching, dedup, LRU eviction) is covered in
 * local-engine/tests/leadUplink.test.js — server code never imports local-engine.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.STORAGE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gomandap-uplink-'));
process.env.MASTER_KEY = 'test-master-key-uplink-0123456789';

const express = require('express');
const { registerLocalUplinkRoutes } = require('../../src/routes/localUplinkRoutes');
const store = require('../../src/store');
const folderStore = require('../../src/folderStore');
const auth = require('../../src/auth');

// --- in-process server on an ephemeral port -------------------------------
const app = express();
app.use(express.json({ limit: '5mb' }));
registerLocalUplinkRoutes(app);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';
const listening = new Promise((resolve) => {
  server.once('listening', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
});
test.after(() => {
  try { server.close(); } catch (_) { }
});

// 100 genuinely distinct businesses (adjective x noun unique pairs) so the
// intentional brand-core campus merge (store.js) cannot collapse the batch.
const ADJ = ['amber', 'brisk', 'cedar', 'dune', 'ember', 'flint', 'grove', 'hazel', 'ivory', 'jade'];
const NOUN = ['anchor', 'beacon', 'compass', 'delta', 'eagle', 'falcon', 'granite', 'harbor', 'iris', 'jetty'];

function uplinkLeads(prefix, count = 100) {
  const leads = [];
  for (let i = 0; i < count; i++) {
    leads.push({
      placeId: `${prefix}Place_${i}`,
      name: `${ADJ[i % 10]} ${NOUN[Math.floor(i / 10)]} Photography`,
      city: 'Mumbai',
      country: 'IN',
      lat: 19.0 + (i % 10) * 0.01,
      lng: 72.8 + Math.floor(i / 10) * 0.01,
      address: `${100 + i} Uplink Road, Mumbai`,
      category: 'Photographers',
      phone: `+91 97${String(10000 + i).slice(-5)}${String(1000 + i).slice(-4)}`,
      email: `uplink${prefix}${i}@shootbox.test`
    });
  }
  return leads;
}

async function postJson(urlPath, body, headers = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// ---------------------------------------------------------------------------
test('status endpoint advertises lead-only mode and the 100-lead batch cap', async () => {
  await listening;
  const res = await fetch(`${baseUrl}/api/local-uplink/status`, {
    headers: { 'x-master-key': process.env.MASTER_KEY }
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.mode, 'lead_only_ingest');
  assert.equal(body.maxBatch, 100);
});

test('100-lead batch ingests end-to-end in under 5 seconds with X-Master-Key', async () => {
  await listening;
  const leads = uplinkLeads('UpA');
  const t0 = process.hrtime.bigint();
  const { status, body } = await postJson('/api/local-uplink/leads',
    { leads, sessionId: 'uplink_sess_a' },
    { 'x-master-key': process.env.MASTER_KEY });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(status, 200, `uplink must accept the batch, got ${status}: ${JSON.stringify(body)}`);
  assert.equal(body.ok, true);
  assert.equal(body.ingested, 100, `server must ingest all 100 leads, got ${body.ingested}`);
  const persisted = store.getVendorsBySession('uplink_sess_a');
  assert.equal(persisted.length, 100, `session must hold exactly 100 leads, got ${persisted.length}`);
  const withPhone = persisted.filter((l) => String(l.phone || l.mobilePhone || '').length > 0);
  assert.equal(withPhone.length, 100, 'every ingested lead must keep its phone number');
  console.log(`[uplink] 100-lead batch end-to-end: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 5000, `100-lead batch took ${ms.toFixed(1)} ms, must be < 5000ms`);
});

test('server refuses packets over the 100-lead batch limit instead of slicing', async () => {
  await listening;
  const leads = uplinkLeads('UpB', 150);
  const { status, body } = await postJson('/api/local-uplink/leads',
    { leads, sessionId: 'uplink_sess_b' },
    { 'x-master-key': process.env.MASTER_KEY });
  assert.equal(status, 413, `oversized batch must be refused, got ${status}: ${JSON.stringify(body)}`);
  assert.equal(body.maxBatch, 100);
  assert.equal(body.received, 150);
  assert.equal(store.getVendorsBySession('uplink_sess_b').length, 0, 'nothing may be half-ingested');
});

test('folder progress passthrough updates zone progress on the session folder', async () => {
  await listening;
  const start = await postJson('/api/local-uplink/session-start',
    { sessionId: 'uplink_sess_c', query: 'Photographers', city: 'Mumbai', country: 'IN', totalZones: 10 },
    { 'x-master-key': process.env.MASTER_KEY });
  assert.equal(start.status, 200);
  assert.equal(start.body.ok, true);
  assert.ok(start.body.sessionId, 'session-start must return a sessionId');

  const leads = uplinkLeads('UpC', 5);
  const { status, body } = await postJson('/api/local-uplink/leads', {
    leads,
    progress: { sessionId: 'uplink_sess_c', completedZones: 3, totalZones: 10 }
  }, { 'x-master-key': process.env.MASTER_KEY });
  assert.equal(status, 200);
  assert.equal(body.ingested, 5);

  const detail = folderStore.getFolderDetail('uplink_sess_c');
  assert.ok(detail, 'folder detail must exist for the uplinked session');
  assert.equal(detail.folder.completedZones, 3, 'completedZones must be reflected on the folder');
  assert.equal(detail.folder.totalZones, 10);
});

test('production mode rejects unauthenticated and wrong-key uplinks with 401', async () => {
  await listening;
  const leads = uplinkLeads('UpD', 1);
  process.env.NODE_ENV = 'production';
  try {
    const noAuth = await postJson('/api/local-uplink/leads', { leads });
    assert.equal(noAuth.status, 401, 'unauthenticated uplink must be rejected in production');
    assert.equal(noAuth.body.ok, false);

    const wrongKey = await postJson('/api/local-uplink/leads', { leads }, { 'x-master-key': 'wrong-key-wrong-key-wrong' });
    assert.equal(wrongKey.status, 401, 'wrong master key must be rejected in production');

    const rightKey = await postJson('/api/local-uplink/leads', { leads, sessionId: 'uplink_sess_d' }, { 'x-master-key': process.env.MASTER_KEY });
    assert.equal(rightKey.status, 200, 'correct master key must still work in production');
  } finally {
    delete process.env.NODE_ENV;
  }
});

test('valid bearer token authenticates the uplink', async () => {
  await listening;
  const user = auth.getUserById('usr_admin_001');
  assert.ok(user, 'seeded admin user must exist for token issuance');
  const issued = auth.issueTokenForUser(user, false);
  assert.ok(issued.token, 'token must be issued');
  const leads = uplinkLeads('UpE', 3);
  const { status, body } = await postJson('/api/local-uplink/leads',
    { leads, sessionId: 'uplink_sess_e' },
    { Authorization: `Bearer ${issued.token}` });
  assert.equal(status, 200, `bearer auth must succeed: ${JSON.stringify(body)}`);
  assert.equal(body.ingested, 3);
  assert.equal(store.getVendorsBySession('uplink_sess_e').length, 3);
});
// ---------------------------------------------------------------------------
// Regression: a packet over the documented cap must be refused, never sliced.
// The old handler did `leads.slice(0, 100)` and answered ok:true, so every lead
// past #100 was discarded while the sender believed the batch was persisted.
test('oversized packet (101) is rejected with 413 and persists nothing', async () => {
  await listening;
  const leads = uplinkLeads('UpOver', 101);
  const { status, body } = await postJson('/api/local-uplink/leads',
    { leads, sessionId: 'uplink_sess_over' },
    { 'x-master-key': process.env.MASTER_KEY });
  assert.equal(status, 413, `oversized batch must be refused: ${JSON.stringify(body)}`);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'batch_too_large');
  assert.equal(body.maxBatch, 100);
  assert.equal(body.received, 101);
  assert.equal(body.retryable, true, 'sender must be told it can split + retry');
  assert.equal(store.getVendorsBySession('uplink_sess_over').length, 0, 'no partial ingest of an oversized packet');
});

test('exactly-cap packet (100) still ingests every lead', async () => {
  await listening;
  const leads = uplinkLeads('UpCap', 100);
  const { status, body } = await postJson('/api/local-uplink/leads',
    { leads, sessionId: 'uplink_sess_cap' },
    { 'x-master-key': process.env.MASTER_KEY });
  assert.equal(status, 200);
  assert.equal(body.received, 100);
  assert.equal(body.ingested, 100);
  assert.equal(store.getVendorsBySession('uplink_sess_cap').length, 100);
});
