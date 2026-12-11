'use strict';
// Zone-plan Step 4 suite — local-engine/engineProbe.js.
// 1. probeAllEngines: wiring probes with aborted signals must report ok for
//    healthy exports and 'down' for throwing ones — zero network I/O.
// 2. EngineBreaker: threshold consecutive failures -> degraded (skipped);
//    re-enabled after `reEnableAfter` successes while open.
// 3. zeroLeadRecheck: gmap 0 leads + other-engine leads -> true (recheck).
// Run: node --test local-engine/tests/engineProbe.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROBE_PATH = path.resolve(__dirname, '..', 'engineProbe.js');

// --- stub injection (mocked transport: engines never touch the network) ----
const stubs = [];
function stubModule(request, exports) {
  const filename = require.resolve(request, { paths: [path.dirname(PROBE_PATH)] });
  require.cache[filename] = { id: filename, filename, loaded: true, exports, paths: [] };
  stubs.push(filename);
  return filename;
}

function installEngineStubs({ gmap, directories, social } = {}) {
  stubModule('../server/src/engines/gmapDirect', {
    scrapeDirectGoogleMapsBatch: gmap || (async () => [])
  });
  stubModule('../server/src/engines/directories', {
    scrapeSovereignSingleZone: directories || (async () => [])
  });
  stubModule('../server/src/engines/socialDork', {
    scrapeSocialDorks: social || (async () => ({}))
  });
}

function freshProbeModule() {
  delete require.cache[PROBE_PATH];
  return require(PROBE_PATH);
}

// --- probeAllEngines -------------------------------------------------------

test('probeAllEngines: healthy exports report ok with zero network I/O', async () => {
  let gmapCalledWithAbortedSignal = false;
  installEngineStubs({
    gmap: async ({ signal }) => { gmapCalledWithAbortedSignal = Boolean(signal?.aborted); return []; },
    directories: async ({ signal }) => { assert.ok(signal?.aborted, 'directories probe uses aborted signal'); return []; },
    social: async ({ signal }) => { assert.ok(signal?.aborted, 'social probe uses aborted signal'); return {}; }
  });
  const { probeAllEngines } = freshProbeModule();
  const t0 = Date.now();
  const result = await probeAllEngines();
  const ms = Date.now() - t0;

  assert.deepEqual(Object.keys(result).sort(), ['directories', 'gmapDirect', 'socialDorks']);
  for (const engine of ['gmapDirect', 'directories', 'socialDorks']) {
    assert.equal(result[engine].status, 'ok', `${engine} should be ok`);
    assert.equal(result[engine].error, '');
  }
  assert.ok(gmapCalledWithAbortedSignal, 'gmap probe passes an aborted signal (short-circuits before I/O)');
  assert.ok(ms < 1000, `probe suite took ${ms}ms (budget 1000ms — must be near-instant, no network)`);
});

test('probeAllEngines: throwing engine reports down, healthy ones still ok', async () => {
  installEngineStubs({
    gmap: async () => { throw new Error('gmap wiring broken'); },
    directories: async () => [],
    social: async () => ({})
  });
  const { probeAllEngines } = freshProbeModule();
  const result = await probeAllEngines();
  assert.equal(result.gmapDirect.status, 'down');
  assert.match(result.gmapDirect.error, /gmap wiring broken/);
  assert.equal(result.directories.status, 'ok');
  assert.equal(result.socialDorks.status, 'ok');
});

test('probeAllEngines: engine filter probes only the requested engines', async () => {
  installEngineStubs({});
  const { probeAllEngines } = freshProbeModule();
  const result = await probeAllEngines({ engines: ['gmapDirect'] });
  assert.deepEqual(Object.keys(result), ['gmapDirect']);
});

// --- EngineBreaker ----------------------------------------------------------

test('EngineBreaker: degrades after threshold consecutive failures', () => {
  const { EngineBreaker } = freshProbeModule();
  const changes = [];
  const b = new EngineBreaker({ threshold: 3, reEnableAfter: 2, onStateChange: (e, s) => changes.push([e, s]) });
  assert.equal(b.isSkipped('gmapDirect'), false);
  b.recordFailure('gmapDirect');
  b.recordFailure('gmapDirect');
  assert.equal(b.isSkipped('gmapDirect'), false, 'not yet at threshold');
  b.recordFailure('gmapDirect');
  assert.equal(b.isSkipped('gmapDirect'), true, 'degraded at threshold');
  assert.deepEqual(changes, [['gmapDirect', 'degraded']]);
});

test('EngineBreaker: success resets the consecutive-failure streak', () => {
  const { EngineBreaker } = freshProbeModule();
  const b = new EngineBreaker({ threshold: 3 });
  b.recordFailure('directories');
  b.recordFailure('directories');
  b.recordSuccess('directories');
  b.recordFailure('directories');
  b.recordFailure('directories');
  assert.equal(b.isSkipped('directories'), false, 'streak reset by success prevents degradation');
});

test('EngineBreaker: degraded engine goes half-open after reEnableAfter zones, ok on trial success', () => {
  const { EngineBreaker } = freshProbeModule();
  const changes = [];
  const b = new EngineBreaker({ threshold: 2, reEnableAfter: 3, onStateChange: (e, s) => changes.push([e, s]) });
  b.recordFailure('socialDorks');
  b.recordFailure('socialDorks');
  assert.equal(b.isSkipped('socialDorks'), true);
  // Zone-based half-open: reEnableAfter zones must elapse before a trial runs.
  b.noteZone();
  b.noteZone();
  assert.equal(b.isSkipped('socialDorks'), true, 'still degraded before reEnableAfter zones');
  assert.equal(b.isHalfOpen('socialDorks'), false);
  b.noteZone();
  assert.equal(b.isHalfOpen('socialDorks'), true, 'half-open after reEnableAfter zones');
  assert.equal(b.isSkipped('socialDorks'), false, 'half-open engine is allowed a trial zone');
  // Trial zone survives -> fully re-enabled.
  b.recordSuccess('socialDorks');
  assert.equal(b.getStatuses().socialDorks, 'ok');
  assert.deepEqual(changes, [['socialDorks', 'degraded'], ['socialDorks', 'half-open'], ['socialDorks', 'ok']]);
});

test('EngineBreaker: failed half-open trial re-degrades immediately', () => {
  const { EngineBreaker } = freshProbeModule();
  const b = new EngineBreaker({ threshold: 2, reEnableAfter: 2 });
  b.recordFailure('gmapDirect');
  b.recordFailure('gmapDirect');
  b.noteZone();
  b.noteZone(); // -> half-open (reEnableAfter: 2)
  assert.equal(b.isHalfOpen('gmapDirect'), true);
  b.recordFailure('gmapDirect'); // trial failed
  assert.equal(b.isSkipped('gmapDirect'), true, 're-degraded after failed trial');
  assert.equal(b.isHalfOpen('gmapDirect'), false);
  // Zone wait restarts from zero after re-degradation.
  b.noteZone();
  assert.equal(b.isSkipped('gmapDirect'), true, 'zone wait restarted after re-degradation');
});

test('EngineBreaker: breakers are independent per engine', () => {
  const { EngineBreaker } = freshProbeModule();
  const b = new EngineBreaker({ threshold: 2 });
  b.recordFailure('gmapDirect');
  b.recordFailure('gmapDirect');
  assert.equal(b.isSkipped('gmapDirect'), true);
  assert.equal(b.isSkipped('directories'), false);
  assert.equal(b.isSkipped('socialDorks'), false);
});

// --- zeroLeadRecheck ---------------------------------------------------------

test('zeroLeadRecheck: gmap 0 leads + directory leads -> recheck true', () => {
  const { zeroLeadRecheck } = freshProbeModule();
  assert.equal(zeroLeadRecheck({ gmapDirect: 0, directories: 5, socialDorks: 0 }), true);
  assert.equal(zeroLeadRecheck({ gmapDirect: 0, directories: 0, socialDorks: 2 }), true);
});

test('zeroLeadRecheck: gmap found leads, or nobody found leads -> false', () => {
  const { zeroLeadRecheck } = freshProbeModule();
  assert.equal(zeroLeadRecheck({ gmapDirect: 3, directories: 5 }), false);
  assert.equal(zeroLeadRecheck({ gmapDirect: 0, directories: 0, socialDorks: 0 }), false);
  assert.equal(zeroLeadRecheck({}), false);
});

test.after(() => {
  for (const f of stubs) delete require.cache[f];
  delete require.cache[PROBE_PATH];
});