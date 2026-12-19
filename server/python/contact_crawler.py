"""
server/python/contact_crawler.py
HYPERION-ZERO Single-Pass Lexbor Contact, JSON-LD, Socials, Metadata & Decision-Maker Crawler.
Parses each HTML page ONCE via C Lexbor, with pre-compiled module regexes & thread-pooled HTTP.
"""

import re
import time
import threading
import urllib.parse
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

from html_parser import (
    extract_clean_text,
    extract_schema_lead_fields,
    is_business_schema_type,
    iter_jsonld_objects,
    node_text,
    parse_html,
)

_AGGREGATOR_SOCIAL_HANDLES = {
    'zomato', 'zomatoin', 'swiggy', 'swiggyindia', 'swiggy.in',
    'mymagicpin', 'mymagicpindelhi', 'magicpin.official', 'magicpin',
    'justdial', 'sulekha', 'eazydiner', 'dineout', 'dineout_india',
    '10072367', 'uc2k3ynsz9imcrtaskugcxew'
}
_IG_BAD = {'p', 'reel', 'reels', 'stories', 'explore', 'about', 'legal', 'accounts', 'o1'} | _AGGREGATOR_SOCIAL_HANDLES
_FB_BAD = {
    '2008', 'people', 'p', 'sharer', 'sharer.php', 'share', 'share.php', 'wordpresscom',
    'groups', 'events', 'help', 'pages', 'tr', 'plugins', 'dialog', 'privacy', 'policies',
    'login', 'recover', 'watch', 'pg'
} | _AGGREGATOR_SOCIAL_HANDLES
_TW_BAD = {'intent', 'share', 'home'}

_BAD_EMAIL_FRAGMENTS = (
    'example.com', 'wixpress', 'sentry', 'domain.com', 'john@email.com',
    'robert@broofa.com', '@broofa.com', '@email.com', '@crazygames.com',
    '@test.com', '@yourdomain', '@company.com', '.png', '.jpg', '.jpeg',
    '.webp', '.svg', '.js', '.css', 'react@', 'react-dom@', 'wix-fonts@',
    'js-cookie@', 'polyfill@', 'gumlet', 'lodash@', 'jquery@', 'webpack@',
    '@zomato.', '@zoma.to', '@swiggy.', '@magicpin.', '@eazydiner.',
    '@dineout.', '@justdial.', '@sulekha.', '@linktr.ee', '@google.com', '@mysite.com'
)

# Pre-compiled module regexes (Superpower 3: compiled once at startup, zero per-page compile cost)
_EMAIL_RE = re.compile(r'[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,15}\b')
_CF_EMAIL_HREF_RE = re.compile(r'/cdn-cgi/l/email-protection#([0-9a-fA-F]{6,})', re.I)
_AT_OBF_RE = re.compile(r'\s*[\(\[\{]\s*at\s*[\)\]\}]\s*', re.I)
_DOT_OBF_RE = re.compile(r'\s*[\(\[\{]\s*dot\s*[\)\]\}]\s*', re.I)
_WA_RE = re.compile(r'(?:(?:https?:)?//(?:api\.whatsapp\.com/send\?(?:[^"\s\'>]*&)?phone=|wa\.me/)|whatsapp://send\?(?:[^"\s\'>]*&)?phone=)([0-9+]{8,16})', re.I)
_SCRIPT_TEL_RE = re.compile(r'["\']tel:([+0-9][0-9\s().-]{7,18})["\']', re.I)
_HYDRATION_WA_RE = re.compile(r'["\'](?:whatsapp|whatsApp|wa_number|whatsappNumber)["\']\s*:\s*["\']([+0-9][0-9\s().-]{7,18})["\']', re.I)
_IG_RE = re.compile(r'https?://(?:www\.)?instagram\.com/([a-zA-Z0-9_.-]+)', re.I)
_FB_RE = re.compile(r'https?://(?:www\.|m\.)?(?:facebook|fb)\.com/([a-zA-Z0-9_.-]+)', re.I)
_LI_RE = re.compile(r'https?://(?:www\.)?linkedin\.com/((?:company|in)/[a-zA-Z0-9_.-]{3,})', re.I)
_YT_RE = re.compile(r'https?://(?:www\.)?youtube\.com/(?:@|channel/|c/)([a-zA-Z0-9_.-]{3,})', re.I)
_YT_UC_RE = re.compile(r'^UC[a-zA-Z0-9_-]{20,}$')
_TW_RE = re.compile(r'https?://(?:www\.)?(?:twitter|x)\.com/([a-zA-Z0-9_]{3,})', re.I)
_TT_RE = re.compile(r'https?://(?:www\.)?tiktok\.com/(@[a-zA-Z0-9_.-]{3,})', re.I)
_TH_RE = re.compile(r'https?://(?:www\.)?threads\.(?:net|com)/(@[a-zA-Z0-9_.-]{3,})', re.I)
_PHONE_TEXT_RE = re.compile(
    r'(?:(?:\+|0{0,2})(?:91|971|44|61|1)|0)?[\s.-]*(?:\(\d{2,4}\)[\s.-]?\d{3,4}[\s.-]?\d{3,4}|[6-9]\d{4}[\s.-]?\d{5}|[6-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})\b'
)
_NON_DIGIT_RE = re.compile(r'\D')
_CONTACT_SUBPATH_RE = re.compile(r'(?:contact|reach|about|enquir|book|location|branch)', re.I)
_SKIP_EXT_RE = re.compile(r'\.(pdf|jpg|jpeg|png|css|js|svg|webp)$', re.I)

_CACHE_LOCK = threading.Lock()
_CRAWL_CACHE = OrderedDict()
_MAX_CACHE = 800
_CACHE_TTL_SEC = 6 * 3600


def _cache_get(key):
    with _CACHE_LOCK:
        entry = _CRAWL_CACHE.get(key)
        if not entry:
            return None
        ts, val = entry
        if time.time() - ts > _CACHE_TTL_SEC:
            _CRAWL_CACHE.pop(key, None)
            return None
        _CRAWL_CACHE.move_to_end(key)
        return val


def _cache_put(key, val):
    with _CACHE_LOCK:
        _CRAWL_CACHE[key] = (time.time(), val)
        _CRAWL_CACHE.move_to_end(key)
        while len(_CRAWL_CACHE) > _MAX_CACHE:
            _CRAWL_CACHE.popitem(last=False)


def decode_cf_email(hex_str):
    try:
        key = int(hex_str[:2], 16)
        raw = bytes(int(hex_str[i:i + 2], 16) ^ key for i in range(2, len(hex_str), 2))
        return raw.decode('utf-8', errors='ignore')
    except Exception:
        return ''


def _is_good_email(em):
    s = str(em or '').strip().lower()
    if not s or '@' not in s or len(s) > 64:
        return False
    if any(bad in s for bad in _BAD_EMAIL_FRAGMENTS):
        return False
    dom = s.split('@', 1)[1]
    if '.' not in dom or dom.split('.', 1)[0].isdigit():
        return False
    if s.startswith('z00000') or s.startswith('noreply@') or s.startswith('no-reply@'):
        return False
    return True


def _unwrap_social_redirect(url_str):
    low = str(url_str or "").lower()
    if "l.facebook.com" in low or "l.instagram.com" in low or "lm.facebook.com" in low:
        try:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url_str).query)
            if qs.get("u"):
                return urllib.parse.unquote(qs["u"][0])
        except Exception:
            pass
    return url_str


def _extract_social_from_url(url_str, socials):
    if not url_str:
        return
    url_str = _unwrap_social_redirect(url_str)
    if 'instagram' not in socials:
        m = _IG_RE.search(url_str)
        if m:
            h = m.group(1).strip()
            if len(h) >= 3 and h.lower() not in _IG_BAD:
                socials['instagram'] = f"https://instagram.com/{h}"
    if 'facebook' not in socials:
        m = _FB_RE.search(url_str)
        if m:
            h = m.group(1).strip()
            if len(h) >= 3 and h.lower() not in _FB_BAD:
                socials['facebook'] = f"https://facebook.com/{h}"
    if 'linkedin' not in socials:
        m = _LI_RE.search(url_str)
        if m and m.group(1).split('/', 1)[-1].lower() not in _AGGREGATOR_SOCIAL_HANDLES:
            socials['linkedin'] = f"https://linkedin.com/{m.group(1)}"
    if 'youtube' not in socials:
        m = _YT_RE.search(url_str)
        if m:
            yh = m.group(1).strip()
            if yh.lower() not in _AGGREGATOR_SOCIAL_HANDLES:
                socials['youtube'] = f"https://youtube.com/channel/{yh}" if _YT_UC_RE.match(yh) else f"https://youtube.com/@{yh}"
    if 'twitter' not in socials:
        m = _TW_RE.search(url_str)
        if m and m.group(1).lower() not in _TW_BAD:
            socials['twitter'] = f"https://x.com/{m.group(1)}"
    if 'tiktok' not in socials:
        m = _TT_RE.search(url_str)
        if m:
            socials['tiktok'] = f"https://www.tiktok.com/{m.group(1)}"
    if 'threads' not in socials:
        m = _TH_RE.search(url_str)
        if m:
            socials['threads'] = f"https://www.threads.net/{m.group(1)}"


def _extract_single_page_bundle(html, base_url="", collect_suburls=False):
    """Parse ONE HTML page via C Lexbor and extract all business/service/shop details cleanly."""
    empty = {
        "emails": [], "phones": [], "whatsapp": "", "socials": {},
        "decisionMaker": None, "description": "", "openingHours": "",
        "rating": None, "reviewsCount": None, "address": "",
        "postalCode": "", "registrationId": "", "subUrls": [],
    }
    tree = parse_html(html)
    if tree is None:
        return empty

    ld_emails, ld_phones, ld_links = [], [], []
    decision_maker = None
    description = ""
    opening_hours = ""
    rating = None
    reviews_count = None
    address = ""
    postal_code = ""
    registration_id = ""

    # 1. Single DOM scan of all JSON-LD blocks
    for obj in iter_jsonld_objects(tree):
        otype = obj.get("@type")
        em = obj.get("email")
        if isinstance(em, str) and em:
            ld_emails.append(em.replace("mailto:", "").strip())
        tel = obj.get("telephone")
        if isinstance(tel, str) and tel.strip():
            ld_phones.append(tel.strip())
        elif isinstance(tel, list):
            ld_phones.extend(str(t).strip() for t in tel if str(t).strip())
        same_as = obj.get("sameAs")
        if isinstance(same_as, str) and same_as.startswith("http"):
            ld_links.append(same_as)
        elif isinstance(same_as, list):
            ld_links.extend(str(x) for x in same_as if isinstance(x, str) and x.startswith("http"))
        if is_business_schema_type(otype):
            fields = extract_schema_lead_fields(obj)
            if not description and fields.get("description"):
                description = fields["description"]
            if not opening_hours and fields.get("openingHours"):
                opening_hours = fields["openingHours"]
            if rating is None and fields.get("rating") is not None:
                rating = fields["rating"]
            if reviews_count is None and fields.get("reviewsCount") is not None:
                reviews_count = fields["reviewsCount"]
            if not address and fields.get("address"):
                address = fields["address"]
            if not postal_code and fields.get("postalCode"):
                postal_code = fields["postalCode"]
            if not registration_id and fields.get("registrationId"):
                registration_id = fields["registrationId"]
            if not decision_maker and fields.get("decisionMaker"):
                decision_maker = fields["decisionMaker"]
        elif not decision_maker and str(otype or "").lower() == "person" and obj.get("name"):
            decision_maker = {
                "name": str(obj.get("name")).strip()[:60],
                "title": str(obj.get("jobTitle") or "Founder / Director").strip()[:50],
                "source": "json-ld",
            }

    if not description:
        meta_desc = tree.css_first('meta[name="description"], meta[property="og:description"]')
        if meta_desc is not None:
            description = str(meta_desc.attributes.get("content") or "").strip()[:300]

    # 2. Single DOM scan of anchors (mailto:, tel:, WhatsApp, socials, and /contact subpages) + cfemail
    mailto_emails, tel_phones, cf_emails, sub_urls = [], [], [], []
    whatsapp_link = ""
    socials = {}
    base_root = ""
    base_host = ""
    if base_url:
        parsed = urllib.parse.urlparse(base_url if base_url.startswith("http") else "https://" + base_url)
        base_root = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        base_host = (parsed.hostname or "").lower().lstrip("www.")

    for node in tree.css("[data-cfemail]"):
        hx = node.attributes.get("data-cfemail", "")
        if hx:
            cf_emails.append(decode_cf_email(hx))

    for a in tree.css("a[href]"):
        href = str(a.attributes.get("href") or "").strip()
        if not href:
            continue
        low = href.lower()
        if low.startswith("mailto:"):
            mailto_emails.append(urllib.parse.unquote(href[7:].split("?", 1)[0]).strip())
        elif low.startswith("tel:"):
            tel_phones.append(urllib.parse.unquote(href[4:].split("?", 1)[0]).strip())
        elif "email-protection#" in low:
            m = _CF_EMAIL_HREF_RE.search(href)
            if m:
                cf_emails.append(decode_cf_email(m.group(1)))
        elif "wa.me/" in low or "api.whatsapp.com/send" in low or low.startswith("whatsapp://"):
            if not whatsapp_link:
                m = _WA_RE.search(href)
                if m:
                    whatsapp_link = f"https://wa.me/{m.group(1).replace('+', '')}"
        elif href.startswith("http"):
            _extract_social_from_url(href, socials)

        if collect_suburls and base_root and len(sub_urls) < 5 and _CONTACT_SUBPATH_RE.search(href):
            abs_u = urllib.parse.urljoin(base_root + "/", href).split("#")[0]
            if abs_u.startswith(base_root) and abs_u.rstrip("/") != base_root and not _SKIP_EXT_RE.search(abs_u):
                if abs_u not in sub_urls:
                    sub_urls.append(abs_u)

    for ln in ld_links:
        if not whatsapp_link and ("wa.me/" in ln.lower() or "whatsapp.com/" in ln.lower()):
            m = _WA_RE.search(ln)
            if m:
                whatsapp_link = f"https://wa.me/{m.group(1).replace('+', '')}"
        _extract_social_from_url(ln, socials)

    # 3. Single C-level strip_tags pass on the SAME Lexbor tree for visible text phones & emails
    visible_text = extract_clean_text(None, strip_tags=("script", "style", "noscript", "svg"), pre_parsed_tree=tree)
    deob = visible_text.replace("&#64;", "@").replace("&commat;", "@").replace("%40", "@")
    deob = _AT_OBF_RE.sub("@", deob)
    deob = _DOT_OBF_RE.sub(".", deob)
    text_emails = _EMAIL_RE.findall(deob)

    ordered_emails, seen_em = [], set()
    for cand in [*mailto_emails, *ld_emails, *cf_emails, *text_emails]:
        clean = str(cand or "").strip().lower()
        if clean in seen_em or not _is_good_email(clean):
            continue
        seen_em.add(clean)
        ordered_emails.append(clean)
    if base_host:
        ordered_emails.sort(key=lambda e: 0 if (e.endswith("." + base_host) or e.endswith("@" + base_host)) else 1)

    html_head = html[:220000] if isinstance(html, str) else ""
    if html_head:
        if not whatsapp_link:
            m_wa_raw = _WA_RE.search(html_head)
            if m_wa_raw:
                whatsapp_link = f"https://wa.me/{m_wa_raw.group(1).replace('+', '')}"
            else:
                m_hyd_wa = _HYDRATION_WA_RE.search(html_head)
                if m_hyd_wa:
                    wa_d = _NON_DIGIT_RE.sub("", m_hyd_wa.group(1))
                    if len(wa_d) >= 10:
                        whatsapp_link = f"https://wa.me/{wa_d}"
        for st in _SCRIPT_TEL_RE.findall(html_head)[:10]:
            if st not in tel_phones:
                tel_phones.append(st)

    text_phones = _PHONE_TEXT_RE.findall(visible_text)
    wa_digits = _NON_DIGIT_RE.sub("", whatsapp_link) if whatsapp_link else ""
    wa_phone_cands = [f"+{wa_digits}"] if len(wa_digits) >= 10 else []
    raw_phones = []
    seen_digits = set()
    for cand in [*tel_phones, *ld_phones, *wa_phone_cands, *text_phones]:
        s = str(cand or "").strip()
        d = _NON_DIGIT_RE.sub("", s)
        if not d or len(d) < 7 or d.endswith("7384397") or "00000" in d:
            continue
        if d not in seen_digits:
            seen_digits.add(d)
            raw_phones.append(s)
    # Prioritize likely mobile numbers (especially 10-digit/cc+[6-9] or non-toll-free) before landlines
    raw_phones.sort(key=lambda p: 0 if _is_mobile_phone_candidate(p) else 1)
    raw_phones = raw_phones[:8]

    if base_root and collect_suburls:
        for fallback in (f"{base_root}/contact", f"{base_root}/contact-us", f"{base_root}/about", f"{base_root}/about-us", f"{base_root}/appointments"):
            if len(sub_urls) >= 5:
                break
            if fallback not in sub_urls:
                sub_urls.append(fallback)

    return {
        "emails": ordered_emails[:6],
        "phones": raw_phones[:6],
        "whatsapp": whatsapp_link,
        "socials": socials,
        "decisionMaker": decision_maker,
        "description": description,
        "openingHours": opening_hours,
        "rating": rating,
        "reviewsCount": reviews_count,
        "address": address,
        "postalCode": postal_code,
        "registrationId": registration_id,
        "subUrls": sub_urls[:5],
    }


def extract_contacts_from_html_rich(html, base_url=""):
    """Extract all emails, phones, WhatsApp, socials, and structured details in one C pass."""
    bundle = _extract_single_page_bundle(html, base_url=base_url, collect_suburls=False)
    bundle.pop("subUrls", None)
    return bundle


def _is_mobile_phone_candidate(raw_phone):
    d = _NON_DIGIT_RE.sub("", str(raw_phone or ""))
    if len(d) < 10:
        return False
    # Exclude obvious toll-free prefixes (1800, 1860, 0800, 800, 888, 877, 866)
    if d.startswith(("1800", "1860", "0800", "00800")):
        return False
    if len(d) == 10 and d[:3] in ("800", "888", "877", "866", "855", "844", "833"):
        return False
    # Strong mobile signatures: IN ([6-9]xxxxxxxxx / 91[6-9]...), UK (447.../07...), AU (614.../04...), UAE (9715.../05...)
    tail10 = d[-10:]
    if d.startswith("91") and len(d) == 12 and tail10[0] in "6789":
        return True
    if len(d) == 10 and d[0] in "6789":
        return True
    if d.startswith(("447", "07")) and 10 <= len(d) <= 13:
        return True
    if d.startswith(("614", "04")) and 10 <= len(d) <= 12:
        return True
    if d.startswith(("9715", "05")) and 10 <= len(d) <= 13:
        return True
    # Other 10-digit/cc numbers that don't start with 0 (Indian STD landlines start with 0)
    return not d.startswith("0")


def _has_mobile_phone(phones):
    return any(_is_mobile_phone_candidate(p) for p in (phones or []))


def _merge_contact_bundles(base_res, extra_res):
    for em in extra_res.get("emails") or []:
        if em not in base_res["emails"] and len(base_res["emails"]) < 6:
            base_res["emails"].append(em)
    for ph in extra_res.get("phones") or []:
        if ph not in base_res["phones"]:
            base_res["phones"].append(ph)
    base_res["phones"].sort(key=lambda p: 0 if _is_mobile_phone_candidate(p) else 1)
    base_res["phones"] = base_res["phones"][:8]
    if not base_res["whatsapp"] and extra_res.get("whatsapp"):
        base_res["whatsapp"] = extra_res["whatsapp"]
        wa_d = _NON_DIGIT_RE.sub("", extra_res["whatsapp"])
        if len(wa_d) >= 10:
            wa_num = f"+{wa_d}"
            if wa_num not in base_res["phones"]:
                base_res["phones"].insert(0, wa_num)
                base_res["phones"] = base_res["phones"][:8]
    for sk, sv in (extra_res.get("socials") or {}).items():
        if not base_res["socials"].get(sk):
            base_res["socials"][sk] = sv
    for key in ("decisionMaker", "description", "openingHours", "rating", "reviewsCount", "address", "postalCode", "registrationId"):
        if not base_res.get(key) and extra_res.get(key) is not None:
            base_res[key] = extra_res[key]


def crawl_single_website_contacts(raw_url, fetch_fn, is_public_fn, is_aggregator_fn, timeout=5):
    u = str(raw_url or '').strip()
    if not u:
        return extract_contacts_from_html_rich("")
    if not u.startswith('http'):
        u = 'https://' + u
    if is_aggregator_fn(u) or not is_public_fn(u):
        return extract_contacts_from_html_rich("")

    parsed = urllib.parse.urlparse(u)
    cache_key = (parsed.hostname or '').lower().lstrip('www.')
    cached = _cache_get(cache_key) if cache_key else None
    if cached is not None:
        return cached

    home_html = fetch_fn(u, timeout=timeout)
    contacts = _extract_single_page_bundle(home_html or "", base_url=u, collect_suburls=True)
    sub_urls = contacts.pop("subUrls", [])

    # Crawl up to 5 priority contact/about subpages in parallel whenever emails, socials, or a verified mobile number are missing
    if sub_urls and (not contacts["emails"] or len(contacts["socials"]) < 3 or not _has_mobile_phone(contacts["phones"])):
        with ThreadPoolExecutor(max_workers=3) as sub_pool:
            for sub_html in sub_pool.map(lambda su: fetch_fn(su, timeout=max(3, min(4.5, timeout))) if is_public_fn(su) else "", sub_urls):
                if sub_html:
                    _merge_contact_bundles(contacts, _extract_single_page_bundle(sub_html, base_url=u, collect_suburls=False))

    if cache_key:
        _cache_put(cache_key, contacts)
    return contacts


def crawl_websites_batch(urls, fetch_fn, is_public_fn, is_aggregator_fn, timeout=4.5, max_workers=8):
    import time
    from concurrent.futures import as_completed
    results = {}
    unique_urls = []
    seen = set()
    for raw in urls or []:
        s = str(raw or '').strip()
        if s and s not in seen:
            seen.add(s)
            unique_urls.append(s)
    unique_urls = unique_urls[:16]
    if not unique_urls:
        return results

    def _run_one(target):
        try:
            return target, crawl_single_website_contacts(target, fetch_fn, is_public_fn, is_aggregator_fn, timeout=timeout)
        except Exception:
            return target, extract_contacts_from_html_rich("")

    workers = max(1, min(int(max_workers or 8), len(unique_urls)))
    batch_deadline_sec = max(6.0, min(14.0, float(timeout or 4.5) * 2.3))
    end_ts = time.monotonic() + batch_deadline_sec
    pool = ThreadPoolExecutor(max_workers=workers)
    try:
        futures = {pool.submit(_run_one, u): u for u in unique_urls}
        try:
            for fut in as_completed(futures, timeout=batch_deadline_sec):
                u = futures[fut]
                try:
                    _, res = fut.result(timeout=max(0.1, end_ts - time.monotonic()))
                    results[u] = res
                except Exception:
                    results[u] = extract_contacts_from_html_rich("")
        except Exception:
            pass
        for u in unique_urls:
            if u not in results:
                results[u] = extract_contacts_from_html_rich("")
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return results
