# Plan: correct Practo numbers for all major cities

This plan says how the Practo pipeline works today, what is wrong, what to
change, and how to prove each change in a sandbox before it touches real data.

Rules that hold for the whole plan:

- Practo is read city by city with pagination. Zones are not needed for Practo.
- Virtual lines are skipped. A Practo virtual or call-tracking number is never
  stored as a lead number, never exported and never counted. Its digits are
  kept in `virtualNumbers` only, so another source cannot pass them off as real.
- Only real, callable mobile numbers count. Practo's masked digits are never
  unmasked and never counted.
- Local work only. The 512 MB cloud server never runs a sweep. Only final clean
  leads go to `/api/local-uplink/leads`.
- One category per lead. No mix-up between doctors, hospitals, clinics and
  specialities.

## 1. How it works today (measured 13 Dec 2026)

| Step | File | What it does |
| --- | --- | --- |
| City sweep | `local-engine/practoSweep.js` | doctors by JSON pages, hospitals and clinics by SSR pages; appends JSONL per city and kind; checkpoint after each page |
| Speciality sweep | `local-engine/practoSpecialitySweep.js` | reads `/city/<speciality>` HTML pages, appends new doctors to `<city>-specialities.jsonl` |
| Export | `local-engine/practoExport.js` | dedupes all city files into `export/practo-all-leads.jsonl`, links a doctor to his clinic's phone bank on `practiceId` |
| Number pass | `local-engine/number_enricher.py` | 5 sources per lead through the Python sidecar: Google listing, website, Instagram, Facebook, search; scores one status |
| Sidecar | `server/python/tls_engine.py` on `:5003` | `/health`, `/fetch`, `/lookup/gmap-place`, `/scrape/gmap-zone-batch` |
| Supervisor | `local-engine/practoAuto.js` | sweep, export, then the number pass |

Observed data: 10,381 rows, 9,744 unique leads, 149 cities, 4 states,
10,231 doctors and 150 establishments before the hospital fix.

## 2. What is wrong now

These are seen facts, not guesses.

1. **Hospitals in big cities stop early.** Bangalore printed "1,488 hospitals"
   and Hyderabad printed "1,588", but the sweep returned 0 establishments in
   1 page for both. The city state still held an old "done" mark. Agra now
   works (90 printed, 175 collected) because its state was reset.
2. **Speciality doctors lose their speciality.** `practoSpecialitySweep.js`
   writes to a separate file and the lead category comes from the generic
   doctor path, so a dentist found on `/bangalore/dentist` can be filed as a
   plain doctor.
3. **State folder mix-up.** The first speciality run wrote to `leads/other/`
   because the state was read before `STATE_BY_CITY` was checked. One city now
   has files in two state folders (`other` and `uttar-pradesh`).
4. **Duplicate lead ids across files.** The same doctor can be in
   `-doctors.jsonl` and `-specialities.jsonl`. The export dedupes by id but
   keeps the first category it sees, so the speciality can be lost.
5. **No sandbox.** Every path is hardcoded to `local-engine/data/practo`, so a
   test run writes into real data.
6. **No per-engine counters.** A dead engine is silent. We cannot see whether
   the sidecar failed or the site refused.
7. **A doctor gets numbers only by name match.** Matching works on name plus
   400 m distance, but a doctor with a personal clinic and no Google listing
   gets nothing, even when his hospital already has a number.

## 3. Target behaviour

### 3.1 City and pagination

- The unit of work is `city + kind + page`. A city is done only when the
  printed total ("1,588 Hospitals in Hyderabad") is met, or three honest
  attempts fail. A failed page never marks done.
- The city list comes from one file, `local-engine/cityList.js`, in order:
  metro, large city, then the rest. `sweepState.json` keeps
  `{city, kind, page, printedTotal, collected, doneReason}`.
- A restart reads the state file and continues at the next unfinished page.
  It never starts a city from page 1 when `done` is false.

### 3.2 Taxonomy: one category per lead, no mix-up

One source of truth: `server/src/engines/registries/practoEngine.js`
(`PRACTO_SPECIALTIES`, `PRACTO_LISTING_KINDS`) plus the classifier in
`server/src/taxonomy/classifier.js`.

Rules:

- `entityType`: `individual` for a doctor, `establishment` for a hospital or
  a clinic. Nothing else.
- `kind`: `doctors`, `hospitals` or `clinics`, from the listing that produced
  the row.
- `category`: from quality scores, exactly one:
  `<Speciality> · Doctors & Medical Practitioners` for a doctor,
  `Hospitals & Clinics` for an establishment.
- `specialities`: an array. A doctor can have more than one speciality and a
  dentist page can add `dentist`. This is additive and never replaces a value.
- `sourceKind`: `city_list`, `speciality_list` or `establishment_nested`. This
  tells us where the row came from without changing the category.
- One file per city per kind. The speciality pass appends to
  `<city>-doctors.jsonl` with `sourceKind=speciality_list` and
  `specialities[]`, not to a separate file. Separate files are what caused
  duplicate ids and lost categories.
- The export merges on id and unions `specialities[]` and `phonesDetail[]`. It
  never overwrites a category with an empty one.

### 3.3 Numbers: real, mobile, and properly enriched

A number counts only when all of these are true:

- 10 digits, starts with 6-9, not a known call-tracking prefix, not the
  Practo virtual line, not toll-free, not an STD landline, not masked.
- The page that carries it is about the same business: name match, or
  distance under 400 m, or the same `practiceId`.

Virtual lines are removed at export. The lead keeps only real numbers, and
`virtualNumbers` holds the banned digits. A lead whose only number was virtual
leaves the export with `phone` empty, not with the virtual line.

Enrichment steps, in this order, stop as soon as two sources agree:

1. Practo's own real numbers (`emergency_phone_number`, schema `telephone`,
   `tel:` links) go to source `listing`. Virtual lines are dropped here too.
2. Google Maps: the clinic or doctor listing goes to source `gbp`. This is the
   main source for a mobile that Practo hides.
3. The clinic website (`/`, `/contact`, `/contact-us`, `/about`) goes to
   source `website`. One fetch per site, reused by every doctor who works
   there.
4. JustDial and Sulekha go to source `directory`. These carry a mobile for
   many Indian clinics that have no website.
5. Instagram and Facebook go to `instagram` and `facebook`: bio, `og:description`
   and `wa.me` links.
6. Search snippets go to `search`, only when nothing is confirmed yet.

A doctor also inherits his clinic's numbers: by `practiceId` first, then by
clinic name plus 400 m. The inherited number is tagged `via=practice` or
`via=clinic-name` so the score can tell it apart from a direct hit.

Status is unchanged: two sources = `Verified Real (Multi-Source)`, one Google
listing or one website = `Likely Real (Single Source)`, search or social only =
`Unconfirmed (Search Only)`, otherwise `Virtual / Landline Only` or `Missing`.

### 3.4 Parallel engines

Every engine has its own slot count and its own on-disk cache. A dead engine
lowers coverage but never stops the run, and its failure is counted.

| Engine | Slots | Cache | Key |
| --- | --- | --- | --- |
| sidecar page fetch | 8 | 24 h | url |
| Google listing (`gbp`) | 2 | 7 d | name + area + city |
| Google bulk by city | 2 | 7 d | city + category |
| website fetch | 6 | 24 h | domain + path |
| Instagram, Facebook | 4 | 24 h | url |
| JustDial, Sulekha | 2 | 7 d | name + city |
| search | 3 | 12 h | query |

Rules:

- One request at a time per domain, 5 s timeout, backoff, stop a domain after
  3 failures.
- Stop early for a lead when two sources agree.
- A run prints a per-engine table: calls, hits, errors, cache hits.
- Nothing in the number layer is per zone. It reads the whole city export.

### 3.5 Python sidecar

The sidecar must answer these four calls, and the run must check them before
it starts:

| Call | Check |
| --- | --- |
| `GET /health` | 200 and `curl_cffi_available: true` |
| `POST /fetch` | 200 with `text` for one known page |
| `POST /lookup/gmap-place` | 200 with `place` for one known clinic |
| `POST /scrape/gmap-zone-batch` | 200 with `leads` for one small zone |

If a check fails, the run stops with a clear message. It does not continue
with one source less by accident. `--allow-degraded` is the only way to
continue, and then the summary marks the run as degraded.

### 3.6 Sandbox

All local scripts must take their data root from `PRACTO_DATA_ROOT`. One small
module, `local-engine/practoPaths.js`, returns every path, and every script
uses it instead of `path.join(__dirname, 'data', 'practo')`.

A sandbox run uses:

- a temp data root (`PRACTO_DATA_ROOT=…/tmp/practo-sandbox`)
- a sidecar on `:5053` (`TLS_SIDECAR_URL=http://127.0.0.1:5053`)
- `--upload=0`, so nothing reaches the server
- one fixed city (`agra`) and 2 speciality pages
- a check that no file outside the temp root changed

Sandbox acceptance: agra doctors, hospitals and specialities complete, export
has no duplicate id, every lead has one `kind`, and the number pass finds a
mobile for at least the same leads as today.

## 4. Changes, file by file

| File | Change |
| --- | --- |
| `local-engine/cityList.js` (new) | ordered major-city list with state and tier; single source for all runs |
| `local-engine/practoPaths.js` (new) | every path from `PRACTO_DATA_ROOT`; used by sweep, speciality, export, auto, enricher |
| `local-engine/practoSweep.js` | read the printed total for every city and kind; clear a stale `done` when the collected count is below 97% of it; write `kind`, `sourceKind`, `printedTotal`; keep one file per city per kind |
| `local-engine/practoSpecialitySweep.js` | append to `<city>-doctors.jsonl`; set `sourceKind=speciality_list`, `specialities[]`, `category` from the slug; find the state through `STATE_BY_CITY` before any folder is made; move any `leads/other/*` file to its real state folder |
| `local-engine/practoExport.js` | drop every virtual line and keep its digits in `virtualNumbers` (already added); union `specialities[]` and phones on merge; never overwrite a category with an empty value; count by `kind`; fail when one id has two kinds |
| `local-engine/number_enricher.py` | add JustDial and Sulekha as a `directory` source; add `kind` and `via` columns; inherit clinic numbers by `practiceId` then name + 400 m; one fetch per website; per-engine counters in `verified-stats.json`; read the data root from `PRACTO_DATA_ROOT`; keep the `virtualNumbers` ban (already added) |
| `server/python/tls_engine.py` | no logic change expected; add the four health checks to the run script |
| `local-engine/practoAuto.js` | run the preflight checks; pass the data root through; stop on a failed preflight unless `--allow-degraded` |
| `server/src/engines/registries/practoState.js` | keep the speciality in `specialities[]` as an array so two specialities cannot overwrite each other |
| `docs/REAL_NUMBER_SEARCH_PLAN.md` | this file |

## 5. Acceptance checks

Run these in the sandbox, in this order. Each must print its own pass line.

1. `node --check` on each changed JS file.
2. `node tests/practo_lybrate_parsers.test.js` — parser and taxonomy checks.
3. `python -m unittest local-engine/tests/test_phone_enricher.py` — 21 checks.
4. Sandbox sweep, one city:
   `PRACTO_DATA_ROOT=…/practo-sandbox node local-engine/practoSweep.js --city=agra --kinds=doctors,hospitals,clinics`
   Pass: hospital rows reach 90% of the printed total, `kind` is set on every
   row, no row outside the temp root.
5. Sandbox speciality, 2 pages:
   `PRACTO_DATA_ROOT=…/practo-sandbox node local-engine/practoSpecialitySweep.js --city=agra --pages=2`
   Pass: rows land in `uttar-pradesh/agra-doctors.jsonl`, each has a
   `specialities[]` value, no duplicate id.
6. Sandbox export: no duplicate id, one `kind` per id, counts per kind printed.
7. Sandbox number pass with preflight:
   `PRACTO_DATA_ROOT=…/practo-sandbox TLS_SIDECAR_URL=http://127.0.0.1:5053 python local-engine/number_enricher.py`
   Pass: preflight table all green, per-engine table printed, at least the same
   verified count as the Agra baseline (10 verified, 39 likely, 2 virtual on
   51 leads), `via` present for inherited numbers.

Only after all seven pass: reset the stale hospital state for Bangalore,
Hyderabad and Delhi, then run the real city list.

## 6. Order of work

1. Sandbox plumbing: `practoPaths.js`, `PRACTO_DATA_ROOT`, sidecar on `:5053`.
2. Hospital total rule: trust the printed total, clear stale `done`, prove on
   Bangalore (1,488) and Hyderabad (1,588).
3. Taxonomy: one file per city per kind, `kind`, `sourceKind`,
   `specialities[]`, speciality category from the slug; move `leads/other/*`.
4. Export merge rules and per-kind counts.
5. Number pass: clinic inheritance by `practiceId`, one website fetch per
   site, per-engine counters, `via` column.
6. Preflight checks in `practoAuto.js`.
7. Real run over the major-city list, metros first.
8. Dashboard: city progress, per-engine health, per-kind counts.

## Appendix A: master city list

`local-engine/cityList.js` holds this list in this order. The sweep runs the
metros first, so the biggest yield lands first. Every entry has a state, so no
file can land in `leads/other/` again.

| # | City | State |
| --- | --- | --- |
| 1 | Delhi | Delhi |
| 2 | Mumbai | Maharashtra |
| 3 | Bangalore | Karnataka |
| 4 | Hyderabad | Telangana |
| 5 | Chennai | Tamil Nadu |
| 6 | Kolkata | West Bengal |
| 7 | Pune | Maharashtra |
| 8 | Ahmedabad | Gujarat |
| 9 | Surat | Gujarat |
| 10 | Jaipur | Rajasthan |
| 11 | Lucknow | Uttar Pradesh |
| 12 | Kanpur | Uttar Pradesh |
| 13 | Nagpur | Maharashtra |
| 14 | Indore | Madhya Pradesh |
| 15 | Thane | Maharashtra |
| 16 | Bhopal | Madhya Pradesh |
| 17 | Visakhapatnam | Andhra Pradesh |
| 18 | Patna | Bihar |
| 19 | Vadodara | Gujarat |
| 20 | Ghaziabad | Uttar Pradesh |
| 21 | Ludhiana | Punjab |
| 22 | Agra | Uttar Pradesh |
| 23 | Nashik | Maharashtra |
| 24 | Faridabad | Haryana |
| 25 | Meerut | Uttar Pradesh |
| 26 | Rajkot | Gujarat |
| 27 | Varanasi | Uttar Pradesh |
| 28 | Srinagar | Jammu and Kashmir |
| 29 | Aurangabad | Maharashtra |
| 30 | Dhanbad | Jharkhand |
| 31 | Amritsar | Punjab |
| 32 | Allahabad | Uttar Pradesh |
| 33 | Ranchi | Jharkhand |
| 34 | Howrah | West Bengal |
| 35 | Coimbatore | Tamil Nadu |
| 36 | Jabalpur | Madhya Pradesh |
| 37 | Gwalior | Madhya Pradesh |
| 38 | Vijayawada | Andhra Pradesh |
| 39 | Jodhpur | Rajasthan |
| 40 | Madurai | Tamil Nadu |
| 41 | Raipur | Chhattisgarh |
| 42 | Kota | Rajasthan |
| 43 | Chandigarh | Chandigarh |
| 44 | Guwahati | Assam |
| 45 | Solapur | Maharashtra |
| 46 | Hubli | Karnataka |
| 47 | Mysore | Karnataka |
| 48 | Tiruchirappalli | Tamil Nadu |
| 49 | Bareilly | Uttar Pradesh |
| 50 | Aligarh | Uttar Pradesh |
| 51 | Tiruppur | Tamil Nadu |
| 52 | Moradabad | Uttar Pradesh |
| 53 | Jalandhar | Punjab |
| 54 | Bhubaneswar | Odisha |
| 55 | Salem | Tamil Nadu |
| 56 | Warangal | Telangana |
| 57 | Guntur | Andhra Pradesh |
| 58 | Bhiwandi | Maharashtra |
| 59 | Saharanpur | Uttar Pradesh |
| 60 | Gorakhpur | Uttar Pradesh |
| 61 | Bikaner | Rajasthan |
| 62 | Amravati | Maharashtra |
| 63 | Noida | Uttar Pradesh |
| 64 | Jamshedpur | Jharkhand |
| 65 | Bhilai | Chhattisgarh |
| 66 | Cuttack | Odisha |
| 67 | Kochi | Kerala |
| 68 | Nellore | Andhra Pradesh |
| 69 | Bhavnagar | Gujarat |
| 70 | Dehradun | Uttarakhand |
| 71 | Durgapur | West Bengal |
| 72 | Asansol | West Bengal |
| 73 | Rourkela | Odisha |
| 74 | Nanded | Maharashtra |
| 75 | Kolhapur | Maharashtra |
| 76 | Ajmer | Rajasthan |
| 77 | Akola | Maharashtra |
| 78 | Jamnagar | Gujarat |
| 79 | Ujjain | Madhya Pradesh |
| 80 | Siliguri | West Bengal |
| 81 | Jhansi | Uttar Pradesh |
| 82 | Jammu | Jammu and Kashmir |
| 83 | Mangalore | Karnataka |
| 84 | Erode | Tamil Nadu |
| 85 | Belgaum | Karnataka |
| 86 | Tirunelveli | Tamil Nadu |
| 87 | Jalgaon | Maharashtra |
| 88 | Udaipur | Rajasthan |
| 89 | Tirupati | Andhra Pradesh |
| 90 | Davanagere | Karnataka |
| 91 | Kozhikode | Kerala |
| 92 | Kurnool | Andhra Pradesh |
| 93 | Bellary | Karnataka |
| 94 | Patiala | Punjab |
| 95 | Bhagalpur | Bihar |
| 96 | Muzaffarnagar | Uttar Pradesh |
| 97 | Latur | Maharashtra |
| 98 | Dhule | Maharashtra |
| 99 | Rohtak | Haryana |
| 100 | Bhatinda | Punjab |

More cities join the same list later. A city that Practo does not know is
skipped after one empty page and retried at most once a day.
