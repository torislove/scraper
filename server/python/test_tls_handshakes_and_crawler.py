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
from contact_crawler import extract_contacts_from_html_rich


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


if __name__ == "__main__":
    unittest.main()
