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
3. **Proven Live Proprietary Engines (Never Dead Fallbacks):**
   - **Global Primary (All 5+ Countries):** `gmapBulk` (`tbm=map` viewport RPC), `gmapDirect` (paginated tail subcategories), `gmapPlaceLookup` (detail phone/website rescue)
   - **Global Enrichment (#1 Email & All 6 Socials):** Stage A `extractDeepBusinessContacts(leadObj, cc, { needSocials: true })` (mutates `leadObj` in place!) + Stage B `huntOnlineDossier` (Yahoo + DDG Lite social/LinkedIn/email hunter for JS-minimal & website-less leads), cached 7 days in L1 Redis + L2 SQLite `domainContactCache`.
   - **India (`IN`):** `justdialTurbo` (Node mobile JSON API across top 6 commercial hubs), `practoJsonDoctors` (specialty-targeted passes first!), `practoEstablishments`, `lybrateDoctors`, `sulekha`, `socialDorks`.
   - **United States (`US`):** `nppesOrgs` + `nppesDoctors` (CMS federal zero-key API), `bbb`.
   - **United Kingdom (`GB`):** Public `companies_house` HTML + `intlPractitioners` + Maps + enrichment.
   - **Australia (`AU`):** Public `au_abr` + `intlPractitioners` + Maps + enrichment.
   - **UAE (`AE`):** Public `yellowpages-uae.com` + `intlPractitioners` + Maps + enrichment.
4. **Universal Quality Pipeline on EVERY Scrape Path (`orchestrator.js` AND `userRamRoutes.js`):**
   - Every lead MUST pass `geoBoundaryGate` (including city/district 3-digit PIN-prefix validation) → `passesUniversalPurityGate` → `foldCampusSubEntities` (`subEntityFolder`) → `goldenMerger` / multi-key dedup → `sanitizePublicLead` (100% white-label, zero directory URLs in `website`/`mapsUrl`) → Stage A+B enrichment via `turboLeaseCoordinator` / `leadEnricher`.
5. **Silent-Empty & Timeout Protection:**
   - Wrap optional external sources with `engineHealthRegistry.js` (`isEngineCircuitOpen` / `recordEngineResult`) and surface health only in Admin.
   - Never claim an engine is healthy based on `HTTP 200` alone — always verify `leads > 0`, `phones %`, `websites %`, `emails %`, and `socials %` on live probes.
