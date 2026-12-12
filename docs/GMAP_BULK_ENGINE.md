# Proprietary Google Maps Bulk Engine

Zero-browser, zero-API-key bulk zone scraper. Runs **alongside** the legacy
zone-batch engine (which remains in place, untouched, until explicitly
removed). Replaces browser automation with direct TLS-fingerprinted HTTP
(`curl_cffi`) against Google Maps search RPCs inside the Python TLS sidecar.

## Components

| Layer | File | Role |
|---|---|---|
| Scraper core | `server/python/gmap_rpc.py` | `scrape_gmap_zone_batch()` staged sweep + dedup helpers |
| Sidecar endpoint | `server/python/tls_engine.py` | `POST /scrape/gmap-zone-batch` on `:5003` |
| Node bridge | `server/src/engines/gmapBulk/index.js` | `runGmapBulkZoneBatch` / `runGmapBulkSingleZone` / `isGmapBulkAvailable` |
| Concurrency | `server/src/services/concurrency.js` | `gmapBulkSemaphore` (limit 2; 1 when compact512/throttled) |
| Lead builder | `server/src/engines/gmapDirect/index.js` | shared `classifyAndBuildGmapLead` (source tag `gmap_bulk_rpc`) |

## Sweep pipeline (per query)

1. **Tight probe** — small-radius offset 0 to confirm zone density.
2. **Parallel offset scan** — `maxPages × 20` results across the full radius
   (ThreadPoolExecutor inside the sidecar).
3. **H3-style hex-ring subdivision** — if ≥80 leads found, re-probe with
   sub-centers at radius/2 to fill spatial gaps.
4. **Optional query variants** — caller-supplied synonyms swept the same way.

Dedup: `placeId` identity → `name+phone(last-10)` identity → ~400 m spatial
grid (same normalized name within radius). Phone normalization, dummy-phone
rejection and CSV 30-column contract are handled by the shared Node lead
builder — exports stay zero-leak (source tag `gmap_bulk_rpc` only).

## Request contract

```jsonc
POST http://127.0.0.1:5003/scrape/gmap-zone-batch
{
  "zones": [{ "q": "Plumbers in Andheri West, Mumbai", "lat": 19.136, "lng": 72.829, "variants": ["Pipe Repair"] }],
  "country": "IN",          // per-request default; IN/US/GB/AU/AE
  "maxPages": 5,            // pages of 20 per zone
  "radius": 12000,          // meters
  "workers": 6,             // sidecar thread pool cap
  "dedupRadiusM": 400
}
// -> { success, count, zones, ms, leads: [ {name, phone, website, placeId, rating, lat, lng, _queryIndex} ] }
```

Node bridge chunks requests at `ZONES_PER_CALL = 5` zones and gates each
chunk through `gmapBulkSemaphore`, so a 512 MB deployment never sees an
unbounded payload. Aborted signals resolve to `[]` without network I/O.

## RAM & speed (measured 2026-12-12, Windows dev box)

| Metric | Value |
|---|---|
| Sidecar idle working set | 52.8 MB |
| Sidecar after 4-zone sweep | 55.3 MB |
| Mumbai plumbers (1 query + 2 variants) | 144 leads / 3.5 s (120 phones) |
| 2-zone HTTP batch (Andheri West) | 149 leads / 1.6 s |
| Multi-country benchmark (4 zones) | 288 leads total |

Multi-country benchmark (maxPages 5, radius 12 km, 6 workers):

| Zone | Country | Leads | With phone | Time |
|---|---|---|---|---|
| Plumbers — Andheri West, Mumbai | IN | 78 | 61 | 1.5 s |
| Interior Designers — Connaught Place, Delhi | IN | 54 | 47 | 1.6 s |
| Dentists — Soho, London | GB | 63 | 60 | 1.8 s |
| Gyms — Brooklyn, New York | US | 93 | 76 | 3.1 s |

The legacy third-party Go engine has been **removed from the codebase** (Phase 1,
commit `7f1873d`): `server/src/engines/gosom/` deleted, orchestrator swapped to
`gmapBulk`, source tag `gosom_google_maps_fast` → `gmap_bulk_rpc`. `gmapBulk`
is now the **sole** Google Maps engine. A/B benchmarking against the legacy
engine is therefore no longer possible (and no longer needed); the bench script
is kept at `C:/Users/manoj/AppData/Local/Temp/opencode/gmap_yield_bench.py` for
reference only.

## Tests

`tests/proprietary_gmap_bulk_engine.test.js` (run: `node --test tests/proprietary_gmap_bulk_engine.test.js`):

- zero browser/crawler dependency tokens in bridge + Python modules
- zero legacy-engine coupling in the new engine
- sidecar route wiring
- bridge exports, clean source tag, semaphore + chunk-size gates
- abort-safety (resolves `[]` fast, no network)
- Python offline behaviour: identity keys, 400 m spatial dedup, `py_compile`