#!/usr/bin/env python3
"""
scripts/geo/extract-osm-wards.py
High-speed offline Geofabrik OSM .osm.pbf extractor -> compact urban ward/suburb/town
indexes (server/data/atlas/osm_wards_<CC>.json.gz) for IN, US, GB, AU, AE.

Eliminates slow external Overpass timeouts AND avoids running heavy 100+ GB
Postgres Nominatim containers when only clean city wards & neighbourhoods are needed.
Requires `osmium` Python bindings (`pip install osmium`) + extracts from
`node scripts/geo/fetch-extracts.mjs`.
"""

import gzip
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXTRACT_DIR = ROOT / "geo-data" / "extracts"
OUT_DIR = ROOT / "server" / "data" / "atlas"

EXTRACT_FILES = {
    "IN": "india-latest.osm.pbf",
    "US": "us-latest.osm.pbf",
    "GB": "united-kingdom-latest.osm.pbf",
    "AU": "australia-latest.osm.pbf",
    "AE": "gcc-states-latest.osm.pbf",
}

URBAN_PLACES = {
    "suburb", "quarter", "neighbourhood", "borough", "city_district",
    "town", "city", "municipality", "locality"
}
NOISE_RE = re.compile(
    r"\b(station|railway|monorail|airport|hospital|clinic|college|university|"
    r"school|temple|church|mosque|cemetery|bombing|riots?|landslide|consulate|"
    r"embassy|mall|studios?|golf\s*club|exchange)\b",
    re.IGNORECASE,
)


def extract_country(cc: str, pbf_path: Path):
    try:
        import osmium  # type: ignore
    except ImportError:
        print("Install pyosmium (`pip install osmium`) to run PBF ward extraction.", file=sys.stderr)
        sys.exit(2)

    items = []
    seen = set()

    class WardHandler(osmium.SimpleHandler):
        def _keep(self, tags, lat: float, lng: float):
            place = tags.get("place", "")
            if place not in URBAN_PLACES:
                return
            name = (tags.get("name:en") or tags.get("name") or "").strip()
            if not name or len(name) < 3 or len(name) > 48 or NOISE_RE.search(name):
                return
            key = (name.lower(), round(lat, 2), round(lng, 2))
            if key in seen:
                return
            seen.add(key)
            items.append([name, round(lat, 5), round(lng, 5), place])

        def node(self, n):
            if "place" in n.tags and n.location.valid():
                self._keep(n.tags, n.location.lat, n.location.lon)

    WardHandler().apply_file(str(pbf_path), locations=False)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_file = OUT_DIR / f"osm_wards_{cc}.json.gz"
    payload = {"country": cc, "count": len(items), "rows": items}
    with gzip.open(out_file, "wt", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    print(f"[osm-wards] {cc}: extracted {len(items)} clean OSM places -> {out_file}")


def main():
    only = [x.upper() for x in sys.argv[1:] if x.strip()] or list(EXTRACT_FILES.keys())
    for cc in only:
        fname = EXTRACT_FILES.get(cc)
        if not fname:
            continue
        pbf = EXTRACT_DIR / fname
        if not pbf.exists():
            print(f"[osm-wards] {cc}: missing {pbf} (run `node scripts/geo/fetch-extracts.mjs --only={cc}`)")
            continue
        extract_country(cc, pbf)


if __name__ == "__main__":
    main()
