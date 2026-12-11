# ZONE PRECISION & ENGINE COVERAGE PLAN (Phase 3 expansion)

Goal: precise zone splitting that yields MAXIMUM leads in EVERY zone, every
state/district (whatever each country calls it), ALL engines working, engines
+ subcategories running in PARALLEL, ultra-fast, never silently failing —
every error surfaced. All own code, zero API keys.

## HARD CONSTRAINTS (unchanged)
- `server/` never imports `local-engine/`; cloud ≤512 MB assumptions.
- Localhost worker stays 6–10 GB System RAM; tier caps in `concurrency.js` are
  RAM-critical — speedups are ALGORITHMIC, never by raising caps.
- 500-line cap on `shared/`, `client/src/`, `master/src/`.
- Local commits only; never push.

## CURRENT STATE (audited in code)
- `server/src/geo/coveragePlanner.js` — builds allZones (≤2500) + smartZones
  (≤350), zero-overlap dedupe, polygon/bbox filtering, outer gap sectors. Solid.
- `server/src/geo/dynamicZones.js` + `zoneTopologyStore.js` — atlas resolution
  (SQLite + bundled `*_zones.json.gz`), scope = city/state/district.
- `server/src/services/dispatchPlanner.js` — scope detection (district|county|
  emirate|lga), category/subcategory planning, zone dispatch packets.
- `local-engine/zoneRunner.js` — parallel zone workers, per-zone 180s watchdog,
  3 engines per zone in `Promise.allSettled` (gmapDirect, sovereign
  directories, socialDork).
- KNOWN GAPS FOUND:
  1. `zoneRunner.js` line 158: `catch (_) {}` — engine/zone failures are
     SILENTLY swallowed. No error events, no retry, no visibility.
  2. gmap batch only gets `categoryChunks[0]` — later category chunks are
     dropped for that zone (sub-coverage).
  3. Scope keywords miss borough/mandal/tehsil/taluk/lga variants.
  4. No per-engine health check at startup; a dead engine burns every zone.
  5. No zone-level coverage report (zones run vs zones with 0 leads).

## STEP 1 — Never fail silently: zone & engine error visibility + retry
1. `local-engine/zoneRunner.js`:
   - Replace `catch (_) {}` with per-engine error capture; emit
     `{ type: 'zoneError', sessionId, zoneName, engine, message }`.
   - Track `failedZones[]` and `perEngineFailures{engine: n}` on the session.
   - Auto-retry: failed zones re-queued ONCE at the end (backoff 5s), then
     recorded as `uncoveredZones` in the final status event.
   - Per-engine circuit breaker: N consecutive failures (default 5) → engine
     marked `degraded`, skipped for remaining zones, sweep continues with the
     healthy engines (never stalls the queue).
2. Uplink/master passthrough: `zoneError` + final `uncoveredZones` forwarded
   via `/api/local-uplink/*` progress payloads; master UI shows a "Zones with
   issues" chip (reuses existing progress event plumbing).
3. Server side: nothing new imported — only passthrough fields.

## STEP 2 — Precise zone splitting = maximum coverage, all naming
1. Scope keyword expansion in `dispatchPlanner.js` (+ any UI scope chips):
   - IN: district, mandal, mandalam, tehsil, taluk, ward, zone
   - US: county, parish, borough
   - GB: borough, city of, metropolitan
   - AU: lga, shire, suburb, city
   - AE: emirate, district, freezone
2. Zone coverage audit script (ad-hoc node, not shipped):
   run `buildCityZonePlan` for every bundled atlas city (IN/US/GB/AU/AE +
   others) → report per city: allZones count, smartZones count, outer-gap
   sectors added, zero-overlap check. Fix any city with suspiciously low
   allZones (atlas gap) by extending `cities_*.js` curated zones.
3. `maxZones` respected end-to-end; `zoneMode='all'` never truncated below the
   2500 deep cap; state/district sweeps fan out city zones correctly (verify
   `resolveTargetZones` master-scope path with a test).
4. Diacritics/alias merge already in `dedupeZones` — add "whatever the country
   calls it" aliases to curated packs where audit finds duplicates.

## STEP 3 — Parallel engines + parallel subcategories (RAM-safe)
1. Within a zone: 3 engines already parallel via `Promise.allSettled` — keep.
2. Category chunk fan-out: currently only `categoryChunks[0]` runs per zone.
   Fix: distribute chunks round-robin across the zone's engine tasks, or run
   up to `profile.gmapDirectConcurrency` chunk-batches in parallel inside the
   zone (tier caps from `concurrency.js` govern actual sockets).
3. Subcategory fan-out: `scrapeSovereignSingleZone` gets `queriesToRun.slice(0,
   8)` — raise to full list and let the engine's internal tier semaphore
   parallelize; verify sub-queries run concurrently per zone, not sequentially.
4. Benchmark: one 10-zone mini-sweep before/after → leads/zone and wall time.

## STEP 4 — All engines verified working (health + fallback)
1. Startup self-test in `scripts/start-local-engine.js` + `dev.js`:
   each engine runs 1 tiny probe query (cached, ~1 request); report
   `engine: ok|degraded|down` in the startup table and first status event.
2. Degraded engine → circuit breaker (Step 1) keeps sweep alive; recovered
   engine re-enabled after 10 successful zones.
3. Zero-lead cross-check: zone finished by gmap with 0 leads but sovereign
   found leads → mark zone `recheck` in the coverage report (catches geo-pin
   mismatches like the OSM pin issue already noted in masterOsmFetcher).
4. `server/scripts/test-engine.js` extended to exercise each engine's exports
   with a mocked transport (no network) — proves wiring, not Google.

## STEP 5 — Deployment speed & suggestions (ties into Phases 4–6)
1. Uplink: batch=100 done; verify server handles 100-lead batches <5s under
   Railway $20 (Phase 6 bench).
2. Zone atlas load: SQLite read is warm-cache after first boot — confirm
   `zoneTopologyStore` doesn't re-parse `*.json.gz` per sweep (cache in-process
   Map with mtime check).
3. Suggestions: zone-name autocomplete in the search bar (atlas-backed,
   local) + "Did you mean" corrections from Phase 2 dictionaries.
4. QA gates: check-lines, check-parity, 3 builds, mini-sweep smoke, commit
   locally per step (repo identity flags). NEVER push.

## MANDATORY TESTING RULES (every change, every app)
Applies to server, client, master, admin — NO change is done until tested:
1. Write a test for EVERY change: new function → new test; bug fix →
   regression test proving the old failure now passes; dictionary edit →
   correction test cases; UI change → build + smoke check.
2. New harness: `scripts/run-tests.mjs` — discovers and runs:
   - `server/scripts/tests/*.test.js` (node:test, no framework deps)
   - `shared/**/*.test.js` and `client/src/**/*.test.js` / `master/src/**`
     (node --test with a tiny ESM loader; dictionaries + pure logic only)
   - `scripts/qa-gates.mjs` wraps check-lines + check-parity + 3 builds.
3. Every test run prints a TIMING table (ms per test file, total wall time)
   and an ERROR REPORT: failed tests list exact file, test name, expected vs
   actual. Errors are resolved before commit — never left red.
4. Run order after EVERY change: targeted test for the change → full
   `scripts/run-tests.mjs` → QA gates (check-lines, check-parity, client +
   master + admin builds). All green, then commit.
5. Standing suites built up as we go (each becomes permanent):
   - `queryNormalizer.test.js` — Phase 2 corrections, all 5 countries,
     state codes, disambiguation, centre/center, no false corrections.
   - `coveragePlanner.test.js` — zone dedupe, zero-overlap, polygon filter,
     gap sectors, per-atlas-city counts for all bundled countries.
   - `dispatchPlanner.test.js` — scope detection for every country's naming
     (district/mandal/tehsil/county/borough/lga/emirate), maxZones, zoneMode.
   - `zoneRunner.test.js` — mocked engines: error capture, retry-once,
     circuit breaker, uncoveredZones report (network-free).
   - `store.test.js` — saveVendorsBulk durability (keep existing scenarios).
   - `searchNormalize.test.js` — client 0ms path: typos, transliterations,
     city aliases, ambiguous names (no over-correction).
   - `uplink.test.js` — batch of 100 < 5s server-side, LRU eviction, auth.
6. Timing budget enforced in tests: normalizer < 1ms/query, coverage planner
   < 50ms/city, suggest p95 < 30ms, uplink batch < 5s — test asserts the
   budget so regressions fail the suite.

## EXECUTION ORDER
Step 0: build `scripts/run-tests.mjs` harness + first suites (queryNormalizer,
  coveragePlanner, dispatchPlanner) so Steps 1–5 are test-first.
Step 1 (error visibility + tests) → Step 2 (coverage audit + naming + tests) →
Step 3 (parallel fan-out + tests) → Step 4 (engine health + mocked tests) →
Step 5 (speed + suggestions + benchmarks).
Commit after each step — only when tests + QA gates are fully green.
Phase 2 dictionary edits (already in working tree) get committed with the
Phase 2 checkpoint (including their new `queryNormalizer.test.js`) first.