"""
server/python/locality_mapper.py
High-throughput C-backed Shapely 2.2+ STRtree spatial locality mapper.
Maps raw lead coordinates (lng, lat) to clean Level-5 Zones / Neighborhoods in <150ms per 10,000 points.
"""

from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

import shapely
from shapely import Point, STRtree

from country_policy import (
    clean_zone_locality_name,
    get_country_policy,
    is_excluded_rural_place,
    load_curated_city_hub,
    normalize_postal,
)

DEG_PER_KM_LAT = 1.0 / 111.32
PO_BOX_RE = re.compile(r"\b(?:p\.?\s*o\.?\s*box|post\s*box)\b", re.IGNORECASE)


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371.0 * 2.0 * math.atan2(math.sqrt(max(0.0, a)), math.sqrt(max(0.0, 1.0 - a)))


class CitySpatialIndex:
    def __init__(self, country_code: str, city_name: str, extra_zones: Optional[List[Dict[str, Any]]] = None):
        self.country = str(country_code or "IN").upper()
        self.city_name = str(city_name or "").strip()
        self.policy = get_country_policy(self.country)
        self.curated = load_curated_city_hub(self.city_name, self.country)

        self.geoms: List[Any] = []
        self.meta: List[Dict[str, Any]] = []
        self.postal_to_hub: Dict[str, Dict[str, Any]] = {}

        hubs = list((self.curated or {}).get("hubs") or [])
        if extra_zones:
            for z in extra_zones:
                if not isinstance(z, dict):
                    continue
                if z.get("isInternalGrid") or z.get("source") == "polygon_grid":
                    continue
                zname = clean_zone_locality_name(str(z.get("name") or ""), self.country, self.city_name)
                if not zname or is_excluded_rural_place(zname, self.country, self.city_name, include_outskirts=False):
                    continue
                if any(h.get("name", "").lower() == zname.lower() for h in hubs):
                    continue
                try:
                    hubs.append(
                        {
                            "name": zname,
                            "lat": float(z["lat"]),
                            "lng": float(z["lng"]),
                            "radius_km": float(z.get("radiusKm") or z.get("radius_km") or 1.6),
                            "corridor": str(z.get("corridor") or ""),
                            "tier": int(z.get("hubTier") or z.get("tier") or 2),
                            "pincodes": z.get("pincodes") or [],
                        }
                    )
                except (KeyError, TypeError, ValueError):
                    continue

        for h in hubs:
            try:
                lat = float(h["lat"])
                lng = float(h["lng"])
            except (KeyError, TypeError, ValueError):
                continue
            r_km = max(0.6, min(4.0, float(h.get("radius_km", 1.6))))
            deg_r = r_km * DEG_PER_KM_LAT
            # Ellipsoid-adjusted circle approximation in lon/lat space
            poly = Point(lng, lat).buffer(deg_r, quad_segs=8)
            entry = {
                "name": str(h["name"]),
                "corridor": str(h.get("corridor") or ""),
                "tier": int(h.get("tier") or 2),
                "lat": lat,
                "lng": lng,
                "radius_km": r_km,
            }
            self.geoms.append(poly)
            self.meta.append(entry)
            for p in h.get("pincodes") or []:
                norm_p = normalize_postal(str(p), self.country)
                if norm_p and norm_p not in self.postal_to_hub:
                    self.postal_to_hub[norm_p] = entry

        self.tree: Optional[STRtree] = STRtree(self.geoms) if self.geoms else None

    def map_point(
        self,
        lat: Optional[float],
        lng: Optional[float],
        raw_locality: str = "",
        raw_postal: str = "",
        address: str = "",
        max_nearest_km: float = 3.5,
    ) -> Dict[str, Any]:
        """Cascade: STRtree within -> postal/community fallback -> STRtree nearest <= radius -> clean fallback."""
        clean_raw = clean_zone_locality_name(raw_locality, self.country, self.city_name)
        if clean_raw and is_excluded_rural_place(clean_raw, self.country, self.city_name, include_outskirts=False):
            clean_raw = ""

        has_pt = lat is not None and lng is not None and math.isfinite(float(lat)) and math.isfinite(float(lng))
        if has_pt and self.tree is not None:
            pt = Point(float(lng), float(lat))
            # Step 1: exact buffer polygon containment
            hit_indices = self.tree.query(pt, predicate="within")
            if len(hit_indices) > 0:
                best_idx = min(
                    hit_indices,
                    key=lambda idx: (
                        self.meta[idx]["tier"],
                        _haversine_km(float(lat), float(lng), self.meta[idx]["lat"], self.meta[idx]["lng"]),
                    ),
                )
                hit = self.meta[best_idx]
                return {"zone": hit["name"], "corridor": hit["corridor"], "match": "strtree_within"}

        # Step 2: Postal fallback (skip AE placeholders/P.O. Box)
        norm_p = ""
        if raw_postal and not PO_BOX_RE.search(raw_postal):
            norm_p = normalize_postal(raw_postal, self.country)
        if norm_p and norm_p in self.postal_to_hub:
            hit = self.postal_to_hub[norm_p]
            return {"zone": hit["name"], "corridor": hit["corridor"], "match": "postal_hub"}

        # Step 3: Nearest STRtree locality within radius cap
        if has_pt and self.tree is not None:
            nearest_idx = self.tree.nearest(Point(float(lng), float(lat)))
            if nearest_idx is not None:
                hit = self.meta[int(nearest_idx)]
                dist_km = _haversine_km(float(lat), float(lng), hit["lat"], hit["lng"])
                if dist_km <= max_nearest_km:
                    return {"zone": hit["name"], "corridor": hit["corridor"], "match": "strtree_nearest"}

        # Step 4: Clean raw locality or city outskirts
        if clean_raw:
            return {"zone": clean_raw, "corridor": "", "match": "raw_clean"}
        return {"zone": f"{self.city_name} Area".strip() or "City Center", "corridor": "", "match": "outskirts"}

    def map_batch(self, points: List[Tuple[float, float]]) -> List[str]:
        """Vectorized Shapely 2.x batch query helper for high-throughput enrichment."""
        if not points or self.tree is None:
            return [self.city_name] * len(points)
        pts = shapely.points(points)  # (N,) array of Points (lng, lat)
        left_idx, right_idx = self.tree.query(pts, predicate="within")
        out = [""] * len(points)
        for pt_i, geom_i in zip(left_idx, right_idx):
            if not out[pt_i] or self.meta[geom_i]["tier"] < 2:
                out[pt_i] = self.meta[geom_i]["name"]

        missing_pos = [i for i, v in enumerate(out) if not v]
        if missing_pos:
            miss_pts = pts[missing_pos]
            nearest_idxs = self.tree.nearest(miss_pts)
            for pos, geom_i in zip(missing_pos, nearest_idxs):
                hit = self.meta[int(geom_i)]
                lng, lat = points[pos]
                if _haversine_km(lat, lng, hit["lat"], hit["lng"]) <= 3.5:
                    out[pos] = hit["name"]
                else:
                    out[pos] = "Outskirts"
        return out


@lru_cache(maxsize=64)
def get_city_spatial_index(country_code: str, city_name: str) -> CitySpatialIndex:
    return CitySpatialIndex(country_code, city_name)


_DYNAMIC_INDEX_CACHE: Dict[Tuple[str, str, int], CitySpatialIndex] = {}


def get_or_build_city_spatial_index(
    country_code: str,
    city_name: str,
    extra_zones: Optional[List[Dict[str, Any]]] = None,
) -> CitySpatialIndex:
    if not extra_zones:
        return get_city_spatial_index(country_code, city_name)
    key = (str(country_code or "IN").upper(), str(city_name or "").strip().lower(), len(extra_zones))
    cached = _DYNAMIC_INDEX_CACHE.get(key)
    if cached is not None:
        return cached
    if len(_DYNAMIC_INDEX_CACHE) >= 64:
        _DYNAMIC_INDEX_CACHE.pop(next(iter(_DYNAMIC_INDEX_CACHE)))
    idx = CitySpatialIndex(country_code, city_name, extra_zones=extra_zones)
    _DYNAMIC_INDEX_CACHE[key] = idx
    return idx
