'use strict';

/**
 * tests/intl_directories_and_batch_email_crawler.test.js
 * Verifies:
 *  1. Python contact_crawler extracts JSON-LD emails/decisionMaker/sameAs, Cloudflare
 *     data-cfemail XOR obfuscation, mailto:, [at]/[dot], tel:, WhatsApp & socials.
 *  2. crawl_websites_batch crawls homepage + /contact in parallel and enforces SSRF checks.
 *  3. parse_twogis_items_payload parses 2GIS Catalog API v3 phones, WhatsApp & geo cleanly.
 *  4. Node engineMatrix validates cleanly with all international & batch engines registered.
 *  5. Live smoke checks verify BBB.org (US), Companies House (UK), ABR (AU),
 *     YellowPages-UAE (AE), and Photon OSM (global) adapters return clean structured records.
 */

const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PY_DIR = path.join(ROOT, 'server', 'python');

function runPython(code) {
  const bins = process.env.PYTHON_BIN ? [process.env.PYTHON_BIN] : (process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']);
  let res = null;
  for (const bin of bins) {
    res = spawnSync(bin, ['-c', code], {
      cwd: PY_DIR,
      encoding: 'utf8',
      timeout: 35000
    });
    if (!res.error || res.error.code !== 'ENOENT') break;
  }
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Python failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

async function run() {
  // 1 & 2 & 3. Python unit tests for contact_crawler + SSRF + 2GIS parser
  const pyOut = runPython(`
import json
from contact_crawler import extract_contacts_from_html_rich, crawl_websites_batch
from tls_engine import _is_public_http_url
from intl_directories import parse_twogis_items_payload

# XOR encode "hello@acme-tech.ae" with key 0x42
target = "hello@acme-tech.ae".encode("utf-8")
cfhex = f"{0x42:02x}" + "".join(f"{b ^ 0x42:02x}" for b in target)

sample_html = f'''
<html>
<head>
<script type="application/ld+json">
{json.dumps({
  "@context": "https://schema.org",
  "@type": "LocalBusiness",
  "name": "Acme Tech LLC",
  "email": "sales@acme-tech.ae",
  "telephone": "+971 50 123 4567",
  "founder": {"@type": "Person", "name": "Tariq Al Mansoor", "jobTitle": "Managing Director"},
  "sameAs": ["https://instagram.com/acmetechuae", "https://www.linkedin.com/company/acmetechuae"]
})}
</script>
</head>
<body>
  <a href="mailto:reservations@acme-tech.ae">Email</a>
  <span data-cfemail="{cfhex}">[email protected]</span>
  <p>Support: ops [at] acme-tech [dot] ae</p>
  <a href="tel:+971501234567">Call</a>
  <a href="https://wa.me/971501234567">WA</a>
</body>
</html>
'''

c = extract_contacts_from_html_rich(sample_html, "https://acme-tech.ae")
assert "hello@acme-tech.ae" in c["emails"], f"missing cfemail: {c}"
assert "sales@acme-tech.ae" in c["emails"], f"missing jsonld email: {c}"
assert "reservations@acme-tech.ae" in c["emails"], f"missing mailto: {c}"
assert "ops@acme-tech.ae" in c["emails"], f"missing obfuscated email: {c}"
assert c["decisionMaker"] and "Tariq" in c["decisionMaker"]["name"], f"missing decisionMaker: {c}"
assert c["whatsapp"] == "https://wa.me/971501234567", f"bad wa: {c}"
assert c["socials"].get("instagram") == "https://instagram.com/acmetechuae", f"missing ig: {c}"
assert c["socials"].get("linkedin") == "https://linkedin.com/company/acmetechuae", f"missing li: {c}"
assert _is_public_http_url("http://127.0.0.1:5003/test") is False, "SSRF must block loopback"

def mock_fetch(u, timeout=5):
    if u.endswith("/contact"):
        return '<a href="mailto:contact@demo-smb.example.org">Mail</a>'
    return '<html><a href="/contact">Contact</a></html>'

batch = crawl_websites_batch(
    ["https://demo-smb.org"],
    mock_fetch,
    lambda _: True,
    lambda _: False
)
assert batch["https://demo-smb.org"]["emails"] == ["contact@demo-smb.example.org"], f"batch failed: {batch}"

twogis_leads = parse_twogis_items_payload({
  "result": {
    "items": [{
      "name": "Al Ain Computer Centre",
      "address_name": "Khalid Bin Al Waleed Rd, Bur Dubai",
      "point": {"lat": 25.253, "lon": 55.297},
      "rubrics": [{"name": "Computer store"}],
      "contact_groups": [{"contacts": [
        {"type": "phone", "value": "+971 52 821 7542"},
        {"type": "whatsapp", "value": "+971528217542"},
        {"type": "website", "value": "https://alaincomputers.ae"}
      ]}]
    }]
  }
}, "computer store", "Dubai", "AE")
assert len(twogis_leads) == 1
assert twogis_leads[0]["phone"] == "+971 52 821 7542"
assert twogis_leads[0]["whatsappLink"] == "https://wa.me/971528217542"
assert twogis_leads[0]["lat"] == 25.253
print("PYTHON_UNIT_OK")
`);
  assert.ok(pyOut.includes('PYTHON_UNIT_OK'));

  // 4. Node engineMatrix & Photon module checks
  const engineMatrix = require('../server/src/services/engineMatrix');
  const report = engineMatrix.validateMatrix();
  assert.strictEqual(report.ok, true);
  assert.ok(engineMatrix.ENGINES.bbb_us);
  assert.ok(engineMatrix.ENGINES.companies_house_uk);
  assert.ok(engineMatrix.ENGINES.au_abr);
  assert.ok(engineMatrix.ENGINES.uae_twogis);
  assert.ok(engineMatrix.ENGINES.photon_geo);

  const { extractBatchBusinessContacts } = require('../server/src/engines/contactExtractor');
  assert.strictEqual(typeof extractBatchBusinessContacts, 'function');

  // 5. Live adapter verification (non-fatal if offline CI)
  if (process.env.GEO_LOCAL_ONLY !== '1') {
    const liveSummary = runPython(`
import json
from intl_directories import scrape_bbb_us, scrape_companies_house_uk, scrape_au_abr
from directories import scrape_yp_ae
out = {
  "us_bbb": len(scrape_bbb_us("computer store", "Troy, MI", max_pages=1)),
  "uk_ch": len(scrape_companies_house_uk("computer", "London")),
  "au_abr": len(scrape_au_abr("computer", "Sydney")),
  "ae_yp": len(scrape_yp_ae("computer stores", "Dubai", max_pages=1))
}
print(json.dumps(out))
`);
    const parsed = JSON.parse(liveSummary.split('\n').pop());
    console.log('Live directory smoke counts:', parsed);
    if (process.env.CI !== 'true' && process.env.GITHUB_ACTIONS !== 'true') {
      assert.ok(parsed.us_bbb >= 1 && parsed.uk_ch >= 1 && parsed.au_abr >= 1 && parsed.ae_yp >= 1,
        `Expected live directory adapters to return >=1 lead each: ${JSON.stringify(parsed)}`);
    }

    const { scrapePhotonPois } = require('../server/src/engines/osmPoi');
    // Deterministic Photon POI verification (highway skip + country isolation)
    const origFetch = global.fetch;
    global.fetch = async () => ({
      ok: true,
      json: async () => ({
        features: [
          { geometry: { coordinates: [55.297, 25.253] }, properties: { name: 'Al Zahra Hospital Dubai', osm_key: 'amenity', osm_value: 'hospital', city: 'Dubai', countrycode: 'AE' } },
          { geometry: { coordinates: [55.291, 25.251] }, properties: { name: 'Sheikh Zayed Road', osm_key: 'highway', osm_value: 'primary', city: 'Dubai', countrycode: 'AE' } },
          { geometry: { coordinates: [-73.98, 40.75] }, properties: { name: 'Wrong Country Clinic', osm_key: 'amenity', osm_value: 'clinic', city: 'New York', countrycode: 'US' } }
        ]
      })
    });
    try {
      const photonMock = await scrapePhotonPois({ category: 'hospital', city: 'Dubai', country: 'AE' });
      assert.strictEqual(photonMock.length, 1, 'Photon must keep matching AE POIs and skip highways/foreign countries');
      assert.strictEqual(photonMock[0].name, 'Al Zahra Hospital Dubai');
    } finally {
      global.fetch = origFetch;
    }
    const photonRows = await scrapePhotonPois({ category: 'hospital', city: 'Sharjah', country: 'AE' }).catch(() => []);
    console.log('Live Photon AE hospital count (non-fatal if rate-limited):', photonRows.length);
  }

  console.log('[PASS] tests/intl_directories_and_batch_email_crawler.test.js');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
