"""
server/python/geo_dedup.py
Unified 3-tier business lead merge deduplicator & quality scorer (0-100):
  Tier 1: Exact Place ID / Google Maps CID
  Tier 2: Normalized E.164 Phone (skipping shared corporate/toll-free call centers)
  Tier 3: Legal-suffix-stripped fuzzy name + H3 Res 10 cell (~66m hex bucket)
Note: NEVER dedupes on AE P.O. Box / 00000 / 99999 placeholders.
"""

from __future__ import annotations

import re
from collections import Counter
from typing import Any, Dict, List, Optional

import h3

from country_policy import normalize_phone_e164, normalize_postal

LEGAL_SUFFIX_RE = re.compile(
    r"\b(?:pvt\.?\s*ltd\.?|private\s+limited|llc|l\.l\.c\.|llp|ltd\.?|limited|inc\.?|incorporated|corp\.?|corporation|co\.?|company|pty\.?\s*ltd\.?|gmbh|fzco|fze|est)\b",
    re.IGNORECASE,
)
TOLL_FREE_RE = re.compile(r"^(?:\+?1?800|\+?91?1800|\+?971800|\+?44800|\+?611800|\+?1888|\+?1877)")
NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def normalize_business_name(name: str) -> str:
    clean = LEGAL_SUFFIX_RE.sub(" ", str(name or "").lower())
    clean = NON_ALNUM_RE.sub(" ", clean).strip()
    return " ".join(clean.split())


def compute_quality_score(lead: Dict[str, Any]) -> int:
    score = 0
    if lead.get("name"):
        score += 15
    if lead.get("phone") or lead.get("mobilePhone"):
        score += 25
    if lead.get("mobileVerified"):
        score += 10
    if lead.get("website"):
        score += 15
    if lead.get("email"):
        score += 15
    if lead.get("address"):
        score += 10
    if lead.get("rating") is not None and float(lead.get("rating") or 0) > 0:
        score += 5
    if lead.get("reviews") is not None and int(lead.get("reviews") or 0) > 0:
        score += 5
    return min(100, score)


def _merge_record(existing: Dict[str, Any], incoming: Dict[str, Any]) -> Dict[str, Any]:
    fill_fields = (
        "phone",
        "mobilePhone",
        "landlinePhone",
        "email",
        "website",
        "instagram",
        "facebook",
        "linkedin",
        "youtube",
        "address",
        "city",
        "state",
        "pincode",
        "placeId",
        "mapsLink",
        "category",
        "subcategory",
    )
    for f in fill_fields:
        if not existing.get(f) and incoming.get(f):
            existing[f] = incoming[f]

    # Prefer verified/tier-1 locality over synthetic/empty zone
    in_zone = str(incoming.get("zone") or incoming.get("area") or "").strip()
    ex_zone = str(existing.get("zone") or existing.get("area") or "").strip()
    if in_zone and (not ex_zone or "sector" in ex_zone.lower() or "outskirts" in ex_zone.lower()):
        existing["zone"] = in_zone
        if "area" in existing or not existing.get("area"):
            existing["area"] = in_zone

    if float(incoming.get("rating") or 0) > float(existing.get("rating") or 0):
        existing["rating"] = incoming["rating"]
    if int(incoming.get("reviews") or 0) > int(existing.get("reviews") or 0):
        existing["reviews"] = incoming["reviews"]
    if incoming.get("mobileVerified"):
        existing["mobileVerified"] = True

    existing["quality_score"] = compute_quality_score(existing)
    return existing


def deduplicate_leads(leads: List[Dict[str, Any]], country_code: str = "IN") -> List[Dict[str, Any]]:
    """
    Merge duplicates cleanly across Tiers 1-3 without triggering shared HQ call-center over-merging.
    """
    if not leads:
        return []
    cc = str(country_code or "IN").upper()

    # Pre-scan normalized phones across distinct brand names so shared helpline/HQ numbers do not collide
    phone_distinct_names: Dict[str, set[str]] = {}
    for row in leads:
        ph = normalize_phone_e164(str(row.get("mobilePhone") or row.get("phone") or ""), cc)
        nm = normalize_business_name(str(row.get("name") or ""))
        if ph and nm:
            phone_distinct_names.setdefault(ph, set()).add(nm)

    shared_phones = {
        ph
        for ph, names in phone_distinct_names.items()
        if len(names) >= 3 or TOLL_FREE_RE.match(ph)
    }

    by_place: Dict[str, int] = {}
    by_phone: Dict[str, int] = {}
    by_hex_name: Dict[str, int] = {}
    merged: List[Dict[str, Any]] = []

    for raw in leads:
        if not isinstance(raw, dict) or not raw.get("name"):
            continue
        rec = dict(raw)
        row_cc = str(rec.get("country") or cc).upper()
        place_id = str(rec.get("placeId") or rec.get("place_id") or "").strip()
        raw_phone = str(rec.get("mobilePhone") or rec.get("phone") or "").strip()
        e164 = normalize_phone_e164(raw_phone, row_cc)
        if rec.get("pincode"):
            rec["pincode"] = normalize_postal(str(rec["pincode"]), row_cc)
        norm_name = normalize_business_name(str(rec.get("name") or ""))

        lat = rec.get("lat") if rec.get("lat") is not None else rec.get("latitude")
        lng = rec.get("lng") if rec.get("lng") is not None else rec.get("longitude")
        hex_key: Optional[str] = None
        try:
            if lat is not None and lng is not None:
                f_lat, f_lng = float(lat), float(lng)
                if f_lat != 0.0 or f_lng != 0.0:
                    cell10 = h3.latlng_to_cell(f_lat, f_lng, 10)
                    hex_key = f"{norm_name}::{cell10}"
        except Exception:
            hex_key = None

        target_idx: Optional[int] = None
        if place_id and place_id in by_place:
            target_idx = by_place[place_id]
        elif e164 and e164 not in shared_phones and e164 in by_phone:
            target_idx = by_phone[e164]
        elif hex_key and hex_key in by_hex_name:
            target_idx = by_hex_name[hex_key]

        if target_idx is not None:
            _merge_record(merged[target_idx], rec)
            idx = target_idx
        else:
            rec["quality_score"] = compute_quality_score(rec)
            idx = len(merged)
            merged.append(rec)

        if place_id and place_id not in by_place:
            by_place[place_id] = idx
        if e164 and e164 not in shared_phones and e164 not in by_phone:
            by_phone[e164] = idx
        if hex_key and hex_key not in by_hex_name:
            by_hex_name[hex_key] = idx

    return merged
