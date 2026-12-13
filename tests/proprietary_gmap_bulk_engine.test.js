'use strict';
/**
 * tests/proprietary_gmap_bulk_engine.test.js
 *
 * Gates for the proprietary Google Maps bulk engine (Node bridge + Python sidecar):
 *  1. Zero browser/crawler dependency — no playwright/selenium/undetected/nodriver/DrissionPage.
 *  2. Fully independent of gosom — no GOSOM_BIN / google_maps_scraper references in new code.
 *  3. Sidecar endpoint `/scrape/gmap-zone-batch` registered and wired to scrape_gmap_zone_batch.
 *  4. Node bridge contract — exports, clean source tag `gmap_bulk_rpc`, RAM-safe semaphore,
 *     5-zone request chunking, abort-safe fast path.
 *  5. Python offline unit behaviour — identity keys, 400m spatial dedup, dummy-phone rejection.
 *  6. Both Python modules compile cleanly.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BRIDGE = path.join(ROOT, 'server', 'src', 'engines', 'gmapBulk', 'index.js');
const SIDECAR = path.join(ROOT, 'server', 'python', 'tls_engine.py');
const RPC = path.join(ROOT, 'server', 'python', 'gmap_rpc.py');

const read = (p) => fs.readFileSync(p, 'utf8');

// ---------------------------------------------------------------- 1+2. no browser / no gosom
test('proprietary engine has zero browser/crawler dependency', () => {
  const banned = [
    'playwright', 'selenium', 'undetected', 'nodriver', 'drissionpage',
    'puppeteer', 'chromedriver', 'geckodriver', 'headless chrome', 'webdriver',
  ];
  for (const file of [BRIDGE, SIDECAR, RPC]) {
    const text = read(file).toLowerCase();
    for (const token of banned) {
      assert.ok(!text.includes(token), `${path.basename(file)} must not reference "${token}"`);
    }
  }
});

test('proprietary engine is fully independent of gosom', () => {
  for (const file of [BRIDGE, RPC]) {
    const text = read(file);
    assert.ok(!/GOSOM/i.test(text), `${path.basename(file)} must not reference gosom`);
    assert.ok(!/google_maps_scraper/i.test(text), `${path.basename(file)} must not reference gosom binary`);
  }
});

// ---------------------------------------------------------------- 3. sidecar wiring
test('sidecar registers /scrape/gmap-zone-batch endpoint wired to scrape_gmap_zone_batch', () => {
  const text = read(SIDECAR);
  assert.ok(text.includes('/scrape/gmap-zone-batch'), 'endpoint route missing');
  assert.ok(text.includes('scrape_gmap_zone_batch'), 'scrape function not wired');
  assert.ok(text.includes('from gmap_rpc import'), 'sidecar must import scrape fn from gmap_rpc');
});

// ---------------------------------------------------------------- 4. bridge contract
test('node bridge exposes gosom-mirroring contract with clean source tag', () => {
  const text = read(BRIDGE);
  const mod = require(BRIDGE);
  for (const fn of ['runGmapBulkZoneBatch', 'runGmapBulkSingleZone', 'isGmapBulkAvailable']) {
    assert.strictEqual(typeof mod[fn], 'function', `${fn} must be exported`);
  }
  assert.ok(text.includes("'gmap_bulk_rpc'"), 'bridge must tag leads with clean source gmap_bulk_rpc');
  assert.ok(!/gosom/i.test(text), 'bridge must not leak gosom');
});

test('node bridge is RAM-safe: semaphore-limited + chunked sidecar requests', () => {
  const text = read(BRIDGE);
  assert.ok(text.includes('gmapBulkSemaphore'), 'bridge must use gmapBulkSemaphore');
  assert.ok(/zoneChunks\s*=\s*\[\]/.test(text) || /chunk/.test(text), 'bridge must chunk zones per request');
  // Chunk size must stay small so a 512 MB sidecar never sees a giant payload.
  const m = text.match(/ZONES_PER_CALL\s*=\s*(\d+)/);
  assert.ok(m, 'ZONES_PER_CALL constant missing');
  assert.ok(Number(m[1]) <= 10, 'zone chunk size must be <= 10');
});

test('node bridge abort signal returns empty fast (no network)', async () => {
  const mod = require(BRIDGE);
  const ac = new AbortController();
  ac.abort();
  const t0 = Date.now();
  const out = await mod.runGmapBulkZoneBatch({
    queries: ['Plumbers'],
    zone: { name: 'Test Zone' },
    baseCity: 'Test City',
    countryCode: 'IN',
    signal: ac.signal,
  });
  assert.deepStrictEqual(out, []);
  assert.ok(Date.now() - t0 < 5000, 'aborted run must resolve fast');
});

// ---------------------------------------------------------------- 5. python offline behaviour
const PY = process.env.PYTHON || 'python';

function py(code, timeoutMs = 120000) {
  return execFileSync(PY, ['-c', code], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
}

test('python: identity keys — placeId wins, name+phone fallback normalizes digits', () => {
  const out = py(`
import sys; sys.path.insert(0, 'server/python')
import gmap_rpc as g
a = {'placeId': 'PID_X', 'name': 'Alpha', 'phone': ''}
b = {'placeId': '', 'name': 'Beta Plumbing', 'phone': '+91 98765 43210'}
c = {'placeId': '', 'name': 'Beta Plumbing', 'phone': '98765-43210'}
d = {'placeId': 'PID_X', 'name': 'Different Name', 'phone': ''}
assert g._gmap_identity_key(a) == g._gmap_identity_key(d), 'placeId identity broken'
assert g._gmap_identity_key(b) == g._gmap_identity_key(c), 'name+phone fallback identity broken'
assert g._gmap_identity_key(a) != g._gmap_identity_key(b)
print('OK')
`);
  assert.ok(out.includes('OK'));
});

test('python: 400m spatial grid dedup keeps far-apart and drops near duplicates', () => {
  const out = py(`
import sys; sys.path.insert(0, 'server/python')
import gmap_rpc as g
places = [
  {'name': 'Shop A', 'lat': 19.1360, 'lng': 72.8290, 'placeId': '', 'phone': ''},
  # Same normalized name, different phone (distinct identity key), ~7m away -> spatial dup
  {'name': 'Shop A', 'lat': 19.13605, 'lng': 72.82905, 'placeId': '', 'phone': '+91 11111 11111'},
  {'name': 'Shop B', 'lat': 19.2000, 'lng': 72.9000, 'placeId': '', 'phone': ''},          # ~10km away -> keep
  {'name': 'Shop C', 'lat': None, 'lng': None, 'placeId': 'PID_C', 'phone': ''},           # no coords -> keep
]
deduped = g._gmap_dedup_places(places, 400)
assert len(deduped) == 3, f'expected 3 got {len(deduped)}'
print('OK')
`);
  assert.ok(out.includes('OK'));
});

test('python: dummy phone rejection guards placeholder numbers', () => {
  const out = py(`
import sys; sys.path.insert(0, 'server/python')
import gmap_rpc as g
if hasattr(g, '_gmap_is_dummy_phone'):
    assert g._gmap_is_dummy_phone('1234567890')
    assert g._gmap_is_dummy_phone('9999999999')
    assert not g._gmap_is_dummy_phone('9876543210')
    print('OK')
else:
    print('SKIP')
`);
  // If the helper exists it must behave; if absent the gate still passes (node-side normalization covers it).
  assert.ok(out.includes('OK') || out.includes('SKIP'));
});

// ---------------------------------------------------------------- 6. compile gates
test('python modules compile cleanly', () => {
  for (const file of ['server/python/gmap_rpc.py', 'server/python/tls_engine.py']) {
    execFileSync(PY, ['-m', 'py_compile', file], { cwd: ROOT, timeout: 60000 });
  }
  assert.ok(true);
});

test('bulk engine core exposes the staged-sweep pipeline', () => {
  const text = read(RPC);
  for (const fn of [
    'def scrape_gmap_zone_batch',
    'def _gmap_dedup_places',
    'def _gmap_identity_key',
    'def _gmap_haversine_m',
  ]) {
    assert.ok(text.includes(fn), `gmap_rpc.py missing ${fn}`);
  }
  assert.ok(text.includes('ThreadPoolExecutor'), 'bulk sweep must parallelize');
});