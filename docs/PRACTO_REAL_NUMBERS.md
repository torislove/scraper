# Practo real numbers: how the pipeline works

Practo publishes a **virtual call-tracking line**. A call to it reaches the
clinic, but the line belongs to Practo. The doctor's own number is **masked**
(`+919*****9`) and the hidden digits are not in the page, the JSON or any
Practo API. No scraper can recover them.

So we do not try. We look for the number that the clinic or hospital publishes
itself, and we check it against more than one source.

## Files

| File | Job |
| --- | --- |
| `local-engine/phone_utils.py` | Clean a phone string, find its 10-digit mobile form, flag toll-free, STD, masked and virtual numbers. |
| `local-engine/number_enricher.py` | Ask Google listing, website, search, Instagram and Facebook for the real number. Score every number by how many sources agree. Write the CSV. |
| `local-engine/tests/test_phone_enricher.py` | Unit tests. No network. |
| `local-engine/practoRealPhones.js` | Older single-pass finder (Maps + website). Kept for the dashboard "Real phones" download. |
| `server/python/tls_engine.py` | The Python TLS sidecar on `127.0.0.1:5003`. It does every fetch, so JavaScript and Python never touch a browser. |

## How a number is found

For each lead the enricher calls the sidecar:

1. **gbp** - `POST /lookup/gmap-place` with the name, area, city and lat/lng.
   The listing must be in the same city, and either carry the business name or
   be the clinic the doctor works in. The listing name is saved in the CSV so
   you can audit the match.
2. **website** - `POST /fetch` on `/`, `/contact`, `/contact-us`, `/about`.
   Reads `tel:`, `wa.me/`, `api.whatsapp.com` and plain 10-digit mobiles. The
   page must name the business and the city.
3. **instagram / facebook** - `POST /fetch` on the profile URL. Reads
   `og:description`, JSON-LD and `tel:` links.
4. **search** - only when no mobile is confirmed yet:
   `"name" "city" phone OR whatsapp`, `site:instagram.com ...`,
   `site:facebook.com ...`. Reads the returned snippets.

Numbers that Practo marked virtual, masked numbers, toll-free numbers, STD
landlines and the blacklist are removed before scoring. A virtual number can
never win.

## Status

| Status | Meaning |
| --- | --- |
| `Verified Real (Multi-Source)` | The same mobile came from 2 or more sources. |
| `Likely Real (Single Source)` | A mobile came from the Google listing or the website only. |
| `Unconfirmed (Search Only)` | A mobile came only from search results or a social page. Useful, but call to confirm. |
| `Virtual / Landline Only` | Only STD, toll-free, masked or IVR numbers exist for this lead. |
| `Missing` | Nothing usable found. |

The CSV holds `Verified Real Mobile`, `Matched Sources`,
`Phone Verification Status`, `WhatsApp Link` and `Google Listing Name`.

## Run it

```bash
python local-engine/number_enricher.py                 # all leads, resume on
python local-engine/number_enricher.py --limit=20      # try 20
python local-engine/number_enricher.py --workers=4 --concurrency=6
python local-engine/number_enricher.py --fresh         # redo everything
python -m unittest local-engine/tests/test_phone_enricher.py
```

`--workers` sets how many leads run in parallel. `--concurrency` sets how many
page fetches each lead may run. A re-run reuses rows that already have a
mobile, so only new leads cost time.

## Automatic run

`local-engine/practoAuto.js` now runs sweep -> export -> **real-number pass**
and then waits. Turn the pass off with `--verify=0` or
`PRACTO_AUTO_VERIFY=0`. The pass is skipped when the sidecar is down.

## Where the result goes

```
Practo sweep (local-engine/practoSweep.js)
   -> data/practo/leads/<state>/<city>-<kind>.jsonl
   -> export (practoExport.js): data/practo/export/practo-all-leads.jsonl
   -> real-number pass (number_enricher.py): practo-verified-phones.csv
   -> dashboard: http://127.0.0.1:5055/status  (Verified numbers CSV button)
```

The cloud server (`server/`) still receives only clean leads through
`/api/local-uplink/leads`. The enricher runs on the user's computer with the
sidecar, so the 512 MB cloud box does no scraping and no page fetching.
