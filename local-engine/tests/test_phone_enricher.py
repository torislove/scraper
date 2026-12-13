"""
local-engine/tests/test_phone_enricher.py
Unit tests for phone_utils.py and number_enricher.py. No network is used.

  python -m unittest local-engine/tests/test_phone_enricher.py -v
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.dirname(HERE)
sys.path.insert(0, ENGINE)

import number_enricher as ne  # noqa: E402
import phone_utils as pu  # noqa: E402


class NormalizeTests(unittest.TestCase):
    def test_three_formats_share_one_key(self):
        keys = {
            pu.normalize_to_key("+91 98765-43210"),
            pu.normalize_to_key("09876543210"),
            pu.normalize_to_key("wa.me/919876543210"),
        }
        self.assertEqual(keys, {"9876543210"})

    def test_e164_and_whatsapp(self):
        info = pu.normalize("+91 98765-43210")
        self.assertEqual(info.kind, "mobile")
        self.assertEqual(info.e164, "+919876543210")
        self.assertEqual(info.whatsapp, "https://wa.me/919876543210")

    def test_tel_prefix(self):
        self.assertEqual(pu.normalize("tel:09876543210").national, "9876543210")

    def test_toll_free_flagged(self):
        info = pu.normalize("1800-123-4567")
        self.assertEqual(info.kind, "tollfree")
        self.assertTrue(info.virtual)
        self.assertFalse(info.is_mobile)

    def test_std_landline_flagged(self):
        for raw in ("040-23456789", "011 4084 9529", "0562 251 2650"):
            info = pu.normalize(raw)
            self.assertEqual(info.kind, "landline", raw)
            self.assertFalse(info.is_mobile, raw)
            self.assertTrue(info.virtual, raw)

    def test_masked_never_becomes_mobile(self):
        info = pu.normalize("+919*****9")
        self.assertEqual(info.kind, "masked")
        self.assertFalse(info.is_mobile)
        self.assertEqual(info.whatsapp, "")

    def test_extension_marks_virtual(self):
        info = pu.normalize("011 4116 8735 ext 793")
        self.assertEqual(info.extension, "793")
        self.assertTrue(info.virtual)

    def test_blacklisted_number_dropped(self):
        self.assertFalse(pu.normalize("8888888888").is_mobile)

    def test_extract_text(self):
        html = (
            '<a href="tel:+919812345678">call</a> '
            'wa.me/919876543210 mailto:desk@clinic.in '
            "Clinic line 040-23456789, toll 1800 123 4567"
        )
        found = pu.extract_from_text(html, with_emails=True)
        mobiles = {p.national for p in found["phones"] if p.is_mobile}
        self.assertEqual(mobiles, {"9812345678", "9876543210"})
        self.assertIn("9876543210", found["whatsapp"])
        self.assertIn("desk@clinic.in", found["emails"])


class ScoreTests(unittest.TestCase):
    def test_multi_source_is_verified(self):
        result = ne.score({"gbp": {"9876543210"}, "instagram": {"9876543210"}})
        self.assertEqual(result.verified_mobile, "9876543210")
        self.assertEqual(result.status, ne.STATUS_MULTI)
        self.assertEqual(result.matched_sources, "gbp,instagram")
        self.assertEqual(result.whatsapp, "https://wa.me/919876543210")

    def test_website_only_is_likely(self):
        result = ne.score({"website": {"9876543210"}})
        self.assertEqual(result.status, ne.STATUS_SINGLE)

    def test_gbp_only_is_likely(self):
        result = ne.score({"gbp": {"9876543210"}})
        self.assertEqual(result.status, ne.STATUS_SINGLE)

    def test_search_only_is_unconfirmed(self):
        result = ne.score({"search": {"9876543210"}})
        self.assertEqual(result.status, ne.STATUS_SEARCH)
        self.assertEqual(result.verified_mobile, "9876543210")

    def test_three_sources_beat_two(self):
        result = ne.score({
            "gbp": {"9876543210"},
            "website": {"9876543210"},
            "search": {"9812345678"},
        })
        self.assertEqual(result.verified_mobile, "9876543210")
        self.assertEqual(result.status, ne.STATUS_MULTI)

    def test_virtual_number_never_wins(self):
        result = ne.score(
            {"gbp": {"1140849529"}, "website": {"1140849529"}},
            virtual={"1140849529"},
        )
        self.assertEqual(result.verified_mobile, "")
        self.assertEqual(result.status, ne.STATUS_VIRTUAL)

    def test_landline_only_is_virtual(self):
        result = ne.score({"website": {"4023456789"}})
        self.assertEqual(result.verified_mobile, "")
        self.assertEqual(result.status, ne.STATUS_VIRTUAL)

    def test_missing(self):
        self.assertEqual(ne.score({}).status, ne.STATUS_MISSING)


class LeadTests(unittest.TestCase):
    def test_practo_virtual_flagged(self):
        row = {
            "name": "Asopa Hospital",
            "city": "agra",
            "phone": "011 4084 9564",
            "phonesDetail": [
                {"number": "+911140849564", "type": "virtual"},
                {"number": "+919359901992", "type": "emergency"},
            ],
        }
        lead = ne.lead_from_row(row)
        self.assertIn("1140849564", lead.virtual_digits)
        self.assertIn("9359901992", lead.published)

    def test_name_match_needs_city(self):
        self.assertTrue(ne.name_matches("Asopa Hospital, Sikandra, agra", "Asopa Hospital", "agra"))
        self.assertFalse(ne.name_matches("Asopa Hospital, Sikandra, agra", "Asopa Hospital", "delhi"))

    def test_search_snippet_parser(self):
        html = (
            '<a class="result-link" href="https://x.in">Dr Rao Clinic Agra</a>'
            '<td class="result-snippet">Call 98765 43210</td>'
        )
        snippets = ne.parse_search_snippets(html)
        self.assertIn("Dr Rao Clinic Agra", snippets)
        self.assertTrue(any("98765" in s for s in snippets))


class OutputTests(unittest.TestCase):
    def test_result_row_columns(self):
        result = ne.score({"gbp": {"9876543210"}, "instagram": {"9876543210"}})
        row = result.as_row()
        self.assertEqual(row[ne.COL_VERIFIED], "9876543210")
        self.assertEqual(row[ne.COL_SOURCES], "gbp,instagram")
        self.assertEqual(row[ne.COL_STATUS], ne.STATUS_MULTI)
        self.assertEqual(row[ne.COL_WHATSAPP], "https://wa.me/919876543210")


if __name__ == "__main__":
    unittest.main()
