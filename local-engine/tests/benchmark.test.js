'use strict';
// Zone-plan Step 5 — local-engine speed benchmarks.
// Measures (a) zone-splitting planning cost in ms/µs-per-zone, (b) engine
// probe/breaker overhead, (c) zone-runner per-zone overhead with stubbed
// engines (stub pattern reused from zoneRunner.test.js).
// Run: node --test local-engine/tests/benchmark.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.STORAGE_ROOT = require('node:fs').mkdtempSync(
  require('node:path').join(require('node:os').tmpdir(), 'gomandap-lebench-')
);
process.env.LOCAL_ZONE_RETRY_DELAY_MS = '10';

const ROOT = path.resolve(__dirname, '..', '..');

function msOf(fn) {
  const t0 = process.hrtime.bigint();
  const result = fn();
  return { result, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

// --- 1. Zone-splitting planning budgets -----------------------------------
test('zone splitting: coverage planner stays under 50ms and reports us-per-zone', () => {
  const { buildCityZonePlan } = require(path.join(ROOT, 'server/src/geo/coveragePlanner.js'));
  const center = { lat: 19.076, lng: 72.8777 };
  const bounds = { minLat: 18.9, maxLat: 19.25, minLng: 72.7, maxLng: 73.05 };
  const candidates = [];
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 30; j++) {
      candidates.push({
        lat: bounds.minLat + (bounds.maxLat - bounds.minLat) * (i / 39),
        lng: bounds.minLng + (bounds.maxLng - bounds.minLng) * (j / 29),
        name: `Zone ${i}-${j}`,
        placeTag: 'suburb'
      });
    }
  }
  // Warm-up (JIT) then measure.
  buildCityZonePlan({ cityName: 'Warmup', center, bounds, geojson: null, candidates, otherTowns: [] });
  const { result, ms } = msOf(() => buildCityZonePlan({
    cityName: 'Mumbai', center, bounds, geojson: null, candidates, otherTowns: []
  }));
  const usPerZone = (ms * 1000) / Math.max(1, result.smartZones.length);
  console.log(`[le-bench] zone split: ${result.allZones.length} raw -> ${result.smartZones.length} smart zones in ${ms.toFixed(2)} ms (${usPerZone.toFixed(1)} us/zone)`);
  assert.ok(result.smartZones.length > 0, 'must produce smart zones');
  assert.ok(ms < 50, `coverage planner took ${ms.toFixed(2)} ms, must be < 50ms`);
  assert.ok(usPerZone < 200, `zone split cost ${usPerZone.toFixed(1)} us/zone, must be < 200us/zone`);
});

test('zone splitting: category plan build stays under 25ms', () => {
  const { buildCategoryPlan } = require(path.join(ROOT, 'server/src/services/dispatchPlanner.js'));
  const subs = ['wedding photographer', 'portrait photographer', 'commercial photographer', 'product photographer', 'event photographer', 'baby photography', 'fashion photographer'];
  buildCategoryPlan('dental implants clinics', 'IN', subs); // warm-up
  const { result, ms } = msOf(() => buildCategoryPlan('photographers', 'IN', subs));
  console.log(`[le-bench] category plan: ${result.queriesToRun.length} queries in ${ms.toFixed(3)} ms`);
  assert.ok(result.queriesToRun.length > 0, 'must produce queries');
  assert.ok(ms < 25, `buildCategoryPlan took ${ms.toFixed(3)} ms, must be < 25ms`);
});

// --- 2. Engine probe + breaker overhead ------------------------------------
test('engine probe timing (async)', async () => {
  const { probeAllEngines, EngineBreaker } = require(path.join(ROOT, 'local-engine/engineProbe.js'));
  const t0 = process.hrtime.bigint();
  const probe = await probeAllEngines();
  const coldMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const statuses = Object.values(probe).map((r) => r.status);
  assert.ok(statuses.every((s) => s === 'ok' || s === 'skipped'), `all engines must short-circuit cleanly: ${JSON.stringify(probe)}`);
  console.log(`[le-bench] probeAllEngines cold: ${coldMs.toFixed(1)} ms (${Object.keys(probe).length} engines)`);
  assert.ok(coldMs < 150, `probeAllEngines cold took ${coldMs.toFixed(1)} ms, must be < 150ms`);

  const t1 = process.hrtime.bigint();
  for (let i = 0; i < 5; i++) await probeAllEngines();
  const warmMs = (Number(process.hrtime.bigint() - t1) / 1e6) / 5;
  console.log(`[le-bench] probeAllEngines warm avg: ${warmMs.toFixed(2)} ms`);
  assert.ok(warmMs < 25, `probeAllEngines warm took ${warmMs.toFixed(2)} ms, must be < 25ms`);

  // Breaker micro-ops: 10k failure+note+success cycles must stay sub-ms each.
  const br = new EngineBreaker({ threshold: 5, reEnableAfter: 10 });
  const t2 = process.hrtime.bigint();
  for (let i = 0; i < 10000; i++) {
    br.recordFailure('gmapDirect');
    br.noteZone();
    br.recordSuccess('gmapDirect');
  }
  const brMs = Number(process.hrtime.bigint() - t2) / 1e6;
  console.log(`[le-bench] breaker 10k cycles: ${brMs.toFixed(2)} ms (${(brMs / 10000 * 1000).toFixed(3)} us/cycle)`);
  assert.ok(brMs < 500, `breaker 10k cycles took ${brMs.toFixed(2)} ms, must be < 500ms`);
});

// --- 3. Zone-runner per-zone overhead (stub pattern from zoneRunner.test.js) --
const ZONE_RUNNER_PATH = path.resolve(__dirname, '..', 'zoneRunner.js');

function stubModule(fromModule, request, exports) {
  const filename = require.resolve(request, { paths: [path.dirname(fromModule)] });
  require.cache[filename] = { id: filename, filename, loaded: true, exports, paths: [] };
}

function installHealthyStubs(planOverrides) {
  const packets = [];
  for (let i = 0; i < 20; i++) {
    packets.push({
      zoneName: `Zone${i}`, lat: 19 + i * 0.01, lng: 72.8, radiusKm: 3,
      categoryChunks: [['plumbers', 'drain cleaning']], gmapPages: 1, gmapSecondaryPages: 0
    });
  }
  const plan = {
    query: 'plumbers', locationName: 'Testville', country: 'IN', scope: 'city',
    totalZones: 20, categoriesCount: 1, queriesToRun: ['plumbers', 'drain cleaning'],
    specificity: { intentType: 'service' }, dispatchPackets: packets,
    ...(planOverrides || {})
  };
  stubModule(ZONE_RUNNER_PATH, '../server/src/services/dispatchPlanner', {
    prepareCategoryZoneDispatch: async (input) => ({
      locationName: input.location, country: input.country, ...plan, query: input.query
    })
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/services/concurrency', { applyResourceProfile: () => {} });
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
    scrapeDirectGoogleMapsBatch: async () => []
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/engines/directories', {
    scrapeSovereignSingleZone: async () => ({})
  });
  stubModule(ZONE_RUNNER_PATH, '../server/src/engines/socialDork', {
    scrapeSocialDorks: async () => ({})
  });
}

test('zone runner: 20-zone sweep with healthy stubs measures per-zone overhead', async () => {
  installHealthyStubs();
  delete require.cache[ZONE_RUNNER_PATH];
  const { LocalZoneRunner } = require(ZONE_RUNNER_PATH);
  const runner = new LocalZoneRunner();
  const events = [];
  runner.on('event', (ev) => events.push(ev));

  const startArgs = { query: 'plumbers', location: 'Testville', country: 'IN', targetServerUrl: '' };
  const t0 = process.hrtime.bigint();
  await runner.startSweep(startArgs);
  const status = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for status event')), 30000);
    const iv = setInterval(() => {
      const st = events.find((e) => e.type === 'status');
      if (st) { clearInterval(iv); clearTimeout(timer); resolve(st); }
    }, 20);
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  assert.equal(status.status, 'complete', 'sweep must complete');
  assert.equal(status.completedZones, 20, 'all 20 zones processed');
  assert.equal(events.filter((e) => e.type === 'zoneError').length, 0, 'no zone errors on healthy run');
  const perZoneMs = ms / 20;
  console.log(`[le-bench] runner: 20-zone sweep in ${ms.toFixed(1)} ms (${perZoneMs.toFixed(2)} ms/zone incl. 3 stubbed engines + uplink + events)`);
  // Engine I/O is stubbed out — this is pure orchestration overhead, so the
  // budget is tight. Real sweeps are dominated by network, not this layer.
  assert.ok(ms < 3000, `20-zone sweep took ${ms.toFixed(1)} ms, must be < 3000ms`);
  assert.ok(perZoneMs < 150, `per-zone orchestration overhead ${perZoneMs.toFixed(2)} ms must be < 150ms`);
});