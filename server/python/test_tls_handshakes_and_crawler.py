import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from tls_handshake import (
    HANDSHAKE_PROFILES,
    build_synchronized_headers,
    get_curl_session,
    get_primp_client,
)
from contact_crawler import extract_contacts_from_html_rich, crawl_single_website_contacts


class TestTlsHandshakesAndCrawler(unittest.TestCase):
    def test_modern_profiles_and_synchronized_headers(self):
        imps = {p["imp"] for p in HANDSHAKE_PROFILES}
        self.assertIn("chrome136", imps)
        self.assertIn("chrome146", imps)
        self.assertIn("chrome150", imps)
        prof = HANDSHAKE_PROFILES[0]
        h_in = build_synchronized_headers("https://www.google.com/search?tbm=map", prof, country="IN")
        self.assertIn("en-IN", h_in["Accept-Language"])
        self.assertEqual(h_in["Referer"], "https://www.google.com/")
        self.assertEqual(h_in["Sec-Ch-Ua"], prof["sec_ch_ua"])
        h_ae = build_synchronized_headers("https://example.ae", prof, country="AE")
        self.assertIn("en-AE", h_ae["Accept-Language"])

    def test_google_consent_cookies_and_primp_fallback(self):
        sess = get_curl_session("chrome136")
        self.assertIsNotNone(sess)
        cookie_names = set(sess.cookies.keys())
        self.assertIn("CONSENT", cookie_names)
        self.assertIn("SOCS", cookie_names)
        client = get_primp_client("chrome", "windows")
        self.assertIsNotNone(client)

    def test_rich_business_details_and_all_socials_extraction(self):
        html = """
        <html>
          <head>
            <meta name="description" content="Premier multi-speciality dental &amp; implant care in Mumbai.">
            <script type="application/ld+json">
            {
              "@type": "Dentist",
              "name": "Apex Smile Dental Studio",
              "telephone": "+91 98200 54321",
              "email": "care@apexsmile.in",
              "openingHours": "Mo-Sa 09:00-21:00",
              "vatID": "27AABCA1234D1Z5",
              "founder": { "@type": "Person", "name": "Dr. Aarav Mehta", "jobTitle": "Chief Implantologist" },
              "address": { "streetAddress": "14 Pali Hill", "addressLocality": "Bandra West", "postalCode": "400050" },
              "sameAs": [
                "https://www.instagram.com/apexsmilemumbai",
                "https://www.tiktok.com/@apexsmile.clinic",
                "https://www.threads.net/@apexsmilemumbai"
              ]
            }
            </script>
          </head>
          <body>
            <a href="https://l.facebook.com/l.php?u=https%3A%2F%2Ffacebook.com%2Fapexsmileclinic">FB</a>
            <a href="https://www.linkedin.com/company/apex-smile-dental">LinkedIn</a>
            <a href="https://www.youtube.com/@apexsmileofficial">YouTube</a>
            <a href="https://x.com/apexsmilein">X</a>
            <a href="https://wa.me/919820054321">WhatsApp</a>
          </body>
        </html>
        """
        res = extract_contacts_from_html_rich(html, base_url="https://apexsmile.in")
        self.assertIn("care@apexsmile.in", res["emails"])
        self.assertEqual(res["whatsapp"], "https://wa.me/919820054321")
        self.assertEqual(res["openingHours"], "Mo-Sa 09:00-21:00")
        self.assertEqual(res["registrationId"], "27AABCA1234D1Z5")
        self.assertEqual(res["postalCode"], "400050")
        self.assertEqual(res["decisionMaker"]["name"], "Dr. Aarav Mehta")
        for key in ("instagram", "facebook", "linkedin", "youtube", "twitter", "tiktok", "threads"):
            self.assertTrue(res["socials"].get(key), f"Missing social {key}")

    def test_subpage_crawled_when_only_landlines_present(self):
        pages = {
            "https://cityhosp-example.in": (
                "<html><body>"
                "<a href='tel:08632234567'>Reception</a>"
                "<a href='tel:18602001234'>Toll Free</a>"
                "<a href='/contact'>Contact Us</a>"
                "</body></html>"
            ),
            "https://cityhosp-example.in/contact": (
                "<html><body>"
                "<p>Emergency Mobile: +91 98480 99887</p>"
                "<p>Email: desk@cityhosp-example.in</p>"
                "</body></html>"
            ),
        }
        res = crawl_single_website_contacts(
            "https://cityhosp-example.in",
            lambda u, timeout=5: pages.get(u.rstrip("/"), ""),
            lambda u: True,
            lambda u: False,
        )
        self.assertIn("desk@cityhosp-example.in", res["emails"])
        self.assertTrue(res["phones"], "Expected phones collected")
        self.assertIn("98480", res["phones"][0], f"Expected mobile prioritized first, got {res['phones']}")

    def test_protocol_relative_wa_and_hydration_tel_extraction(self):
        html = """
        <html><body>
          <a href="//wa.me/919848077665">Chat WhatsApp</a>
          <script>window.__DATA__ = {"phoneUrl": "tel:+919848011223"};</script>
        </body></html>
        """
        res = extract_contacts_from_html_rich(html, base_url="https://hydra-hospital.in")
        self.assertEqual(res["whatsapp"], "https://wa.me/919848077665")
        joined = ",".join(res["phones"])
        self.assertIn("9848077665", joined)
        self.assertIn("9848011223", joined)


if __name__ == "__main__":
    unittest.main()
