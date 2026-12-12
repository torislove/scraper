# ULTRA SPEED & BEST-OF-BEST PLAN (for approval)

Goal: world-class scraper for customers — ultrab fast leads/zones/subcategories,
zero API keys, all-local code, Railway $20 deploy serving 100s–1000s of users,
client + master running lean on user RAM, search bar with auto-corrections and
instant location detection for all 5 countries (IN, US, GB, AU, AE).

## HARD CONSTRAINTS (never break)
- `server/` NEVER imports `local-engine/`; cloud stays ≤512 MB assumptions.
- localhost worker stays in 6–10 GB System RAM budget.
- 500-line cap: `shared/`, `client/src/`, `master/src/` (`scripts/check-lines.mjs`).
- Zero forbidden indigo/violet classes (`scripts/check-parity.mjs`).
- All 3 production builds must pass (client, master, admin).
- Git: local commits only; NO push unless user says "push the code".
- Zero paid/API keys anywhere (gmapBulk, TLS, OSM are already key-free).

## STATUS: ALREADY DONE (committed @ 3d347ca)
- Bug #1: 15s zone truncation → per-zone 180s watchdog (`LOCAL_ZONE_TIMEOUT_MS`).
- Bug #2: dedup wipe → bounded LRU eviction at 100k keys.
- Bulk ingestion: `saveVendorsBulk` + `/api/local-uplink/leads` batch=100,
  single outbox append + single notifyChange per batch. Durability tested.
- RAM-safety: TLS_BATCH_WORKERS=2, POST slots=3, RUST_LOG off, tier semaphores.

## PHASE 1 — Instant location detection ✅ DONE (this checkpoint)
1. Server: `GET /api/geo/ip` — reads `cf-ipcountry`/`x-vercel-ip-country`/
   `x-geo-country` edge headers (zero-key, sub-ms) → enabled-market check via
   `countryRegistry` → returns country + default city. Never errors.
2. Shared `shared/utils/geoDetect.js`: `useAutoCountryDetect` hook +
   `detectCountry()` — priority URL/lock > 1h localStorage cache > edge header
   > granted-permission GPS (2s timeout, never prompts). Wired into
   `SinglePageLanding.jsx` (covers client + master v2 landing; race-safe city
   fill). `OmniCountryPicker` pins manual picks via `lockCountry()`.
3. Optional GPS refinement: only when `navigator.permissions` says already
   granted; coords → nearest country centroid (haversine, local math, ≤2500km
   guard), 24h coord cache. Zero external APIs.
4. `middleware/security.js`: `Permissions-Policy` geolocation `()` → `(self)`.
5. Master inherits everything (shared landing + shared picker re-exports).
- Files: new `server/src/routes/geoIpRoutes.js`, new `shared/utils/geoDetect.js`,
  `server/server.js`, `middleware/security.js`, `shared/landing/SinglePageLanding.jsx`,
  `shared/search/OmniCountryPicker.jsx`.
- Verified: route smoke test (IN/UK→GB/AE/XX/none), check-lines, check-parity,
  client+master+admin builds all green. RAM cost ~0; latency: one header read.

## PHASE 2 — Search bar auto-corrections for all 5 countries
1. Audit existing `searchSuggest.js` correction path (`correctedLocation`,
   "Did you mean" tiles) — verify it fires for IN/US/GB/AU/AE vocabularies.
2. Add client-side instant typo tolerance (bigram/Levenshtein, <1ms) so
   corrections appear BEFORE the server round-trip (optimistic 0ms path
   already exists in `useOmniSearch.js` — extend its dictionary).
3. Per-country fixes:
   - IN: spelling variants (Plumbar/Plumber), city transliterations.
   - US: state abbreviations (TX→Texas), city typos.
   - GB: centre/center, borough names.
   - AU: suburb names, state abbrevs.
   - AE: Emirates/city variants (Dubai/Abu Dhabi/Sharjah).
4. Location disambiguation when same name in 2 countries (e.g. "Springfield").
- Files: `server/src/services/searchSuggest.js`, `shared/search/*`,
  `shared/data/searchNormalize.js`, per-country dictionaries.

## PHASE 3 — Engine & ingestion speed (RAM-safe)
1. Verify end-to-end uplink throughput after bulk change (bench 1000 leads).
2. gmapBulk zone concurrency: keep tier caps, but batch sub-queries per zone
   instead of sequential (check `orchestrator.js` zone worker pool @828–1147).
3. TLS engine: confirm batch endpoints already at safe workers; no change if
   RAM-bound. Micro-win: connection reuse / keep-alive pooling.
4. SSE stream + notifyChange batching: one event per batch instead of per lead
   (verify `folderStore.updateFolderProgress` call sites in uplink route).
5. Subcategory fan-out: run subvectors in parallel within zone when RAM tier
   allows (tier caps already exist in `concurrency.js` — use them, don't raise).

## PHASE 4 — Client & master apps on user RAM (lean + fast)
1. `deviceRamEngine.js` tiers exist — verify lane controller actually throttles
   parallel zones to match server profile (no double-scraping).
2. Virtualize lead tables for 10k+ leads (check current rendering).
3. IndexedDB cold spill (`idbLeadVault`) — verify it triggers under pressure.
4. Search panel: keep 0ms optimistic suggestions; debounce server calls 120ms.

## PHASE 5 — Railway $20 scaling (100s–1000s users)
1. Dockerfile: heap auto-sizing already cgroup-aware ✓. Verify Railway injects
   memory limit and our formula picks right heap.
2. Python TLS sidecar: single process — consider `UVICORN_WORKERS`-style cap by
   RAM only if sidecar is hot path; else leave (RAM-bound).
3. Compression: ensure gzip/brotli on JSON API responses (Express middleware).
4. Rate limits: per-IP + per-user for suggest/scrape endpoints (exists? verify).
5. Connection pooling for store writes (already journal-batched ✓).
6. Health check + restart policy already set in railway.json ✓.
7. Zero keys audit: grep for any API key usage — must be none.

## PHASE 6 — QA gates before done
1. `node scripts/check-lines.mjs` + `node scripts/check-parity.mjs`.
2. `npm run build --prefix client|master|admin` all green.
3. Uplink bench: 1000-lead batch < 5s server-side.
4. Suggest bench: p95 < 30ms with corrections on.
5. Local smoke: start server, hit /api/geo/ip, /api/suggest, run tiny sweep.
6. Commit locally (repo identity flags). NEVER push.

## EXECUTION ORDER (after your approval)
Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5 → Phase 6,
committing a checkpoint after each phase.
