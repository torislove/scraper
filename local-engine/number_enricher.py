"""
local-engine/number_enricher.py
Zero-browser phone cross-check for scraped leads.

What it does, per lead:
  1. Google Business listing (gbp) through the local TLS sidecar.
  2. The clinic's own website: "/", "/contact", "/contact-us", "/about".
  3. Facebook / Instagram public page: og:description, JSON-LD, tel: links.
  4. Search snippets when no mobile is confirmed, with three queries.

Then it counts how many independent sources returned the same 10-digit mobile
and gives one status:

  Verified Real (Multi-Source)      same mobile in 2+ sources
  Likely Real (Single Source)       mobile in gbp or website only
  Unconfirmed (Search Only)         mobile in search / instagram / facebook only
  Virtual / Landline Only           only STD, toll-free, masked or IVR numbers
  Missing                           nothing usable

Virtual lines that Practo itself marked are removed before scoring, so a
call-tracking number can never count as a real mobile.

Usage:
  python local-engine/number_enricher.py
  python local-engine/number_enricher.py --input data.jsonl --output out.csv
  python local-engine/number_enricher.py --limit=20 --concurrency=4 --no-gbp

Memory stays low: the input is read line by line and written in small batches.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import os
import re
import sys
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set

try:
    import httpx
except ImportError:  # pragma: no cover - httpx is optional, sidecar is enough
    httpx = None

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from phone_utils import (  # noqa: E402
    MOBILE_RE,
    Phone,
    extract_from_text,
    is_virtual,
    national10,
    normalize,
    whatsapp_link,
)

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_ROOT = os.path.join(HERE, "data", "practo")
DEFAULT_INPUT = os.path.join(DATA_ROOT, "export", "practo-all-leads.jsonl")
DEFAULT_OUTPUT = os.path.join(DATA_ROOT, "export", "practo-verified-phones.csv")
SIDECAR = os.environ.get("TLS_SIDECAR_URL", "http://127.0.0.1:5003").rstrip("/")

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)
TIMEOUT = 5.0
RETRIES = 3

SOURCES = ("gbp", "website", "search", "instagram", "facebook", "listing")
LOCAL_SOURCES = {"gbp", "website"}  # a single hit here is still believable

STATUS_MULTI = "Verified Real (Multi-Source)"
STATUS_SINGLE = "Likely Real (Single Source)"
STATUS_SEARCH = "Unconfirmed (Search Only)"
STATUS_VIRTUAL = "Virtual / Landline Only"
STATUS_MISSING = "Missing"

COL_VERIFIED = "Verified Real Mobile"
COL_SOURCES = "Matched Sources"
COL_STATUS = "Phone Verification Status"
COL_WHATSAPP = "WhatsApp Link"
COL_GBP = "Google Listing Name"

EXTRA_COLUMNS = [COL_VERIFIED, COL_SOURCES, COL_STATUS, COL_WHATSAPP, COL_GBP]
DEFAULT_COLUMNS = [
    "id", "name", "phone", "website", "city", "state", "address",
    "area", "category", "entityType", "practoUrl", "instagram", "facebook",
]

OG_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\']og:(?:description|title)["\'][^>]+content=["\']([^"\']{5,600})["\']',
    re.I,
)
JSONLD_RE = re.compile(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', re.I | re.S)
TAG_RE = re.compile(r"<[^>]+>")
DDG_LINK_RE = re.compile(r'<a[^>]+class=["\'][^"\']*result-link[^"\']*["\'][^>]*>(.*?)</a>', re.I | re.S)
DDG_SNIP_RE = re.compile(r'<td[^>]*class=["\'][^"\']*result-snippet[^"\']*["\'][^>]*>(.*?)</td>', re.I | re.S)
YAHOO_BLOCK_RE = re.compile(r'<div[^>]+class=["\'][^"\']*algo[^"\']*["\'][^>]*>(.*?)</div>', re.I | re.S)


def clean_text(html: str, limit: int = 20000) -> str:
    """Tags out, whitespace folded, length capped."""
    text = TAG_RE.sub(" ", str(html or "")[: limit * 4])
    return re.sub(r"\s+", " ", text).strip()[:limit]


def norm_name(value: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", " ", str(value or "").lower()).strip()


def name_tokens(name: str) -> List[str]:
    stop = {
        "the", "and", "dr", "doctor", "clinic", "hospital", "centre", "center",
        "care", "medical", "health", "pvt", "ltd", "private", "limited", "of",
        "multispeciality", "multi", "speciality",
    }
    return [t for t in norm_name(name).split() if len(t) >= 3 and t not in stop]


def name_matches(text: str, name: str, city: str = "") -> bool:
    """Does this page/snippet talk about the same business?"""
    hay = norm_name(text)
    if not hay:
        return False
    city_ok = not city or norm_name(city) in hay
    tokens = name_tokens(name)
    if not tokens:
        return city_ok
    hits = sum(1 for t in tokens if t in hay)
    if len(tokens) == 1:
        return hits == 1 and city_ok
    return hits >= min(2, len(tokens)) and city_ok


@dataclass
class Lead:
    name: str
    city: str = ""
    area: str = ""
    lat: Optional[float] = None
    lng: Optional[float] = None
    website: str = ""
    instagram: str = ""
    facebook: str = ""
    phone: str = ""
    virtual_digits: Set[str] = field(default_factory=set)
    published: Set[str] = field(default_factory=set)
    raw: dict = field(default_factory=dict)


@dataclass
class Result:
    verified_mobile: str = ""
    sources: Dict[str, Set[str]] = field(default_factory=dict)
    status: str = STATUS_MISSING
    whatsapp: str = ""
    listing_name: str = ""

    @property
    def matched_sources(self) -> str:
        return ",".join(sorted(s for s, nums in self.sources.items() if self.verified_mobile in nums))

    def as_row(self) -> dict:
        return {
            COL_VERIFIED: self.verified_mobile,
            COL_SOURCES: self.matched_sources,
            COL_STATUS: self.status,
            COL_WHATSAPP: self.whatsapp,
            COL_GBP: self.listing_name,
        }


def lead_from_row(row: dict) -> Lead:
    """Build a Lead from a Practo export row (JSONL or CSV)."""
    detail = row.get("phonesDetail") or []
    virtual, published = set(), set()
    if isinstance(detail, list):
        for entry in detail:
            if not isinstance(entry, dict):
                continue
            kind = str(entry.get("type") or "")
            if kind == "virtual":
                key = national10(entry.get("number"))
                if key:
                    virtual.add(key)
            elif kind in ("emergency", "owner"):
                info = normalize(entry.get("number"))
                if info.is_mobile:
                    published.add(info.national)
    if str(row.get("isVirtualProxy", "")).lower() in ("true", "yes", "1") and row.get("phone"):
        key = national10(row.get("phone"))
        if key:
            virtual.add(key)
    # The export removes virtual lines and keeps only their digits, so the same
    # digits can never come back as a "real" number from another source.
    for value in row.get("virtualNumbers") or []:
        key = national10(value)
        if key:
            virtual.add(key)

    def num(value):
        try:
            return float(value)
        except (TypeError, ValueError):
            return None

    return Lead(
        name=str(row.get("name") or "").strip(),
        city=str(row.get("city") or "").strip(),
        area=str(row.get("area") or row.get("locality") or "").strip(),
        lat=num(row.get("lat")),
        lng=num(row.get("lng")),
        website=str(row.get("website") or "").strip(),
        instagram=str(row.get("instagram") or "").strip(),
        facebook=str(row.get("facebook") or "").strip(),
        phone=str(row.get("phone") or "").strip(),
        virtual_digits=virtual,
        published=published,
        raw=row,
    )


class Fetcher:
    """Small async fetcher: local TLS sidecar first, httpx after, 5s timeout."""

    def __init__(self, concurrency: int = 4, timeout: float = TIMEOUT):
        self.timeout = timeout
        self.sem = asyncio.Semaphore(max(1, concurrency))
        self.sidecar_ok: Optional[bool] = None
        self.client = (
            httpx.AsyncClient(
                timeout=timeout,
                follow_redirects=True,
                headers={"User-Agent": USER_AGENT, "Accept-Language": "en-IN,en;q=0.9"},
            )
            if httpx
            else None
        )

    async def close(self):
        if self.client is not None:
            await self.client.aclose()

    async def _post_json(self, url: str, payload: dict, timeout: float):
        if self.client is None:
            return None
        try:
            res = await self.client.post(url, json=payload, timeout=timeout)
            if res.status_code != 200:
                return None
            return res.json()
        except Exception:
            return None

    async def health(self) -> bool:
        """Is the local TLS sidecar (server/python/tls_engine.py) answering?"""
        if self.sidecar_ok is not None:
            return self.sidecar_ok
        if self.client is None:
            self.sidecar_ok = False
            return False
        try:
            res = await self.client.get(f"{SIDECAR}/health", timeout=4)
            self.sidecar_ok = res.status_code == 200 and "ok" in res.text.lower()
        except Exception:
            self.sidecar_ok = False
        return self.sidecar_ok

    async def _once(self, url: str) -> str:
        async with self.sem:
            if await self.health():
                data = await self._post_json(
                    f"{SIDECAR}/fetch",
                    {"url": url, "timeout": int(self.timeout), "unwrap": True},
                    self.timeout + 4,
                )
                if data and isinstance(data.get("text"), str) and data["text"]:
                    return data["text"]
            if self.client is None:
                return ""
            try:
                res = await self.client.get(url)
                if res.status_code == 200:
                    return res.text
            except Exception:
                return ""
            return ""

    async def fetch(self, url: str) -> str:
        """GET a page with exponential backoff. Never raises."""
        if not url:
            return ""
        page = url if re.match(r"^https?://", url) else f"https://{url}"
        for attempt in range(RETRIES):
            text = await self._once(page)
            if text:
                return text
            await asyncio.sleep(0.5 * (2 ** attempt))
        return ""

    async def gbp(self, lead: Lead) -> Optional[dict]:
        """Google Business listing for the lead, or None."""
        if not lead.name:
            return None
        async with self.sem:
            data = await self._post_json(
                f"{SIDECAR}/lookup/gmap-place",
                {
                    "name": lead.name,
                    "locality": lead.area,
                    "city": lead.city,
                    "lat": lead.lat,
                    "lng": lead.lng,
                    "country": "IN",
                },
                14,
            )
        if not data or not data.get("place"):
            return None
        return data["place"]


def strip_noise(text: str) -> str:
    """Search result pages carry nav junk; drop script/style first."""
    out = re.sub(r"<script\b.*?</script>", " ", str(text or ""), flags=re.I | re.S)
    out = re.sub(r"<style\b.*?</style>", " ", out, flags=re.I | re.S)
    return out


def parse_search_snippets(html: str) -> List[str]:
    """Titles + snippets from DDG lite/html or Yahoo result pages."""
    page = strip_noise(html)
    snippets = [clean_text(s, 600) for s in DDG_SNIP_RE.findall(page)]
    titles = [clean_text(s, 200) for s in DDG_LINK_RE.findall(page)]
    if not snippets and not titles:
        for block in YAHOO_BLOCK_RE.findall(page)[:20]:
            text = clean_text(block, 400)
            if len(text) > 40:
                snippets.append(text)
    out = [t for t in titles if t]
    out.extend(s for s in snippets if s and s not in out)
    return out[:12]


async def search_snippets(fetcher: Fetcher, query: str) -> List[str]:
    """One query, three engines, first non-empty answer wins."""
    from urllib.parse import quote_plus

    q = quote_plus(query)
    for url in (
        f"https://lite.duckduckgo.com/lite/?q={q}",
        f"https://html.duckduckgo.com/html/?q={q}",
        f"https://search.yahoo.com/search?p={q}",
    ):
        html = await fetcher.fetch(url)
        snippets = parse_search_snippets(html)
        if snippets:
            return snippets
    return []


def numbers_by_source(text: str, name: str, city: str, need_match: bool = True) -> Set[str]:
    """Real mobiles in a page, kept only when the page is about this business."""
    if not text:
        return set()
    if need_match and not name_matches(clean_text(text, 30000), name, city):
        return set()
    found = extract_from_text(text)
    out = {p.national for p in found["phones"] if p.is_mobile and not p.virtual}
    out.update(found["whatsapp"])
    return {n for n in out if n}


def website_pages(site: str) -> List[str]:
    base = site.rstrip("/")
    return [base + "/", base + "/contact", base + "/contact-us", base + "/about"]


async def from_website(fetcher: Fetcher, lead: Lead) -> Set[str]:
    if not lead.website:
        return set()
    numbers: Set[str] = set()
    for page in website_pages(lead.website):
        html = await fetcher.fetch(page)
        if not html:
            continue
        numbers |= numbers_by_source(html, lead.name, lead.city)
        if len(numbers) >= 2:
            break
    return numbers


async def from_social(fetcher: Fetcher, lead: Lead, url: str) -> Set[str]:
    if not url:
        return set()
    html = await fetcher.fetch(url)
    if not html:
        return set()
    parts = [m for m in OG_RE.findall(html)]
    parts.extend(JSONLD_RE.findall(html))
    parts.append(clean_text(html, 30000))
    numbers: Set[str] = set()
    for part in parts:
        numbers |= numbers_by_source(part, lead.name, lead.city, need_match=False)
    return numbers


def search_queries(lead: Lead) -> List[str]:
    name = lead.name.replace('"', "").strip()
    city = lead.city.strip()
    if not name:
        return []
    return [
        f'"{name}" "{city}" phone OR whatsapp',
        f'site:instagram.com "{name}" "{city}"',
        f'site:facebook.com "{name}" "{city}"',
    ]


async def from_search(fetcher: Fetcher, lead: Lead) -> Set[str]:
    numbers: Set[str] = set()
    for query in search_queries(lead):
        snippets = await search_snippets(fetcher, query)
        if not snippets:
            continue
        # The name can sit in the title and the number in the snippet, so match
        # the identity on the joined page, then read the numbers from it.
        blob = " \n ".join(snippets)
        numbers |= numbers_by_source(blob, lead.name, lead.city)
        if len(numbers) >= 2:
            break
    return numbers


def score(sources: Dict[str, Set[str]], virtual: Iterable[str] = ()) -> Result:
    """
    Merge source -> mobiles and decide the status.

    A number in two independent sources wins. One source is believable only
    when it is gbp or website. Virtual, masked and landline numbers are never
    candidates.
    """
    banned = {n for n in map(national10, virtual or []) if n}
    clean: Dict[str, Set[str]] = {}
    for source, numbers in sources.items():
        # Only a real Indian mobile can win: 10 digits, starts 6-9, not a known
        # call-tracking prefix, not a number Practo itself marked as virtual.
        keep = {
            n for n in numbers
            if n and MOBILE_RE.match(str(n)) and n not in banned and not is_virtual(n)
        }
        if keep:
            clean[source] = keep

    per_number: Dict[str, Set[str]] = {}
    for source, numbers in clean.items():
        for number in numbers:
            per_number.setdefault(number, set()).add(source)

    result = Result(sources=clean)
    if not per_number:
        result.status = STATUS_VIRTUAL if (banned or _had_numbers(sources)) else STATUS_MISSING
        return result

    def rank(number: str):
        srcs = per_number[number]
        local = srcs & LOCAL_SOURCES
        return (len(srcs), len(local))

    best = sorted(per_number, key=lambda n: (rank(n), n), reverse=True)[0]
    srcs = per_number[best]
    result.verified_mobile = best
    result.whatsapp = whatsapp_link(best)
    if len(srcs) >= 2:
        result.status = STATUS_MULTI
    elif srcs & LOCAL_SOURCES:
        result.status = STATUS_SINGLE
    else:
        result.status = STATUS_SEARCH
    return result


def _had_numbers(sources: Dict[str, Set[str]]) -> bool:
    return any(bool(v) for v in sources.values())


async def verify_lead(lead: Lead, fetcher: Fetcher, use_gbp: bool = True) -> Result:
    """Run every source for one lead and score the result."""
    sources: Dict[str, Set[str]] = {}
    if lead.published:
        sources["listing"] = set(lead.published)

    listing_name = ""
    if use_gbp:
        place = await fetcher.gbp(lead)
        if place:
            listing_name = str(place.get("name") or "")
            blob = " ".join(str(place.get(k) or "") for k in ("name", "address", "phone", "phones"))
            # The listing must be about this business: same name, or a clinic the
            # doctor works in (address/city match), never a random same-name shop.
            same_place = name_matches(blob, lead.name, lead.city)
            same_city = bool(lead.city) and norm_name(lead.city) in norm_name(blob)
            if same_place or same_city:
                numbers = numbers_by_source(blob, lead.name, lead.city, need_match=False)
                if numbers:
                    sources["gbp"] = numbers
            if not lead.website and place.get("website"):
                lead.website = str(place["website"])
            if not lead.facebook and place.get("facebook"):
                lead.facebook = str(place["facebook"])

    numbers = await from_website(fetcher, lead)
    if numbers:
        sources["website"] = numbers

    for key, url in (("instagram", lead.instagram), ("facebook", lead.facebook)):
        if url:
            numbers = await from_social(fetcher, lead, url)
            if numbers:
                sources[key] = numbers

    premobile = [n for nums in sources.values() for n in nums]
    if not premobile:
        numbers = await from_search(fetcher, lead)
        if numbers:
            sources["search"] = numbers

    result = score(sources, lead.virtual_digits)
    result.listing_name = listing_name
    return result


def read_rows(path: str) -> Iterable[dict]:
    """Stream JSONL or CSV rows without loading the file."""
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        if path.lower().endswith(".csv"):
            for row in csv.DictReader(fh):
                yield row
            return
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue


def output_columns(first_row: Optional[dict]) -> List[str]:
    base = list(DEFAULT_COLUMNS)
    if first_row:
        for key in first_row:
            if key not in base and not isinstance(first_row[key], (dict, list)):
                base.append(key)
    return base + EXTRA_COLUMNS


def load_cache(path: str) -> Dict[str, dict]:
    """Rows already checked in a previous run, so a re-run only does new leads."""
    cache: Dict[str, dict] = {}
    if not os.path.exists(path):
        return cache
    try:
        with open(path, "r", encoding="utf-8", errors="replace", newline="") as fh:
            for row in csv.DictReader(fh):
                key = str(row.get("id") or "").strip()
                mobile = str(row.get(COL_VERIFIED) or "").strip()
                status = str(row.get(COL_STATUS) or "").strip()
                if key and mobile and status in (STATUS_MULTI, STATUS_SINGLE):
                    cache[key] = {
                        "number": mobile,
                        "sources": str(row.get(COL_SOURCES) or "").split(","),
                        "status": status,
                        "whatsapp": str(row.get(COL_WHATSAPP) or ""),
                        "listing": str(row.get(COL_GBP) or ""),
                    }
    except Exception:
        return cache
    return cache


def cached_result(entry: dict) -> Result:
    result = Result(status=entry["status"], whatsapp=entry["whatsapp"], listing_name=entry["listing"])
    result.verified_mobile = entry["number"]
    result.sources = {source: {entry["number"]} for source in entry["sources"] if source}
    return result


async def run(args) -> int:
    if not os.path.exists(args.input):
        print(f"input not found: {args.input}")
        return 2

    stream = read_rows(args.input)
    try:
        first = next(stream)
    except StopIteration:
        print("no rows to check")
        return 0

    # A limited run must not truncate the real output, so it writes beside it.
    if args.limit and os.path.exists(args.output) and not args.fresh:
        args.output = args.output[:-4] + ".partial.csv" if args.output.endswith(".csv") else args.output + ".partial"

    cols = output_columns(first)
    fetcher = Fetcher(concurrency=args.concurrency)
    if not await fetcher.health():
        print(f"warning: TLS sidecar not answering at {SIDECAR}; falling back to plain httpx")
    os.makedirs(os.path.dirname(os.path.abspath(args.output)) or ".", exist_ok=True)

    counts: Dict[str, int] = {}
    seen = 0
    reused = 0
    max_jobs = max(1, args.workers)
    cache = {} if args.fresh else load_cache(args.output)
    if cache:
        print(f"reusing {len(cache)} already-verified rows (use --fresh to redo them)")

    async def process(row: dict):
        nonlocal reused
        lead = lead_from_row(row)
        saved = cache.get(str(row.get("id") or "").strip())
        if saved:
            reused += 1
            return row, lead, cached_result(saved), "cached"
        try:
            return row, lead, await verify_lead(lead, fetcher, use_gbp=not args.no_gbp), ""
        except Exception as err:  # one bad lead must not stop the run
            return row, lead, Result(status=STATUS_MISSING), str(err)

    with open(args.output, "w", encoding="utf-8", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=cols, extrasaction="ignore")
        writer.writeheader()

        def emit(results):
            for row, lead, result, err in results:
                if err and err != "cached":
                    print(f"  ! {lead.name}: {err}")
                merged = dict(row)
                merged.pop("phonesDetail", None)
                merged.update(result.as_row())
                writer.writerow({k: merged.get(k, "") for k in cols})
                counts[result.status] = counts.get(result.status, 0) + 1
                out.flush()
                mark = result.verified_mobile or "-"
                print(f"  {lead.name[:40]:40s} {mark:12s} {result.status}")

        jobs: Set[asyncio.Task] = set()
        for row in _chain(first, stream):
            if args.limit and seen >= args.limit:
                break
            seen += 1
            jobs.add(asyncio.create_task(process(row)))
            if len(jobs) >= max_jobs:
                done, jobs = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
                emit([t.result() for t in done])
        while jobs:
            done, jobs = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            emit([t.result() for t in done])

    await fetcher.close()
    stats = {
        "generatedAt": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
        "checked": seen,
        "reusedFromLastRun": reused,
        "counts": counts,
        "output": os.path.abspath(args.output),
    }
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(args.output)), "verified-stats.json"), "w", encoding="utf-8") as fh:
            json.dump(stats, fh, indent=2)
    except OSError:
        pass

    print("\nsummary")
    for status in (STATUS_MULTI, STATUS_SINGLE, STATUS_SEARCH, STATUS_VIRTUAL, STATUS_MISSING):
        print(f"  {status:34s} {counts.get(status, 0)}")
    print(f"checked {seen} leads, reused {reused} from the last run")
    print(f"file: {args.output}")
    return 0


def _chain(first: dict, rest: Iterable[dict]) -> Iterable[dict]:
    yield first
    yield from rest


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Cross-check real mobiles for scraped leads")
    parser.add_argument("--input", default=DEFAULT_INPUT)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--concurrency", type=int, default=4, help="parallel page fetches per lead")
    parser.add_argument("--workers", type=int, default=3, help="leads checked in parallel")
    parser.add_argument("--no-gbp", action="store_true", help="skip the Google Business lookup")
    parser.add_argument("--fresh", action="store_true", help="ignore the previous output and re-check every lead")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    return asyncio.run(run(parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
