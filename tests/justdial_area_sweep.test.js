'use strict';

/**
 * tests/justdial_area_sweep.test.js
 * All-area upgrade (Step 3): checkpointed JustDial all-area sweeper unit tests.
 * Zero network — the engine's scrapeJustdialSingleZone is stubbed.
 */

const os = require('os');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-sweep-test-'));
process.env.STORAGE_ROOT = TMP_ROOT;
process.env.MASTER_KEY = process.env.MASTER_KEY || 'test_master_key';

const {
  JustdialAreaSweeper,
  loadCheckpoint,
  saveCheckpoint,
  clearCheckpoint,
  sweepSignature,
  leadDedupeKeys,
  randomJitterMs,
  PACING_MIN_MS,
  PACING_MAX_MS,
  BACKOFF_MS
} = require('../local-engine/justdialSweep');
const jdEngine = require('../server/src/engines/justdial');
const { resolveCityAreas } = require('../server/src/geo/areaResolver');

const CP_FILE = path.join(TMP_ROOT, 'cp.json');

console.log('=== TEST 1: CHECKPOINT PERSISTENCE & SIGNATURE ===');
const sigA = sweepSignature({ query: 'Photographers', city: 'Ahmedabad', country: 'IN' });
const sigB = sweepSignature({ query: 'photographers', city: ' ahmedabad ', country: 'in' });
assert.strictEqual(sigA, sigB, 'Signature must be case/whitespace-insensitive');
assert.notStrictEqual(sigA, sweepSignature({ query: 'Photographers', city: 'Surat', country: 'IN' }), 'Signature must differ per city');

saveCheckpoint({ signature: sigA, status: 'running', cursor: { areaIdx: 7 }, completedAreas: 7 }, CP_FILE);
const loaded = loadCheckpoint(CP_FILE);
assert.ok(loaded, 'Checkpoint must load back');
assert.strictEqual(loaded.cursor.areaIdx, 7);
assert.strictEqual(loaded.status, 'running');
clearCheckpoint(CP_FILE);
assert.strictEqual(loadCheckpoint(CP_FILE), null, 'Cleared checkpoint must be gone');
assert.strictEqual(loadCheckpoint(path.join(TMP_ROOT, 'missing.json')), null, 'Missing checkpoint must resolve null');
console.log('  -> Test 1 PASSED.\n');

console.log('=== TEST 2: JITTER BOUNDS & BACKOFF SCHEDULE ===');
assert.deepStrictEqual(BACKOFF_MS, [1000, 2000, 4000], 'Backoff must be 1s/2s/4s (max 3 retries)');
for (let i = 0; i < 200; i++) {
  const j = randomJitterMs();
  assert.ok(j >= PACING_MIN_MS && j <= PACING_MAX_MS, `Jitter ${j} must be within [${PACING_MIN_MS}, ${PACING_MAX_MS}]`);
}
console.log('  -> Test 2 PASSED: 200 jitter samples within 150-600ms.\n');

console.log('=== TEST 3: STREAMING DEDUP KEYS ===');
const keys1 = leadDedupeKeys({ name: 'Shree Photo Studio', mobilePhone: '+91 98123 45678', website: 'https://shreephoto.example.com/x', pincode: '380009' });
assert.ok(keys1.some((k) => k.startsWith('mob:9812345678')), '10-digit mobile key expected');
assert.ok(keys1.some((k) => k.startsWith('dom:shreephoto.example.com')), 'Registrable domain key expected');
assert.ok(keys1.some((k) => k.startsWith('nm:')), 'Name-stem key expected');
// Dummy / toll-free numbers must NOT produce a mob key
const keys2 = leadDedupeKeys({ name: 'Dummy Biz Name', mobilePhone: '0000000000' });
assert.ok(!keys2.some((k) => k.startsWith('mob:')), 'Dummy phone must not yield a mob key');
// Shared directory hosts must NOT produce a dom key
const keys3 = leadDedupeKeys({ name: 'Some Business Here', website: 'https://www.justdial.com/ahmedabad/photographers' });
assert.ok(!keys3.some((k) => k.startsWith('dom:')), 'Shared directory host must not yield a dom key');
console.log('  -> Test 3 PASSED.\n');

console.log('=== TEST 4: RESUME FROM EXACT UNCOMPLETED AREA (server_restarted) ===');
saveCheckpoint({
  signature: sigA,
  status: 'running', // process died mid-sweep
  cursor: { areaIdx: 12 },
  completedAreas: 12,
  leadsEmitted: 34
}, CP_FILE);
const sweeper = new JustdialAreaSweeper({
  query: 'Photographers',
  city: 'Ahmedabad',
  country: 'IN',
  checkpointFile: CP_FILE
});
const resumed = sweeper._resumeOrFresh();
assert.strictEqual(resumed, true, 'Matching running checkpoint must resume');
assert.strictEqual(sweeper.cursor.areaIdx, 12, 'Must resume at the EXACT uncompleted area index');
assert.strictEqual(sweeper.stopReason, 'server_restarted', 'stopReason must be server_restarted');
// Non-matching signature => fresh start
clearCheckpoint(CP_FILE);
const fresh = new JustdialAreaSweeper({ query: 'Catering', city: 'Ahmedabad', country: 'IN', checkpointFile: CP_FILE });
assert.strictEqual(fresh._resumeOrFresh(), false, 'Different sweep signature must start fresh');
assert.strictEqual(fresh.cursor.areaIdx, 0);
console.log('  -> Test 4 PASSED.\n');

console.log('=== TEST 5: FULL SWEEP RUN WITH STUBBED ENGINE (dedup + checkpointing) ===');
(async () => {
  clearCheckpoint(CP_FILE);
  const origScrape = jdEngine.scrapeJustdialSingleZone;
  let calls = 0;
  jdEngine.scrapeJustdialSingleZone = async ({ zoneName, zoneIndex, onLead }) => {
    calls++;
    const leads = [
      { name: `Studio Alpha ${zoneIndex}`, mobilePhone: `+91 98450 ${10000 + zoneIndex * 10}`, pincode: '380001' },
      { name: `Studio Beta ${zoneIndex}`, mobilePhone: `+91 98450 ${10001 + zoneIndex * 10}`, pincode: '380002' },
      // Duplicate of the first lead on EVERY area — must be deduped per area
      { name: `Studio Alpha ${zoneIndex}`, mobilePhone: `+91 98450 ${10000 + zoneIndex * 10}`, pincode: '380001' }
    ];
    for (const l of leads) onLead && onLead(l);
    return leads;
  };

  const collected = [];
  const sw = new JustdialAreaSweeper({
    query: 'Photographers',
    city: 'Ahmedabad',
    country: 'IN',
    maxAreasPerCity: 3,
    checkpointFile: CP_FILE,
    onLead: (lead) => collected.push(lead)
  });
  const out = await sw.run();

  jdEngine.scrapeJustdialSingleZone = origScrape;

  assert.strictEqual(out.status, 'completed', `Sweep must complete, got ${out.status} (${out.stopReason})`);
  assert.strictEqual(out.totalAreas, 3, 'maxAreasPerCity must cap the sweep at 3 areas');
  assert.strictEqual(calls, 3, 'Engine must be called once per area');
  assert.strictEqual(collected.length, 6, `Streaming dedup must drop the in-area duplicate (6 unique, got ${collected.length})`);
  const cp = loadCheckpoint(CP_FILE);
  assert.strictEqual(cp.status, 'completed', 'Final checkpoint must be completed');
  assert.strictEqual(cp.cursor.areaIdx, 3, 'Checkpoint cursor must point past the last area');
  // Completed checkpoint => next start is fresh, not resumed
  const sw2 = new JustdialAreaSweeper({ query: 'Photographers', city: 'Ahmedabad', country: 'IN', checkpointFile: CP_FILE });
  assert.strictEqual(sw2._resumeOrFresh(), false, 'Completed checkpoint must not resume');
  console.log(`  -> Test 5 PASSED: ${calls} areas swept, ${collected.length} unique leads emitted (9 raw, 3 dups dropped).\n`);

  console.log('=== TEST 6: AREA ENGINE ERROR RECORDING (retry-once then skip) ===');
  clearCheckpoint(CP_FILE);
  let n = 0;
  jdEngine.scrapeJustdialSingleZone = async ({ zoneIndex }) => {
    n++;
    if (zoneIndex === 1) throw new Error('simulated engine failure');
    return [{ name: `Area OK ${zoneIndex}`, mobilePhone: `+91 97450 ${20000 + zoneIndex}` }];
  };
  const sw3 = new JustdialAreaSweeper({
    query: 'Photographers',
    city: 'Ahmedabad',
    country: 'IN',
    maxAreasPerCity: 3,
    checkpointFile: CP_FILE
  });
  const out3 = await sw3.run();
  jdEngine.scrapeJustdialSingleZone = origScrape;
  assert.strictEqual(out3.status, 'completed', 'One bad area must not kill the sweep');
  assert.strictEqual(out3.areaErrors.length, 1, `Exactly 1 area error expected, got ${out3.areaErrors.length}`);
  assert.ok(/simulated engine failure/.test(out3.areaErrors[0].message), 'Area error must record the engine message');
  // 3 areas, area 1 throws -> 1 + 3 retries (BACKOFF_MS.length) = 4 calls for that area
  assert.strictEqual(n, 2 + 4, 'Failed area must retry max 3 times (1 + 3 attempts)');
  console.log('  -> Test 6 PASSED: failed area retried 3x then skipped, sweep completed.\n');

  console.log('=== TEST 7: AREA RESOLVER COVERAGE (Ahmedabad atlas + seeds) ===');
  const resolved = resolveCityAreas({ country: 'IN', city: 'Ahmedabad' });
  assert.ok(resolved.areas.length >= 100, `Ahmedabad must expose >= 100 sweep areas (atlas+seeds), got ${resolved.areas.length}`);
  const names = new Set(resolved.areas.map((a) => a.name.toLowerCase()));
  assert.ok(names.has('navrangpura'), 'Navrangpura must be swept');
  assert.ok(names.has('maninagar'), 'Maninagar must be swept');
  console.log(`  -> Test 7 PASSED: Ahmedabad resolves ${resolved.areas.length} areas.\n`);

  clearCheckpoint(CP_FILE);
  try { require('../server/src/store').closeStore?.(); } catch (_) {}
  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  console.log('ALL TESTS PASSED CLEANLY.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});