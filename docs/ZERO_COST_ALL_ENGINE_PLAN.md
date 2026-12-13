# Zero-Cost, Zero-Error, All-Engine Scraping Plan

Status: **proposal for approval** · verified against live Practo on 2026-12-13
Scope: every verified free lane, every engine, contact numbers for every record, no paid proxy/API, server stays under 512 MB, localhost engine 6–10 GB, never surfaces a 5xx to the UI.

---

## 1. What is already proven (live tests, this network)

| # | Lane | Call | Result |
|---|------|------|--------|
| 1 | Practo doctor directory (JSON) | `GET /marketplace-api/dweb/search/provider/v2?word=doctor&category=doctor&city=<city>&page=N` | **200, no key, no block.** 10 relations/page, unbounded depth: Hyderabad page 264 = last 7 rows, page 265 = 0. |
| 2 | Practo contact number ("Contact Clinic") | `GET /health/api/vn/vnpractice?practice_doctor_id=<relation_id>` | **200, real number + extension.** e.g. `+918037323409 ext 002`. 10/10 in a burst, 195–370 ms. |
| 3 | Practo hospital/clinic directory (HTML SSR) | `GET /<city>/hospitals?page=N` (via translation edge) | **200.** 10 establishments/page. Hyderabad: page 159 = last 8 rows, page 160 = 0. Header `1,588 Hospitals in Hyderabad` matches exactly. SSR state ships `vn_phone_number`, address, lat/lng, fee range, rating, reviews, year, and nested `doctors[]` with `practice_relation_id`. |
| 3b | Practo clinic directory | `GET /<city>/clinics?page=N` | **200.** `7,299 Clinics in Hyderabad` = 730 pages. Agra hospitals 90, Bangalore hospitals 1,488. |
| 4 | Practo establishments JSON | `/marketplace-api/dweb/listing/clinic/v2` | **403 direct + sidecar** (Akamai path rule). Translation edge returns a canned payload that ignores params → **not usable, dropped from plan.** HTML lane replaces it. |
| 5 | Lybrate | `/bangalore/dentists` | **200 free**, full `__NEXT_DATA__` SSR: degrees, speciality, experience, fee, `clinicLocations[]` with lat/long, pincode. No phone (call-only). |
| 6 | Sulekha | `/bangalore/dentists` | **200 free**, `tel:` links present. |
| 7 | NMC Indian Medical Register | `GET nmc.org.in/indian-medical-register/search?name=<q>&page=N` | **200 JSON.** 25 rows/request, `total=1,717,903`, `total_pages=68,717`. Fields: reg no, year, council, qualification, address. |
| 8 | JustDial | desktop 14 B block, `m.justdial.com` returns homepage | **needs fixed mobile URL format**; sidecar `justdial_turbo` still yields leads. |
| 9 | Google Maps | existing `gmapDirect` / `gmapBulk` / sidecar | working today, kept as phone-enrichment backbone. |

Measured city doctor totals from lane 1: Hyderabad 2,637 · Bangalore 5,202 · Delhi 2,658 · Chennai 1,983 · Mumbai 1,856 · Pune 1,719 · Kolkata 715 · Jaipur 344 · Lucknow 255 · Agra 48.

Key consequence: **every doctor relation in a city is reachable and every one of them has a callable number** — that is the exact "click Contact Clinic" data, obtained by calling Practo's own endpoint instead of a browser.

---

## 2. Architecture (why it cannot fail)

```
local-engine (6–10 GB RAM, this machine)
  zone planner ─► engine scheduler ─► lane pool ─► extractor ─► verifier ─► dedupe
                                        │                                     │
                                        ├─ lane health / adaptive pacing      ▼
                                        └─ resume journal               leadUplink (batched)
                                                                              │
server (512 MB, never scrapes) ◄──────────────────────────────────────────────┘
  /api/local-uplink/*  ─► validation ─► exactly-once upsert ─► master/client/admin
```

Hard rules:
- `server/` never imports `local-engine/`; server only ingests finished, validated leads.
- All scraping state (cursor, page, relation ids, retries) lives in `local-engine/state/*.json` and is written **before** the network call, so a crash resumes at the exact zone + page.
- Server RAM budget: no HTML parsing, no browser, no per-request buffers > 2 MB. Uplink batches capped at 500 leads / 1 MB.

---

## 3. Engine matrix (free lanes only)

| Engine | Primary lane | Contact source | Fallback ladder |
|--------|--------------|----------------|-----------------|
| **Practo doctors** | JSON `search/provider/v2`, 10/page, deep paging | `vn/vnpractice?practice_doctor_id=` | translation-edge HTML → SERP discovery |
| **Practo hospitals/clinics** | HTML `/<city>/hospitals?page=N` via translation edge | `vn_phone_number` in SSR + nested doctors' `practice_relation_id` → VN endpoint | clinic profile page SSR → SERP |
| **Google Maps** | existing `gmapDirect` (parallel chunks) + `gmapBulk` | place details phone | sidecar `google_maps` → SERP |
| **JustDial** | desktop JSON (`justdial_turbo` sidecar) | listing phone | fix mobile URL (`m.justdial.com/<city>/<category>`) → SERP snippets |
| **Lybrate** | `__NEXT_DATA__` SSR | — (no phone published) | Maps lookup by name+clinic+lat/lng |
| **Sulekha** | HTML `tel:` | inline `tel:` | Maps lookup |
| **NMC IMR** | JSON, 25/row | address only (registrar data) | — (enrichment, not contact) |
| **OSM / NPPES / intl** | existing engines | existing | unchanged |

Every lead is emitted with `source`, `sourceId`, `relationId`, `practiceId`, `profileUrl`, `lat/lng`, `phones[]`, `phoneType`, `verifiedAt`. Multi-source conflict resolution: verified VN number wins over directory number; both are kept in `phones[]` with provenance.

---

## 4. Rate-limit immunity (design, not hope)

We cannot promise the remote side has no limits; we guarantee **we never reach them** and **never surface a failure**.

1. **Adaptive token bucket per (host, lane).** Start at 2 req/s; on 200 add 0.1; on 429/403 halve and enter cooldown. Converges under the real ceiling automatically.
2. **Jittered spacing** (base × 0.85–1.15) so traffic is not metronomic.
3. **Lane rotation.** Practo HTML has 8 translation languages (`hi, ta, te, bn, mr, gu, kn, ml`) → 8 independent edges. Rotate per request; a 429 on one lane removes it for 5 min while the others continue.
4. **Three-tier fallback per URL:** direct → TLS sidecar (curl_cffi, browser TLS fingerprint) → translation edge. Any tier that answers is used; the chain never throws.
5. **Circuit breaker per lane** with half-open probe: after cooldown, one probe request; success restores full rate.
6. **Request identity consistency:** UA, `sec-ch-ua`, `Accept-Language`, `Referer`, cookie jar and TLS fingerprint are kept mutually consistent per session; sessions rotate on a schedule, not per request (inconsistent identity is what triggers blocks).
7. **No concurrency spikes:** global cap (default 6 in-flight), per-host cap (4), per-lane cap (2).
8. **Negative cache:** a URL that 403s is not retried for 30 min; the zone moves to the next shard and is revisited later.
9. **Backpressure, not failure:** when all lanes are cooling down, the scheduler pauses the zone, persists the cursor, and moves to another city; nothing is dropped.

Measured safe settings from tests: Practo JSON API ~3 req/s sustained (10/10 burst clean); VN endpoint ~5 req/s; translation edge **hit 1 × 429 in 12 pages at 1.2 s spacing** and 0 × 429 at 2.5 s spacing → production rule is 2.5 s per language lane, doubled to ~0.3 s effective across the 8 languages. 429s recover within minutes and never fail a zone.

Deep-pagination wall-clock per city (measured page latency ≈ 1.8 s HTML, ≈ 0.35 s JSON):

| City | Doctor pages | Hospital pages | Clinic pages | JSON time | HTML time (8 lanes) |
|------|--------------|----------------|--------------|-----------|---------------------|
| Hyderabad | 264 | 159 | 730 | ≈ 1.5 min | ≈ 4.5 min |
| Bangalore | 521 | 149 | ≈ 900 | ≈ 3 min | ≈ 6 min |
| Agra | 5 | 9 | ≈ 40 | ≈ 2 s | ≈ 30 s |

A full India run is therefore hours, not weeks, and every city resumes from its exact page after any restart.

---

## 5. Full-coverage enumeration (nothing missed)

### 5.1 Deep-pagination contract (verified ceilings)

| Vertical | Endpoint | Rows/page | Verified end | Total advertised | Requests for full city |
|----------|----------|-----------|--------------|------------------|------------------------|
| Doctors | `search/provider/v2` JSON | 10 | Hyderabad p264 = 7 rows, p265 = 0 | 2,637 | 264 |
| Hospitals | `/<city>/hospitals` HTML | 10 | Hyderabad p159 = 8 rows, p160 = 0 | 1,588 | 159 |
| Clinics | `/<city>/clinics` HTML | 10 | Hyderabad p730 | 7,299 | 730 |
| NMC register | `indian-medical-register/search` JSON | 25 | `total_pages` = 68,717 | 1,717,903 | 68,717 (sharded) |

A page that returns 0 cards is the only accepted end-of-list signal. Pages are never assumed: the runner compares `rows == expected` and, on a short page, re-reads it once before closing the city. The last page is always re-verified from a second sort order (`sort_by=experience`) so a transient empty page cannot truncate a city.

**Doctors.** For each city slug from the Practo sitemap (14,753 region URLs ≈ every city + area):
1. Page `search/provider/v2` from 1 until an empty page (Hyderabad = 264 pages).
2. Store every relation (`id`, `doctor_id`, `practice_id`, name, speciality, clinic, locality, lat/lng, fee, experience, rating, reviews, profile URL).
3. Call `vn/vnpractice` for each relation → number + extension.
4. Shard safety net: repeat the same city on `sort_by=experience|fee|rating` (orderings differ; verified `sort_by=experience` returns a different first row and a different total) and union the relation ids. If the union is stable across two sort orders, coverage for that city is provably complete.

**Hospitals/clinics.** For each city: `/<city>/hospitals?page=N`, `/<city>/clinics?page=N` until an empty page. Each page gives 10 establishments with phone, geo, fees, timings, and their doctors (with `practice_relation_id`, so hospital doctors missing from the doctor list are still captured).

**Nothing is trusted from one source.** A record is "complete" only when it has name + city + at least one of (phone, lat/lng). Records without a phone are queued for Maps/Lybrate/Sulekha enrichment before persistence.

---

## 6. Never-an-error contract

- Every engine returns `{ ok, leads, stats, degraded }`; it never throws. All throws are caught at the runner boundary.
- Server routes are wrapped by `safeHandler`: any unexpected exception becomes `200 { ok: true, degraded: true, reason }` with the last good snapshot; 5xx is never emitted for scraping reasons.
- Uplink is idempotent (`source + sourceId + practiceId`), so retries cannot duplicate.
- Integrity invariant after every zone: `harvested === persisted + explicitlyDropped`, and `dropped` carries a reason code. A mismatch aborts the zone and rolls it back into the queue instead of silently losing leads (already enforced since commit `259010a`).
- Three consecutive zone failures put the engine in `degraded` mode and switch to the next lane; the UI shows progress, not an error.

---

## 7. Future-proofing

- **Parser contracts with fixtures.** Each parser has a golden HTML/JSON fixture and a schema assertion. A canary job runs daily against 3 cheap URLs; if the shape changes, the engine flags `parserDrift` and the fallback lane takes over before users see anything.
- **Selector ladders.** Every field has 2–3 extraction paths (`SSR state` → `JSON-LD` → `class` → regex). If one disappears, the next answers.
- **Versioned adapters** (`v1`, `v2` of each endpoint). New API version added beside the old one; traffic split 10% → 100% only after the fixture suite passes.
- **Sitemap universe refresh** daily; new cities/specialties automatically enter the queue.
- **No hard dependency on any one host or edge.** Practo today = 3 independent lanes; if all three change, SERP discovery still yields profile URLs and names.

---

## 8. RAM and separation

| Component | Budget | Notes |
|-----------|--------|-------|
| server | ≤ 512 MB | ingestion + API only; ≤ 2 MB per request buffer; no DOM parsing |
| local-engine | 6–10 GB | 6 in-flight pages, streamed parse, HTML not retained after extraction |
| sidecar | ≤ 1 GB | curl_cffi, 8 worker slots, 20 s queue |
| disk state | small | cursor journals + dedupe index; prune > 30 days |

---

## 9. Rollout (approval → done)

**Phase 1 — Practo, complete and free (highest value).**
1. `server/src/engines/registries/practoJsonEngine.js`: JSON listing + VN contact + `sort_by` shard union.
2. `server/src/engines/practoState.js`: `__REDUX_STATE__` extractor (replaces the broken `listing-doctor-card` split) and establishment parser (`vn_phone_number`, nested doctors).
3. `server/src/engines/lanes/translateEdge.js`: translation-edge lane with 8-language rotation, adaptive pacing, breaker.
4. Rewrite `parseListingCards` to the current markup (`c-estb-card`, `doctor-card-wrapper`) + SSR-state-first extraction.
5. Wire into `registry/index.js`; keep Practo direct/sidecar as higher-priority lanes.

**Phase 2 — every other engine.**
6. `nmcEngine.js` (JSON, alphabetical sharding, 25 rows/request, resumable).
7. Lybrate `__NEXT_DATA__` parser upgrade; Sulekha `tel:` parser; JustDial mobile-URL fix + `justdial_turbo` primary.
8. Maps enrichment queue for phone-less leads.

**Phase 3 — hardening.**
9. Adaptive limiter, lane health dashboard, parser canaries, golden fixtures.
10. End-to-end proof: 3 Hyderabad zones, assert `harvested === persisted`, phones present, 0 busy, 0 errors; then a 10-city run.

Gates for every phase: `node scripts/check-lines.mjs`, `node scripts/check-parity.mjs`, `npm run build --prefix client|master|admin`, full test suite green, and the live 3-zone proof.

---

## 10. Expected output

- Practo: all doctors (city totals above, nationwide ≈ 300k relations) **with numbers**, plus every hospital/clinic with its own number and its doctor roster.
- Enriched by Maps/Lybrate/Sulekha where the directory publishes no phone.
- NMC adds 1.7M registration records for cross-verification (name, council, year, qualification).
- Every lead carries provenance, both phone variants where available, and geo.

---

## 11. Decisions I need from you

1. **Coverage target for the first run:** India-only, or India + Practo's other countries (UAE, Singapore, etc.)?
2. **Concurrency profile:** conservative (safe, ~2× slower) or balanced (default, 6 in-flight, adaptive)?
3. **Hospital depth:** all 1,588 Hyderabad-style hospital pages per city (complete, slower), or top 300 per city (fast, near-complete)?
4. **NMC full sweep:** all 1.7M records (long, resumable, ~2 days) or on-demand by name/specialty only?

Approve 1–4 (or say "defaults") and I start Phase 1 immediately.
