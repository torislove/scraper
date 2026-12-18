import os
import sys
import time
import random
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from country_policy import (  # noqa: E402
    clean_zone_locality_name,
    get_country_policy,
    is_excluded_rural_place,
    load_curated_city_hub,
    normalize_phone_e164,
    normalize_postal,
)
from geo_h3_engine import (  # noqa: E402
    build_adaptive_city_tile_plan,
    evaluate_adaptive_tile_action,
)
from locality_mapper import CitySpatialIndex  # noqa: E402
from geo_dedup import deduplicate_leads, normalize_business_name  # noqa: E402


class TestGeoPolicyH3AndSTRtree(unittest.TestCase):
    def test_policies_loaded_and_uk_alias(self):
        for iso in ("IN", "US", "GB", "AU", "AE", "DEFAULT"):
            p = get_country_policy(iso)
            self.assertIn("hierarchy_labels", p)
            self.assertIn("urban_boundary_rules", p)
            self.assertIn("postal_rules", p)
        self.assertEqual(get_country_policy("UK")["iso"], "GB")

    def test_pune_rural_exclusions_and_suffix_cleanup(self):
        self.assertTrue(is_excluded_rural_place("Velhe", "IN", "Pune", include_outskirts=False))
        self.assertTrue(is_excluded_rural_place("Sasvad", "IN", "Pune", include_outskirts=False))
        self.assertTrue(is_excluded_rural_place("Pimparkhed", "IN", "Pune", include_outskirts=False))
        self.assertFalse(is_excluded_rural_place("Velhe", "IN", "Pune", include_outskirts=True))
        self.assertFalse(is_excluded_rural_place("Hinjawadi", "IN", "Pune", include_outskirts=False))

        self.assertEqual(clean_zone_locality_name("Pune HO", "IN", "Pune"), "Camp / MG Road")
        self.assertEqual(clean_zone_locality_name("Shivajinagar TS", "IN", "Pune"), "Shivajinagar")
        self.assertEqual(clean_zone_locality_name("Mundhva AV", "IN", "Pune"), "Mundhwa")
        self.assertEqual(clean_zone_locality_name("Vagholi", "IN", "Pune"), "Wagholi")
        self.assertEqual(clean_zone_locality_name("South-West Sector 3", "IN", "Pune"), "")

    def test_postal_normalization_and_ae_placeholder_guard(self):
        self.assertEqual(normalize_postal("SW1A1AA", "GB"), "SW1A 1AA")
        self.assertEqual(normalize_postal("411057", "IN"), "411057")
        self.assertEqual(normalize_postal("00000", "AE"), "")
        self.assertEqual(normalize_postal("99999", "AE"), "")
        self.assertEqual(normalize_postal("P.O. Box 12345", "AE"), "")

    def test_lazy_phonenumbers_without_bloat_modules(self):
        e164_in = normalize_phone_e164("9876543210", "IN")
        e164_us = normalize_phone_e164("(214) 555-0199", "US")
        e164_ae = normalize_phone_e164("050 123 4567", "AE")
        self.assertEqual(e164_in, "+919876543210")
        self.assertEqual(e164_us, "+12145550199")
        self.assertEqual(e164_ae, "+971501234567")
        # Memory guard: never eagerly load ~20 MiB geocoder/carrier submodules
        self.assertNotIn("phonenumbers.geocoder", sys.modules)
        self.assertNotIn("phonenumbers.carrier", sys.modules)

    def test_adaptive_h3_v4_plan_split_and_early_stop(self):
        plan = build_adaptive_city_tile_plan("Pune", "IN")
        hub_names = {h["display_name"] for h in plan["tier1_hubs"]}
        self.assertIn("Hinjawadi", hub_names)
        self.assertIn("Baner", hub_names)
        self.assertIn("Kharadi", hub_names)
        self.assertTrue(len(plan["h3_tiles"]) > 10)

        sample_tile = plan["h3_tiles"][0]
        split_res = evaluate_adaptive_tile_action(sample_tile, unique_hits=18, cap_threshold=20, max_res=9)
        self.assertEqual(split_res["action"], "split")
        self.assertEqual(split_res["child_count"], 7)

        stop_res = evaluate_adaptive_tile_action(sample_tile, unique_hits=2, cap_threshold=20, overlaps_tier1_hub=False)
        self.assertEqual(stop_res["action"], "early_stop")

        keep_res = evaluate_adaptive_tile_action(sample_tile, unique_hits=2, cap_threshold=20, overlaps_tier1_hub=True)
        self.assertEqual(keep_res["action"], "complete")

    def test_strtree_accuracy_and_10k_benchmark(self):
        pune_idx = CitySpatialIndex("IN", "Pune")
        hinj = pune_idx.map_point(18.5913, 73.7389)
        self.assertEqual(hinj["zone"], "Hinjawadi")
        self.assertEqual(hinj["corridor"], "West IT Belt")

        baner = pune_idx.map_point(18.5590, 73.7868)
        self.assertEqual(baner["zone"], "Baner")

        dubai_idx = CitySpatialIndex("AE", "Dubai")
        marina = dubai_idx.map_point(25.0805, 55.1403)
        self.assertEqual(marina["zone"], "Dubai Marina")

        # 10,000 points vectorized C-backed STRtree latency benchmark
        rng = random.Random(42)
        pts = [
            (round(73.70 + rng.random() * 0.28, 6), round(18.43 + rng.random() * 0.20, 6))
            for _ in range(10000)
        ]
        # Warm-up
        pune_idx.map_batch(pts[:50])
        t0 = time.perf_counter()
        out = pune_idx.map_batch(pts)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.assertEqual(len(out), 10000)
        self.assertLess(elapsed_ms, 250.0, f"10k STRtree batch took {elapsed_ms:.1f}ms")

    def test_3tier_dedup_and_shared_hq_phone_guard(self):
        self.assertEqual(normalize_business_name("Apex Solutions Pvt. Ltd."), "apex solutions")
        self.assertEqual(normalize_business_name("Star Tech LLC"), "star tech")

        leads = [
            # Tier 1: same placeId merges phone + email
            {"name": "Alpha Computers", "placeId": "ChIJ123", "phone": "+91 9822011223", "zone": "South-West Sector 1", "lat": 18.52, "lng": 73.85},
            {"name": "Alpha Computers Pune", "placeId": "ChIJ123", "email": "sales@alpha.in", "website": "https://alpha.in", "zone": "Shivajinagar", "lat": 18.52, "lng": 73.85},
            # Tier 3: legal suffix diff + same ~66m H3 res-10 cell -> merges
            {"name": "Orion Infotech Pvt Ltd", "lat": 18.5913, "lng": 73.7389, "phone": "+91 9811112222"},
            {"name": "Orion Infotech LLC", "lat": 18.59131, "lng": 73.73891, "email": "hi@orion.io"},
            # Shared toll-free helpline across 3 distinct branches MUST NOT collapse into 1 lead
            {"name": "Branch One Store", "phone": "1800-200-1234", "lat": 18.50, "lng": 73.81},
            {"name": "Branch Two Clinic", "phone": "1800-200-1234", "lat": 18.53, "lng": 73.85},
            {"name": "Branch Three Mart", "phone": "1800-200-1234", "lat": 18.56, "lng": 73.91},
        ]
        deduped = deduplicate_leads(leads, "IN")
        self.assertEqual(len(deduped), 5)
        alpha = next(x for x in deduped if "Alpha" in x["name"])
        self.assertEqual(alpha["email"], "sales@alpha.in")
        self.assertEqual(alpha["zone"], "Shivajinagar")
        self.assertGreaterEqual(alpha["quality_score"], 50)


if __name__ == "__main__":
    unittest.main()
