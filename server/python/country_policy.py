"""
server/python/country_policy.py
Schema-validated Country Policy Loader & Text/Postal/Phone Normalizer (IN, US, GB, AU, AE, DEFAULT).
Uses lazy phonenumbers parsing (never imports geocoder/carrier) + compiled module patterns.
"""

import json
import os
import re
import unicodedata

import phonenumbers

_CONFIG_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "config", "country_policies"))
_HUBS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data", "city_hubs"))

_POLICY_CACHE = {}
_HUB_CACHE = {}
_WS_RE = re.compile(r"\s+")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_SECTOR_NUM_RE = re.compile(r"\bsector\s*\d+\b", re.I)
_DIR_GRID_RE = re.compile(r"\b(?:north|south|east|west|central|grid)\b", re.I)
_REPEAT_DIGITS_RE = re.compile(r"^(\d)\1{6,}$")


def normalize_country_iso(country_code=""):
    cc = str(country_code or "").strip().upper()
    return "GB" if cc == "UK" else (cc or "DEFAULT")


def get_country_policy(country_code="DEFAULT"):
    iso = normalize_country_iso(country_code)
    if iso in _POLICY_CACHE:
        return _POLICY_CACHE[iso]
    fp = os.path.join(_CONFIG_DIR, f"{iso}.json")
    if not os.path.exists(fp):
        fp = os.path.join(_CONFIG_DIR, "DEFAULT.json")
    with open(fp, "r", encoding="utf-8") as f:
        raw = json.load(f)
    for req_key in ("hierarchy_labels", "urban_boundary_rules", "postal_rules"):
        if req_key not in raw:
            raise ValueError(f"Invalid CountryPolicy schema missing {req_key} in {fp}")

    noise = raw.get("noise_cleanup_rules") or {}
    postal = raw.get("postal_rules") or {}
    phone = raw.get("phone_rules") or {}
    legal = phone.get("legal_suffixes") or []
    legal_re = (
        re.compile(r"\b(?:" + "|".join(re.escape(s) for s in legal) + r")\.?\b", re.I)
        if legal
        else None
    )
    compiled = {
        **raw,
        "iso": raw.get("country_code") or iso,
        "_suffix_re": re.compile(noise["suffix_strip_regex"], re.I) if noise.get("suffix_strip_regex") else None,
        "_postal_re": re.compile(postal["regex"], re.I) if postal.get("regex") else None,
        "_banlist_res": [re.compile(p, re.I) for p in (noise.get("synthetic_label_banlist") or [])],
        "_allowed_sectors": {str(s).strip().lower() for s in (noise.get("allowed_real_sector_cities") or [])},
        "_rural_by_city": noise.get("rural_exclusions_by_city") or {},
        "_invalid_postals": {str(x).strip().lower() for x in (postal.get("invalid_placeholders") or [])},
        "_legal_re": legal_re,
    }
    _POLICY_CACHE[iso] = compiled
    return compiled


def load_curated_city_hub(city_name="", country_code="IN"):
    iso = normalize_country_iso(country_code)
    clean = _NON_ALNUM_RE.sub("", str(city_name or "").split(",")[0].strip().lower())
    if not clean:
        return None
    ck = f"{iso}:{clean}"
    if ck in _HUB_CACHE:
        return _HUB_CACHE[ck]
    iso_dir = os.path.join(_HUBS_DIR, iso)
    matched = None
    if os.path.isdir(iso_dir):
        for fname in os.listdir(iso_dir):
            if not fname.endswith(".json"):
                continue
            try:
                with open(os.path.join(iso_dir, fname), "r", encoding="utf-8") as f:
                    data = json.load(f)
                names = [_NON_ALNUM_RE.sub("", str(n).lower()) for n in [data.get("city"), *(data.get("aliases") or [])] if n]
                if clean in names:
                    matched = data
                    break
            except Exception:
                continue
    _HUB_CACHE[ck] = matched
    return matched


def fold_ascii(text=""):
    return unicodedata.normalize("NFD", str(text or "")).encode("ascii", "ignore").decode("ascii").strip()


def is_synthetic_banlisted_label(label="", country_code="IN", city_name=""):
    raw = str(label or "").strip()
    if not raw:
        return True
    policy = get_country_policy(country_code)
    low = raw.lower()
    city_low = str(city_name or "").split(",")[0].strip().lower()
    if _SECTOR_NUM_RE.search(raw) and not _DIR_GRID_RE.search(raw):
        if city_low in policy["_allowed_sectors"] or low in policy["_allowed_sectors"]:
            return False
        return "grid" in low
    return any(rx.search(raw) for rx in policy["_banlist_res"])


def clean_locality_label(raw_name="", country_code="IN", city_name=""):
    policy = get_country_policy(country_code)
    noise = policy.get("noise_cleanup_rules") or {}
    aliases = noise.get("spelling_aliases") or {}
    s = _WS_RE.sub(" ", re.sub(r"\([^)]*\)", " ", fold_ascii(raw_name))).strip()
    if s.lower() in aliases:
        s = aliases[s.lower()]
    if policy["_suffix_re"]:
        s = _WS_RE.sub(" ", policy["_suffix_re"].sub(" ", s)).strip(" ,.-")
    if s.lower() in aliases:
        s = aliases[s.lower()]
    if city_name and is_synthetic_banlisted_label(s, country_code, city_name):
        return ""
    return s


_PO_BOX_RE = re.compile(r"\b(?:p\.?\s*o\.?\s*box|post\s*box)\b", re.I)


def normalize_postal_code(raw_postal="", country_code="DEFAULT"):
    policy = get_country_policy(country_code)
    pr = policy.get("postal_rules") or {}
    raw = str(raw_postal or "").strip()
    if not raw or raw.lower() in policy["_invalid_postals"] or _PO_BOX_RE.search(raw):
        return ""
    if pr.get("postal_system") == "none":
        return raw if raw.lower() not in policy["_invalid_postals"] else ""
    rx = policy["_postal_re"]
    if pr.get("postal_system") == "postcode_uk" and rx:
        m = rx.search(raw.upper())
        if m:
            return f"{m.group(1)} {m.group(2)}"
    if rx:
        m = rx.search(raw)
        if m:
            return m.group(0).upper() if pr.get("normalize_upper") else m.group(0)
    return raw.upper() if pr.get("normalize_upper") else raw


def is_excluded_rural_place(name="", country_code="IN", city_name="", include_outskirts=False):
    if include_outskirts:
        return False
    policy = get_country_policy(country_code)
    city_key = str(city_name or "").split(",")[0].strip().lower()
    rural_list = policy.get("_rural_by_city", {}).get(city_key) or []
    low = str(name or "").strip().lower()
    if not low or not rural_list:
        return False
    return any(low == r or low.startswith(f"{r} ") or low.endswith(f" {r}") for r in rural_list)


clean_zone_locality_name = clean_locality_label
normalize_postal = normalize_postal_code


def normalize_phone_e164(raw_phone="", country_code="IN"):
    """Validate & format phone to strict E.164 lazily without importing geocoder/carrier."""
    s = str(raw_phone or "").strip()
    if not s:
        return ""
    digits = re.sub(r"\D", "", s)
    if len(digits) < 7 or _REPEAT_DIGITS_RE.match(digits) or "00000" in digits:
        return ""
    iso = normalize_country_iso(country_code)
    region = "US" if iso == "DEFAULT" else iso
    try:
        parsed = phonenumbers.parse(s, region)
        if phonenumbers.is_valid_number(parsed) or phonenumbers.is_possible_number(parsed):
            return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
    except Exception:
        pass
    return ""


def normalize_business_name_key(name="", country_code="DEFAULT"):
    policy = get_country_policy(country_code)
    s = fold_ascii(name).lower()
    if policy["_legal_re"]:
        s = policy["_legal_re"].sub(" ", s)
    return _NON_ALNUM_RE.sub("", s)
