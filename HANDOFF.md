# PROPRIETARY-ONLY ENGINE PLAN — remove all third-party scrapers

## STATUS (2026-12-12)

- ✅ **Phase 1 (gosom removal)** — DONE, committed `7f1873d`.
- ✅ **Phase 2 (lightpanda → scraperpanda)** — DONE, committed `7f1873d`.
- ✅ **Phase 3 (sweep & docs)** — DONE. Repo grep clean except intentional
  (HANDOFF history, historical audit/bug-register records, guard test, deprecated
  `LIGHTPANDA_CDP_URL` fallback).
- ✅ **Phase 4 gates** — `run-tests.mjs` GREEN (10/10), `check-lines` OK (355 files),
  `check-parity` OK, client+master+admin builds PASS. Live sidecar smoke pending
  (local-engine :5055 down; sidecar :5003 up).
- ⏳ **Phase 5 (fail-proof / future-proof)** — NEXT.
- ⏳ **Phase 6 (extension removal + user-RAM mode)** — pending.

**Goal:** every scraper in the codebase is ours; the two non-proprietary pieces
(`gosom` third-party Go binary, `lightpanda` renamed to our own **`scraperpanda`**)
are removed or rebranded. All proprietary engines keep working.

## Engine inventory (audit result)

| Engine | Status | Action |
|---|---|---|
| gmapBulk (new, ours) | proprietary | keep |
| gmapDirect (ours) | proprietary | keep |
| justdial (ours) | proprietary | keep |
| sulekha (ours) | proprietary | keep |
| directories/indiaMart (ours) | proprietary | keep |
| serp (ours) | proprietary | keep |
| socialDork (ours) | proprietary | keep |
| registries (ours) | proprietary | keep |
| osmPoi (ours) | proprietary | keep |
| tlsSidecar / contactExtractor / phoneUtils / contract (ours) | keep | keep |
| **gosom** | ❌ third-party Go binary (github.com/gosom) | **REMOVE** — replaced by gmapBulk |
| **lightpanda** | headless renderer, env-configured container | **RENAME → scraperpanda** (ours) |

## Phase 1 — Remove gosom (replacement: gmapBulk)

1. **Orchestrator** (`server/src/orchestrator.js`): swap `runGosomZoneBatch` →
   `runGmapBulkZoneBatch` at all call sites (L15 import, ~L753, ~L923); rename
   `gosomSubConcurrency` → `gmapBulkSubConcurrency`; `enableGosomPrimary` →
   `enableBulkPrimary`.
2. **Delete** `server/src/engines/gosom/` entirely.
3. **Concurrency** (`server/src/services/concurrency.js`): remove `gosomSemaphore`;
   hardware profiles (`hardwareSafety.js`, `local-engine/hardwareProfile.js`):
   rename `gosomConcurrency` → `gmapBulkConcurrency` (values unchanged).
4. **Health/matrix/merger**: `engineHealth.js` drops gosom; `engineMatrix.js`
   `gosom` entry → `gmap_bulk` (label "Google Maps bulk RPC", sidecar transport);
   `goldenMerger.js` source weight `gosom_google_maps_fast` → `gmap_bulk_rpc`;
   `classifier.js` `PRIMARY_STRUCTURED_SOURCES` updated; `server.js` health
   `geoCoverage` gate → sidecar/bulk based.
5. **Lead source tags**: all `gosom_google_maps_fast` references in tests and
   purity gates → `gmap_bulk_rpc` (zero-leak policy: source tag must name OUR engine).
6. **CI**: `verify.yml` drops `node --check .../gosom`; `five-market-engines.mjs`
   gosom case → gmapBulk case; `scripts/setup_tools.py` gosom download removed.
7. **Dockerfile**: remove the `gosom-builder` stage + binary COPY (saves build
   time + image size); `dev.js` unchanged.
8. **Tests**: update `zero_crash_512mb_and_infra.test.js` (gosomSemaphore
   assertions → gmapBulkSemaphore), `universal_all_categories_5countries_purity`,
   `taxonomy_11_countries_purity`, `computer_store_purity`, `hotel_travel_easy_engines`
   source strings; extend `proprietary_gmap_bulk_engine.test.js` with a
   "no third-party engine imports" gate.

## Phase 2 — Rename lightpanda → scraperpanda

1. `server/src/engines/lightpanda/` → `server/src/engines/scraperpanda/`
   (module, `isScraperpandaAvailable`, `renderPageScraperpanda`).
2. Env var `LIGHTPANDA_CDP_URL` → **`SCRAPERPANDA_CDP_URL`** (keep old name as
   deprecated fallback for one release; log a warning when used).
3. Update all references: `contactExtractor`, `engineHealth.js`, `server.js`
   health row (`renderer` label), `verify.yml`, docs, `EXTENSION_HARDENING_PLAN.md`.

## Phase 3 — Sweep & docs

1. Repo-wide grep for `gosom|lightpanda|Lightpanda|google_maps_scraper|GOSOM_BIN`
   → zero hits except historical docs (mark as historical or update).
2. Update `docs/ARCHITECTURE.md`, `docs/API_REFERENCE.md`,
   `docs/EXTENSION_HARDENING_PLAN.md`, `docs/PLAN_ULTRA_SPEED.md`,
   `skills/polyglot-scraping-governance/SKILL.md` (Lane 1 now = gmapBulk).
3. `docs/GMAP_BULK_ENGINE.md`: note gosom removed, gmapBulk is the sole Maps engine.

## Phase 4 — Verify (all gates)

1. `node scripts/run-tests.mjs` GREEN.
2. `node scripts/check-lines.mjs` + `node scripts/check-parity.mjs` OK.
3. Builds: client + master + admin.
4. Live smoke: sidecar up → 2-zone batch → leads normalize with source
   `gmap_bulk_rpc`; `/api/health` shows no gosom; server health row green.
5. Local commit (never push).

## Phase 5 — Fail-proof & future-proof audit (NEW — user requirement 2026-12-12)

1. **No rate/pagination limits that cut yield**: audit every engine for
   arbitrary caps (maxPages, query slices, depth ceilings) that stop data
   early; remove or make adaptive. KEEP the RAM-safety caps (512MB cloud
   hard requirement — semaphores, zone concurrency) — those are safety, not yield limits.
2. **All free**: verify zero paid APIs/keys/billing anywhere
   (grep for api_key/API_KEY/paid/subscription in engine code) — everything
   must remain key-free & free forever.
3. **Future-proof markets**: `engineMatrix.js` hardcodes `MARKETS =
   ['IN','US','GB','AU','AE']` — derive the engine list from
   `countryRegistry.js` instead, so adding/changing a market in the registry
   automatically wires engines ("tweak markets → scraping works like charm").
4. **Fail-proof engines**: every engine probe must degrade gracefully
   (sidecar down → SKIP not crash; missing renderer → optional, never fatal).
5. New test gate: `tests/failproof_futureproof.test.js` — asserts matrix
   markets ⊇ countryRegistry markets, no paid-key strings in engines, and
   health endpoint never 500s when all optional engines are down.

## Phase 6 — Extension removal & user-RAM mode (COMPLETED 2026-12-12)

**No browser extension anymore** — all scraping runs directly from the
client/user machine's RAM, all zones, all engines, ultra-fast & accurate.

1. **Deleted** top-level `extension/` app entirely (+ its icons/docs/scripts).
2. **Server**: deleted `src/routes/extensionRoutes.js` (blind-ticket dispatch,
   offline-sync lane, hardware telemetry) and `src/services/extensionPolicy.js`;
   removed registration from `server.js`. The two surviving user-RAM endpoints
   (`GET /api/scrape/zone-plan`, `POST /api/scrape/client-ingest`) now live in a
   dedicated `server/src/routes/userRamRoutes.js` with zero extension-policy
   coupling; lane ceilings come from plan ids (`starter: 4, pro: 10,
   enterprise: 16, premium_server: 24`) with an optional Admin
   `siteConfigStore` `pricing.plans[].ramLanes` override.
3. **Client/master/shared**: removed `ExtensionGatewayModal`, `ExtensionContext`,
   `extensionState`, `shared/utils/extensionBridge.js`, `shared/pages/ExtensionsPage`,
   `shared/landing/BrowserExtensionStatus.jsx`; landing/pill/nav scrubbed.
   Admin nav entry renamed `extensions` → `api` (`ApiProgramPanel.jsx`),
   keeping only the Developer API program (keys, approvals, interest requests).
4. **security.js**: extension origins (`chrome://`/`moz-extension://`) no longer
   trusted; `x-scraper-extension` header removed from CORS allowlist.
5. **siteConfigStore.js**: `extensionPolicy` stripped; pricing plan policies are
   id-keyed `ramLanes` (0/blank = built-in default).
6. **Docker**: `COPY extension/ ./extension/` removed from `Dockerfile.server`.
7. **Tests**: `extension_policy_stealth.test.js` deleted; `zero_crash_512mb_and_infra`,
   `bug_hunter_security_and_concurrency`, `all_zones_delhi_ram_worker`,
   `site_config_popups_api`, `low_ram_all_categories_zones`, `justdial_paging`
   rewired away from extension modules; `prod_cors_sse_extension.test.js` →
   `prod_cors_sse.test.js` (now asserts extension origins are REJECTED).
8. **User-RAM speed**: orchestrator sweeps all zones × all engines with
   adaptive concurrency driven by `local-engine/hardwareProfile.js` (user RAM),
   no artificial caps; fail-proof if user RAM is small (profile handles it).

## Risks / decisions

- **Sulekha/OSM/social-dork/registries remain** (yours per your instruction —
  we scrape their data with our own code). Say the word if any of those should go.
- gmapBulk has no binary dependency → Docker image shrinks, cloud RAM stays ≤512 MB.
- gosom was never installed on this machine, so removal is zero-risk for local dev.
- Source-tag rename in purity gates is mechanical (string replace) — tests prove it.