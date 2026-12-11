'use strict';

/**
 * server/scripts/tests/store.test.js
 * saveVendorsBulk durability + idempotency contract (Step 3 bulk ingestion):
 *   - 100-lead bulk ingest creates + session-binds every lead
 *   - re-ingest is idempotent (no duplicates, created stays 0)
 *   - cross-session re-ingest merges into the existing canonical lead
 *   - invalid leads are skipped with an accurate counter
 *   - flushSync() durably writes vendors_journal.jsonl (one JSONL line/lead)
 * Isolated: STORAGE_ROOT points at a fresh temp dir (set before require).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.STORAGE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gomandap-store-'));

const store = require('../../src/store');

const JOURNAL_FILE = path.join(process.env.STORAGE_ROOT, 'default', 'db', 'vendors_journal.jsonl');

// 100 genuinely distinct businesses (adjective x noun unique pairs) so the
// intentional brand-core campus merge cannot collapse the batch.
const ADJ = ['amber', 'brisk', 'cedar', 'dune', 'ember', 'flint', 'grove', 'hazel', 'ivory', 'jade'];
const NOUN = ['anchor', 'beacon', 'compass', 'delta', 'eagle', 'falcon', 'granite', 'harbor', 'iris', 'jetty'];

function bulkLeads(prefix, count = 100) {
  const leads = [];
  for (let i = 0; i < count; i++) {
    leads.push({
      placeId: `${prefix}Place_${i}`,
      name: `${ADJ[i % 10]} ${NOUN[Math.floor(i / 10)]} Photography`,
      city: 'Mumbai',
      country: 'IN',
      lat: 19.0 + (i % 10) * 0.01,
      lng: 72.8 + Math.floor(i / 10) * 0.01,
      address: `${100 + i} Store Road, Mumbai`,
      category: 'Photographers',
      phone: `+91 97${String(10000 + i).slice(-5)}${String(1000 + i).slice(-4)}`,
      email: `store${prefix}${i}@shootbox.test`
    });
  }
  return leads;
}

test.after(() => {
  try { store.closeStore(); } catch (_) { }
  try { fs.rmSync(process.env.STORAGE_ROOT, { recursive: true, force: true }); } catch (_) { }
});

// ---------------------------------------------------------------------------
test('bulk ingest of 100 leads creates and session-binds every lead', () => {
  const leads = bulkLeads('SA');
  const t0 = process.hrtime.bigint();
  const res = store.saveVendorsBulk(leads, 'store_sess_a');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(res.ingested, 100);
  assert.equal(res.created, 100);
  assert.equal(res.merged, 0);
  assert.equal(res.skipped, 0);
  assert.ok(ms < 5000, `bulk ingest of 100 leads must stay under 5s, took ${ms.toFixed(1)}ms`);

  const stored = store.getVendorsBySession('store_sess_a');
  assert.equal(stored.length, 100, 'all 100 leads must be retrievable by session');
  const ids = new Set(stored.map((l) => l.id));
  assert.equal(ids.size, 100, 'lead ids must be unique');
  assert.equal(store.getSessionLeadCount('store_sess_a'), 100);
});

test('re-ingest of the same batch is idempotent (no duplicates)', () => {
  const res = store.saveVendorsBulk(bulkLeads('SA'), 'store_sess_a');
  assert.equal(res.created, 0, 're-ingest must not create new leads');
  assert.equal(res.ingested, 100, 'every lead is still acknowledged as ingested');
  assert.equal(store.getVendorsBySession('store_sess_a').length, 100, 'session must not accumulate duplicates');
  assert.equal(store.getSessionLeadCount('store_sess_a'), 100);
});

test('cross-session re-ingest merges into the existing canonical lead', () => {
  const res = store.saveVendorsBulk(bulkLeads('SA', 3), 'store_sess_b');
  assert.equal(res.created, 0, 'same placeIds must merge, not create');
  assert.equal(res.ingested, 3);
  const sessB = store.getVendorsBySession('store_sess_b');
  assert.equal(sessB.length, 3);
  for (const lead of sessB) {
    assert.ok(Array.isArray(lead.sessionIds) && lead.sessionIds.includes('store_sess_a'),
      `merged lead must reference the original session: ${lead.name}`);
  }
});

test('invalid leads are skipped with an accurate counter', () => {
  // Unique name+city+phone so the nc:/bc:/ph: dedupe keys cannot merge it
  // into an existing lead — it must be created fresh.
  const fresh = {
    placeId: 'SBPlace_fresh',
    name: 'Zephyr Quartz Interiors',
    city: 'Pune',
    country: 'IN',
    category: 'Photographers',
    phone: '+91 98222 23333'
  };
  const res = store.saveVendorsBulk([null, {}, { name: '' }, fresh], 'store_sess_c');
  assert.equal(res.skipped, 3, 'null, empty object and nameless lead must be skipped');
  assert.equal(res.created, 1);
  assert.equal(res.ingested, 1);
  assert.equal(res.merged, 0);
});

test('flushSync durably writes the vendor journal (one JSONL line per lead)', () => {
  store.flushSync();
  assert.ok(fs.existsSync(JOURNAL_FILE), `journal must exist at ${JOURNAL_FILE}`);
  const lines = fs.readFileSync(JOURNAL_FILE, 'utf8').split('\n').filter(Boolean);
  // 100 (sess_a) + 1 fresh (sess_c) unique canonical leads; sess_b re-ingest
  // merged into existing ones and added nothing new.
  assert.equal(lines.length, 101, `journal must hold exactly the 101 unique leads (got ${lines.length})`);
  const first = JSON.parse(lines[0]);
  assert.ok(first.name && first.id, 'journal lines must be persisted leads with name+id');
  const stats = store.getStoreStats();
  assert.equal(stats.hotLeads, 101, `hot store must hold all 101 leads, got ${stats.hotLeads}`);
});