"""
server/python/contact_crawler.py
High-Speed TLS Contact, JSON-LD, Cloudflare cfemail & Decision-Maker Crawler.
Reuses pooled curl_cffi / primp HTTP fetchers for batch domain enrichment.
"""

import json
import re
import time
import threading
import urllib.parse
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

_AGGREGATOR_SOCIAL_HANDLES = {
    'zomato', 'zomatoin', 'swiggy', 'swiggyindia', 'swiggy.in',
    'mymagicpin', 'mymagicpindelhi', 'magicpin.official', 'magicpin',
    'justdial', 'sulekha', 'eazydiner', 'dineout', 'dineout_india',
    '10072367', 'uc2k3ynsz9imcrtaskugcxew'
}

_EMAIL_RE = re.compile(r'[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,15}\b')
_BAD_EMAIL_FRAGMENTS = (
    'example.com', 'wixpress', 'sentry', 'domain.com', 'john@email.com',
    'robert@broofa.com', '@broofa.com', '@email.com', '@crazygames.com',
    '@test.com', '@yourdomain', '@company.com', '.png', '.jpg', '.jpeg',
    '.webp', '.svg', '.js', '.css', 'react@', 'react-dom@', 'wix-fonts@',
    'js-cookie@', 'polyfill@', 'gumlet', 'lodash@', 'jquery@', 'webpack@',
    '@zomato.', '@zoma.to', '@swiggy.', '@magicpin.', '@eazydiner.',
    '@dineout.', '@justdial.', '@sulekha.', '@linktr.ee', '@google.com', '@mysite.com'
)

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


def _extract_jsonld_blocks(html):
    emails = []
    phones = []
    links = []
    decision_maker = None
    for m in re.finditer(r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>([\s\S]*?)</script>', html, re.I):
        try:
            data = json.loads(m.group(1) or '')
        except Exception:
            continue
        stack = data if isinstance(data, list) else [data]
        visited = 0
        while stack and visited < 60:
            visited += 1
            obj = stack.pop(0)
            if not isinstance(obj, dict):
                continue
            for nested_key in ('@graph', 'itemListElement', 'mainEntity', 'subOrganization'):
                nested = obj.get(nested_key)
                if isinstance(nested, list):
                    stack.extend(nested[:25])
                elif isinstance(nested, dict):
                    stack.append(nested)
            if isinstance(obj.get('item'), dict):
                stack.append(obj['item'])
            em = obj.get('email')
            if isinstance(em, str) and em:
                emails.append(em.replace('mailto:', '').strip())
            tel = obj.get('telephone')
            if isinstance(tel, str) and tel.strip():
                phones.append(tel.strip())
            elif isinstance(tel, list):
                phones.extend([str(t).strip() for t in tel if str(t).strip()])
            same_as = obj.get('sameAs')
            if isinstance(same_as, str) and same_as.startswith('http'):
                links.append(same_as)
            elif isinstance(same_as, list):
                links.extend([str(x) for x in same_as if isinstance(x, str) and x.startswith('http')])
            cp = obj.get('contactPoint')
            if isinstance(cp, dict):
                stack.append(cp)
            elif isinstance(cp, list):
                stack.extend([x for x in cp if isinstance(x, dict)])
            if not decision_maker:
                otype = str(obj.get('@type') or '').lower()
                person = obj.get('founder') or obj.get('director') or (obj if otype == 'person' else None)
                if isinstance(person, list) and person:
                    person = person[0]
                if isinstance(person, dict) and person.get('name'):
                    decision_maker = {
                        'name': str(person.get('name')).strip()[:60],
                        'title': str(person.get('jobTitle') or 'Founder / Director').strip()[:50],
                        'source': 'json-ld'
                    }
                elif isinstance(person, str) and len(person.strip()) >= 3:
                    decision_maker = {'name': person.strip()[:60], 'title': 'Founder / Director', 'source': 'json-ld'}
    return emails, phones, links, decision_maker


def extract_contacts_from_html_rich(html, base_url=""):
    """Extracts emails (mailto + JSON-LD + cfemail + obfuscated + text), phones, WhatsApp, socials, and decisionMaker."""
    if not html:
        return {"emails": [], "phones": [], "whatsapp": "", "socials": {}, "decisionMaker": None}

    ld_emails, ld_phones, ld_links, decision_maker = _extract_jsonld_blocks(html)

    # Cloudflare cfemail XOR links
    cf_emails = [decode_cf_email(hx) for hx in re.findall(r'data-cfemail=["\']([0-9a-fA-F]{6,})["\']', html, re.I)]
    cf_emails.extend(decode_cf_email(hx) for hx in re.findall(r'/cdn-cgi/l/email-protection#([0-9a-fA-F]{6,})', html, re.I))

    # Explicit mailto: URIs first
    mailto_emails = []
    for mh in re.findall(r'href=["\']mailto:([^"\'?]+)', html, re.I):
        mailto_emails.append(urllib.parse.unquote(mh).strip())

    # Visible/de-obfuscated emails
    deob = (
        html.replace('&#64;', '@').replace('&commat;', '@').replace('%40', '@')
    )
    deob = re.sub(r'\s*[\(\[\{]\s*at\s*[\)\]\}]\s*', '@', deob, flags=re.I)
    deob = re.sub(r'\s*[\(\[\{]\s*dot\s*[\)\]\}]\s*', '.', deob, flags=re.I)
    text_emails = _EMAIL_RE.findall(deob)

    ordered_emails = []
    seen_em = set()
    base_host = (urllib.parse.urlparse(base_url).hostname or '').lower().lstrip('www.') if base_url else ''
    for candidate in [*mailto_emails, *ld_emails, *cf_emails, *text_emails]:
        clean = str(candidate or '').strip().lower()
        if clean in seen_em or not _is_good_email(clean):
            continue
        seen_em.add(clean)
        ordered_emails.append(clean)
    if base_host:
        ordered_emails.sort(key=lambda e: (0 if e.endswith('.' + base_host) or e.endswith('@' + base_host) else 1))

    wa_match = re.search(r'https?://(?:api\.whatsapp\.com/send\?phone=|wa\.me/)([0-9+]+)', f"{html}\n" + "\n".join(ld_links), re.I)
    whatsapp_link = f"https://wa.me/{wa_match.group(1).replace('+', '')}" if wa_match else ""

    social_hay = f"{html}\n" + "\n".join(ld_links)
    socials = {}
    ig_bad = {'p', 'reel', 'reels', 'stories', 'explore', 'about', 'legal', 'accounts', 'o1'} | _AGGREGATOR_SOCIAL_HANDLES
    for ig_m in re.finditer(r'https?://(?:www\.)?instagram\.com/([a-zA-Z0-9_.-]+)', social_hay, re.I):
        h = ig_m.group(1).strip()
        if len(h) >= 3 and h.lower() not in ig_bad:
            socials['instagram'] = f"https://instagram.com/{h}"
            break

    fb_bad = {'2008', 'people', 'p', 'sharer', 'sharer.php', 'share', 'share.php', 'wordpresscom', 'groups', 'events', 'help', 'pages', 'tr', 'plugins', 'dialog', 'privacy', 'policies', 'login', 'recover', 'watch', 'pg'} | _AGGREGATOR_SOCIAL_HANDLES
    for fb_m in re.finditer(r'https?://(?:www\.|m\.)?(?:facebook|fb)\.com/([a-zA-Z0-9_.-]+)', social_hay, re.I):
        h = fb_m.group(1).strip()
        if len(h) >= 3 and h.lower() not in fb_bad:
            socials['facebook'] = f"https://facebook.com/{h}"
            break

    li_m = re.search(r'https?://(?:www\.)?linkedin\.com/((?:company|in)/[a-zA-Z0-9_.-]{3,})', social_hay, re.I)
    if li_m and li_m.group(1).split('/', 1)[-1].lower() not in _AGGREGATOR_SOCIAL_HANDLES:
        socials['linkedin'] = f"https://linkedin.com/{li_m.group(1)}"

    yt_m = re.search(r'https?://(?:www\.)?youtube\.com/(?:@|channel/|c/)([a-zA-Z0-9_.-]{3,})', social_hay, re.I)
    if yt_m:
        yh = yt_m.group(1).strip()
        if yh.lower() not in _AGGREGATOR_SOCIAL_HANDLES:
            socials['youtube'] = f"https://youtube.com/channel/{yh}" if re.match(r'^UC[a-zA-Z0-9_-]{20,}$', yh) else f"https://youtube.com/@{yh}"

    tw_m = re.search(r'https?://(?:www\.)?(?:twitter|x)\.com/([a-zA-Z0-9_]{3,})', social_hay, re.I)
    if tw_m and tw_m.group(1).lower() not in ('intent', 'share', 'home'):
        socials['twitter'] = f"https://x.com/{tw_m.group(1)}"

    tel_phones = [urllib.parse.unquote(t).strip() for t in re.findall(r'href=["\']tel:([^"\']+)["\']', html, re.I)]
    clean_html = re.sub(r'<(script|style|noscript|svg)\b[^>]*>[\s\S]*?</\1>', ' ', html, flags=re.I)
    text_phones = re.findall(
        r'(?:(?:\+|0{0,2})(?:91|971|44|61|1)|0)?[\s.-]*(?:\(\d{2,4}\)[\s.-]?\d{3,4}[\s.-]?\d{3,4}|[6-9]\d{4}[\s.-]?\d{5}|[6-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})\b',
        clean_html
    )

    raw_phones = []
    for cand in [*tel_phones, *ld_phones, *text_phones]:
        s = str(cand or '').strip()
        d = re.sub(r'\D', '', s)
        if not d or len(d) < 7 or d.endswith('7384397') or '00000' in d:
            continue
        if s not in raw_phones:
            raw_phones.append(s)
        if len(raw_phones) >= 6:
            break

    return {
        "emails": ordered_emails[:6],
        "phones": raw_phones[:6],
        "whatsapp": whatsapp_link,
        "socials": socials,
        "decisionMaker": decision_maker
    }


def _pick_contact_suburls(home_html, base_url):
    sub_urls = []
    if home_html:
        for m in re.findall(r'href=["\']([^"\']*(?:contact|reach|about|enquir|book)[^"\']*)["\']', home_html, re.I):
            abs_u = urllib.parse.urljoin(base_url + '/', m).split('#')[0]
            if abs_u.startswith(base_url) and abs_u.rstrip('/') != base_url and not re.search(r'\.(pdf|jpg|jpeg|png|css|js|svg|webp)$', abs_u, re.I):
                if abs_u not in sub_urls:
                    sub_urls.append(abs_u)
            if len(sub_urls) >= 2:
                break
    for fallback in (f"{base_url}/contact", f"{base_url}/contact-us", f"{base_url}/about"):
        if len(sub_urls) >= 2:
            break
        if fallback not in sub_urls:
            sub_urls.append(fallback)
    return sub_urls[:2]


def crawl_single_website_contacts(raw_url, fetch_fn, is_public_fn, is_aggregator_fn, timeout=5):
    u = str(raw_url or '').strip()
    if not u:
        return {"emails": [], "phones": [], "whatsapp": "", "socials": {}, "decisionMaker": None}
    if not u.startswith('http'):
        u = 'https://' + u
    if is_aggregator_fn(u) or not is_public_fn(u):
        return {"emails": [], "phones": [], "whatsapp": "", "socials": {}, "decisionMaker": None}

    parsed = urllib.parse.urlparse(u)
    cache_key = (parsed.hostname or '').lower().lstrip('www.')
    cached = _cache_get(cache_key) if cache_key else None
    if cached is not None:
        return cached

    base_url = f"{parsed.scheme}://{parsed.netloc}".rstrip('/')
    home_html = fetch_fn(u, timeout=timeout)
    sub_urls = _pick_contact_suburls(home_html, base_url)

    combined_html = home_html or ""
    quick = extract_contacts_from_html_rich(combined_html, u)
    # Only crawl contact/about subpages when email, WhatsApp, or socials are still missing
    if sub_urls and (not quick["emails"] or not quick["socials"]):
        with ThreadPoolExecutor(max_workers=2) as sub_pool:
            for sub_html in sub_pool.map(lambda su: fetch_fn(su, timeout=max(3, min(4.5, timeout))) if is_public_fn(su) else "", sub_urls):
                if sub_html:
                    combined_html += "\n" + sub_html

    contacts = extract_contacts_from_html_rich(combined_html, u)
    if cache_key:
        _cache_put(cache_key, contacts)
    return contacts


def crawl_websites_batch(urls, fetch_fn, is_public_fn, is_aggregator_fn, timeout=4.5, max_workers=8):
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
            return target, {"emails": [], "phones": [], "whatsapp": "", "socials": {}, "decisionMaker": None}

    workers = max(1, min(int(max_workers or 8), len(unique_urls)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for u, res in pool.map(_run_one, unique_urls):
            results[u] = res
    return results
