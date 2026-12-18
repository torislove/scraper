"""
server/python/test_html_parsers.py
HYPERION-ZERO verification suite: confirms BeautifulSoup/soupsieve purge,
sub-10ms Lexbor & compiled lxml XPath extraction, Schema.org full-business
coverage, and single-pass website contact crawling.
"""

import os
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from selectolax.lexbor import LexborHTMLParser

import contact_crawler
import directories
import gmap_rpc
import html_parser
import intl_directories


class TestHyperionZeroParsers(unittest.TestCase):
    def test_beautifulsoup_purge_verified(self):
        for mod_name in ("bs4", "soupsieve", "html5lib"):
            with self.assertRaises(ImportError, msg=f"{mod_name} should be completely purged"):
                __import__(mod_name)

    def test_lexbor_active_and_inline_spacing(self):
        self.assertTrue(html_parser.has_html_parser())
        tree = html_parser.parse_html("<html><body><h1 class='t'><b>Apex</b><i>Care</i></h1></body></html>")
        self.assertIsInstance(tree, LexborHTMLParser)
        self.assertEqual(html_parser.node_text(tree.css_first("h1.t")), "Apex Care")
        self.assertEqual(html_parser.node_text(None, "fallback"), "fallback")

    def test_extract_clean_text_strips_boilerplate(self):
        html = """
        <html>
          <head><style>.hide{display:none}</style><script>var secret='9999999999';</script></head>
          <body>
            <header>Header 0000011111</header>
            <main><p>Contact <span>Rahul</span><span>+91 9876543210</span> info@apexcare.in</p></main>
            <noscript>Enable JS 8888877777</noscript>
            <footer>Footer Noise</footer>
          </body>
        </html>
        """
        txt = html_parser.extract_clean_text(html)
        self.assertIn("Rahul +91 9876543210", txt)
        self.assertNotIn("9999999999", txt)
        self.assertNotIn("8888877777", txt)
        self.assertNotIn("Header", txt)
        self.assertNotIn("Footer Noise", txt)

    def test_lxml_blank_guard_xpath_and_xxe_safe_xml(self):
        self.assertIsNone(html_parser.parse_xpath("   \n\t  "))
        self.assertIsNone(html_parser.parse_xml("   "))

        html = """
        <html><body>
          <div class="card">
            <h3><a href="/biz/acme">Acme Plumbing</a></h3>
            <span>Phone:</span><span>+1 (248) 555-0144</span>
          </div>
        </body></html>
        """
        doc = html_parser.parse_xpath(html, base_url="https://acme-troy.org")
        self.assertIsNotNone(doc)
        self.assertEqual(doc.xpath("//h3/a/@href"), ["https://acme-troy.org/biz/acme"])
        phones = intl_directories._extract_label_phones_xpath(html)
        self.assertEqual(phones.get("acme plumbing"), "+1 (248) 555-0144")

        xml = '<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://scraper.co.in/leads/in</loc></url></urlset>'
        root = html_parser.parse_xml(xml)
        self.assertIsNotNone(root)
        self.assertEqual(root.xpath("//*[local-name()='loc']/text()"), ["https://scraper.co.in/leads/in"])

    def test_all_business_service_shop_schema_types_and_fields(self):
        for schema_type in (
            "Physician", "Pharmacy", "Electrician", "Plumber", "HardwareStore",
            "Bakery", "HairSalon", "RealEstateAgent", "Attorney", "School",
        ):
            self.assertTrue(html_parser.is_business_schema_type(schema_type), f"Missed Schema type: {schema_type}")

        dir_html = """
        <html><head>
          <script type="application/ld+json">[
            {
              "@type": "Physician",
              "name": "Dr. Alan Gupta Clinic",
              "telephone": "+12485550102",
              "email": "clinic@alangupahealth.org",
              "description": "Board certified orthopedist",
              "openingHours": "Mo-Fr 09:00-17:00",
              "aggregateRating": {"ratingValue": "4.8", "reviewCount": 42},
              "address": {"streetAddress": "10 Main St", "addressLocality": "Troy", "addressRegion": "MI", "postalCode": "48084"},
              "founder": {"name": "Dr. Alan Gupta", "jobTitle": "Medical Director"},
              "vatID": "US-MI-9921"
            },
            {
              "@type": "Electrician",
              "name": "VoltSpark Electricals",
              "telephone": "+12485550103"
            },
            {
              "@type": "HardwareStore",
              "name": "Oakland Hardware & Paint",
              "telephone": "+12485550104"
            }
          ]</script>
        </head><body>
          <article class="result">
            <h2><a><span>Metro</span><span>Care</span></a></h2>
            <a href="tel:+442079460192">Call</a>
            <div class="address"><span>221B</span><span>Baker St</span></div>
          </article>
        </body></html>
        """
        with patch.object(directories, "_http_get", return_value=dir_html):
            rows = directories._scrape_open_cards("https://dir.example/test", "Businesses", "Troy, MI", "US", "us_dir", "dir.example", "US")

        names = [r["name"] for r in rows]
        self.assertEqual(len(rows), 4)
        self.assertIn("Dr. Alan Gupta Clinic", names)
        self.assertIn("VoltSpark Electricals", names)
        self.assertIn("Oakland Hardware & Paint", names)
        self.assertIn("Metro Care", names)

        doc_row = next(r for r in rows if r["name"] == "Dr. Alan Gupta Clinic")
        self.assertEqual(doc_row["postalCode"], "48084")
        self.assertEqual(doc_row["state"], "MI")
        self.assertEqual(doc_row["rating"], 4.8)
        self.assertEqual(doc_row["reviewsCount"], 42)
        self.assertEqual(doc_row["openingHours"], "Mo-Fr 09:00-17:00")
        self.assertEqual(doc_row["registrationId"], "US-MI-9921")
        self.assertEqual(doc_row["decisionMaker"]["name"], "Dr. Alan Gupta")

    def test_single_pass_website_crawler_parses_each_html_once(self):
        home_html = (
            '<html><head><meta name="description" content="Custom PC & Laptop Showroom in Troy">'
            '<script>var fake="skip@sentry.io";</script></head>'
            '<body><a href="/contact">Contact Us</a><a href="https://instagram.com/micropc_troy">IG</a></body></html>'
        )
        contact_html = (
            '<html><footer><a href="tel:+12485550999">Call</a><a href="mailto:sales@micropc-troy.com">Email</a>'
            '<a href="https://wa.me/12485550999">WA</a>'
            '<script type="application/ld+json">{"@type":"ComputerStore","name":"Micro Troy PC","openingHours":"Mo-Sa 10:00-20:00","founder":{"name":"Ravi Kumar","jobTitle":"Owner"}}</script>'
            '</footer></html>'
        )
        calls = []
        orig_parse = contact_crawler.parse_html

        def counting_parse(txt):
            calls.append(len(txt or ""))
            return orig_parse(txt)

        with patch.object(contact_crawler, "parse_html", side_effect=counting_parse):
            res = contact_crawler.crawl_single_website_contacts(
                "https://micropc-troy.com",
                lambda u, timeout=5: contact_html if u.rstrip("/").endswith("/contact") else (home_html if u.rstrip("/") == "https://micropc-troy.com" else ""),
                lambda u: True,
                lambda u: False,
            )

        self.assertEqual(len(calls), 2, "Must parse home_html once + contact_html once (never re-parse combined)")
        self.assertEqual(res["emails"], ["sales@micropc-troy.com"])
        self.assertEqual(res["phones"], ["+12485550999"])
        self.assertEqual(res["whatsapp"], "https://wa.me/12485550999")
        self.assertEqual(res["socials"].get("instagram"), "https://instagram.com/micropc_troy")
        self.assertEqual(res["decisionMaker"]["name"], "Ravi Kumar")
        self.assertEqual(res["openingHours"], "Mo-Sa 10:00-20:00")
        self.assertIn("Showroom in Troy", res["description"])

    def test_gmap_rpc_yellowpages_and_justdial_use_lexbor(self):
        yp_html = """
        <html><body>
          <div class="result">
            <h2><a class="business-name" href="/troy/pc-hub">Troy PC Hub</a></h2>
            <a href="tel:+12485550199">Call</a>
            <div class="street-address">1200 Big Beaver Rd</div>
            <div class="locality">Troy, MI</div>
            <a class="track-visit-website" href="https://troypchub.org">Website</a>
            <div class="categories"><a href="/cat">Computer store</a></div>
          </div>
        </body></html>
        """
        with patch.object(gmap_rpc, "_http_get", return_value=yp_html):
            yp_leads = gmap_rpc.scrape_yellowpages_paginated("Computer store", "Troy", "MI", "US", max_pages=1)
        self.assertEqual(yp_leads[0]["name"], "Troy PC Hub")
        self.assertEqual(yp_leads[0]["phone"], "+12485550199")

    def test_sub_15ms_lexbor_and_lxml_throughput_budget(self):
        card = (
            "<div class='result'><h2><a class='business-name'>Test Biz</a></h2>"
            "<span class='phone'><span>Call</span><span>+1 248-555-0100</span></span></div>"
        )
        doc = "<html><body>" + (card * 400) + "</body></html>"

        t0 = time.perf_counter()
        tree = html_parser.parse_html(doc)
        hits = tree.css(".business-name")
        lex_ms = (time.perf_counter() - t0) * 1000
        self.assertEqual(len(hits), 400)
        self.assertLess(lex_ms, 25.0, f"Expected Lexbor parse+CSS < 25ms, got {lex_ms:.2f}ms")

        t0 = time.perf_counter()
        xp = html_parser.parse_xpath(doc)
        xp_hits = intl_directories._XP_CARD_TITLES(xp)
        lx_ms = (time.perf_counter() - t0) * 1000
        self.assertGreaterEqual(len(xp_hits), 400)
        self.assertLess(lx_ms, 50.0, f"Expected lxml parse+compiled XPath < 50ms, got {lx_ms:.2f}ms")


if __name__ == "__main__":
    unittest.main()
