---
name: proprietary-zero-key-engines
description: Enforces 100% proprietary, zero-external-API-key, zero-Chromium scraping engines across all countries and categories (IN, US, GB, AU, AE, DEFAULT). Load whenever adding, modifying, debugging, or planning scraping engines, registries, directories, enrichment crawlers, or proxy/key suggestions.
---

# Proprietary Zero-Key Engines Policy

## Core Mandate
1. **Zero External Paid/Keyed APIs:** NEVER add, require, or default to external API keys (no Google Places API key, Outscraper, Apify, SerpAPI, Yelp API, 2GIS API key, Companies House key, ABR GUID, or paid third-party lead APIs). All extraction, discovery, enrichment, dedup, and geo-fencing MUST run on our own **100% proprietary, zero-key, zero-Chromium stack**.
2. **Approved Proprietary C-Backed Stack:**
   - **TLS / HTTP:** `curl_cffi` (Chrome impersonation) + `primp` + Node native HTTP/2
   - **HTML / XML Parsing:** `selectolax` (`LexborHTMLParser`) + `lxml` (`libxml2`) — **NEVER** BeautifulSoup (`bs4`)
   - **Geo / Spatial / Dedup:** `h3>=4.5.0` (v4 API), `shapely>=2.2.0` (`STRtree`), `phonenumbers>=9.0.0` (lazy metadata), `orjson`
   - **Browser Policy:** **ZERO Playwright / Puppeteer / Chromium** in production scraping or Dockerfiles.
3. **Always Prefer Proven Live Proprietary Engines (Never Dead Fallbacks):**
   - **Global Primary (All 5+ Countries):** `gmapBulk` (`tbm=map` viewport RPC), `gmapDirect` (paginated tail subcategories), `gmapPlaceLookup` (detail phone/website rescue)
   - **Global Enrichment (#1 Email & Socials):** `contactExtractor` → `/crawl/contacts-batch` & unified `/enrich/lead` (homepage + `/contact` + `/about` + `JSON-LD` + `mailto:` + `tel:` + `wa.me` + `data-cfemail` + obfuscation decode + MX check)
   - **India (`IN`):** `justdialTurbo` (Node mobile JSON API — primary JD path; never rely on legacy Python HTML `/scrape/justdial`), `practoJsonDoctors`, `practoEstablishments`, `lybrateDoctors` (paired with `gmapPlaceLookup` phone rescue), `sulekha` (paired with `gmapPlaceLookup` phone rescue)
   - **United States (`US`):** `nppesOrgs` + `nppesDoctors` (100% free, zero-key US CMS federal API with exact NUCC taxonomy strings like `Cardiovascular Disease`, `Orthopaedic Surgery`, `Pulmonary Disease`), `bbb` (public JSON-LD)
   - **United Kingdom (`GB`):** Public `companies_house` HTML search + `gmapBulk`/`gmapDirect` + website enrichment
   - **Australia (`AU`):** Public `au_abr` search + `gmapBulk`/`gmapDirect` + website enrichment
   - **UAE (`AE`):** Public `yellowpages-uae.com` HTML cards + `gmapBulk`/`gmapDirect` + website enrichment
4. **Silent-Empty & Timeout Protection:**
   - Every optional/open external source MUST be wrapped with `server/src/services/engineHealthRegistry.js` (`isEngineCircuitOpen` / `recordEngineResult`) so any datacenter-blocked or timed-out source circuit-breaks after `3` empty runs (`10 min` cooldown + 1 canary probe) instead of wasting zone latency.
   - Surface real-time health only to Admin (`GET /api/admin/engines/health` / `EngineHealthCard.jsx`); never leak internal engine names or tile telemetry to Client APIs/UI/CSVs.
5. **Verification Requirement:**
   - Never claim an engine is healthy based on `HTTP 200` alone — always verify `leads > 0`, `phones %`, `websites %`, `emails %`, and `socials %` on live probes.
   - Keep `server/` and `local-engine/` strictly isolated (see `localhost-vs-deployment-isolation`).
