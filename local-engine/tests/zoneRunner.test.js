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
  assert.equal(zoneErrs.length, 6, `expected 6 zone errors (2 zones x 3 engines), got ${zoneErrs.length}`);
  const engines = new Set(zoneErrs.map((e) => e.engine));
  assert.deepEqual([...engines].sort(), ['directories', 'gmapDirect', 'socialDorks']);
  for (const e of zoneErrs) {
    assert.ok(e.message && e.message.length > 0, 'error message must be non-empty');
    assert.ok(['ZoneA', 'ZoneB'].includes(e.zone), 'zone name attached');
    assert.equal(e.sessionId, sessionId);
  }
  assert.equal(status.failedZones, 6, 'final status reports failedZones');
  assert.ok(Array.isArray(status.zoneErrors) && status.zoneErrors.length > 0, 'final status carries zoneErrors sample');
  const st = runner.getStatus(sessionId);
  assert.equal(st.failedZones, 6, 'getStatus reports failedZones');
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

test.after(() => {
  for (const f of stubs) delete require.cache[f];
});