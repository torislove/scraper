'use strict';

/**
 * server/scripts/tests/benchmark.test.js
 * Step 5 speed benchmarks (docs/PLAN_ZONE_PRECISION.md):
 *   - query normalizer:   < 1 ms per query (avg), < 2 ms worst
 *   - coverage planner:   < 50 ms per city (1200-candidate stress grid)
 *   - dispatch planner:   < 25 ms per category plan (pure, offline)
 *   - master geo suggest: p95 < 30 ms
 *   - saveVendorsBulk:    100-lead batch < 500 ms in-process (HTTP uplink
 *                         end-to-end budget < 5 s is covered by uplink.test.js)
 * Every failure message carries the measured timing so regressions are visible.
 * Ground truth (measured pre-commit): normalizer 0.09ms, coverage 37.7ms,
 * suggest p95 6.1ms, buildCategoryPlan 1.6ms, bulk-100 14.6ms.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.STORAGE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gomandap-bench-'));

const { normalizeScrapeIntent } = require('../../src/services/queryNormalizer');
const { buildCityZonePlan } = require('../../src/geo/coveragePlanner');
const { buildCategoryPlan, detectScopeKeyword, resolveTargetZones } = require('../../src/services/dispatchPlanner');
const { suggestMasterLocations } = require('../../src/master/masterGeoEngine');

function timeMs(fn) {
  const t0 = process.hrtime.bigint();
  const result = fn();
  return { result, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

function percentile(sorted, p) {
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

// ---------------------------------------------------------------------------
test('query normalizer stays under 1ms avg / 2ms worst across 200 mixed queries', () => {
  const queries = [
    'best photographer in delhi',
    'CA near me mumbai',
    'gym and fitness centre',
    'plumber east delhi',
    'interior designers',
    'dentist',
    'lawyers for startup incorporation',
    'catering services',
    'event management company',
    'real estate agents',
    'yoga classes',
    'printing press',
    'tax consultant',
    'pest control',
    'car repair shop',
    'cafe near andheri',
    'software company',
    'school',
    'hospital',
    'restaurant'
  ];
  const worst = { ms: 0, query: '' };
  // Warm-up: first-call JIT compile dominates cold timings (~2ms); benchmarks
  // measure steady state, so prime the hot paths before sampling.
  for (const q of queries) normalizeScrapeIntent({ query: q, location: 'Mumbai', country: 'IN' });
  const t0All = process.hrtime.bigint();
  for (let round = 0; round < 10; round++) {
    for (const q of queries) {
      const { result, ms } = timeMs(() => normalizeScrapeIntent({ query: q, location: 'Mumbai', country: 'IN' }));
      assert.ok(result && typeof result === 'object', `query must normalize: ${q}`);
      if (ms > worst.ms) { worst.ms = ms; worst.query = q; }
    }
  }
  const total = Number(process.hrtime.bigint() - t0All) / 1e6;
  const avg = total / 200;
  console.log(`[bench] normalizer: avg ${avg.toFixed(3)} ms/query, worst ${worst.ms.toFixed(3)} ms (${worst.query})`);
  assert.ok(avg < 1, `normalizer avg ${avg.toFixed(3)} ms/query must be < 1ms`);
  assert.ok(worst.ms < 2, `normalizer worst ${worst.ms.toFixed(3)} ms must be < 2ms`);
});

// ---------------------------------------------------------------------------
test('coverage planner stays under 50ms per city on a 1200-candidate stress grid', () => {
  // Deterministic offline stress: synthetic suburb grid across 6 markets.
  // Real OSM candidate counts top out around this size for major metros.
  const markets = [
    { code: 'IN', city: 'Mumbai', lat: 19.076, lng: 72.8777 },
    { code: 'IN', city: 'Delhi', lat: 28.6139, lng: 77.209 },
    { code: 'US', city: 'New York', lat: 40.7128, lng: -74.006 },
    { code: 'GB', city: 'London', lat: 51.5074, lng: -0.1278 },
    { code: 'AU', city: 'Sydney', lat: -33.8688, lng: 151.2093 },
    { code: 'AE', city: 'Dubai', lat: 25.2048, lng: 55.2708 }
  ];
  for (const m of markets) {
    const bounds = {
      minLat: m.lat - 0.18, maxLat: m.lat + 0.18,
      minLng: m.lng - 0.18, maxLng: m.lng + 0.18
    };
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
    const { result, ms } = timeMs(() => buildCityZonePlan({
      cityName: m.city,
      center: { lat: m.lat, lng: m.lng },
      bounds,
      geojson: null,
      candidates,
      otherTowns: []
    }));
    assert.ok(result && Array.isArray(result.smartZones), `${m.city} must return a zone plan`);
    assert.ok(result.smartZones.length > 0, `${m.city} must produce smart zones`);
    assert.ok(result.smartZones.every((z) => z.radiusKm > 0 && z.radiusKm <= 30), `${m.city} zones must be within 30km`);
    console.log(`[bench] coveragePlanner ${m.code}/${m.city}: ${result.allZones.length} raw -> ${result.smartZones.length} smart zones in ${ms.toFixed(2)} ms`);
    assert.ok(ms < 50, `coveragePlanner ${m.city} took ${ms.toFixed(2)} ms, must be < 50ms`);
  }
});

// ---------------------------------------------------------------------------
test('dispatch planner stays under 25ms per category plan (pure, offline)', () => {
  const subcategories = ['wedding photographer', 'portrait photographer', 'commercial photographer', 'product photographer', 'event photographer', 'baby photography', 'fashion photographer'];
  const { result, ms } = timeMs(() => buildCategoryPlan('dental implants clinics', 'IN', subcategories));
  assert.ok(result && Array.isArray(result.queriesToRun) && result.queriesToRun.length > 0, 'category plan must produce queries');
  const dedup = new Set(result.queriesToRun.map((q) => q.toLowerCase().trim()));
  assert.equal(dedup.size, result.queriesToRun.length, 'category plan queries must be deduplicated');
  console.log(`[bench] dispatchPlanner buildCategoryPlan: ${result.queriesToRun.length} queries in ${ms.toFixed(3)} ms`);
  assert.ok(ms < 25, `buildCategoryPlan took ${ms.toFixed(3)} ms, must be < 25ms`);

  // Scope keyword detection is on the hot path of every dispatch — must be cheap.
  const scopeSamples = ['maharashtra', 'new york state', 'greater london', 'kings county', 'dubai'];
  const scopeWorst = { ms: 0, word: '' };
  for (const w of scopeSamples) {
    const { ms: sMs } = timeMs(() => detectScopeKeyword(w));
    if (sMs > scopeWorst.ms) { scopeWorst.ms = sMs; scopeWorst.word = w; }
  }
  console.log(`[bench] dispatchPlanner detectScopeKeyword worst: ${scopeWorst.ms.toFixed(3)} ms ("${scopeWorst.word}")`);
  assert.ok(scopeWorst.ms < 5, `detectScopeKeyword worst ${scopeWorst.ms.toFixed(3)} ms must be < 5ms`);
});

// ---------------------------------------------------------------------------
test('resolveTargetZones smoke: atlas-backed zone split stays fast and never silent-fails', async () => {
  // Bundled atlas (zoneTopologyStore), zero HTTP. First call pays atlas parse;
  // generous budget because this includes cold module + atlas loading.
  const { result, ms } = await (async () => {
    const t0 = process.hrtime.bigint();
    const r = await resolveTargetZones({ location: 'Mumbai', country: 'IN', scope: 'auto', zoneMode: 'all' });
    return { result: r, ms: Number(process.hrtime.bigint() - t0) / 1e6 };
  })();
  assert.ok(result && Array.isArray(result.zones) && result.zones.length > 0, 'resolveTargetZones must return zones');
  assert.ok(result.zones.length >= 8, `Mumbai must produce >= 8 zones (coverage guard), got ${result.zones.length}`);
  console.log(`[bench] resolveTargetZones IN/Mumbai: scope=${result.scope} zones=${result.zones.length} in ${ms.toFixed(0)} ms`);
  assert.ok(ms < 2500, `resolveTargetZones cold took ${ms.toFixed(0)} ms, must be < 2500ms`);
});

// ---------------------------------------------------------------------------
test('master geo suggest p95 stays under 30ms', () => {
  const queries = ['del', 'mun', 'lon', 'new y', 'syd', 'dub', 'bang', 'che', 'gur', 'pia', 'andh', 'tham', 'que', 'mel', 'abe', 'kar', 'jas', 'ind'];
  const samples = [];
  // Warm-up pass (JIT)
  for (let i = 0; i < 3; i++) for (const q of queries) suggestMasterLocations(q, 'IN', 8);
  for (let round = 0; round < 8; round++) {
    for (const q of queries) {
      const { ms } = timeMs(() => suggestMasterLocations(q, 'IN', 8));
      samples.push(ms);
    }
  }
  samples.sort((a, b) => a - b);
  const p95 = percentile(samples, 0.95);
  const p50 = percentile(samples, 0.5);
  console.log(`[bench] suggest: p50 ${p50.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms (n=${samples.length})`);
  assert.ok(p95 < 30, `suggest p95 ${p95.toFixed(3)} ms must be < 30ms`);
});

// ---------------------------------------------------------------------------
// 100 genuinely distinct businesses: unique brand words (adjective x noun),
// unique placeIds, unique phones. Sequential "Studio N" names would trip the
// intentional brand-core + campus-radius merge (store.js Pass 5) because
// single-digit tokens are stripped from brand cores — that is multi-source
// dedup by design, so the benchmark must use distinct entities instead.
const BENCH_ADJECTIVES = ['amber', 'brisk', 'cedar', 'dune', 'ember', 'flint', 'grove', 'hazel', 'ivory', 'jade'];
const BENCH_NOUNS = ['anchor', 'beacon', 'compass', 'delta', 'eagle', 'falcon', 'granite', 'harbor', 'iris', 'jetty'];

function benchLeads() {
  const leads = [];
  for (let i = 0; i < 100; i++) {
    const adj = BENCH_ADJECTIVES[i % 10];
    const noun = BENCH_NOUNS[Math.floor(i / 10)];
    leads.push({
      placeId: `BenchPlace_${i}`,
      name: `${adj} ${noun} Studio Photography`,
      city: 'Mumbai',
      country: 'IN',
      lat: 19.0 + (i % 10) * 0.01,
      lng: 72.8 + Math.floor(i / 10) * 0.01,
      address: `${100 + i} Benchmark Road, Mumbai`,
      category: 'Photographers',
      phone: `+91 98${String(10000 + i).slice(-5)}${String(1000 + i).slice(-4)}`,
      email: `bench${i}@studiostream.test`,
      sessionId: 'bench_sess'
    });
  }
  return leads;
}

test('saveVendorsBulk ingests 100 distinct leads in under 500ms and re-ingest is idempotent', () => {
  const store = require('../../src/store');
  const leads = benchLeads();

  const { result, ms } = timeMs(() => store.saveVendorsBulk(leads, 'bench_sess'));
  assert.equal(result.ingested, 100, 'all 100 leads must be ingested');
  assert.equal(result.created, 100, `fresh ingest must create 100 distinct leads, got created=${result.created} merged=${result.merged}`);
  assert.equal(result.merged, 0, 'fresh distinct leads must not merge');
  assert.equal(result.skipped, 0, 'nothing may be skipped');

  // Idempotent re-ingest: no duplicates, no creations.
  const { ms: reMs } = timeMs(() => store.saveVendorsBulk(leads, 'bench_sess'));
  const persisted = store.getVendorsBySession('bench_sess');
  const benchPersisted = persisted.filter((l) => String(l.placeId || '').startsWith('BenchPlace_'));
  assert.equal(benchPersisted.length, 100, `re-ingest must merge into the same 100 leads, found ${benchPersisted.length}`);
  const phoneCounts = new Map();
  for (const l of benchPersisted) {
    const p = String(l.phone || '');
    phoneCounts.set(p, (phoneCounts.get(p) || 0) + 1);
  }
  assert.ok([...phoneCounts.values()].every((n) => n === 1), 're-ingest must not duplicate leads');

  console.log(`[bench] saveVendorsBulk: 100 fresh leads in ${ms.toFixed(1)} ms, idempotent re-ingest in ${reMs.toFixed(1)} ms`);
  assert.ok(ms < 500, `bulk ingest of 100 leads took ${ms.toFixed(1)} ms, must be < 500ms`);
  assert.ok(reMs < 500, `bulk re-ingest took ${reMs.toFixed(1)} ms, must be < 500ms`);
});