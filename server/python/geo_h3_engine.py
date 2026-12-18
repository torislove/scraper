"""
server/python/geo_h3_engine.py
Adaptive H3 v4.5+ Hexagonal Spatial Tiler with Tier-1 Commercial Hub Priority.
Strict H3 v4 API ONLY: latlng_to_cell, h3shape_to_cells_experimental, cell_to_children, cell_to_latlng.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Sequence, Tuple

import h3

from country_policy import get_country_policy, load_curated_city_hub


RES_RADIUS_KM = {
    7: 1.55,
    8: 0.62,
    9: 0.24,
    10: 0.09,
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.atan2(math.sqrt(max(0.0, a)), math.sqrt(max(0.0, 1.0 - a)))


def _bbox_to_latlng_poly(bounds: Dict[str, Any]) -> Optional[h3.LatLngPoly]:
    if not isinstance(bounds, dict):
        return None
    try:
        min_lat = float(bounds["minLat"])
        max_lat = float(bounds["maxLat"])
        min_lng = float(bounds["minLng"])
        max_lng = float(bounds["maxLng"])
    except (KeyError, TypeError, ValueError):
        return None
    if max_lat <= min_lat or max_lng <= min_lng:
        return None
    outer = [
        (min_lat, min_lng),
        (max_lat, min_lng),
        (max_lat, max_lng),
        (min_lat, max_lng),
    ]
    return h3.LatLngPoly(outer)


def _ring_to_latlng_poly(ring: Sequence[Sequence[float]], holes: Sequence[Sequence[Sequence[float]]] = ()) -> Optional[h3.LatLngPoly]:
    # GeoJSON rings are [lng, lat]; H3 LatLngPoly expects (lat, lng) without duplicating last vertex
    clean_outer = [(float(pt[1]), float(pt[0])) for pt in ring if len(pt) >= 2]
    if len(clean_outer) > 1 and clean_outer[0] == clean_outer[-1]:
        clean_outer = clean_outer[:-1]
    if len(clean_outer) < 3:
        return None
    clean_holes: List[List[Tuple[float, float]]] = []
    for hole in holes:
        h_pts = [(float(pt[1]), float(pt[0])) for pt in hole if len(pt) >= 2]
        if len(h_pts) > 1 and h_pts[0] == h_pts[-1]:
            h_pts = h_pts[:-1]
        if len(h_pts) >= 3:
            clean_holes.append(h_pts)
    return h3.LatLngPoly(clean_outer, *clean_holes) if clean_holes else h3.LatLngPoly(clean_outer)


def geojson_to_h3_cells(
    geojson: Optional[Dict[str, Any]],
    bounds: Optional[Dict[str, Any]],
    resolution: int = 8,
    max_cells: int = 240,
) -> List[str]:
    """Polyfill polygon/bbox into H3 v4 cell IDs using overlap containment with safe fallback."""
    shapes: List[h3.LatLngPoly] = []
    if isinstance(geojson, dict):
        gtype = geojson.get("type")
        coords = geojson.get("coordinates") or []
        if gtype == "Polygon" and coords:
            poly = _ring_to_latlng_poly(coords[0], coords[1:])
            if poly is not None:
                shapes.append(poly)
        elif gtype == "MultiPolygon" and coords:
            for poly_coords in coords:
                if poly_coords:
                    poly = _ring_to_latlng_poly(poly_coords[0], poly_coords[1:])
                    if poly is not None:
                        shapes.append(poly)

    if not shapes and bounds:
        bbox_poly = _bbox_to_latlng_poly(bounds)
        if bbox_poly is not None:
            shapes.append(bbox_poly)

    cells: set[str] = set()
    for shape in shapes:
        try:
            hit = h3.h3shape_to_cells_experimental(shape, resolution, contain="overlap")
            cells.update(hit)
        except (h3.H3DuplicateInputError, h3.H3ResMismatchError, ValueError):
            try:
                hit = h3.h3shape_to_cells(shape, resolution)
                cells.update(hit)
            except Exception:
                continue

    if not cells and bounds:
        mid_lat = (float(bounds["minLat"]) + float(bounds["maxLat"])) / 2.0
        mid_lng = (float(bounds["minLng"]) + float(bounds["maxLng"])) / 2.0
        cells.add(h3.latlng_to_cell(mid_lat, mid_lng, resolution))

    ordered = sorted(cells)
    if len(ordered) > max_cells:
        ordered = ordered[:max_cells]
    return ordered


def build_adaptive_city_tile_plan(
    city_name: str,
    country_code: str = "IN",
    bounds: Optional[Dict[str, Any]] = None,
    geojson: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Build Pass A (Curated Tier-1 Hubs) + Pass B (Adaptive H3 Base Grid Cells) using H3 v4 API.
    Internal tile IDs remain strictly separated from Client display labels.
    """
    policy = get_country_policy(country_code)
    ub_cfg = policy.get("urban_boundary_rules", {})
    base_res = int(ub_cfg.get("h3_default_resolution", 8))
    max_res = int(ub_cfg.get("h3_max_resolution", 9))
    max_tiles = int(ub_cfg.get("max_tiles_per_city", 180))

    curated = load_curated_city_hub(city_name, country_code)
    effective_bounds = bounds or (curated.get("bounds") if curated else None)

    tier1_hubs: List[Dict[str, Any]] = []
    seen_hub_cells: set[str] = set()
    if curated and isinstance(curated.get("hubs"), list):
        for idx, h in enumerate(curated["hubs"]):
            lat = float(h["lat"])
            lng = float(h["lng"])
            cell = h3.latlng_to_cell(lat, lng, base_res)
            seen_hub_cells.add(cell)
            tier1_hubs.append(
                {
                    "id": f"hub_{idx + 1}",
                    "display_name": h["name"],
                    "corridor": h.get("corridor", ""),
                    "hub_tier": int(h.get("tier", 1)),
                    "lat": lat,
                    "lng": lng,
                    "radius_km": float(h.get("radius_km", 1.6)),
                    "h3_cell": cell,
                    "tile_depth": 0,
                    "is_internal_grid": False,
                    "pincodes": h.get("pincodes", []),
                }
            )

    cells = geojson_to_h3_cells(geojson, effective_bounds, resolution=base_res, max_cells=max_tiles)
    h3_tiles: List[Dict[str, Any]] = []
    for idx, cell in enumerate(cells):
        c_lat, c_lng = h3.cell_to_latlng(cell)
        nearest_hub = ""
        nearest_dist = 999.0
        for h in tier1_hubs:
            d = haversine_km(c_lat, c_lng, h["lat"], h["lng"])
            if d < nearest_dist:
                nearest_dist = d
                nearest_hub = h["display_name"]
        # Skip interior H3 tile if already centered inside a Tier-1 hub (< 0.85 km)
        if cell in seen_hub_cells and nearest_dist <= 0.85:
            continue
        h3_tiles.append(
            {
                "internal_tile_id": f"h3_{cell}",
                "h3_cell": cell,
                "resolution": base_res,
                "tile_depth": 0,
                "is_internal_grid": True,
                "lat": round(c_lat, 6),
                "lng": round(c_lng, 6),
                "radius_km": RES_RADIUS_KM.get(base_res, 0.62),
                "client_fallback_label": nearest_hub or curated.get("city", city_name) if curated else city_name,
            }
        )

    return {
        "country": policy.get("iso", country_code),
        "city": curated.get("city", city_name) if curated else city_name,
        "base_res": base_res,
        "max_res": max_res,
        "tier1_hubs": tier1_hubs,
        "h3_tiles": h3_tiles,
        "hierarchy_labels": policy.get("hierarchy_labels", {}),
    }


def evaluate_adaptive_tile_action(
    tile: Dict[str, Any],
    unique_hits: int,
    cap_threshold: int = 20,
    saturation_ratio: float = 0.85,
    early_stop_hits: int = 3,
    max_res: int = 9,
    overlaps_tier1_hub: bool = False,
) -> Dict[str, Any]:
    """
    Adaptive H3 refinement rule:
      - If hits >= cap_threshold * saturation_ratio and res < max_res -> SPLIT via cell_to_children.
      - If hits <= early_stop_hits and not overlaps_tier1_hub -> EARLY_STOP (skip barren tile).
      - Otherwise -> COMPLETE.
    """
    cell = str(tile.get("h3_cell") or "")
    if not cell:
        lat = float(tile.get("lat", 0.0))
        lng = float(tile.get("lng", 0.0))
        cur_res = int(tile.get("resolution", 8))
        cell = h3.latlng_to_cell(lat, lng, cur_res)
    cur_res = h3.get_resolution(cell)
    depth = int(tile.get("tile_depth", 0))

    if unique_hits >= int(cap_threshold * saturation_ratio) and cur_res < max_res:
        next_res = cur_res + 1
        try:
            children = sorted(h3.cell_to_children(cell, next_res))
        except (h3.H3ResMismatchError, h3.H3CellInvalidError, ValueError):
            children = []
        subtiles = []
        for ch in children:
            clat, clng = h3.cell_to_latlng(ch)
            subtiles.append(
                {
                    "internal_tile_id": f"h3_{ch}",
                    "h3_cell": ch,
                    "parent_h3_cell": cell,
                    "resolution": next_res,
                    "tile_depth": depth + 1,
                    "is_internal_grid": True,
                    "lat": round(clat, 6),
                    "lng": round(clng, 6),
                    "radius_km": RES_RADIUS_KM.get(next_res, 0.24),
                }
            )
        return {"action": "split", "child_count": len(subtiles), "children": subtiles}

    if unique_hits <= early_stop_hits and not overlaps_tier1_hub:
        return {"action": "early_stop", "child_count": 0, "children": []}

    return {"action": "complete", "child_count": 0, "children": []}
