---
name: polyglot-scraping-governance
description: Governs the production Node.js + Python C-backed (curl_cffi, selectolax, lxml, h3, shapely) + Redis 7 + SQLite WAL architecture across SkyRainCloud VPS and localhost.
---

# Polyglot Scraping Governance (2026 SkyRainCloud Fleet)

1. **Dedicated Split Roles on SkyRainCloud VPS (`docker-compose.vps.yml`):**
   - `scraper-api` (`ROLE=api`, 4 GiB / 2 vCPU) serves auth, `<20 ms` folders, SSE/WSS fanout, and proxies heavy `/api/scrape/zone-fetch` + `/internal/turbo/lease-complete` to `scraper-worker` via `workerBridge.js`.
   - `scraper-worker` (`ROLE=worker`, 12 GiB / 4 vCPU) executes parallel zone fetches (fair-scheduled via `redisScheduler.acquireFairSlot`), Stage A+B enrichment (`extractDeepBusinessContacts` + `huntOnlineDossier`), and single-writer SQLite WAL persistence.
   - `tls-sidecar` (`2 GiB`) runs pure C-backed `curl_cffi` + `selectolax` (`LexborHTMLParser`) + `lxml` + `h3` + `shapely` (`MALLOC_ARENA_MAX=2`, zero BeautifulSoup, zero Chromium).
2. **Code Minimization:** Keep new/edited backend modules focused and modular (`<= 350` lines target) and strictly keep every frontend/shared file `<= 500` lines.
3. **Canonical Reference:** Always follow `.agents/skills/proprietary-zero-key-engines/SKILL.md` for engine selection and `.agents/skills/localhost-vs-deployment-isolation/SKILL.md` for RAM/runtime separation.
