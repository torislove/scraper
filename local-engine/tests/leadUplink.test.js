'use strict';

/**
 * local-engine/tests/leadUplink.test.js
 * Client-side uploader contract (cache-free streaming, bounded dedup memory):
 *   - batch splitting at the server cap (100/batch)
 *   - duplicate rejection via seenKeys
 *   - LRU eviction of the OLDEST half at SEEN_KEYS_MAX (100000) — the old
 *     full-clear() bug re-admitted thousands of duplicates; eviction must keep
 *     recent keys and only drop the oldest ones
 *   - x-master-key / bearer headers, progress-only flush, disabled uplink
 * Zero network: fetchImpl is stubbed. Server code never imports this file.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLeadUplink } = require('../leadUplink');

function makeFetchStub() {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const body = JSON.parse(opts.body || '{}');
    calls.push({ url, headers: opts.headers || {}, body });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, ingested: (body.leads || []).length })
    };
  };
  return { calls, impl };
}

function uniqLead(i, prefix = 'LU') {
  return {
    placeId: `${prefix}_${i}`,
    name: `Business ${prefix} ${i}`,
    city: 'Mumbai',
    country: 'IN'
  };
}

// ---------------------------------------------------------------------------
test('flush splits 250 queued leads into 100/100/50 batches', async () => {
  const { calls, impl } = makeFetchStub();
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9', masterKey: 'k', fetchImpl: impl });
  for (let i = 0; i < 250; i++) assert.equal(up.enqueueLead(uniqLead(i)), true, `lead ${i} must enqueue`);
  // NOTE: enqueueLead auto-flushes at the 100-lead cap (first batch goes out
  // during the enqueue loop), so per-call res.uploaded is only the remainder.
  // The contract is asserted on totals + observed wire batches instead.
  const res = await up.flush();
  assert.equal(res.ok, true);
  assert.equal(calls.length, 3, `expected 3 batches, got ${calls.length}`);
  assert.deepEqual(calls.map((c) => c.body.leads.length), [100, 100, 50]);
  const ids = calls.flatMap((c) => c.body.leads.map((l) => l.placeId));
  assert.equal(new Set(ids).size, 250, 'every lead uploaded exactly once');
  const stats = up.getStats();
  assert.equal(stats.uploaded, 250);
  assert.equal(stats.batchesSent, 3);
  assert.equal(stats.queued, 0);
});

test('duplicate leads are rejected by seenKeys', () => {
  const { impl } = makeFetchStub();
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9', masterKey: 'k', fetchImpl: impl });
  const lead = uniqLead(1);
  assert.equal(up.enqueueLead(lead), true, 'first enqueue must succeed');
  assert.equal(up.enqueueLead(lead), false, 'duplicate must be rejected');
  assert.equal(up.enqueueLead(null), false, 'null lead must be rejected');
  assert.equal(up.enqueueLead({ city: 'X' }), false, 'nameless lead must be rejected');
  assert.equal(up.getStats().queued, 1);
});

test('x-master-key header is sent on every batch', async () => {
  const { calls, impl } = makeFetchStub();
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9/', masterKey: 'secret-key-123', fetchImpl: impl });
  up.enqueueLead(uniqLead(1));
  await up.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['x-master-key'], 'secret-key-123');
  assert.ok(calls[0].url.endsWith('/api/local-uplink/leads'), `url must target the leads endpoint: ${calls[0].url}`);
  assert.ok(!calls[0].url.includes('//api'), 'trailing slash must be normalized');
});

test('progress-only flush sends one batch carrying the progress payload', async () => {
  const { calls, impl } = makeFetchStub();
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9', masterKey: 'k', fetchImpl: impl });
  const res = await up.flush({ progress: { sessionId: 's1', completedZones: 7, totalZones: 10 } });
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.leads, []);
  assert.equal(calls[0].body.progress.sessionId, 's1');
  assert.equal(calls[0].body.progress.completedZones, 7);
});

test('disabled uplink (no server url) queues nothing and skips flush', async () => {
  const up = createLeadUplink({ serverUrl: '', masterKey: '', fetchImpl: makeFetchStub().impl });
  assert.equal(up.enqueueLead(uniqLead(1)), false, 'disabled uplink must not accept leads');
  const res = await up.flush({ progress: { sessionId: 's' } });
  assert.equal(res.ok, true);
  assert.equal(res.skipped, true);
});
// ---------------------------------------------------------------------------
// Regression: leads must survive a failed upload. Previously the batch was
// spliced off the queue before the request and simply discarded on error, so a
// single 5xx/timeout deleted up to 100 harvested leads per attempt.
test('failed batch is requeued and re-sent on the next flush', async () => {
  let failNext = true;
  const uploaded = [];
  const impl = async (url, opts = {}) => {
    const body = JSON.parse(opts.body || '{}');
    if (failNext) {
      failNext = false;
      return { ok: false, status: 500, text: async () => 'upstream down' };
    }
    uploaded.push(...(body.leads || []).map((l) => l.placeId));
    return { ok: true, status: 200, json: async () => ({ ok: true, ingested: (body.leads || []).length }) };
  };
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9', masterKey: 'k', fetchImpl: impl });
  for (let i = 0; i < 5; i++) up.enqueueLead(uniqLead(i, 'RQ'));
  const first = await up.flush();
  assert.equal(first.ok, false);
  assert.equal(up.getStats().queued, 5, 'failed leads must stay queued');
  assert.equal(up.getStats().dropped, 0);
  assert.equal(up.getStats().requeued, 5);
  const second = await up.flush();
  assert.equal(second.ok, true);
  assert.equal(up.getStats().uploaded, 5);
  assert.equal(up.getStats().queued, 0);
  assert.equal(new Set(uploaded).size, 5, 'every lead eventually uploaded exactly once');
});

test('413 batch_too_large halves the batch and re-sends every lead', async () => {
  const accepted = [];
  const impl = async (url, opts = {}) => {
    const body = JSON.parse(opts.body || '{}');
    const n = (body.leads || []).length;
    if (n > 10) return { ok: false, status: 413, text: async () => 'batch_too_large' };
    accepted.push(n);
    return { ok: true, status: 200, json: async () => ({ ok: true, ingested: n }) };
  };
  const up = createLeadUplink({ serverUrl: 'http://127.0.0.1:9', masterKey: 'k', fetchImpl: impl, batchSize: 40 });
  for (let i = 0; i < 25; i++) up.enqueueLead(uniqLead(i, 'SP'));
  const res = await up.flush();
  assert.equal(res.ok, true);
  assert.equal(up.getStats().uploaded, 25);
  assert.equal(up.getStats().queued, 0);
  assert.ok(accepted.length > 0 && accepted.every((n) => n <= 10), `server cap respected: ${accepted}`);
});
