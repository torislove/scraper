# Agent Rules & Repository Directives

## 1. Git Policy: Strict No-Push Rule
- **NEVER** execute `git push` (or any command pushing commits or tags to a remote repository) automatically, silently, or as part of any task list.
- Keep all version control actions strictly **local** (`git add` and `git commit` are permitted for creating safe checkpoints).
- Remote pushes may ONLY be performed when the user explicitly commands: *"push the code"* in that specific turn.

## 2. Line Count and Quality Constraints
- Every JavaScript/JSX file in `shared/`, `client/src/`, and `master/src/` must remain **<= 500 lines** at all times (`node scripts/check-lines.mjs`).
- Zero forbidden Tailwind indigo/violet classes allowed in `client` or `master` (`node scripts/check-parity.mjs`), and pure Obsidian dark theme tokens only (`node scripts/check-theme-tokens.mjs`).
- Production builds must always succeed cleanly (`npm run build --prefix client`, `npm run build --prefix master`, `npm run build --prefix admin`), and full local CI mirror (`npm run verify:fast`) must pass before pushing.

## 3. Strict Localhost vs Deployment Separation (Cgroup-Adaptive Cloud + Isolated Localhost)
- Keep **deployed cloud code (`server/`, `client/`, `master/`, `admin/`)** and **localhost System-RAM worker code (`local-engine/`, `scripts/start-local-engine.js`)** completely separate — `server/` must NEVER import `local-engine/`.
- Cloud runtime (`server/`) is **cgroup-adaptive**: remains `512 MB` safe on small containers and automatically scales across our **SkyRainCloud 8 vCPU / 32 GiB VPS** multi-container stack (`caddy` 512m + `redis` 6g + `tls-sidecar` 2g + `scraper-worker` 12g/4 vCPU + `scraper-api` 4g/2 vCPU in `docker-compose.vps.yml`).
- Follow `.agents/skills/localhost-vs-deployment-isolation/SKILL.md` whenever editing scraping hardware profiles, `dev.js`, `workerBridge.js`, or server lead ingestion (`/api/local-uplink/*`). Only final clean leads transfer from `local-engine` to the server.
- Localhost restarts (`node dev.js`) must always resume interrupted sweeps (`stopReason: 'server_restarted'`) from exact uncompleted zone indices instead of starting a fresh scrape.

## 4. Proprietary Zero-Key Engines Policy
- **NO external API keys:** Never require or propose paid/keyed third-party scraping or directory APIs (Google Places, Outscraper, Apify, SerpAPI, keyed 2GIS/Companies House/ABR, etc.). Keep all engines 100% proprietary, zero-key, zero-Chromium (`curl_cffi` + `selectolax` + `lxml` + `h3` + `shapely`).
- Follow `.agents/skills/proprietary-zero-key-engines/SKILL.md` and `.agents/skills/geographic-purity-governance/SKILL.md` whenever editing scraping engines, registries, directories, enrichment, geo boundaries, or engine health breakers.
