---
name: localhost-vs-deployment-isolation
description: >-
  Enforces strict code, runtime, and RAM separation across our extension-free
  architecture: (1) cgroup-adaptive Cloud VPS (SkyRainCloud 8 vCPU / 32 GiB
  multi-container stack, 512 MB minimum safe), (2) Pure browser Web Workers +
  >=25% Direct Device RAM + IndexedDB WAL (zero extensions), and (3) isolated
  25%-free-RAM Localhost compute worker (local-engine).
---

# Localhost vs Deployment Isolation Guide

Always keep **local PC compute (`local-engine/`)** and **cloud deployment (`server/`, `client/`, `master/`, `admin/`)** strictly separated so neither code path destabilizes the other. Zero browser extensions are used anywhere in the platform.

## 3-Tier Extension-Free Architecture Boundary Rules

1. **Tier 1 — Cloud Deployment (`server/`, `client/`, `master/`, `admin/`)**
   - **Cgroup-adaptive RAM safety:** Runs safely on `512 MB` small containers (`isCompactServerRuntime()` → `<= 3` serverFetchLanes, `150` hot leads) AND scales automatically on our **SkyRainCloud 8 vCPU / 32 GiB VPS** (`docker-compose.vps.yml`):
     - `scraper-api` (`ROLE=api`, 4 GiB / 2 vCPU): fast HTTP/SSE/WSS gateway, `<20 ms` folder reads, 1 ms Redis cache hits, zero heavy scraping.
     - `scraper-worker` (`ROLE=worker`, 12 GiB / 4 vCPU): single authoritative writer for scraping, 0ms-delay Stage A+B enrichment (`extractDeepBusinessContacts` + `huntOnlineDossier`), and SQLite WAL persistence.
     - `redis` (6 GiB / 1 vCPU): fair multi-user slots (`28` zone / `48` enrich), 48h gzipped zone cache, 7d zone-plan cache, 7d domain contact L1 cache, SSE Pub/Sub fanout.
     - `tls-sidecar` (2 GiB / 1.5 vCPU): Python `curl_cffi` + `selectolax` + `lxml` + `h3` + `shapely` (`TLS_POST_SLOTS=96`).
     - `caddy` (512 MiB): automatic HTTPS/HTTP3 + `zstd`/`gzip` + zero-buffer SSE/WS.
   - **MUST NEVER import anything from `local-engine/`** (`tests/local_compute_uplink.test.js` enforces this invariant).
   - Frontends (`client`, `master`, `admin`) deploy to **Firebase Hosting** (`scraper.co.in`, `master.scraper.co.in`, `admin.scraper.co.in`).

2. **Tier 2 — Browser Direct User-RAM Web Workers (Zero Extensions)**
   - Uses `>= 25%` device RAM directly inside adaptive Web Workers (`scrapeOrchestratorWorker.js`, `leadWorkerClient.js`, `idbLeadVault.js`) protected by `navigator.locks` Web Locks + `/ws/turbo` 20s WSS heartbeat.

3. **Tier 3 — Localhost Compute Worker (`local-engine/` + `scripts/start-local-engine.js` + `dev.js`)**
   - Dynamically allocates **25% of free PC RAM (`6–10 GB`)** (`local-engine/hardwareProfile.js`), `24–27` parallel zone lanes, `64` TLS sockets on `http://127.0.0.1:5055`.
   - Streams **ONLY final clean, deduplicated leads** (`<= 100` leads/call) to `/api/local-uplink/*`, emptying local RAM buffers immediately on ACK.
   - Localhost restarts (`node dev.js`) always resume interrupted sweeps (`stopReason: 'server_restarted'`) from exact uncompleted zone indices.

## Verification Checklist
1. Confirm zero `local-engine` imports exist inside `server/`.
2. Run `npm run verify:fast` (`check-lines`, `check-parity`, `check-theme-tokens`, Python `15/15`, Node CI suite, ESLint, and all 3 Vite builds).
