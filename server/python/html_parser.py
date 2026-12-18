"""
server/python/html_parser.py
HYPERION-ZERO C-Backed HTML & XML Engine using selectolax (Lexbor 1.0+) and lxml (libxml2).
All trees are single-pass, short-lived, and never stored across requests.
"""

import json
import re

from selectolax.lexbor import LexborHTMLParser
from lxml import etree as lxml_etree
from lxml import html as lxml_html

_DEFAULT_STRIP_TAGS = ("script", "style", "noscript", "head", "header", "footer", "svg")
_XML_PARSER = lxml_etree.XMLParser(recover=True, resolve_entities=False, no_network=True, huge_tree=False)
_WHITESPACE_RE = re.compile(r"\s+")
_NON_DIGIT_RE = re.compile(r"\D")

_SCHEMA_BUSINESS_EXACT = frozenset({
    "localbusiness", "organization", "corporation", "store", "place",
    "physician", "dentist", "pharmacy", "optician", "diagnosticlab", "veterinarycare",
    "hospital", "medicalclinic", "nursinghome", "medicalorganization",
    "electrician", "plumber", "plumbing", "locksmith", "roofingcontractor",
    "generalcontractor", "housepainter", "hvacbusiness", "movingcompany", "autorepair",
    "autodealer", "autobodyshop", "gasstation", "tire_shop",
    "attorney", "notary", "legalservice", "accountingservice", "financialservice",
    "realestateagent", "insuranceagency", "travelagency", "employmentagency",
    "school", "preschool", "middleschool", "highschool", "collegeoruniversity", "educationalorganization",
    "restaurant", "bakery", "cafeorcoffeeshop", "fastfoodrestaurant", "barorpub", "icecreamshop",
    "hotel", "motel", "resort", "lodgingbusiness", "bedandbreakfast", "hostel",
    "hairsalon", "beautysalon", "dayspa", "healthclub", "sportsactivitylocation", "exercise_gym",
    "florist", "petstore", "bookstore", "departmentstore", "supermarket", "grocerystore",
    "hardwarestore", "computerstore", "electronicsstore", "furniturestore", "jewelrystore",
    "clothingstore", "shoestore", "sportinggoodsstore", "liquorstore", "conveniencestore",
    "drycleaningorlaundry", "professionalservice", "homeandconstructionbusiness",
    "selfstorage", "recyclingcenter", "childcare", "library",
})
_SCHEMA_BUSINESS_SUFFIX_RE = re.compile(
    r"(?:business|store|shop|service|clinic|hospital|school|college|university|restaurant|hotel|agency|"
    r"contractor|dealer|salon|company|firm|center|centre|institute|studio|academy|repair|organization|care)",
    re.I,
)


def has_html_parser():
    """Return True when the C-backed selectolax Lexbor engine is active."""
    return LexborHTMLParser is not None


def parse_html(html_text):
    """Parse HTML into a selectolax Lexbor tree (None when input is empty)."""
    if not html_text or not str(html_text).strip():
        return None
    return LexborHTMLParser(html_text)


def node_text(node, default=""):
    """Safely extract normalized text from a Lexbor node without merging adjacent inline tags."""
    if node is None:
        return default
    return node.text(separator=" ", strip=True)


def extract_clean_text(html_text, strip_tags=_DEFAULT_STRIP_TAGS, pre_parsed_tree=None):
    """Extract visible text in C after stripping boilerplate tags via Lexbor."""
    tree = pre_parsed_tree if pre_parsed_tree is not None else parse_html(html_text)
    if tree is None:
        return ""
    if strip_tags:
        tree.strip_tags(list(strip_tags))
    root = tree.body or tree.root
    return root.text(separator=" ", strip=True) if root is not None else ""


def parse_xpath(html_text, base_url=""):
    """Parse non-empty HTML into an lxml HtmlElement tree for pre-compiled XPath queries."""
    if not html_text or not str(html_text).strip():
        return None
    try:
        doc = lxml_html.fromstring(html_text)
    except (lxml_etree.ParserError, lxml_etree.XMLSyntaxError, ValueError):
        return None
    if base_url:
        try:
            doc.make_links_absolute(base_url)
        except Exception:
            pass
    return doc


def parse_xml(xml_content):
    """Parse XML safely (sitemaps/feeds/ABR) with XXE disabled and crash recovery enabled."""
    if not xml_content or (isinstance(xml_content, str) and not xml_content.strip()):
        return None
    raw = xml_content.encode("utf-8", errors="ignore") if isinstance(xml_content, str) else xml_content
    try:
        return lxml_etree.fromstring(raw, parser=_XML_PARSER)
    except Exception:
        return None


def is_business_schema_type(otype):
    """Return True if a Schema.org @type represents any business, service, shop, venue, clinic, or school."""
    if isinstance(otype, list):
        return any(is_business_schema_type(x) for x in otype)
    low = str(otype or "").strip().lower()
    if not low or low in ("webpage", "website", "breadcrumblist", "searchresultspage", "collectionpage", "listitem"):
        return False
    compact = re.sub(r"[^a-z]", "", low)
    return (
        low in _SCHEMA_BUSINESS_EXACT
        or compact in _SCHEMA_BUSINESS_EXACT
        or bool(_SCHEMA_BUSINESS_SUFFIX_RE.search(low))
    )


def iter_jsonld_objects(tree, max_nodes=80):
    """Yield flattened Schema.org dicts from an already-parsed Lexbor tree without regex overhead."""
    if tree is None:
        return []
    out = []
    for node in tree.css('script[type="application/ld+json"]'):
        raw = node.text(strip=False) or ""
        if not raw.strip():
            continue
        try:
            data = json.loads(raw)
        except Exception:
            continue
        stack = list(data) if isinstance(data, list) else [data]
        visited = 0
        while stack and visited < max_nodes:
            visited += 1
            obj = stack.pop(0)
            if not isinstance(obj, dict):
                continue
            out.append(obj)
            for key in ("@graph", "itemListElement", "mainEntity", "subOrganization", "contactPoint"):
                nested = obj.get(key)
                if isinstance(nested, list):
                    stack.extend(nested[:30])
                elif isinstance(nested, dict):
                    stack.append(nested)
            if isinstance(obj.get("item"), dict):
                stack.append(obj["item"])
    return out


def _format_opening_hours(raw_hours):
    if isinstance(raw_hours, str):
        return _WHITESPACE_RE.sub(" ", raw_hours).strip()
    if isinstance(raw_hours, list):
        parts = []
        for item in raw_hours[:7]:
            if isinstance(item, str) and item.strip():
                parts.append(item.strip())
            elif isinstance(item, dict):
                days = item.get("dayOfWeek")
                if isinstance(days, list):
                    days = ",".join(str(d).rsplit("/", 1)[-1][:3] for d in days)
                elif isinstance(days, str):
                    days = days.rsplit("/", 1)[-1]
                opens = str(item.get("opens") or "").strip()
                closes = str(item.get("closes") or "").strip()
                if days or (opens and closes):
                    parts.append(f"{days} {opens}-{closes}".strip())
        return "; ".join(parts)
    return ""


def _extract_person_label(obj):
    person = obj.get("founder") or obj.get("director")
    if isinstance(person, list) and person:
        person = person[0]
    if isinstance(person, dict) and person.get("name"):
        return {
            "name": str(person.get("name")).strip()[:60],
            "title": str(person.get("jobTitle") or "Founder / Director").strip()[:50],
            "source": "json-ld",
        }
    if isinstance(person, str) and len(person.strip()) >= 3:
        return {"name": person.strip()[:60], "title": "Founder / Director", "source": "json-ld"}
    return None


def extract_schema_lead_fields(obj, default_city="", default_state=""):
    """Normalize complete business/service/shop details from one Schema.org dict."""
    if not isinstance(obj, dict):
        return {}
    raw_type = obj.get("@type")
    if isinstance(raw_type, list):
        raw_type = next((str(t) for t in raw_type if is_business_schema_type(t)), str(raw_type[0] if raw_type else ""))
    addr_obj = obj.get("address") if isinstance(obj.get("address"), dict) else {}
    street = str(addr_obj.get("streetAddress") or "").strip()
    loc_city = str(addr_obj.get("addressLocality") or default_city or "").split(",")[0].strip()
    region = str(addr_obj.get("addressRegion") or default_state or "").strip()
    postal = str(addr_obj.get("postalCode") or "").strip()
    country_obj = addr_obj.get("addressCountry")
    if isinstance(country_obj, dict):
        country_obj = country_obj.get("name") or ""
    formatted_addr = (
        obj.get("address").strip()
        if isinstance(obj.get("address"), str)
        else ", ".join(p for p in (street, loc_city, region, postal) if p)
    )
    geo = obj.get("geo") if isinstance(obj.get("geo"), dict) else {}
    lat = geo.get("latitude")
    lng = geo.get("longitude")
    try:
        lat = float(lat) if lat is not None and str(lat).strip() else None
        lng = float(lng) if lng is not None and str(lng).strip() else None
    except Exception:
        lat, lng = None, None
    agg = obj.get("aggregateRating") if isinstance(obj.get("aggregateRating"), dict) else {}
    rating, reviews = None, None
    try:
        if agg.get("ratingValue") is not None:
            rating = float(agg.get("ratingValue"))
        rc = agg.get("reviewCount") if agg.get("reviewCount") is not None else agg.get("ratingCount")
        if rc is not None:
            reviews = int(float(rc))
    except Exception:
        pass
    img = obj.get("image") or obj.get("logo")
    if isinstance(img, list) and img:
        img = img[0]
    if isinstance(img, dict):
        img = img.get("url") or img.get("contentUrl") or ""
    photo = str(img or "").strip()
    if not photo.startswith(("http://", "https://")):
        photo = ""
    tel = obj.get("telephone")
    if isinstance(tel, list):
        tel = next((str(t).strip() for t in tel if str(t).strip()), "")
    email = str(obj.get("email") or "").replace("mailto:", "").strip()
    reg_id = str(obj.get("vatID") or obj.get("taxID") or obj.get("leiCode") or "").strip()
    return {
        "name": str(obj.get("name") or "").strip(),
        "category": str(raw_type or "").strip(),
        "description": str(obj.get("description") or "").strip()[:300],
        "phone": str(tel or "").strip(),
        "email": email,
        "website_candidate": obj.get("sameAs") or obj.get("url") or "",
        "address": formatted_addr,
        "streetAddress": street,
        "city": loc_city,
        "state": region,
        "postalCode": postal,
        "addressCountry": str(country_obj or "").strip(),
        "lat": lat,
        "lng": lng,
        "rating": rating,
        "reviewsCount": reviews,
        "openingHours": _format_opening_hours(obj.get("openingHoursSpecification") or obj.get("openingHours")),
        "priceRange": str(obj.get("priceRange") or "").strip(),
        "photo": photo,
        "decisionMaker": _extract_person_label(obj),
        "registrationId": reg_id,
    }
