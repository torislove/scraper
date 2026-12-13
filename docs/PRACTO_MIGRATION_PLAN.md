# Plan: remove the Practo page and move Practo into the original scrapers

Goal: one lead contract, one taxonomy, one UI. Practo becomes a normal source
next to Google Maps, JustDial and the rest, with no separate page, no separate
category strings and no separate CSV route.

Rules:

- Do not touch cloud code behaviour (`server/` stays under 512 MB and never
  imports `local-engine/`).
- Do not break another engine. Practo is the only thing that changes.
- Keep the virtual line ban. `virtualNumbers` stays on every lead.
- Local only. No push.

## 1. What exists today

| Part | File | Practo-only? |
| --- | --- | --- |
| Practo cockpit page | `local-engine/dashboard.html` | yes |
| Practo HTTP routes | `local-engine/index.js` (`/status`, `/api/download/real-phones*`, `/api/download/verified`, `/api/verified/stats`) | yes |
| Practo status helper | `local-engine/practoStatus.js` | yes |
| Practo lead mapper | `server/src/engines/registries/practoState.js` | shared file, Practo-specific strings |
| Practo listing parser | `server/src/engines/registries/practoEngine.js` | shared file |
| Practo JSON/SSR engine | `server/src/engines/registries/practoJsonEngine.js` | shared file |
| Local city sweeps | `local-engine/practoSweep.js`, `practoSpecialitySweep.js` | local only |
| Export and number pass | `local-engine/practoExport.js`, `number_enricher.py` | local only |

The problem: `practoState.js` builds its own category text, for example
`<Speciality> · Doctors & Medical Practitioners` and `<Type>s · Hospitals &
Clinics`. No other engine uses that shape, and the shared classifier
(`classifyQuery` in `server/src/taxonomy/classifier.js`) is never asked. So the
same business gets a different category depending on which engine found it.

## 2. What the original scrapers use

Two things every engine shares:

1. `normalizeLead(raw, source)` in `server/src/engines/contract.js` — the one
   lead shape, with `category`, `subcategory`, `matchedSubcategory`, `entityType`,
   `sources`, `sourceCount`, `qualityScore` and the rest.
2. `classifyQuery(query, country)` in `server/src/taxonomy/classifier.js` — the
   one taxonomy. It returns a key, `isGeneric`, `isParticular`, `intentType`,
   `businessModelLabel`, `label`, `categoryFamily`, `mode`, `expansionMode`.
   `server/src/taxonomy/index.js` adds the country trees: `resolveNaics`,
   `resolveNiche`, `resolveCommodity`, `getSubvectorsForQuery`.

Practo must use both, like `gmapDirect` already does through
`classifyAndBuildGmapLead`.

## 3. What we remove

| Remove | Replace with |
| --- | --- |
| `local-engine/dashboard.html` | nothing. The main app shows the progress. |
| `GET /status` HTML | JSON: `GET /api/status` already exists; make `/status` return the same JSON |
| `GET /api/download/real-phones`, `/api/download/real-phones.csv` | `GET /api/download/export` and `/api/download/export.csv` (already exist) |
| `GET /api/download/verified`, `/api/verified/stats` | `GET /api/download/export?verified=1` and the stats block inside `/api/status` |
| `local-engine/practoStatus.js` | the `status` block in `/api/status` |
| `practoRealPhones.js` routes only | file stays, the routes go |

Keep: `/health`, `/api/status`, `/api/leads`, `/api/lead`,
`/api/download/export`, `/api/download/export.csv`.

## 4. Taxonomy migration

### 4.1 One call decides the category

In `practoState.js`, replace the hand-built strings with one call:

```js
const tax = classifyQuery(speciality || type || category || '', 'IN');
category: tax.label,
subcategory: tax.key,
matchedSubcategory: speciality || type || '',
categoryFamily: tax.categoryFamily,
intentType: tax.intentType,
```

`label` and `key` are what every other engine writes, so a hospital found by
Practo and the same hospital found by Google Maps land in the same category.

### 4.2 Speciality to taxonomy

Practo slugs are already in `PRACTO_SPECIALTIES` (42 values). They map to the
shared taxonomy as follows:

| Practo slug | Shared key family | Kind |
| --- | --- | --- |
| `doctors`, `general-physician`, `general-medicine` | general practice | doctor |
| `dentist`, `orthodontist`, `periodontist`, `endodontist`, `prosthodontist`, `pediatric-dentist` | dental | doctor |
| `gynecologist`, `pediatrician`, `dermatologist`, `orthopedist`, `cardiologist`, `neurologist`, `psychiatrist`, `ophthalmologist`, `ear-nose-throat-ent-specialist`, `gastroenterologist`, `urologist`, `endocrinologist`, `oncologist`, `nephrologist`, `pulmonologist`, `rheumatologist`, `diabetologist` | medical specialist | doctor |
| `general-surgeon`, `cosmetic-surgeon`, `plastic-surgeon`, `neurosurgeon`, `urological-surgeon`, `laparoscopic-surgeon`, `bariatric-surgeon` | surgical specialist | doctor |
| `physiotherapist`, `dietitian-nutritionist`, `speech-therapist`, `psychologist`, `sexologist`, `yoga-and-naturopathy`, `ayurveda`, `homeopath` | allied health | doctor |
| `hospitals` | healthcare facility | facility |
| `clinics` | healthcare facility | facility |

The table is a check, not a second taxonomy: the code always calls
`classifyQuery`. If the classifier returns `isGeneric` for a slug, the lead is
kept with `category = 'Healthcare'` and `subcategory = slug`, so nothing is
lost.

### 4.3 Categories and subcategories on the lead

| Field | Value | Rule |
| --- | --- | --- |
| `entityType` | `individual` or `establishment` | unchanged |
| `kind` | `doctor`, `hospital`, `clinic` | from the listing that produced the row |
| `category` | `classifyQuery(...).label` | one for every engine |
| `subcategory` | `classifyQuery(...).key` | stable key, not display text |
| `matchedSubcategory` | the Practo speciality text | kept for audit |
| `specialities` | array | additive, never overwrites |
| `sourceKind` | `city_list`, `speciality_list`, `establishment_nested` | audit only |
| `source` | `practo_registry` | unchanged |
| `virtualNumbers` | array of banned digits | kept, never exported as a phone |

## 5. Code migration steps

1. **Contract first.** Add `kind`, `categoryFamily` and `specialities` to
   `normalizeLead` in `server/src/engines/contract.js`. Additive only, default
   empty, so other engines do not change.
2. **Practo mapper.** In `practoState.js`, call `classifyQuery` once per entity
   and write `label`, `key`, `categoryFamily`, `intentType`. Delete the
   `` · Doctors & Medical Practitioners `` and `` · Hospitals & Clinics ``
   strings.
3. **Listing parser.** `practoEngine.parseListingCards` keeps the speciality
   text. It must also keep the slug that produced the row, so
   `sourceKind=speciality_list` is provable.
4. **Export.** `practoExport.js` merges on id and unions `specialities[]`. It
   writes `kind` and keeps `virtualNumbers`. No category is ever overwritten by
   an empty value. Every row also passes through `applyTaxonomy()` while it is
   read, so the export carries the shared category even for rows written with
   the old text. The raw JSONL is never rewritten: a live sweep keeps appending
   to it, and an in-place rewrite could drop those lines.
5. **Routes.** In `local-engine/index.js`, delete the four Practo-only routes.
   `/status` returns JSON. Update the "How it works" link target.
6. **Page.** Delete `local-engine/dashboard.html`. `practoStatus.js` stays: it
   builds the JSON that `/api/status` returns, and it is not a page.
7. **Re-export.** Run `practoExport.js` once. Keep the old export as
   `export/practo-all-leads.pre-taxonomy.jsonl` for one week.
8. **Auto run.** `practoAuto.js` keeps sweep → export → number pass. It no
   longer logs a page URL.
9. **City not on Practo.** When a city writes zero rows, `practoSweep.js` marks
   it `absent` in `sweepState.json`, writes `data/practo/missingCities.json`
   with `takenBy: [google_maps, justdial, sulekha]`, and parks it for 24 hours.
   It is not retried every pass, and the other engines cover it.

## 6. Checks

Run these in the sandbox root, in this order.

1. `node --check` on every changed JS file.
2. `node tests/practo_lybrate_parsers.test.js` — parser and taxonomy tokens.
3. `node tests/proprietary_gmap_bulk_engine.test.js` — the other engines still
   load and pass.
4. `python -m unittest local-engine/tests/test_phone_enricher.py` — 21 checks.
5. Taxonomy spot check: 20 Agra leads from each engine, one table of
   `name | engine | category | subcategory`. The same business from two engines
   must show the same pair. Zero rows may keep the old `· Doctors` text.
6. Route check: `curl /status` returns JSON; the four deleted routes return
   404; `/api/download/export.csv` returns the header row.
7. `node scripts/check-lines.mjs` and `node scripts/check-parity.mjs` — both
   must pass, because `server/` files changed.
8. Build the three apps once: `npm run build --prefix client`,
   `--prefix master`, `--prefix admin`.

## 7. Rollback

- Every data file is a copy first. The old export stays on disk.
- The code change is additive in `contract.js`; revert is one commit.
- No database write, no push.

## 8. Order of work

1. `normalizeLead` additive fields.
2. `practoState.js` taxonomy call.
3. Speciality slug on the listing card.
4. Export rewrite and backup.
5. Route removal and `/status` JSON.
6. Delete the cockpit page and `practoStatus.js`.
7. Run the eight checks.
8. Re-run the Agra numbers after the change and compare with today: 3,215
   records, 1,472 facilities, 1,743 doctors, 1,469 real mobiles.
