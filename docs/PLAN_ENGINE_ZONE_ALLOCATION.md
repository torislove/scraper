# Plan: Client, Master, Engines, Zones, Speed and RAM

Status: plan for approval. This page explains who does what, how zones and
engines are allocated today, what makes a sweep slow, and the fixes in order.

---

## 1. Who does what

| Part | Where it runs | Job | RAM budget |
| :--- | :--- | :--- | :--- |
| **Client** (`client/`, :5173) | Browser | India leads. Command Center, live search, lead table, export. Reads the server only. | Browser tab, ~50–150 MB |
| **Master** (`master/`, :5174) | Browser | Same UI for 11 countries. Own routes and admin tools. | Browser tab, ~50–150 MB |
| **Admin** (`admin/`, :5175) | Browser | Users, data vault, metrics, popups. | Browser tab |
| **Server** (`server/`, :5002) | Cloud (Railway) | Auth, folders, vault, SSE stream, sweep coordinator, taxonomy, geo gate, uplink intake. Scrapes when no local engine is attached. | 512 MB container, Node heap 192 MB |
| **Local engine** (`local-engine/`, :5055) | Your PC | Heavy sweeps: zone runner, Practo sweep, exports. Sends only clean leads to the server through `/api/local-uplink/*`. | 6–10 GB system RAM |

Rules that must never break:
- `server/` never imports `local-engine/`.
- Both sides use the same lead contract and the same taxonomy.
- Only clean, city-checked leads cross the uplink.

## 2. How zones are allocated today

1. The request goes to `prepareCategoryZoneDispatch`.
2. `resolveTargetZones` picks a scope: city, district or state.
3. For a city it calls `resolveZonesAsync` → `resolveDynamicCity`.
4. Zones come from: curated pack (hand-written), OSM/Nominatim boundary places,
   the 5-country gazetteer, the India extras index, then a synthetic sector grid
   only when real places are too few.
5. `buildCityZonePlan` de-duplicates, drops places outside the boundary, fills
   gaps, and returns `allZones` and `smartZones`.

Zone storage: memory cache → `cache/geo_zones.json` → SQLite atlas
(`zones_topology.sqlite`). A stored city entry is reused until it is stale.

**Fixed this week:** the Agra boundary lookup returned the *district* (1,716 km²),
so every village in it became a zone: **985 zones**. Village rows are now skipped
(towns, PIN localities and OSM quarters stay), and a stored list of 500+ zones for
a city under 3M people is rebuilt. Agra is now **47 real localities**.

## 3. How engines are allocated today

Each zone gets a plan from `buildZoneExecutionPlan`:

| Rule | Cloud 512 MB | Local 6–10 GB |
| :--- | :--- | :--- |
| Category queries per zone | first 9 | first 16 |
| Queries in first wave | 2–4 | 3–8 |
| Chunk size | 2 | 3–6 |
| Google Maps pages | 2–3 | 4–5 |
| Second pages | 1 | 3 |
| Zone deadline | 7.5–13 s | 9–18 s |
| Zone workers (parallel) | 1 | 16–28 |
| Live sweeps allowed | 1 | per session |

Engines per zone:

1. `gmapBulk` — first wave, widest reach, one call per zone.
2. `gmapDirect` — remaining category chunks, batched, 3 chunks at a time.
3. `directories` — JustDial / YellowPages / Sulekha, TLS sidecar.
4. `socialDorks` — Instagram / Facebook / LinkedIn.

Sidecar pressure is capped by semaphores in `server/src/services/concurrency.js`
(Maps 2–3, TLS 6–40, OSM 2–16). Local engine also runs `EngineBreaker`: after 5
failures in a row an engine is skipped for 10 zones.

## 4. Why sweeps feel slow

| Cause | Evidence | Fix |
| :--- | :--- | :--- |
| Fake zone count (district box) | Agra 985 zones × 18 queries | Done: 47 zones |
| Duplicate category work | umbrella "hospitals" expands to 18 queries | Done: dedupe + cap 8 per zone |
| Wide radius overlap | 4 km floor on a 2 km zone | Done: radius from spacing, 1.2–3.5 km |
| All engines on every zone | directories + social run even when Maps returns nothing | Done: yield skip after 10 empty zones |
| Dubai forced to emirate scope | 413 zones with "(Dubai)" suffix | Done: city-first scope, 223 zones, clean names |
| Practo sort passes crawl duplicates | fee pass: 521 pages, 11 new leads | Done: stop after 8 pages with no new row |
| Practo sweeps every city | log shows bangalore, mangalore … while user searches Agra | Make the sweep scope explicit (env), not all-India by default |
| Client table loads all vault rows | all sessions merged in one list | Server-side paging + city filter |

## 5. Target: zone and engine allocation

Zone count by city size (all modes):

| City size | All zones | Smart zones | Radius per zone |
| :--- | :--- | :--- | :--- |
| Mega metro (5M+) | up to 350 | 150–250 | 2.5–3.5 km |
| Large (1–5M) | 60–120 | 40–80 | 2.0–3.0 km |
| Mid (250k–1M) | 30–60 | 20–40 | 1.5–2.5 km |
| Town (<250k) | 15–25 | 12–20 | 1.5 km |

Engine routing by category family:

| Category | First engine | Second | Skip |
| :--- | :--- | :--- | :--- |
| Hospitals, clinics, doctors, dentists | gmapBulk + Practo registry | directories | social |
| Retail, food, salons | gmapBulk | JustDial | social unless no website |
| Trades (plumber, electrician) | JustDial | gmapDirect | bulk (poor) |
| Corporate, PRO, legal | gmapDirect | social dorks | JustDial |

Yield rule (per sweep, not per zone):
- Track new leads per engine per 10 zones.
- Below 1 lead / 10 zones → skip that engine for the rest of the sweep.
- Below 0.3 leads / zone for Google Maps in a zone → no second page.

## 6. Speed plan

Phase 1 — zone truth (done partly)
1. Village filter and sprawl rebuild: done, Agra 985 → 47.
2. Add the same rebuild check to the bundled atlas builder so every deployment
   starts clean.
3. Test: `tests/client_full_zones_and_categories.test.js`, Delhi 600+ test.

Phase 2 — query ranking (next)
1. Record leads per subcategory in the vault (`matchedSubcategory` already exists).
2. Sort `queriesToRun` by past yield for the same city + category.
3. Drop a query when it repeats an earlier one after normalisation.
4. Target: 30–40% fewer sidecar calls per zone.

Phase 3 — radius and overlap
1. Radius = half the distance to the nearest neighbouring zone, clamped 1.2–3.5 km.
2. Remove the 4 km floor in `gmapDirect` calls; the zone radius is the truth.
3. Target: fewer duplicate leads, fewer wasted pages.

Phase 4 — engine yield breaker
1. Extend `EngineBreaker` to a per-sweep yield counter (already has state events).
2. Skip an engine for the rest of the sweep when it stays empty.
3. Target: shorter tail, same lead count.

Phase 5 — RAM and heap
Cloud (512 MB):
- Keep Node heap 192 MB and `MAX_CONCURRENT_CLOUD_SWEEPS=1`.
- Stream leads to the client; never hold the full session in memory.
- Alpine/Node flags: `--max-old-space-size=192`, no source maps in prod.
- Measure: RSS after 3 sweeps must stay under 420 MB.

Localhost (6–10 GB):
- Heap comes from `computeLocalHeapMb`, not a fixed number.
- Zone workers 16–28; sidecar semaphores already scale by tier.
- Keep JSONL streaming on disk; do not load whole files.
- Measure: RSS stays under 1 GB while 4 jobs run.

Phase 6 — Practo sweep control
1. `PRACTO_CITIES` / `--cities` becomes explicit. Default: only the cities in
   `PRACTO_CITIES`; no silent all-India walk.
2. Keep the no-progress stop (done).
3. Target: one city cycle under 10 minutes instead of hours.

Phase 7 — client and master speed
1. Page the lead table (200 rows) and filter on the server.
2. Load the vault summary first, rows on scroll.
3. Keep the 0 ms local search; debounce server calls by 120 ms.
4. Target: table opens under 300 ms with 100k leads.

## 7. Five-country status (measured 2026-12-13)

All 5 markets were probed live: one zone, one query, one page, through
`gmapDirect` on the running sidecar.

| Country | City | Query | Zones | Queries | Leads | Time | Example |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| IN | Agra | hospitals | 47 | 8 per zone (18 total) | 20 | 789 ms | Swastik Hospital +91 87914 83838 |
| US | Dallas | plumbers | 108 | 6 | 20 | 532 ms | Roto-Rooter (972) 822-2200 |
| GB | London | plumbers | 444 | 6 | 20 | 468 ms | Piccadilly Plumbers 020 3051 0655 |
| AU | Sydney | plumbers | 560 | 6 | 20 | 532 ms | Plumber Sydney (02) 6422 2824 |
| AE | Dubai | plumbers | 223 | 5 | 20 | 510 ms | Fix UAE 056 813 1980 |

Run twice: before and after the query cap, spacing radius and city-first scope.
All five still return 20 leads with real phones. Zone radius is now 1.5–3 km
from the real gap to the next zone, not a fixed 4 km floor.

So every country returns real leads with real phones. The zone side and the
category side both work. The remaining work is volume, speed and consistency,
not basic reach.

Offline checks passed: `master_5countries_full_matrix`,
`universal_all_categories_5countries_purity` (8 suites), `five_market_engines`,
`client_full_zones_and_categories`.

### Engine support per country

| Country | Primary directory engine | Secondary | Notes |
| :--- | :--- | :--- | :--- |
| IN | JustDial + IndiaMart | OSM, social dorks | WhatsApp links only here |
| US | YellowPages TLS | Bing local, OSM | Phone format (AAA) AAA-AAAA |
| GB | Yell / sovereign batch | Bing local, OSM | Numbers as 020 … |
| AU | Sovereign batch | Bing local, OSM | Numbers as (02) … |
| AE | Sovereign batch | Bing local, OSM | Dubai searches resolve as emirate scope |

### Gaps to close per country

1. **IN**: 18 queries per zone is the widest fan-out. Rank them, then cap at the
   top 8 per zone; the umbrella already covers the rest across zones.
2. **US**: only 7 queries for "plumbers" and 86 zones for Dallas. Add the US
   trade list (drain cleaning, water heater, sewer) so a Dallas sweep is not thin.
3. **GB**: 449 zones is real but deep. Keep the trade query list, reduce pages
   per zone to 2, and rely on zone count for volume.
4. **AU**: same as GB. Confirm suburb names are not duplicated (Sydney CBD and
   Sydney Central Business District are the same place).
5. **AE**: force city scope for Dubai city, keep emirate scope only when the user
   asks for it. De-duplicate the "(Dubai)" suffix in zone names.
6. **All**: one quality score for every lead, so "best of the best" is provable.

### Taxonomy coverage, all 5 countries (measured)

| Country | Umbrellas resolved | Subcategory queries | Label failures | Cities in atlas |
| :--- | ---: | ---: | ---: | ---: |
| IN | 29/29 | 192 | 0 | 7,511 |
| US | 29/29 | 182 | 0 | 3,072 |
| GB | 29/29 | 166 | 0 | 859 |
| AU | 29/29 | 162 | 0 | 194 |
| AE | 29/29 | 160 | 0 | 107 |

So the taxonomy is complete in every country: each of the 29 umbrella
categories resolves, and every category label for that country produces a real
query with sub-categories. No empty labels, no missing country.

### Zone coverage, all 5 countries (measured)

| Country | Big city | Mid city | Small city |
| :--- | :--- | :--- | :--- |
| IN | Delhi 932 | Peravurani 20 | Zari Jamani 20 |
| US | Dallas 108 | Ensley 20 | Yukon 20 |
| GB | London 444 | Hawarden 20 | Omagh 20 |
| AU | Sydney 521 | Newcastle 43 | Griffith 20 |
| AE | Dubai 223 | Dubai Investment Park 206 | Zayed City 20 |

Rules now enforced:
1. **20-zone floor**: every resolved city gets at least 20 zones. Tiny towns
   used to resolve to 0–9 zones, so the sweep had nowhere to go. A ring of
   named sectors fills the gap, real place names always come first.
2. **Category rotation**: each zone runs 8 queries, and the window shifts by
   one per zone, so all 18 hospital queries are reached over a city, not just
   the first 8. Verified on Agra: 47 zones, 8 per zone, union = 18.
3. **Admin names are not cities**: "Texas" resolves as the state, not as a
   2,500-zone city. "Dubai" still resolves as a city because it is one.

Run the whole audit any time:

```
node scripts/audit-five-country-coverage.mjs
```

It checks umbrellas, labels, sample city zones and the atlas, and exits non-zero
on a real gap. Current result: `PASS: all 5 countries cover taxonomy and zones`.

### Best-of-best lead rules (all countries)

1. Keep a lead only when it has a name and at least one contact (phone, website
   or email).
2. Every lead now carries a **quality score from 0 to 100**, set once in
   `normalizeLead` (`computeQualityScore`):
   - verified mobile 35, other mobile 25, landline only 12, landline +4
   - website 12, email 10, socials up to 12
   - rating 4+ 10, rating 5, reviews 20+ 5, address 4, placeId 4, photo 2
   Measured: a full hospital lead scores 70; a name + address only scores 4.
3. De-duplicate by `placeId` first, then name + phone, then name + address.
4. Tag every lead with country, city, zone, category, subcategory and source.
5. The client "Quality" sort uses the server score, then rating. The client's
   own older score is the fallback for older stored leads.
6. Never mix a lead from another city: coordinate gate for mapped leads, text
   gate for leads without coordinates (done for the big-city names).

### Trade depth after this pass

| Country | Plumber queries before | After |
| :--- | ---: | ---: |
| IN | 6 | 8 |
| US | 6 | 9 |
| GB | 5 | 7 |
| AU | 5 | 6 |
| AE | 4 | 6 |

New queries cover what local trades actually sell: septic pumping, gas lines,
leak detection, water tank cleaning, borewell and motor repair, roof plumbing.

## 8. How we measure, not guess

For each change, run the same city twice and record:

- zones resolved, engine calls, seconds, leads, leads with a phone, duplicate rate
- server RSS and local RSS at the end
- drops by reason (out of bounds, purity, closed)

Store the numbers in `docs/SPEED_LOG.md`. No speed claim without a number.

## 9. Order of work

Done in this pass:
0. Five-country coverage audit script, and a 20-zone floor for every city.
1. Zone truth for Agra (985 → 47).
2. Query de-duplication and an 8-query cap per zone.
3. Radius from zone spacing; the 4 km floor is gone.
4. Engine yield breaker in the local zone runner.
5. Dubai resolves as a city (223 zones, no "(Dubai)" suffix).
6. Practo sweep takes `PRACTO_CITIES` / `--cities`.

Still to do:
1. Rank queries by measured yield instead of list order.
2. US trade query list (drain cleaning, water heater, sewer, septic).
3. AU/AE trade depth: plumbers are at 6 queries; raise to 8 (septic, gas
   fitting, water tank, villa maintenance).
4. Lead quality score and sort by score (section 7 rules).
5. Client table paging and server-side city filter.
6. RAM checks on cloud and localhost (Phase 5).
7. Clean the atlas metadata: 10 duplicate city names and 8 zero-zone entries
   (they self-heal on resolve, but the list should be clean).

Checks after every phase: `node scripts/check-lines.mjs`,
`node scripts/check-parity.mjs`, the zone tests, then one real Agra sweep.
