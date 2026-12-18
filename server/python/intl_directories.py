"""
server/python/intl_directories.py
Zero-Chromium, TLS-Impersonated Structured Directories for US, GB, AU, and AE:
  - US: BBB.org (SearchResultsPage JSON-LD + tel: cards) & ChamberOfCommerce.com failover
  - GB: UK Companies House (Public Find-and-Update / Optional REST API)
  - AU: Australian Business Register (abr.business.gov.au) + StartLocal
  - AE: 2GIS Catalog API v3 (when TWOGIS_API_KEY configured)
"""

import base64
import json
import os
import re
import time
import urllib.parse

from lxml import etree as _lxml_etree

from html_parser import (
    LexborHTMLParser as HTMLParser,
    extract_schema_lead_fields,
    is_business_schema_type,
    iter_jsonld_objects,
    node_text as _text,
    parse_xpath,
)

from gmap_rpc import _http_get

_CHAMBER_COOLDOWN_UNTIL = 0.0

# Pre-compiled XPath queries at module startup (zero per-request XPath recompilation)
_XP_PHONE_CARDS = _lxml_etree.XPath("//*[.//h3 or .//h2][.//*[contains(translate(text(), 'PHONE', 'phone'), 'phone')]]")
_XP_CARD_TITLES = _lxml_etree.XPath(".//h3//text() | .//h2//text()")
_XP_FOLLOWING_PHONE = _lxml_etree.XPath("string(.//*[contains(translate(text(), 'PHONE', 'phone'), 'phone')]/following-sibling::*[1])")


def _extract_label_phones_xpath(html_text):
    """Fallback phone extractor using pre-compiled lxml XPath for Phone: label siblings."""
    doc = parse_xpath(html_text)
    if doc is None:
        return {}
    found = {}
    for card in _XP_PHONE_CARDS(doc)[:40]:
        title = " ".join(_XP_CARD_TITLES(card)).strip().lower()
        phone = str(_XP_FOLLOWING_PHONE(card) or "").strip()
        if title and phone and any(ch.isdigit() for ch in phone):
            found.setdefault(title, phone)
    return found


def scrape_bbb_us(category, location, max_pages=2):
    """Scrapes BBB.org (US) SearchResultsPage JSON-LD merged with DOM tel: & category cards."""
    global _CHAMBER_COOLDOWN_UNTIL
    leads = []
    if not category or not location or HTMLParser is None:
        return leads
    seen = set()
    city_only = location.split(",")[0].strip()

    def push_unique(row):
        name = str(row.get("name") or "").strip()
        if not name or len(name) < 2:
            return
        k = f"{name.lower()}::{(row.get('phone') or '')}"
        if k in seen:
            return
        seen.add(k)
        leads.append(row)

    for page in range(1, max(1, min(3, int(max_pages))) + 1):
        url = (
            f"https://www.bbb.org/search?find_country=USA"
            f"&find_text={urllib.parse.quote(category)}"
            f"&find_loc={urllib.parse.quote(location)}&page={page}"
        )
        html = _http_get(url, timeout=8)
        if not html or "Just a moment" in html:
            break
        tree = HTMLParser(html)

        # Build phone lookup from DOM h3 + nearest card container containing a[href^="tel:"]
        dom_phones = {}
        dom_cats = {}
        for h3 in tree.css("h3"):
            title = _text(h3.css_first("a") or h3).strip()
            if not title:
                continue
            card = h3.parent
            for _ in range(3):
                if card is None:
                    break
                tels = card.css('a[href^="tel:"]')
                if tels:
                    raw_tel = (tels[0].attributes.get("href", "") or "").replace("tel:", "").strip()
                    if raw_tel:
                        dom_phones[title.lower()] = raw_tel
                    card_txt = _text(card)
                    if "|" in card_txt or "," in card_txt:
                        dom_cats[title.lower()] = card_txt.split("\n")[0][:80]
                    break
                card = card.parent

        page_hits = 0
        xpath_phones = None
        for obj in iter_jsonld_objects(tree):
            if not is_business_schema_type(obj.get("@type")) and not obj.get("address"):
                continue
            fields = extract_schema_lead_fields(obj, default_city=city_only)
            name = fields.get("name") or ""
            if not name:
                continue
            phone = fields.get("phone") or dom_phones.get(name.lower()) or ""
            if not phone:
                if xpath_phones is None:
                    xpath_phones = _extract_label_phones_xpath(html)
                phone = xpath_phones.get(name.lower(), "")
            push_unique({
                "name": name,
                "phone": phone,
                "email": fields.get("email") or "",
                "website": "",
                "address": fields.get("address") or f"{location}, US",
                "city": fields.get("city") or city_only,
                "state": fields.get("state") or "",
                "postalCode": fields.get("postalCode") or "",
                "rating": fields.get("rating"),
                "reviewsCount": fields.get("reviewsCount"),
                "openingHours": fields.get("openingHours") or "",
                "description": fields.get("description") or "",
                "country": "US",
                "category": fields.get("category") or "",
                "matchedSubcategory": category,
                "source": "bbb_directory",
            })
            page_hits += 1
        if page_hits < 5:
            break

    # Resilient secondary failover to ChamberOfCommerce if BBB returned sparse hits & not rate-limited
    if len(leads) < 4 and time.time() > _CHAMBER_COOLDOWN_UNTIL:
        ch_url = f"https://www.chamberofcommerce.com/search?what={urllib.parse.quote(category)}&where={urllib.parse.quote(location)}"
        ch_html = _http_get(ch_url, timeout=7)
        if not ch_html or "Just a moment" in ch_html:
            _CHAMBER_COOLDOWN_UNTIL = time.time() + 180
        else:
            ch_tree = HTMLParser(ch_html)
            for obj in iter_jsonld_objects(ch_tree):
                if not obj.get("name") or not is_business_schema_type(obj.get("@type")):
                    continue
                fields = extract_schema_lead_fields(obj, default_city=city_only)
                push_unique({
                    "name": fields.get("name") or "",
                    "phone": fields.get("phone") or "",
                    "email": fields.get("email") or "",
                    "website": "",
                    "address": fields.get("address") or f"{location}, US",
                    "city": fields.get("city") or city_only,
                    "state": fields.get("state") or "",
                    "postalCode": fields.get("postalCode") or "",
                    "rating": fields.get("rating"),
                    "reviewsCount": fields.get("reviewsCount"),
                    "openingHours": fields.get("openingHours") or "",
                    "description": fields.get("description") or "",
                    "country": "US",
                    "category": fields.get("category") or "",
                    "matchedSubcategory": category,
                    "source": "chamber_directory",
                })
    return leads


def scrape_companies_house_uk(category, location, max_pages=1):
    """Queries official UK Companies House registry (REST API if keyed, else public HTML search)."""
    leads = []
    if not category or not location:
        return leads
    city_only = location.split(",")[0].strip()
    seen = set()
    api_key = os.environ.get("COMPANIES_HOUSE_API_KEY", "").strip()
    q = f"{category} {city_only}".strip()

    if api_key:
        try:
            from curl_cffi import requests as cr
            tok = base64.b64encode(f"{api_key}:".encode("utf-8")).decode("ascii")
            r = cr.get(
                f"https://api.company-information.service.gov.uk/search/companies?q={urllib.parse.quote(q)}&items_per_page=25",
                headers={"Authorization": f"Basic {tok}"},
                timeout=7,
            )
            if r.status_code == 200:
                for it in (r.json().get("items") or []):
                    status = str(it.get("company_status") or "").lower()
                    if status and status not in ("active", "open"):
                        continue
                    name = str(it.get("title") or "").strip()
                    addr = str(it.get("address_snippet") or f"{city_only}, UK").strip()
                    if name and name.lower() not in seen:
                        seen.add(name.lower())
                        leads.append({
                            "name": name,
                            "phone": "",
                            "website": "",
                            "address": addr,
                            "city": city_only,
                            "country": "GB",
                            "category": "",
                            "matchedSubcategory": category,
                            "source": "companies_house_uk",
                        })
                if leads:
                    return leads
        except Exception:
            pass

    if HTMLParser is None:
        return leads
    html = _http_get(
        f"https://find-and-update.company-information.service.gov.uk/search/companies?q={urllib.parse.quote(q)}",
        timeout=7,
    )
    if not html:
        return leads
    tree = HTMLParser(html)
    for li in tree.css("li.type-company"):
        name = _text(li.css_first("h3 a"))
        if not name or name.lower() in seen:
            continue
        p_texts = [_text(p) for p in li.css("p") if _text(p)]
        if any("dissolved" in p.lower() or "liquidation" in p.lower() for p in p_texts):
            continue
        addr = p_texts[-1] if len(p_texts) >= 2 else (p_texts[0] if p_texts else f"{city_only}, UK")
        seen.add(name.lower())
        leads.append({
            "name": name.title() if name.isupper() else name,
            "phone": "",
            "website": "",
            "address": addr,
            "city": city_only,
            "country": "GB",
            "category": "",
            "matchedSubcategory": category,
            "source": "companies_house_uk",
        })
        if len(leads) >= 20:
            break
    return leads


def scrape_au_abr(category, location):
    """Queries Australian Business Register (abr.business.gov.au) for active AU entities."""
    leads = []
    if not category or not location or HTMLParser is None:
        return leads
    city_only = location.split(",")[0].strip()
    url = f"https://abr.business.gov.au/Search/ResultsActive?SearchText={urllib.parse.quote(category + ' ' + city_only)}"
    html = _http_get(url, timeout=7)
    if not html:
        return leads
    tree = HTMLParser(html)
    seen = set()
    for tr in tree.css("tbody tr"):
        tds = [_text(td) for td in tr.css("td")]
        if len(tds) < 4:
            continue
        if "active" not in tds[0].lower():
            continue
        name = re.sub(r"\s+", " ", tds[1]).strip()
        if not name or name.lower() in seen:
            continue
        loc_parts = tds[3].split()
        postcode = loc_parts[0] if loc_parts and re.match(r"^\d{4}$", loc_parts[0]) else ""
        state = loc_parts[-1] if len(loc_parts) > 1 else ""
        seen.add(name.lower())
        leads.append({
            "name": name.title() if name.isupper() else name,
            "phone": "",
            "website": "",
            "address": f"{city_only}, {state} {postcode}".strip(", "),
            "city": city_only,
            "state": state,
            "postalCode": postcode,
            "country": "AU",
            "category": "",
            "matchedSubcategory": category,
            "source": "au_abr_registry",
        })
        if len(leads) >= 20:
            break
    return leads


def parse_twogis_items_payload(data, category, city, country="AE"):
    """Parses 2GIS Catalog API v3 JSON items into uniform Lead dicts with phones, WhatsApp & coords."""
    leads = []
    items = ((data or {}).get("result") or {}).get("items") or []
    for it in items:
        if not isinstance(it, dict):
            continue
        name = str(it.get("name") or "").strip()
        if not name:
            continue
        phone = ""
        whatsapp = ""
        website = ""
        for grp in (it.get("contact_groups") or []):
            for contact in (grp.get("contacts") or []):
                ctype = str(contact.get("type") or "").lower()
                val = str(contact.get("value") or contact.get("text") or "").strip()
                if not val:
                    continue
                if ctype in ("phone",) and not phone:
                    phone = val
                elif ctype == "whatsapp" and not whatsapp:
                    wa_digits = re.sub(r'\D', '', val)
                    whatsapp = val if val.startswith("http") else (f"https://wa.me/{wa_digits}" if wa_digits else "")
                elif ctype == "website" and not website:
                    website = val
        pt = it.get("point") if isinstance(it.get("point"), dict) else {}
        rubrics = [r.get("name") for r in (it.get("rubrics") or []) if isinstance(r, dict) and r.get("name")]
        leads.append({
            "name": name,
            "phone": phone,
            "whatsappLink": whatsapp,
            "website": website,
            "address": str(it.get("address_name") or it.get("full_name") or city).strip(),
            "city": city,
            "country": country,
            "lat": pt.get("lat"),
            "lng": pt.get("lon"),
            "category": rubrics[0] if rubrics else "",
            "matchedSubcategory": category,
            "source": "twogis_ae",
        })
    return leads


def scrape_twogis_ae(category, location, api_key=None):
    """Queries 2GIS Catalog API v3 when TWOGIS_API_KEY is configured."""
    key = (api_key if api_key is not None else os.environ.get("TWOGIS_API_KEY", "")).strip()
    if not key or not category or not location:
        return []
    city_only = location.split(",")[0].strip()
    url = (
        f"https://catalog.api.2gis.com/3.0/items?q={urllib.parse.quote(category + ' ' + city_only)}"
        f"&fields=items.point,items.contact_groups,items.address_name,items.rubrics"
        f"&page_size=25&key={urllib.parse.quote(key)}"
    )
    raw = _http_get(url, timeout=7)
    if not raw:
        return []
    try:
        return parse_twogis_items_payload(json.loads(raw), category, city_only, "AE")
    except Exception:
        return []
