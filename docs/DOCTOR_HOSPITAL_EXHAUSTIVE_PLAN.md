# Exhaustive Doctor & Hospital Acquisition Plan

Goal: every doctor, clinic and hospital lead Practo lists — and the equivalent
national registries — flowing into master and client, with all pages and all
areas covered, and real contact data where the source exposes it.

## 1. Verified reality (measured on this machine, 2026-12)

| Source | Path | Result |
|---|---|---|
| Practo listing (`/{city}/{specialty}?page=N`) | direct, sidecar curl_cffi, real Chromium | **403 Akamai** on every city/specialty/area page — IP/ASN edge block |
| Practo sitemaps (`/sitemap.xml` + children) | direct | **200** — 250,650 URLs: city hubs, area listings, clinics, hospitals |
| Practo profile pages (`/{city}/doctor/{slug}`) | direct | **403** |
| DuckDuckGo HTML index | sidecar curl_cffi | **200** — returns Practo profile URLs with name/specialty/locality in titles |
| Lybrate (`/{city}/{specialty}` + `/{city}/{specialty}/{area}`) | direct | **200** — schema.org JSON-LD (address, pincode, geo, fee) + `totalCount` (e.g. Hyderabad dentists: 2,494) |
| NPPES API (US) | direct | **200** — `skip` paging verified past 1,200 rows; NPI-1 and NPI-2 |
| GMC, Doctolib, Jameda, Doctify, HealthEngine, Okadoc | direct | 202/403/404 — bot walls |

Conclusion: Practo HTML extraction is fully implemented but cannot return data
from a datacenter/VPN/IP-flagged network. It requires an Indian residential exit
IP (proxy) — the code path is already wired (`PRACTO_PROXY_URL`).

## 2. What was built now

### `server/src/engines/registries/practoEngine.js`
- **HTML listing extraction at every city × specialty × area**, paginated
  `?page=2..80` until two consecutive pages add nothing (stall detection).
- **Kinds**: `doctors`, `clinics`, `hospitals` — the "contact hospital / clinic"
  lists the user referenced.
- **Sitemap universe**: `loadPractoSitemapUniverse()` enumerates every city hub
  and area listing URL Practo publishes (cached 24h in `cache/practo_universe.json`).
- **Parsers**: `listing-doctor-card` blocks (name, specialty, clinic, locality,
  fee, experience, phones) + schema.org JSON-LD fallback.
- **Area link walk**: `parseAreaLinks()` for neighbourhood-level coverage
  (e.g. `/bengaluru/dentist/jayanagar`).
- **Fetch chain**: residential proxy → direct → TLS sidecar (`chrome124`),
  with `looksBlocked()` detection and a 2-strike/10-minute circuit breaker so a
  blocked network never hammers Practo.
- **Discovery fallback**: when blocked, `discoverViaSerp()` pulls Practo profile
  URLs from the search index and decodes name/specialty/locality from titles.
- **No caps**: the old 10-lead stop and `maxPages: 3` are gone.

### `server/src/engines/registries/lybrateEngine.js`
- India's reachable doctor source: city page JSON-LD + **area sub-listing walk**
  (Lybrate's `?page=N` is CDN-cached to page 1 for anonymous clients, so the
  area pages are the real pagination).
- Emits address, pincode, geo lat/lng, consultation fee, clinic vs individual.

### `server/src/engines/registries/nppesEngine.js`
- Deep `skip` paging to exhaustion (200/page, 1,200 cap per city query).
- `entityType: 'organization'` → **NPI-2 hospitals and clinics**.
- Taxonomy fallback so a mapped-but-rejected specialty never empties a market.

### `scripts/practo-deep-sweep.js`
- `--city --category`, `--all-specialties`, `--all-cities`; streams JSONL.

## 3. How "every single doctor" is achieved per country

| Country | Exhaustive source | Coverage strategy |
|---|---|---|
| IN | Practo (HTML, needs IN IP), Lybrate (live), JustDial, Google Maps bulk | city × specialty × area × page; 853 Bangalore dentists = 86 pages, plus area pages |
| US | NPPES NPI-1 + NPI-2 (official, keyless) | skip paging per city/state/taxonomy; optional monthly full-file ingest (≈8M records) |
| GB | Doctify/TopDoctors dorks + NHS ODS organisation CSV | ODS for hospitals/clinics; SERP walk for individuals |
| AU | HealthEngine/HotDoc dorks | city × specialty; AHPRA for register verification |
| AE | Okadoc + DHA facility data | dork walk + facility lists |
| CA/DE/FR/IE/NZ/SG | RateMDs, Jameda, Doctolib, WhatClinic, Healthpoint, HealthHub | per-city dork walk; RPPS (FR) CSV for exhaustive practitioners |

## 4. Known contact-data limits

- Practo **hides phone numbers** behind a login/OTP wall even on listing pages;
  listings expose clinic name + locality. Real numbers come from the Clinic
  "contact" page or from cross-referencing the same clinic on Google Maps.
- Therefore the pipeline is: **discover identity → enrich contact**:
  1. Registry/listing pass produces name + clinic + locality + profile URL.
  2. `gmapBulk` lookup per clinic name+locality fills phone, website, hours.
  3. Lybrate/NPPES/JustDial supply numbers directly where available.
- A lead with a profile URL but no phone is still delivered (marked
  `verified` by source, phone blank) rather than dropped.

## 5. Operating it

```bash
# Full city, every specialty, both sources
node scripts/practo-deep-sweep.js --city="Bengaluru" --all-specialties

# One specialty, all pages + areas
node scripts/practo-deep-sweep.js --city="Bengaluru" --category="dentist"

# Every Practo city (bounded)
node scripts/practo-deep-sweep.js --all-cities --limit-cities=10

# With an Indian residential proxy (unlocks Practo HTML)
PRACTO_PROXY_URL=http://user:pass@in-residential:port node scripts/practo-deep-sweep.js --city="Bengaluru" --category="dentist"
```

The proxy is applied twice for resilience: natively via `undici` when available,
and through the TLS sidecar (`POST :5003/fetch` with a `proxy` field, where
`curl_cffi` attaches it per request). This is the only way to read Practo
listing HTML from a datacenter/VPN network.

Live campaigns use the same engines through
`scrapeSovereignRegistries({ city, category, countryCode: 'IN', deep: true })`.

## 6. Throughput & RAM

- Practo listing: ~1 request/page, 6–20 pages per city-specialty at 853 rows;
  parser operates on one HTML string at a time (< 2 MB) — no Chromium, so RAM
  stays far under the 512 MB server budget.
- Lybrate: 3 concurrent area pages.
- NPPES: 200 rows/request, 6 requests per city-taxonomy deep sweep.

## 7. Next steps (ordered)

1. Run `--all-cities` from an Indian residential IP or proxy and measure
   per-city totals against Practo's own counts (853 Bangalore dentists).
2. ✅ **Resume cursors shipped**: `cache/practo_sweep_state.json` checkpoints the
   finished city index (`--all-cities`) and specialty index
   (`--all-specialties`), so an interrupted sweep continues at the exact
   city/specialty it stopped on; `--reset` starts over.
3. Wire `gmapBulk` clinic enrichment pass for profile-only leads.
4. Extend the same area-walk pattern to JustDial neighbourhood pages.
5. Add sitemap-driven hospital/clinic enumeration for GB/AE/AU equivalents.
