"""
server/python/gmap_rpc.py
High-Speed Parallel Google Maps `tbm=map` Paginator, Place Lookup, JustDial TLS & YellowPages TLS.
Uses curl_cffi Chrome impersonation + ThreadPoolExecutor with zero Chromium browsers.
"""

import base64
import html as _html
import json
import math
import os
import random
import re
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

try:
    from curl_cffi import requests as curl_requests
except ImportError:
    curl_requests = None

primp = None
if os.environ.get('TLS_PRIMP_FALLBACK', '0') == '1':
    try:
        import primp
    except ImportError:
        pass

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None

try:
    import phonenumbers
except ImportError:
    phonenumbers = None

try:
    import h3
except ImportError:
    h3 = None

COUNTRY_GL_HL = {
    "IN": ("in", "en"),
    "US": ("us", "en"),
    "GB": ("gb", "en"),
    "UK": ("gb", "en"),
    "AU": ("au", "en"),
    "CA": ("ca", "en"),
    "DE": ("de", "de"),
    "FR": ("fr", "fr"),
    "AE": ("ae", "en"),
    "SG": ("sg", "en"),
    "NZ": ("nz", "en"),
    "IE": ("ie", "en"),
}

COUNTRY_DEFAULT_COORDS = {
    "IN": (19.0760, 72.8777),
    "US": (40.7128, -74.0060),
    "GB": (51.5074, -0.1278),
    "AU": (-33.8688, 151.2093),
    "CA": (43.6532, -79.3832),
    "DE": (52.5200, 13.4050),
    "FR": (48.8566, 2.3522),
    "AE": (25.2048, 55.2708),
    "SG": (1.3521, 103.8198),
    "NZ": (-36.8485, 174.7633),
    "IE": (53.3498, -6.2603),
}


_TLS_LOCAL = threading.local()
_HOST_COOLDOWN = {}
_HOST_COOLDOWN_LOCK = threading.Lock()


def _clean_text(val):
    s = str(val or "").strip()
    if not s:
        return ""
    for _ in range(3):
        prev = s
        s = _html.unescape(s).replace("%26amp%3B", "&")
        if s == prev:
            break
    return re.sub(r"\s+", " ", s).strip()


def _get_session(impersonate="chrome"):
    if curl_requests is None:
        return None
    cache = getattr(_TLS_LOCAL, "sessions", None)
    if cache is None:
        cache = {}
        _TLS_LOCAL.sessions = cache
    sess = cache.get(impersonate)
    if sess is None:
        sess = curl_requests.Session(impersonate=impersonate)
        cache[impersonate] = sess
    return sess


def _get_primp_client(impersonate="chrome", impersonate_os="windows"):
    if primp is None:
        return None
    key = f"{impersonate}:{impersonate_os}"
    cache = getattr(_TLS_LOCAL, "primp_clients", None)
    if cache is None:
        cache = {}
        _TLS_LOCAL.primp_clients = cache
    client = cache.get(key)
    if client is None:
        client = primp.Client(impersonate=impersonate, impersonate_os=impersonate_os)
        cache[key] = client
    return client


def _http_get(url, timeout=6):
    is_jd = "justdial.com" in str(url).lower()
    host = urllib.parse.urlparse(str(url or "")).netloc.lower()
    now_ts = time.time()
    if host:
        with _HOST_COOLDOWN_LOCK:
            until = _HOST_COOLDOWN.get(host, 0)
            if until > now_ts:
                return ""
    profiles = ("chrome", "chrome124", "chrome110")
    attempts = 3 if not is_jd else 2
    for attempt in range(attempts):
        imp = profiles[attempt % len(profiles)]
        curl_status = 0
        try:
            if curl_requests is not None:
                sess = _get_session(imp)
                r = sess.get(url, timeout=timeout)
                curl_status = r.status_code
                if r.status_code == 200 and not (is_jd and len(r.text or "") < 500):
                    return r.text
                if curl_status == 403 and host and not is_jd and "google.com" not in host:
                    txt_l = (r.text or "").lower()
                    if "just a moment" in txt_l or "challenge-platform" in txt_l or "cloudflare" in txt_l or "access denied" in txt_l:
                        with _HOST_COOLDOWN_LOCK:
                            _HOST_COOLDOWN[host] = time.time() + 600
                        return ""
                if curl_status in (429, 503) and attempt < attempts - 1:
                    time.sleep(0.08 * (attempt + 1) + random.uniform(0.02, 0.08))
                    continue
            if primp is not None and not (is_jd and curl_status == 403):
                p_client = _get_primp_client(imp, "windows")
                r2 = p_client.get(url, timeout=timeout)
                if r2.status_code == 200 and not (is_jd and len(r2.text or "") < 500):
                    return r2.text
        except Exception:
            if attempt < attempts - 1:
                time.sleep(0.25 + random.uniform(0.05, 0.2))
    return ""


_IN_MOBILE_FALLBACK_RE = re.compile(r'(?:(?:\+|00)?91|0)[\s.-]*([6-9]\d{4}[\s.-]?\d{5}|[6-9]\d{9})\b')
_PHONE_CHAR_ONLY_RE = re.compile(r'^\s*(?:tel:\s*)?(?:\+|00)?[\d\s\-().]{7,26}\s*$', re.I)
_BIDI_STRIP_RE = re.compile(r'[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\xa0]')
_ARABIC_DIGITS_MAP = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')


def _normalize_phone_text(val):
    s = str(val or '')
    if not s:
        return ''
    s = _BIDI_STRIP_RE.sub('', s).translate(_ARABIC_DIGITS_MAP)
    return re.sub(r'\s+', ' ', s).strip()


def _is_phantom_or_dummy_digits(digits):
    d = re.sub(r"\D", "", str(digits or ""))
    if not d or len(d) < 7:
        return True
    # T9 vanity signature for English word "reviews" (7-3-8-4-3-9-7) decoded by libphonenumber
    if d.endswith("7384397"):
        return True
    if "00000" in d or re.match(r"^(\d)\1{6,}$", d[-10:]):
        return True
    return False


def _extract_phones_from_place(p, country="IN"):
    phones = []
    seen = set()
    cc = str(country or "IN").upper()

    def add_phone(val):
        s = _normalize_phone_text(val).replace("tel:", "").strip()
        if not s or len(s) < 7 or len(s) > 28:
            return
        # Never allow free-form alpha words ("197 reviews", CSS/IDs) to be T9 vanity-decoded
        if re.search(r"[a-zA-Z]", s):
            return
        all_digits = re.sub(r"\D", "", s)
        if _is_phantom_or_dummy_digits(all_digits):
            return
        if phonenumbers is not None:
            try:
                parsed = phonenumbers.parse(s, cc)
                if not phonenumbers.is_valid_number(parsed):
                    return
                reg = str(phonenumbers.region_code_for_number(parsed) or "").upper()
                if cc == "IN" and reg and reg != "IN":
                    return
                if cc != "IN" and reg == "IN":
                    return
                if cc == "AE" and reg == "IR":
                    return
            except Exception:
                pass
        digits = all_digits[-10:]
        if not digits or len(digits) < 7 or digits in seen:
            return
        seen.add(digits)
        phones.append(s)

    if len(p) > 178 and isinstance(p[178], list):
        for entry in p[178]:
            if isinstance(entry, list) and entry:
                if len(entry) > 1 and isinstance(entry[1], list):
                    for fmt in entry[1]:
                        if isinstance(fmt, list) and fmt and isinstance(fmt[0], str):
                            add_phone(fmt[0])
                add_phone(entry[0])
                if len(entry) > 3:
                    add_phone(entry[3])

    def walk(obj, depth=0):
        if depth > 10:
            return
        if isinstance(obj, str):
            norm_obj = _normalize_phone_text(obj)
            if norm_obj.startswith("tel:"):
                add_phone(norm_obj)
            elif not norm_obj.startswith("http") and _PHONE_CHAR_ONLY_RE.match(norm_obj):
                if phonenumbers is not None:
                    try:
                        parsed = phonenumbers.parse(norm_obj, cc)
                        if phonenumbers.is_valid_number(parsed):
                            add_phone(phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164))
                            return
                    except Exception:
                        pass
                if cc == "IN":
                    m = _IN_MOBILE_FALLBACK_RE.search(norm_obj)
                    if m:
                        add_phone(m.group(0))
        elif isinstance(obj, list):
            for x in obj:
                walk(x, depth + 1)

    walk(p)
    return phones


def _extract_business_status(p):
    """Detects Permanently/Temporarily closed markers in Google Maps protobuf arrays."""
    try:
        # p[88][0] == "CLOSED" marks Permanently Closed places (independent of p[203] daily hours)
        if len(p) > 88 and isinstance(p[88], list) and p[88]:
            s88 = str(p[88][0] or "").strip().upper()
            if s88 in ("CLOSED", "CLOSED_PERMANENTLY"):
                return "CLOSED_PERMANENTLY"
            if s88 == "CLOSED_TEMPORARILY":
                return "CLOSED_TEMPORARILY"
        if len(p) > 96 and isinstance(p[96], list):
            blob96 = json.dumps(p[96], ensure_ascii=False).lower()
            if "reopen this place" in blob96 or "mark as open again" in blob96 or "permanently closed" in blob96:
                return "CLOSED_PERMANENTLY"
        blob = json.dumps(p[:100] if len(p) > 100 else p, ensure_ascii=False).lower()
        if "permanently closed" in blob:
            return "CLOSED_PERMANENTLY"
        if "temporarily closed" in blob:
            return "CLOSED_TEMPORARILY"
    except Exception:
        pass
    return "OPERATIONAL"


def _parse_gmap_items(raw_text, country="IN", default_category=""):
    if not raw_text:
        return []
    clean = raw_text.lstrip(")]}'\n ")
    try:
        data = json.loads(clean)
    except Exception:
        return []

    items = data[0][1] if isinstance(data, list) and data and isinstance(data[0], list) and len(data[0]) > 1 and isinstance(data[0][1], list) else []
    places = []
    for entry in items:
        if not isinstance(entry, list) or len(entry) < 15 or not isinstance(entry[14], list):
            continue
        p = entry[14]
        name = str(p[11]).strip() if len(p) > 11 and p[11] else ""
        if not name:
            continue
        b_status = _extract_business_status(p)
        if b_status == "CLOSED_PERMANENTLY":
            continue

        phones = _extract_phones_from_place(p, country)
        primary_phone = phones[0] if phones else ""
        # Prefer +91 / 0-prefixed mobile or intl (+...) phone as primary if present
        for ph in phones:
            digits_only = re.sub(r"\D", "", ph)
            if str(country or "IN").upper() == "IN" and (
                (len(digits_only) == 11 and digits_only.startswith("0") and digits_only[1] in "6789")
                or (len(digits_only) == 12 and digits_only.startswith("91") and digits_only[2] in "6789")
                or (len(digits_only) == 10 and digits_only[0] in "6789")
            ):
                primary_phone = ph
                break
            if ph.startswith("+"):
                primary_phone = ph
                break

        website = str(p[7][0]).strip() if len(p) > 7 and isinstance(p[7], list) and p[7] and isinstance(p[7][0], str) else ""
        lat = p[9][2] if len(p) > 9 and isinstance(p[9], list) and len(p[9]) > 3 else None
        lng = p[9][3] if len(p) > 9 and isinstance(p[9], list) and len(p[9]) > 3 else None
        place_id = str(p[78]).strip() if len(p) > 78 and isinstance(p[78], str) else ""
        cats = p[13] if len(p) > 13 and isinstance(p[13], list) else []
        category = str(cats[0]).strip() if cats else ""
        locality = str(p[14]).strip() if len(p) > 14 and isinstance(p[14], str) else ""

        addr_parts = [str(x).strip() for x in p[2]] if len(p) > 2 and isinstance(p[2], list) else []
        address = ", ".join([a for a in addr_parts if a])
        if not address and len(p) > 18 and isinstance(p[18], str):
            address = p[18].replace(name, "").lstrip(", ").strip()

        rating = None
        reviews_count = None
        if len(p) > 4 and isinstance(p[4], list):
            if len(p[4]) > 7 and isinstance(p[4][7], (int, float)):
                rating = float(p[4][7])
            if len(p[4]) > 8 and isinstance(p[4][8], (int, float)):
                reviews_count = int(p[4][8])

        maps_link = f"https://www.google.com/maps/place/?q=place_id:{place_id}" if place_id else (
            f"https://www.google.com/maps/search/?api=1&query={urllib.parse.quote(name + ' ' + locality)}"
        )

        # Extract authentic business photo from Google Maps protobuf p[157]
        raw_photo = str(p[157]).strip() if len(p) > 157 and isinstance(p[157], str) and p[157].startswith("http") else ""
        photo = ""
        if raw_photo:
            photo = re.sub(r"/s\d+-[a-z0-9-]+/", "/s400-p-k-no-ns-nd/", raw_photo)
            photo = re.sub(r"(=s\d+.*$)", "=w400-h300-k-no", photo)
            if "/s44-" in photo:
                photo = photo.replace("/s44-", "/s400-")

        domain = ""
        if website:
            try:
                parsed_u = urllib.parse.urlparse(website if "://" in website else f"http://{website}")
                domain = (parsed_u.netloc or "").lower().split(":")[0]
                if domain.startswith("www."):
                    domain = domain[4:]
            except Exception:
                domain = ""
        logo = f"https://www.google.com/s2/favicons?domain={domain}&sz=128" if domain else photo

        places.append({
            "name": _clean_text(name),
            "phone": primary_phone,
            "phones": phones,
            "website": website,
            "address": _clean_text(address),
            "locality": _clean_text(locality),
            "lat": lat,
            "lng": lng,
            "rating": rating,
            "reviewsCount": reviews_count,
            "businessStatus": b_status,
            "placeId": place_id,
            "mapsLink": maps_link,
            "category": category,
            "country": country.upper(),
            "photo": photo,
            "logo": logo,
            "photos": [photo] if photo else [],
            "source": "gmap_direct_rpc",
        })
    return places


def _fetch_gmap_offset(query, lat, lng, country="IN", offset=0, radius_m=12000):
    cc = str(country or "IN").upper()
    gl, hl = COUNTRY_GL_HL.get(cc, ("in", "en"))
    if lat is None or lng is None:
        lat, lng = COUNTRY_DEFAULT_COORDS.get(cc, (19.0760, 72.8777))
    pb = f"!4m12!1m3!1d{int(max(3000, radius_m))}!2d{lng}!3d{lat}!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!7i20!8i{int(offset)}!10b1!12m8!1m1!18b1!2m3!5m1!6e2!20e3!10b1!16b1!19m4!2m3!1i360!2i120!4i8"
    url = f"https://www.google.com/search?tbm=map&authuser=0&hl={hl}&gl={gl}&pb={pb}&q={urllib.parse.quote(query)}"
    raw = _http_get(url, timeout=6)
    return _parse_gmap_items(raw, cc, query)


def scrape_gmap_paginated(query, lat=None, lng=None, country="IN", max_pages=6, radius_m=12000):
    if not query or curl_requests is None:
        return []
    pages = max(1, min(7, int(max_pages)))
    all_places = []
    seen = set()

    def collect(batches):
        added = 0
        for batch in batches:
            for item in batch:
                key = item.get("placeId") or f"{item['name'].lower()}::{(item.get('phone') or '')}"
                if key in seen:
                    continue
                seen.add(key)
                all_places.append(item)
                added += 1
        return added

    # Fast-Path Adaptive Stage 1: fetch offset 0 first (~150-350ms).
    # Only skip deeper pages if zone clearly has very few results (< 5).
    res0 = _fetch_gmap_offset(query, lat, lng, country, 0, radius_m)
    count0 = collect([res0])
    if count0 < 5 or pages <= 1:
        _rescue_missing_phones_batch(all_places, country, max_rescues=15)
        return all_places

    # Dense Zone Expansion: parallel fetch offsets 20..N when zone is saturated
    deeper_offsets = [i * 20 for i in range(1, pages)]
    with ThreadPoolExecutor(max_workers=min(6, len(deeper_offsets))) as pool:
        deep_res = list(pool.map(lambda off: _fetch_gmap_offset(query, lat, lng, country, off, radius_m), deeper_offsets))
    collect(deep_res)

    # Adaptive H3 Cell Subdivision: when commercial hubs saturate >=45 results, sweep 6 child hex centers
    if h3 is not None and lat is not None and lng is not None and len(all_places) >= 45 and pages >= 2:
        try:
            center_cell = h3.latlng_to_cell(float(lat), float(lng), 7)
            ring = [c for c in h3.grid_ring(center_cell, 1) if c != center_cell][:6]
            sub_centers = [h3.cell_to_latlng(c) for c in ring]
            with ThreadPoolExecutor(max_workers=min(6, len(sub_centers))) as pool:
                sub_res = list(pool.map(lambda pt: _fetch_gmap_offset(query, pt[0], pt[1], country, 0, max(2500, int(radius_m // 2))), sub_centers))
            collect(sub_res)
        except Exception:
            pass

    _rescue_missing_phones_batch(all_places, country, max_rescues=15)
    return all_places


def _rescue_place_page_phones(place_id, country="IN", timeout=4):
    if not place_id:
        return []
    cc = str(country or "IN").upper()
    gl, hl = COUNTRY_GL_HL.get(cc, ("in", "en"))
    url = f"https://www.google.com/maps/place/?q=place_id:{urllib.parse.quote(place_id)}&hl={hl}&gl={gl}"
    html = _http_get(url, timeout=timeout)
    if not html:
        return []
    decoded_html = (
        html.replace("\\u002b", "+")
        .replace("\\u002B", "+")
        .replace("\\/", "/")
        .replace('\\"', '"')
    )
    clean_html = _BIDI_STRIP_RE.sub('', decoded_html).translate(_ARABIC_DIGITS_MAP)
    found = []
    for m in re.findall(r'tel:([^"\'\s<>\\]+)', clean_html, re.I):
        val = _normalize_phone_text(m)
        if val and val not in found:
            found.append(val)
    if cc == "IN":
        for m in re.findall(r'(?:(?:\+|00)?91|0)[\s.-]*[6-9]\d{4}[\s.-]?\d{5}', clean_html):
            if m not in found:
                found.append(m)
    elif cc == "GB":
        for m in re.findall(r'(?:\+44\s?|0)(?:20|1\d{2,3}|7\d{3}|8\d{2})[\s.-]?\d{3,4}[\s.-]?\d{3,4}', clean_html):
            if m not in found:
                found.append(m)
    elif cc == "AE":
        for m in re.findall(r'(?:\+971[\s.-]?|0)(?:5[024568]|[234679])[\s.-]?\d{3}[\s.-]?\d{4}', clean_html):
            if m not in found:
                found.append(m)
    elif cc in ("US", "CA"):
        for m in re.findall(r'(?:\+1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}', clean_html):
            if m not in found:
                found.append(m)
    elif cc == "AU":
        for m in re.findall(r'(?:\+61[\s.-]?|0)(?:4\d{2}|[2378])[\s.-]?\d{3,4}[\s.-]?\d{3,4}', clean_html):
            if m not in found:
                found.append(m)
    return found[:5]


def _rescue_missing_phones_batch(places, country="IN", max_rescues=15):
    targets = [p for p in (places or []) if isinstance(p, dict) and not p.get("phone") and p.get("placeId")][:max_rescues]
    if not targets:
        return
    def _rescue_one(place):
        try:
            extra = _rescue_place_page_phones(place["placeId"], country, timeout=3.5)
            if extra:
                place["phones"] = extra
                place["phone"] = extra[0]
        except Exception:
            pass
    with ThreadPoolExecutor(max_workers=min(5, len(targets))) as pool:
        list(pool.map(_rescue_one, targets))


def _pick_best_place(items, name, place_id):
    if not items:
        return None
    target_tokens = set(re.findall(r"[a-z0-9]{3,}", name.lower()))
    best = items[0]
    best_score = -1
    for item in items[:5]:
        if place_id and item.get("placeId") == place_id:
            return item
        cand_tokens = set(re.findall(r"[a-z0-9]{3,}", item["name"].lower()))
        score = len(target_tokens & cand_tokens) + (2 if item.get("phone") else 0)
        if score > best_score:
            best_score = score
            best = item
    return best


def lookup_gmap_place(name, locality="", city="", lat=None, lng=None, country="IN", place_id=""):
    if (not name and not place_id) or curl_requests is None:
        return None
    q_primary = " ".join([x for x in [name, locality, city] if x]).strip()
    items = _fetch_gmap_offset(q_primary, lat, lng, country, 0, 15000) if q_primary else []
    best = _pick_best_place(items, name, place_id)

    # Fallback retry without locality (e.g. mismatched OSM locality like Chelsea vs Kensington W2)
    if (not best or not best.get("phone")) and locality and city:
        q_city = f"{name} {city}".strip()
        if q_city.lower() != q_primary.lower():
            city_items = _fetch_gmap_offset(q_city, lat, lng, country, 0, 20000)
            alt_best = _pick_best_place(city_items, name, place_id)
            if alt_best and (alt_best.get("phone") or not best):
                best = alt_best

    pid = (best.get("placeId") if best else "") or place_id
    if pid and (not best or not best.get("phone")):
        extra_phones = _rescue_place_page_phones(pid, country)
        if extra_phones:
            if not best:
                best = {"name": name, "placeId": pid, "phones": extra_phones, "phone": extra_phones[0], "country": str(country).upper(), "source": "gmap_direct_rpc"}
            else:
                merged = list(dict.fromkeys((best.get("phones") or []) + extra_phones))
                best["phones"] = merged
                if not best.get("phone"):
                    best["phone"] = merged[0]
    if not best:
        return None
    return best if (best.get("phone") or best.get("website") or best.get("mapsLink")) else None


def _jd_slug(text):
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-zA-Z0-9]+", "-", str(text or "").strip()))


def _parse_justdial_next_data_rows(html, city, category, zone=""):
    import json as _json
    m = re.search(r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>([\s\S]*?)</script>', html or "", re.I)
    if not m:
        return [], 0
    try:
        nd = _json.loads(m.group(1))
        ld = nd.get("props", {}).get("pageProps", {}).get("listData", {}) or {}
        rows = ld.get("results", {}).get("data", []) or []
        total = int(ld.get("totalNumberofResults") or 0) if str(ld.get("totalNumberofResults") or "").isdigit() else 0
    except Exception:
        return [], 0

    out = []
    for row in rows:
        if not isinstance(row, list) or len(row) < 16:
            continue
        name = str(row[1] or "").strip()
        if not name or len(name) < 2 or re.match(r"^(?:results|sponsored|top results)$", name, re.I):
            continue
        docid = str(row[0] or "").strip()
        r23 = row[23] if len(row) > 23 and isinstance(row[23], dict) else {}
        r51 = row[51] if len(row) > 51 and isinstance(row[51], dict) else {}
        raw_phones = [row[15], r23.get("m"), r23.get("t"), r23.get("l"), r51.get("contactdial"), r51.get("contactdisplay")]
        phones = [p.strip() for v in raw_phones if v for p in re.split(r"[,;\n|/]+", str(v)) if len(p.strip()) >= 7]
        phone = phones[0] if phones else ""
        addr = str(row[3] or "").strip()
        area = str(row[12] or zone or city).strip()
        raw_site = next((u for u in (row[28] if len(row) > 28 else "", row[36] if len(row) > 36 else "", r51.get("website"), r51.get("url")) if isinstance(u, str) and u.startswith("http") and "justdial.com" not in u.lower()), "")
        thumb = next((u for u in (row[19] if len(row) > 19 else "", row[18] if len(row) > 18 else "", r51.get("thumbnail")) if isinstance(u, str) and u.startswith("http")), "")
        lat = float(row[4]) if row[4] not in (None, "", 0, "0") and re.match(r"^-?\d+(\.\d+)?$", str(row[4])) else None
        lng = float(row[5]) if row[5] not in (None, "", 0, "0") and re.match(r"^-?\d+(\.\d+)?$", str(row[5])) else None
        rating = float(row[7]) if row[7] not in (None, "") and re.match(r"^\d+(\.\d+)?$", str(row[7])) else None
        rev_raw = row[16] or (row[20] if len(row) > 20 else "")
        reviews = int(rev_raw) if str(rev_raw).isdigit() else None
        out.append({
            "jdDocId": docid,
            "name": name,
            "phone": phone,
            "phones": phones,
            "website": raw_site,
            "address": f"{addr}, {city}" if addr else f"{area}, {city}",
            "locality": area or city,
            "city": city,
            "country": "IN",
            "lat": lat,
            "lng": lng,
            "category": str(row[14] or "").strip(),
            "matchedSubcategory": category,
            "rating": rating,
            "reviewsCount": reviews,
            "photo": thumb,
            "logo": thumb,
            "photos": [thumb] if thumb else [],
            "source": "justdial_turbo",
            "_rawRow": row,
        })
    return out, total


def scrape_justdial_web_tls(category, city, max_pages=3, ncatid=None, zone=""):
    leads = []
    if not category or not city or curl_requests is None:
        return leads
    city_slug = _jd_slug(city)
    cat_slug = _jd_slug(category)
    zone_slug = _jd_slug(zone)
    seen = set()

    def build_url(page_no):
        base = f"https://www.justdial.com/{city_slug}/{cat_slug}-in-{zone_slug}" if (zone_slug and zone_slug.lower() != city_slug.lower()) else f"https://www.justdial.com/{city_slug}/{cat_slug}"
        nct = f"/nct-{ncatid}" if ncatid else ""
        return f"{base}{nct}?page={page_no}"

    def fetch_page(page_no):
        url = build_url(page_no)
        html = _http_get(url, timeout=9)
        if not html or len(html) < 500 or "__NEXT_DATA__" not in html:
            # Retry once with fresh impersonation when Akamai returns a 14-byte soft block
            html = _http_get(url, timeout=10)
        if not html:
            return []
        out, _ = _parse_justdial_next_data_rows(html, city, category, zone=zone)
        if out or not BeautifulSoup:
            return out
        soup = BeautifulSoup(html, "html.parser")
        for card in soup.select(".resultbox, .jsx-1647039535, li.cntanr"):
            name_el = card.select_one(".resultbox_title_anchor, .lng_cont_name, a.resultbox_title")
            if not name_el:
                continue
            name = name_el.get_text(strip=True)
            if not name or len(name) < 2:
                continue
            phone_el = card.select_one('.callcontent, .contact-info, a[href^="tel:"]')
            phone = ((phone_el.get("href") or "").replace("tel:", "").strip() or phone_el.get_text(strip=True)) if phone_el else ""
            addr_el = card.select_one(".resultbox_address, .cont_fl_addr, .address-info")
            address = addr_el.get_text(strip=True) if addr_el else city
            rating_el = card.select_one(".resultbox_totalrate, .star_val")
            r_txt = rating_el.get_text(strip=True) if rating_el else ""
            rating = float(r_txt) if re.match(r"^\d+(\.\d+)?$", r_txt) else None
            img_el = card.select_one("img.resultbox_image, img.comp-logo, img.thumb, .resultbox_image img, img[data-src]")
            img_url = (img_el.get("data-src") or img_el.get("src") or "") if img_el else ""
            if img_url.startswith("//"):
                img_url = "https:" + img_url
            out.append({
                "name": name, "phone": phone, "address": address,
                "locality": zone or city, "city": city, "country": "IN",
                "category": "", "matchedSubcategory": category, "rating": rating,
                "photo": img_url, "logo": img_url, "photos": [img_url] if img_url else [],
                "source": "justdial_tls",
            })
        return out

    capped_pages = max(1, min(18, int(max_pages)))
    with ThreadPoolExecutor(max_workers=min(2, capped_pages)) as pool:
        for batch in pool.map(fetch_page, range(1, capped_pages + 1)):
            if not batch:
                continue
            for item in batch:
                k = item.get("jdDocId") or f"{item['name'].lower()}::{item['phone']}"
                if k not in seen:
                    seen.add(k)
                    leads.append(item)
    return leads


def _clean_yp_phone(raw):
    s = re.sub(r'^(?:phone\s*number|tel|call)[:\s]*', '', str(raw or ''), flags=re.I).strip()
    return re.split(r'\s+(?:get\s*directions|website|map)\b', s, maxsplit=1, flags=re.I)[0].strip()


def _clean_yp_addr(raw):
    s = str(raw or '').strip()
    s = re.sub(r'\s*(?:get\s*directions|view\s*map|show\s*map)\s*$', '', s, flags=re.I).strip()
    return s


def _unwrap_yp_website(href):
    h = str(href or '').strip()
    if not h or 'google.com/maps' in h or 'maps.google.' in h:
        return ''
    if 'gourl?' in h or 'redirect=' in h:
        try:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(h).query)
            for k in ('redirect', 'url', 'target', 'dest'):
                if qs.get(k):
                    return qs[k][0]
        except Exception:
            pass
    if 'yellowpages.ca/' in h or 'yellowpages.com/' in h:
        return ''
    return h


def scrape_yellowpages_paginated(category, city, state="", country="US", max_pages=3):
    leads = []
    if not category or not city or curl_requests is None or BeautifulSoup is None:
        return leads
    import json as _json
    clean_term = urllib.parse.quote(category)
    clean_loc = urllib.parse.quote(f"{city}, {state}".strip(", "))
    seen = set()

    def fetch_page(page_no):
        cc = str(country or "US").upper()
        if cc == "CA":
            url = f"https://www.yellowpages.ca/search/si/{page_no}/{clean_term}/{clean_loc}"
        else:
            url = f"https://www.yellowpages.com/search?search_terms={clean_term}&geo_location_terms={clean_loc}&page={page_no}"
        html = _http_get(url, timeout=9)
        if not html:
            return []
        soup = BeautifulSoup(html, "html.parser")
        out = []

        # 1. DOM business cards (organic + paid .phone/.adr + CA .listing)
        for item in soup.select(".result, .v-card, .srp-listing, .listing"):
            name_el = item.select_one(".business-name, .listing__name--link, h2 a, h3 a")
            if not name_el:
                continue
            name = name_el.get_text(" ", strip=True)
            if not name or len(name) < 2:
                continue
            tel_link = item.select_one('a[href^="tel:"]')
            phone_el = item.select_one(".phones, .phone, .mlr__item--phone .mlr__sub-text, .mlr__item--phone")
            raw_phone = (tel_link.get("href", "")[4:] if tel_link else "") or (phone_el.get_text(" ", strip=True) if phone_el else "")
            phone = _clean_yp_phone(raw_phone)
            street_el = item.select_one(".street-address, .adr, .listing__address--full, .listing__address")
            locality_el = item.select_one(".locality")
            addr_parts = [_clean_yp_addr(el.get_text(" ", strip=True)) for el in (street_el, locality_el) if el]
            addr = ", ".join([p for p in addr_parts if p]) or f"{city}, {state}".strip(", ")
            site_el = item.select_one("a.track-visit-website, a.listing__mlr__link--website, a.mlr__item__cta[href*='gourl'], a[data-analytics*='website']")
            website = _unwrap_yp_website(site_el.get("href", "") if site_el else "")
            cat_el = item.select_one(".categories a, .listing__headings a")
            raw_cat = cat_el.get_text(" ", strip=True) if cat_el else ""
            out.append({
                "name": name, "phone": phone, "address": addr,
                "locality": city, "city": city, "country": cc,
                "website": website, "category": raw_cat, "matchedSubcategory": category, "source": "yellowpages_tls",
            })

        # 2. JSON-LD LocalBusiness boost when cards lacked phone/website or top slots
        for script in soup.select('script[type="application/ld+json"]'):
            try:
                data = _json.loads(script.string or "")
                items = data if isinstance(data, list) else (data.get("itemListElement") or [data])
                for entry in items:
                    obj = entry.get("item", entry) if isinstance(entry, dict) else None
                    if not isinstance(obj, dict):
                        continue
                    name = str(obj.get("name") or "").strip()
                    if not name or len(name) < 2:
                        continue
                    phone = _clean_yp_phone(obj.get("telephone") or "")
                    website = _unwrap_yp_website(obj.get("sameAs") or obj.get("url") or "")
                    addr_obj = obj.get("address") if isinstance(obj.get("address"), dict) else {}
                    addr = ", ".join([str(addr_obj.get(k) or "").strip() for k in ("streetAddress", "addressLocality", "addressRegion", "postalCode") if addr_obj.get(k)]) or f"{city}, {state}".strip(", ")
                    out.append({
                        "name": name, "phone": phone, "address": addr,
                        "locality": str(addr_obj.get("addressLocality") or city), "city": city, "country": cc,
                        "website": website, "category": str(obj.get("@type") or ""), "matchedSubcategory": category, "source": "yellowpages_tls",
                    })
            except Exception:
                continue
        return out

    with ThreadPoolExecutor(max_workers=min(3, max_pages)) as pool:
        for batch in pool.map(fetch_page, range(1, max(1, min(4, int(max_pages))) + 1)):
            for item in batch:
                k = f"{item['name'].lower()}::{item['phone']}"
                if k not in seen:
                    seen.add(k)
                    leads.append(item)
    return leads


# ─────────────────────────────────────────────────────────────────────────────
# Proprietary Bulk Zone Engine — high-yield Google Maps zone sweep.
# scrape_gmap_zone_batch: staged sweep (tight probe → parallel full-radius
# offset scan → hex-ring subdivision → optional query variants) with
# placeId / name+phone / ~400m spatial-grid dedup. Zero browsers, zero API
# keys, thread-local curl_cffi sessions → minimal RAM per worker.
# ─────────────────────────────────────────────────────────────────────────────

_GMAP_DEDUP_GRID_MIN_DEG = 1e-4


def _gmap_haversine_m(lat1, lng1, lat2, lng2):
    r = 6371000.0
    p1 = math.radians(float(lat1))
    p2 = math.radians(float(lat2))
    dp = p2 - p1
    dl = math.radians(float(lng2) - float(lng1))
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def _gmap_norm_name(name):
    return re.sub(r'[^a-z0-9]+', '', str(name or '').lower())


def _gmap_identity_key(p):
    pid = str((p or {}).get('placeId') or '').strip()
    if pid:
        return ('pid', pid)
    digits = re.sub(r'\D', '', str((p or {}).get('phone') or ''))
    return ('np', _gmap_norm_name((p or {}).get('name')), digits[-10:] if digits else '')


def _gmap_dedup_places(places, dedup_radius_m=400):
    """Identity dedup (placeId / name+phone) + spatial grid dedup within radius."""
    radius_m = float(dedup_radius_m or 0)
    cell_deg = max(radius_m / 111320.0, _GMAP_DEDUP_GRID_MIN_DEG) if radius_m > 0 else 0.0
    seen_ids = set()
    buckets = {}
    out = []
    for p in places or []:
        ikey = _gmap_identity_key(p)
        if ikey in seen_ids:
            continue
        seen_ids.add(ikey)
        lat = p.get('lat')
        lng = p.get('lng')
        if cell_deg > 0 and lat is not None and lng is not None:
            try:
                lat_f = float(lat)
                lng_f = float(lng)
            except (TypeError, ValueError):
                lat_f = lng_f = None
            if lat_f is not None:
                nkey = _gmap_norm_name(p.get('name'))
                bx = int(math.floor(lat_f / cell_deg))
                by = int(math.floor(lng_f / cell_deg))
                dup = False
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        for o_lat, o_lng, o_name in buckets.get((bx + dx, by + dy), ()):
                            if o_name == nkey and _gmap_haversine_m(lat_f, lng_f, o_lat, o_lng) <= radius_m:
                                dup = True
                                break
                        if dup:
                            break
                    if dup:
                        break
                if dup:
                    continue
                buckets.setdefault((bx, by), []).append((lat_f, lng_f, nkey))
        out.append(p)
    return out


def scrape_gmap_zone_batch(zone_query, lat=None, lng=None, country="IN",
                           max_pages=5, radius_m=12000, workers=6,
                           variants=None, dedup_radius_m=400):
    """High-yield bulk sweep for a single zone query.

    Stages:
      A. Tight-radius probe (cheap; empty zones exit immediately)
      B. Full-radius parallel offset sweep (offsets 20..(pages-1)*20)
      C. Hex-ring subdivision when the zone saturates (>=80 leads)
      D. Optional query-variant expansion (synonyms / alternate spellings)
    All stages merge into one placeId/name+phone + ~400m spatial-deduped list.
    """
    if not zone_query or curl_requests is None:
        return []
    cc = str(country or "IN").upper()
    pages = max(1, min(7, int(max_pages)))
    radius = max(1000, min(25000, int(radius_m)))
    thr = max(2, min(10, int(workers)))
    if lat is None or lng is None:
        lat, lng = COUNTRY_DEFAULT_COORDS.get(cc, (19.0760, 72.8777))

    collected = []
    seen = set()

    def absorb(batch):
        added = 0
        for item in batch or []:
            k = _gmap_identity_key(item)
            if k in seen:
                continue
            seen.add(k)
            collected.append(item)
            added += 1
        return added

    # Stage A: tight-radius probe — if empty, try full radius once before exiting
    probe = _fetch_gmap_offset(zone_query, lat, lng, cc, 0, min(radius, 4500))
    count_a = absorb(probe)
    if count_a == 0 and radius > 5500:
        wide_probe = _fetch_gmap_offset(zone_query, lat, lng, cc, 0, radius)
        count_a = absorb(wide_probe)
    if count_a == 0 and not (variants or []):
        return []

    # Stage B: full-radius parallel offset sweep for zone density
    deeper = [i * 20 for i in range(1, pages)]
    if deeper:
        with ThreadPoolExecutor(max_workers=min(thr, len(deeper))) as pool:
            for batch in pool.map(lambda off: _fetch_gmap_offset(zone_query, lat, lng, cc, off, radius), deeper):
                absorb(batch)

    # Stage C: hex ring subdivision when crowded commercial hubs hit >=36 results
    if h3 is not None and len(collected) >= 36 and pages >= 2:
        try:
            center_cell = h3.latlng_to_cell(float(lat), float(lng), 7)
            ring = [c for c in h3.grid_ring(center_cell, 1) if c != center_cell][:6]
            sub_centers = [h3.cell_to_latlng(c) for c in ring]
            if sub_centers:
                with ThreadPoolExecutor(max_workers=min(6, len(sub_centers))) as pool:
                    for batch in pool.map(
                        lambda pt: _fetch_gmap_offset(zone_query, pt[0], pt[1], cc, 0, max(2500, radius // 2)),
                        sub_centers
                    ):
                        absorb(batch)
        except Exception:
            pass

    # Stage D: optional query-variant expansion (synonyms / alternate spellings)
    seen_variants = {str(zone_query).lower()}
    for variant in [str(v).strip() for v in (variants or []) if str(v).strip()][:3]:
        if variant.lower() in seen_variants:
            continue
        seen_variants.add(variant.lower())
        offs = [0, 20, 40]
        with ThreadPoolExecutor(max_workers=min(thr, len(offs))) as pool:
            for batch in pool.map(lambda off: _fetch_gmap_offset(variant, lat, lng, cc, off, radius), offs):
                absorb(batch)

    deduped = _gmap_dedup_places(collected, dedup_radius_m)
    _rescue_missing_phones_batch(deduped, cc, max_rescues=15)
    return deduped
