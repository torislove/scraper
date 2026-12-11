'use strict';
// Zone-plan Step 1 + Step 3 suite — local-engine/zoneRunner.js.
// Step 1: zone failures are NEVER silently swallowed — every engine rejection
// must surface as a 'zoneError' event, appear in progress/status payloads,
// and be reflected in getStatus().
// Step 3: parallel chunk fan-out — ALL categoryChunks (not just [0]) must
// reach the gmap batch engine, and the FULL subcategory list (not a slice(0,8))
// must reach scrapeSovereignSingleZone. Engines are stubbed via require.cache.
// Run: node --test local-engine/tests/zoneRunner.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Step 4: keep the retry-once backoff tiny in tests (prod default is 5000ms).
process.env.LOCAL_ZONE_RETRY_DELAY_MS = '10';

const ZONE_RUNNER_PATH = path.resolve(__dirname, '..', 'zoneRunner.js');

// --- stub injection -------------------------------------------------------
function stubModule(fromModule, request, exports) {
  const filename = require.resolve(request, { paths: [path.dirname(fromModule)] });
  require.cache[filename] = { id: filename, filename, loaded: true, exports, paths: [] };
  return filename;
}

const stubs = [];
function installStubs({ gmapImpl, directoriesImpl, socialImpl, plan } = {}) {
  const basePlan = {
    query: 'plumbers',
    locationName: 'Testville',
    country: 'IN',
    scope: 'city',
    totalZones: 2,
    categoriesCount: 1,
    queriesToRun: ['plumbers', 'drain cleaning'],
    specificity: { intentType: 'service' },
    dispatchPackets: [
      { zoneName: 'ZoneA', lat: 16.4, lng: 78.2, radiusKm: 3, categoryChunks: [['plumbers']], gmapPages: 1, gmapSecondaryPages: 0 },
      { zoneName: 'ZoneB', lat: 16.45, lng: 78.25, radiusKm: 3, categoryChunks: [['drain cleaning']], gmapPages: 1, gmapSecondaryPages: 0 }
    ]
  };
  const finalPlan = plan ? { ...basePlan, ...plan } : basePlan;
  stubModule(ZONE_RUNNER_PATH, '../server/src/services/dispatchPlanner', {
    prepareCategoryZoneDispatch: async (input) => ({
      locationName: input.location,
      country: input.country,
      ...finalPlan,
      query: input.query
    })
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/services/concurrency', { applyResourceProfile: () => {} });
  // Deterministic single-worker execution for order-sensitive Step 4 tests.
  stubModule(ZONE_RUNNER_PATH, './hardwareProfile', {
    getLocalSystemRamProfile: () => ({
      tier: 'local_6gb_ultraturbo', heapTargetMb: 6144, osTotalGb: 8,
      zoneConcurrency: 1, gmapDirectConcurrency: 3
    })
  });
  stubModule(ZONE_RUNNER_PATH, './leadUplink', {
    createLeadUplink: () => ({
      initRemoteSession: async () => {},
      enqueueLead: () => {},
      flush: async () => ({ stats: { sent: 0, enabled: false } }),
      getStats: () => ({ enabled: false, sent: 0 })
    })
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/taxonomy/classifier', {
    classifyQuery: () => ({ intentType: 'service' }),
    passesUniversalPurityGate: () => true
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/engines/gmapDirect', {
    scrapeDirectGoogleMapsBatch: gmapImpl || (async () => { throw new Error('gmap boom'); })
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/engines/directories', {
    scrapeSovereignSingleZone: directoriesImpl || (async () => { throw new Error('directories boom'); })
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/engines/socialDork', {
    scrapeSocialDorks: socialImpl || (async () => { throw new Error('social boom'); })
  });
  stubs.push(
    ...[
      require.resolve('../server/src/services/dispatchPlanner', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('../server/src/services/concurrency', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('./hardwareProfile', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('./leadUplink', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('../server/src/taxonomy/classifier', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('../server/src/engines/gmapDirect', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('../server/src/engines/directories', { paths: [path.dirname(ZONE_RUNNER_PATH)] }),
      require.resolve('../server/src/engines/socialDork', { paths: [path.dirname(ZONE_RUNNER_PATH)] })
    ]
  );
}

function freshRunner() {
  delete require.cache[ZONE_RUNNER_PATH];
  const { LocalZoneRunner } = require(ZONE_RUNNER_PATH);
  return new LocalZoneRunner();
}

function collectEvents(runner) {
  const events = [];
  runner.on('event', (ev) => events.push(ev));
  return events;
}

const waitStatus = (events, timeoutMs = 8000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for status event')), timeoutMs);
    const iv = setInterval(() => {
      const st = events.find((e) => e.type === 'status');
      if (st) { clearInterval(iv); clearTimeout(timer); resolve(st); }
    }, 20);
  });

const startArgs = { query: 'plumbers', location: 'Testville', country: 'IN', targetServerUrl: '' };

// --- tests -----------------------------------------------------------------

test('all engines failing in a zone surfaces zoneError events (never silent)', async () => {
  installStubs({});
  const runner = freshRunner();
  const events = collectEvents(runner);
  const { sessionId } = await runner.startSweep(startArgs);
  const status = await waitStatus(events);

  const zoneErrs = events.filter((e) => e.type === 'zoneError');
  // Step 4 retry-once: every zone is attempted twice when ALL its engines
  // reject, so 2 zones x 3 engines x 2 attempts = 12 surfaced errors.
  assert.equal(zoneErrs.length, 12, `expected 12 zone errors (2 zones x 3 engines x retry-once), got ${zoneErrs.length}`);
  const engines = new Set(zoneErrs.map((e) => e.engine));
  assert.deepEqual([...engines].sort(), ['directories', 'gmapDirect', 'socialDorks']);
  for (const e of zoneErrs) {
    assert.ok(e.message && e.message.length > 0, 'error message must be non-empty');
    assert.ok(['ZoneA', 'ZoneB'].includes(e.zone), 'zone name attached');
    assert.equal(e.sessionId, sessionId);
  }
  assert.equal(status.failedZones, 12, 'final status reports failedZones');
  assert.ok(Array.isArray(status.zoneErrors) && status.zoneErrors.length > 0, 'final status carries zoneErrors sample');
  const st = runner.getStatus(sessionId);
  assert.equal(st.failedZones, 12, 'getStatus reports failedZones');
});

test('sweep still completes when every zone fails (no stall, no crash)', async () => {
  installStubs({});
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.equal(status.status, 'complete');
  assert.equal(status.completedZones, 2, 'both zones processed despite failures');
});

test('healthy engines produce zero zoneError events', async () => {
  installStubs({
    gmapImpl: async () => ({}),
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.equal(events.filter((e) => e.type === 'zoneError').length, 0, 'no errors on healthy run');
  assert.equal(status.failedZones, 0);
  assert.equal(status.status, 'complete');
});

test('single-engine failure is attributed to the correct engine name', async () => {
  installStubs({
    gmapImpl: async () => { throw new Error('only gmap fails'); },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  const zoneErrs = events.filter((e) => e.type === 'zoneError');
  assert.equal(zoneErrs.length, 2, 'one gmap failure per zone');
  assert.ok(zoneErrs.every((e) => e.engine === 'gmapDirect'));
  assert.ok(zoneErrs.every((e) => e.message.includes('only gmap fails')));
  assert.equal(status.failedZones, 2);
});

test('progress events carry failedZones counter', async () => {
  installStubs({});
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  await waitStatus(events); // wait for workers to finish before inspecting events
  const progress = events.filter((e) => e.type === 'progress');
  assert.ok(progress.length >= 2, 'progress emitted per zone');
  assert.ok(progress.every((p) => typeof p.failedZones === 'number'), 'progress carries failedZones');
});

test('timing budget: failing sweep (2 zones, stubbed engines) < 5s', async () => {
  installStubs({});
  const runner = freshRunner();
  const events = collectEvents(runner);
  const t0 = Date.now();
  await runner.startSweep(startArgs);
  await waitStatus(events);
  const ms = Date.now() - t0;
  assert.ok(ms < 5000, `sweep took ${ms}ms (budget 5000ms)`);
});

// --- Step 3: parallel chunk fan-out -----------------------------------------

const mkPacket = (zoneName, categoryChunks, extra = {}) => ({
  zoneName, lat: 16.4, lng: 78.2, radiusKm: 3, categoryChunks, gmapPages: 1, gmapSecondaryPages: 0, ...extra
});

test('Step 3: gmap receives every category chunk flattened, not just chunk[0]', async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `cat${i + 1}`);
  const gmapCalls = [];
  installStubs({
    plan: {
      queriesToRun: ten,
      totalZones: 1,
      dispatchPackets: [mkPacket('ZoneA', [ten.slice(0, 3), ten.slice(3, 6), ten.slice(6, 9), ten.slice(9)])]
    },
    gmapImpl: async (args) => { gmapCalls.push(args); return []; },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.equal(status.status, 'complete');
  assert.equal(gmapCalls.length, 1, 'exactly one batched gmap call per zone (fan-out consolidated, not per-chunk calls)');
  assert.deepEqual(gmapCalls[0].queries, ten, 'all 10 queries across 4 chunks reach gmap');
});

test('Step 3: flattened gmap queries are deduplicated', async () => {
  const gmapCalls = [];
  installStubs({
    plan: {
      queriesToRun: ['a', 'b', 'c'],
      totalZones: 1,
      dispatchPackets: [mkPacket('ZoneA', [['a', 'b'], ['b', 'c'], ['a']])]
    },
    gmapImpl: async (args) => { gmapCalls.push(args); return []; },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  await waitStatus(events);
  assert.deepEqual(gmapCalls[0].queries, ['a', 'b', 'c'], 'duplicates across chunks collapse');
});

test('Step 3: sovereign engine receives the FULL subcategory list (no slice(0,8) cap)', async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `sub${i + 1}`);
  const dirCalls = [];
  installStubs({
    plan: { queriesToRun: ten, totalZones: 1, dispatchPackets: [mkPacket('ZoneA', [ten.slice(0, 5)])] },
    gmapImpl: async () => [],
    directoriesImpl: async (args) => { dirCalls.push(args); return {}; },
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  await waitStatus(events);
  assert.equal(dirCalls.length, 1);
  assert.equal(dirCalls[0].subcategories.length, 10, 'queries beyond the 8th are no longer truncated');
  assert.deepEqual(dirCalls[0].subcategories, ten);
});

test('Step 3: empty categoryChunks falls back to the full queriesToRun list', async () => {
  const six = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6'];
  const gmapCalls = [];
  installStubs({
    plan: { queriesToRun: six, totalZones: 1, dispatchPackets: [mkPacket('ZoneA', [])] },
    gmapImpl: async (args) => { gmapCalls.push(args); return []; },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  await waitStatus(events);
  assert.deepEqual(gmapCalls[0].queries, six, 'no chunks → full query list used instead of slice(0,3)');
});

// --- Step 4: circuit breaker, retry-once, uncoveredZones, zero-lead recheck

const mkZones = (n) => Array.from({ length: n }, (_, i) =>
  mkPacket(`Zone${String(i + 1).padStart(2, '0')}`, [['plumbers']])
);

test('Step 4 retry-once: a zone whose engines all fail is retried and can recover', async () => {
  let gmapCalls = 0, dirCalls = 0, socialCalls = 0;
  installStubs({
    plan: { totalZones: 1, dispatchPackets: [mkPacket('ZoneA', [['plumbers']])] },
    gmapImpl: async () => { gmapCalls += 1; if (gmapCalls === 1) throw new Error('transient gmap outage'); return []; },
    directoriesImpl: async () => { dirCalls += 1; if (dirCalls === 1) throw new Error('transient dir outage'); return {}; },
    socialImpl: async () => { socialCalls += 1; if (socialCalls === 1) throw new Error('transient social outage'); return {}; }
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.equal(gmapCalls, 2, 'gmap retried exactly once');
  assert.equal(dirCalls, 2);
  assert.equal(socialCalls, 2);
  assert.equal(events.filter((e) => e.type === 'zoneError').length, 3, 'first-attempt failures still surfaced');
  assert.equal(status.status, 'complete');
  assert.deepEqual(status.uncoveredZones, [], 'recovered zone is not uncovered');
});

test('Step 4 circuit breaker: 5 consecutive failures degrade the engine and later zones skip it', async () => {
  let gmapCalls = 0;
  installStubs({
    plan: { totalZones: 6, dispatchPackets: mkZones(6) },
    gmapImpl: async () => { gmapCalls += 1; throw new Error('gmap permanently broken'); },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.equal(gmapCalls, 5, 'gmap invoked for zones 1-5 only');
  assert.equal(status.engineStates.gmapDirect, 'degraded');
  assert.equal(status.engineStates.directories, 'ok');
  assert.equal(status.completedZones, 6, 'sweep still completes with a degraded engine');
  const stateEvents = events.filter((e) => e.type === 'engineState');
  assert.ok(stateEvents.some((e) => e.engine === 'gmapDirect' && e.status === 'degraded'), 'engineState event emitted');
});

test('Step 4 circuit breaker: degraded engine re-enables after 10 zones via a half-open trial', async () => {
  let gmapCalls = 0;
  installStubs({
    plan: { totalZones: 16, dispatchPackets: mkZones(16) },
    gmapImpl: async () => { gmapCalls += 1; if (gmapCalls <= 5) throw new Error('gmap down'); return []; },
    directoriesImpl: async () => ({}),
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  // Zones 1-5 fail (degrade during zone 5), 6-14 skipped, zone 15 is the
  // half-open trial (success -> 'ok'), zone 16 runs normally on the
  // re-enabled engine. Total gmap calls: 5 + 1 + 1 = 7.
  assert.equal(gmapCalls, 7, 'gmap: 5 failures + 1 trial + 1 normal, skipped in between');
  assert.equal(status.engineStates.gmapDirect, 'ok', 'trial success re-enables the engine');
  const stateEvents = events.filter((e) => e.type === 'engineState' && e.engine === 'gmapDirect').map((e) => e.status);
  assert.deepEqual(stateEvents, ['degraded', 'half-open', 'ok']);
});

test('Step 4 uncoveredZones: a zone where every engine fails is reported uncovered', async () => {
  installStubs({
    plan: { totalZones: 1, dispatchPackets: [mkPacket('ZoneA', [['plumbers']])] }
    // default stubs: all three engines throw
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  assert.deepEqual(status.uncoveredZones, ['ZoneA']);
  const st = runner.getStatus(status.sessionId);
  assert.deepEqual(st.uncoveredZones, ['ZoneA'], 'getStatus exposes uncoveredZones');
});

test('Step 4 zero-lead cross-check: gmap 0 leads + directory leads flags the zone recheck', async () => {
  installStubs({
    plan: { totalZones: 1, dispatchPackets: [mkPacket('ZoneA', [['plumbers']])] },
    gmapImpl: async () => [], // resolves without emitting any lead
    directoriesImpl: async ({ onLead }) => { onLead({ name: 'Found Via Directory', mobilePhone: '9999999999' }); return {}; },
    socialImpl: async () => ({})
  });
  const runner = freshRunner();
  const events = collectEvents(runner);
  await runner.startSweep(startArgs);
  const status = await waitStatus(events);
  const rechecks = events.filter((e) => e.type === 'zoneRecheck');
  assert.equal(rechecks.length, 1, 'one recheck event');
  assert.equal(rechecks[0].zone, 'ZoneA');
  assert.deepEqual(rechecks[0].counts, { gmapDirect: 0, directories: 1, socialDorks: 0 });
  assert.equal(status.recheckZones.length, 1);
  assert.deepEqual(status.uncoveredZones, [], 'recheck zones are not uncovered');
});

test.after(() => {
  for (const f of stubs) delete require.cache[f];
});