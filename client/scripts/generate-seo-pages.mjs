import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRIES } from '../../shared/data/countries.js';
import { SEO_PAGES, COMPARE_PAGES, PILLAR_PAGES, USE_CASE_PAGES, buildLocationFaqs } from '../../shared/data/seoPages.js';
import { API_ENDPOINTS } from '../../shared/pages/apiDocsData.js';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = path.join(clientRoot, 'dist');
const baseHtml = await readFile(path.join(distRoot, 'index.html'), 'utf8');
const siteOrigin = 'https://scraper.co.in';
const buildDate = new Date().toISOString().slice(0, 10);

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

function replaceMeta(html, pattern, value) {
  if (!pattern.test(html)) throw new Error(`Missing expected metadata tag: ${pattern}`);
  return html.replace(pattern, (_match, prefix, suffix) => `${prefix}${escapeHtml(value)}${suffix}`);
}

function buildJsonLdScript({ title, description, canonical, breadcrumbs = [], faqs = [], extra = null }) {
  const graph = [
    { '@type': 'WebPage', name: title, description, url: canonical }
  ];
  if (breadcrumbs.length) {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map((b, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: b.name,
        item: `${siteOrigin}${b.path}`
      }))
    });
  }
  if (faqs.length) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a }
      }))
    });
  }
  if (extra) graph.push(extra);
  const payload = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  return `<script id="seo-page-jsonld" type="application/ld+json">${payload}</script>`;
}

async function writeStaticPage(urlPath, {
  title, description, keywords = '', content, priority = '0.8', changefreq = 'weekly',
  breadcrumbs = [], faqs = [], extraSchema = null
}) {
  const canonical = `${siteOrigin}${urlPath}`;
  let html = baseHtml.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceMeta(html, /(<meta\s+name="description"\s+content=")[^"]*("\s*\/?>)/i, description);
  if (keywords && /name="keywords"/i.test(html)) {
    html = replaceMeta(html, /(<meta\s+name="keywords"\s+content=")[^"]*("\s*\/?>)/i, keywords);
  }
  html = replaceMeta(html, /(<meta\s+name="robots"\s+content=")[^"]*("\s*\/?>)/i, 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1');
  html = replaceMeta(html, /(<link\s+rel="canonical"\s+href=")[^"]*("\s*\/?>)/i, canonical);
  html = replaceMeta(html, /(<meta\s+property="og:url"\s+content=")[^"]*("\s*\/?>)/i, canonical);
  html = replaceMeta(html, /(<meta\s+property="og:title"\s+content=")[^"]*("\s*\/?>)/i, title);
  html = replaceMeta(html, /(<meta\s+property="og:description"\s+content=")[^"]*("\s*\/?>)/i, description);
  html = replaceMeta(html, /(<meta\s+name="twitter:url"\s+content=")[^"]*("\s*\/?>)/i, canonical);
  html = replaceMeta(html, /(<meta\s+name="twitter:title"\s+content=")[^"]*("\s*\/?>)/i, title);
  html = replaceMeta(html, /(<meta\s+name="twitter:description"\s+content=")[^"]*("\s*\/?>)/i, description);

  if (urlPath !== '/') {
    const ld = buildJsonLdScript({ title, description, canonical, breadcrumbs, faqs, extra: extraSchema });
    html = html.replace('</head>', `  ${ld}\n  </head>`);
    html = html.replace('<div id="root"></div>', `<div id="root">${content}</div>`);
    if (!html.includes('<h1>')) throw new Error(`Static page has no heading: ${urlPath}`);
  }
  const outputFile = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath.slice(1), ...(urlPath === '/' ? [] : ['index.html']));
  await mkdir(path.dirname(outputFile), { recursive: true });
  await writeFile(outputFile, html, 'utf8');
  return { url: urlPath, priority, changefreq };
}

const pageCss = `<style>.seo-static-page{max-width:980px;margin:0 auto;padding:32px 20px 64px;color:#172033;font:16px/1.65 system-ui,sans-serif}.seo-static-page nav{font-size:13px;margin-bottom:24px;color:#526078}.seo-static-page h1{font-size:clamp(28px,5vw,44px);line-height:1.12;letter-spacing:-.035em;margin:0 0 16px}.seo-static-page h2{font-size:21px;margin:28px 0 10px}.seo-static-page h3{font-size:16px;margin:14px 0 4px}.seo-static-page a{color:#0369a1;font-weight:650}.seo-static-page li{margin:6px 0}.seo-table{width:100%;border-collapse:collapse;margin:14px 0;font-size:14px}.seo-table th,.seo-table td{border:1px solid #e2e8f0;padding:10px 12px;text-align:left}.seo-table th{background:#f8fafc}.seo-cta-bar{display:flex;flex-wrap:wrap;gap:10px;margin:18px 0}.seo-cta-btn{display:inline-block;padding:10px 18px;border-radius:10px;background:#059669;color:#ffffff !important;text-decoration:none;font-weight:750}.seo-cta-sec{display:inline-block;padding:10px 18px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1;color:#0f172a !important;text-decoration:none;font-weight:750}.seo-faq{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin:10px 0}</style>`;

const dualCtaBar = (countryCode = 'IN') => `
  <div class="seo-cta-bar">
    <a class="seo-cta-btn" href="/signup">Start 1 Free Scrape →</a>
    <a class="seo-cta-sec" href="/contact?country=${encodeURIComponent(countryCode)}">Contact Sales / Custom City Scrape</a>
  </div>`;

const renderFaqsHtml = (faqs = []) => !faqs.length ? '' : `
  <h2>Frequently Asked Questions</h2>
  ${faqs.map((f) => `<div class="seo-faq"><h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p></div>`).join('')}`;

const footerLinksHtml = `
  <hr style="margin:32px 0;border:0;border-top:1px solid #e2e8f0" />
  <p><strong>Explore All 5 Markets:</strong> <a href="/leads/in">India</a> · <a href="/leads/us">United States</a> · <a href="/leads/gb">United Kingdom</a> · <a href="/leads/au">Australia</a> · <a href="/leads/ae">UAE / Dubai</a></p>
  <p><strong>Flagship Scrapers:</strong> <a href="/google-maps-scraper">Google Maps Scraper</a> · <a href="/whatsapp-business-finder">WhatsApp Business Finder</a> · <a href="/web-scraper">Web Scraper</a> · <a href="/lead-scraper">Lead Scraper</a> · <a href="/justdial-scraper">India / Justdial Scraper</a> · <a href="/b2b-lead-api">Developer API v1</a></p>
  <p><strong>Use Cases:</strong> ${USE_CASE_PAGES.map((u) => `<a href="${escapeHtml(u.path)}">${escapeHtml(u.audience)}</a>`).join(' · ')}</p>
  <p><strong>Compare:</strong> ${COMPARE_PAGES.map((c) => `<a href="${escapeHtml(c.path)}">vs ${escapeHtml(c.competitor)}</a>`).join(' · ')}</p>`;

const coreEntries = [];
const locationEntries = [];

coreEntries.push(await writeStaticPage('/', {
  title: 'Scraper — #1 B2B Lead & Google Maps Scraper | Scrape Any City (IN, US, UK, AU, UAE)',
  description: 'Scrape verified B2B leads, mobile numbers, WhatsApp links, emails & socials across every ward, ZIP & postcode in India, US, UK, Australia & UAE. Proprietary Zero-Chromium ~80 MB RAM engine, 0 duplicates, flat pay-per-scrape — built to outperform Outscraper, Apify & Apollo.',
  content: '',
  priority: '1.0',
  changefreq: 'daily'
}));

const corePlatformPages = [
  {
    urlPath: '/why-us',
    priority: '0.95',
    title: 'Why Scraper (Made in India) vs Outscraper, Apify, Apollo, Octoparse & Bright Data',
    description: 'Compare Scraper vs Outscraper, Apify, Apollo.io, PhantomBuster, Instant Data Scraper, Octoparse, Bright Data & Justdial extractors: ~80 MB User-RAM engine, 0 duplicates, full ward/ZIP/postcode zone sweeps, and 1 Free Test Scrape.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Why Scraper', path: '/why-us' }],
    faqs: [
      { q: 'Why does Scraper beat Outscraper, Apify, and Apollo.io?', a: 'Scraper combines flat pay-per-scrape pricing (never per lead), an ~80 MB Zero-Chromium User-RAM engine, full spatial ward/ZIP/postcode sweeps, 0-duplicate phone/name dedupe, and free checkpoint resumes.' },
      { q: 'Can new visitors test 1 Free Scrape?', a: 'Yes — every new account receives 1 Free Client Scrape and 1 Free Master Sample (1 per device) with full CSV/vCard export.' }
    ],
    content: `<main id="seo-page" class="seo-static-page">
      <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Why Scraper</nav>
      <h1>Why Scraper Outperforms Every B2B &amp; Google Maps Scraper</h1>
      <p>Built in India for sales agencies, B2B teams, and developers across India (Wards, Towns, Mandals &amp; Districts), United States (ZIP Codes), United Kingdom (Postcodes), Australia (Suburbs &amp; LGAs), and UAE (Dubai, Abu Dhabi &amp; Sharjah Zones).</p>
      ${dualCtaBar('IN')}
      <h2>Engineering Scale &amp; 40x Lower Memory Footprint</h2>
      <ul>
        <li><strong>~80 MB Zero-Chromium User-RAM Engine vs 1.8–3.4 GB Headless Chrome:</strong> Orchestrates massive multi-lane zone sweeps inside standard browsers and phones without memory crashes.</li>
        <li><strong>100% Free Checkpointed Zone Resumes:</strong> Interrupted sweeps resume from exact uncompleted zones at 0 extra scrape credits.</li>
        <li><strong>Verified Contacts &amp; Zero Leakage:</strong> Auto-separates carrier mobile numbers, generates wa.me WhatsApp links, filters out off-state pincodes, and removes HTML entity artifacts cleanly.</li>
      </ul>
      <h2>Head-to-Head Competitor Matrix</h2>
      <table class="seo-table">
        <thead><tr><th>Platform</th><th>Billing Model</th><th>Engine Footprint</th><th>Zone Coverage</th><th>Resumable Sweeps</th></tr></thead>
        <tbody>
          <tr><td><strong>Scraper (scraper.co.in)</strong></td><td>1 Free Test + From ₹299 / $9</td><td>~80 MB Zero-Chromium</td><td>Full Wards, Towns, Mandals, ZIP &amp; Postcodes</td><td>100% Free Checkpointed Resume</td></tr>
          <tr><td>Outscraper</td><td>Metered Per-Lead + Enrich Add-ons</td><td>3.4 GB Chrome Farm Queue</td><td>Surface Maps Queries</td><td>Paid Re-runs</td></tr>
          <tr><td>Apify</td><td>Actor Compute + Proxy Credits</td><td>2.6 GB+ Playwright Containers</td><td>Requires Custom Actors</td><td>Manual Scripting</td></tr>
          <tr><td>Apollo.io</td><td>Per-Seat + Export Credits</td><td>Static Database</td><td>No Live Hyperlocal Zone Grids</td><td>Static DB</td></tr>
          <tr><td>PhantomBuster</td><td>Time-Slot &amp; Session-Cookie Limits</td><td>1.8 GB+ Cloud Browser</td><td>Single-Query Throttling</td><td>Slot Re-charges</td></tr>
          <tr><td>Instant Data Scraper</td><td>Manual Tab Clicking</td><td>950 MB+ Single Chrome Tab</td><td>Single Visible DOM Page</td><td>No Persistence</td></tr>
          <tr><td>Octoparse</td><td>Monthly XPath Workflow Tiers</td><td>Desktop Electron App</td><td>Manual CSS Selectors</td><td>Manual Re-runs</td></tr>
          <tr><td>Bright Data</td><td>Enterprise Proxy Minimums ($500+)</td><td>Raw HTML Proxy Code</td><td>Build Own Geo Grids</td><td>Custom Pipeline</td></tr>
        </tbody>
      </table>
      ${footerLinksHtml}
    </main>${pageCss}`
  },
  {
    urlPath: '/api-docs',
    priority: '0.95',
    title: 'Developer B2B Lead & Scraper API v1 (Client, Master, Zones, SSE, CRM) | Scraper',
    description: 'Integrate Taxonomies, Zones & Live Scraping via 3 bundled REST/SSE endpoints. CSV/vCard/JSON exports, 0-credit resume & HMAC-SHA256 webhooks.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Developer API v1', path: '/api-docs' }],
    content: `<main id="seo-page" class="seo-static-page">
      <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Developer API v1</nav>
      <h1>Scraper Developer API v1 — 3-Endpoint Extraction &amp; Zones API</h1>
      <p>Base URL: <code>https://api.scraper.co.in/api/v1</code>. Launch Client city sweeps, Master District/State sweeps, stream live leads over SSE, export CSV/vCard, and integrate webhooks.</p>
      ${dualCtaBar('US')}
      <h2>Complete REST &amp; SSE API Endpoint Reference</h2>
      <table class="seo-table">
        <thead><tr><th>Method</th><th>Endpoint</th><th>Scope</th><th>What It Does</th></tr></thead>
        <tbody>
          ${API_ENDPOINTS.map((ep) => `<tr><td><strong>${escapeHtml(ep.method)}</strong></td><td><code>${escapeHtml(ep.path)}</code></td><td>${escapeHtml(ep.scope || 'client+master')}</td><td>${escapeHtml(ep.plainTitle || ep.desc)}</td></tr>`).join('')}
        </tbody>
      </table>
      ${footerLinksHtml}
    </main>${pageCss}`
  },
  {
    urlPath: '/pricing',
    priority: '0.92',
    title: 'Flat Pay-Per-Scrape Pricing & 1 Free Test Scrape (Razorpay & Stripe) | Scraper',
    description: 'Start with 1 Free Client + 1 Free Master Scrape (1 per device). Upgrade cleanly via Razorpay (India) or Stripe (US, UK, AU, UAE) from ₹299 / $9 with unlimited leads inside.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Pricing', path: '/pricing' }],
    content: `<main id="seo-page" class="seo-static-page">
      <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Pricing</nav>
      <h1>1 Free Client + 1 Free Master Scrape · Flat Pay-Per-Scrape Plans</h1>
      <p>Transparent local pricing across India (INR via Razorpay UPI/Cards), United States (USD), United Kingdom (GBP), Australia (AUD), and UAE (AED via Stripe). Pay per scrape — never per lead.</p>
      ${dualCtaBar('IN')}
      <ul>
        <li><strong>Free Trial Allowance:</strong> 1 Free Client city scrape + 1 Free Master district/state sample per device with full CSV/vCard export and 0-credit resume.</li>
        <li><strong>1-Scrape Pack &amp; Multi-Packs:</strong> Starting at ₹299 / $9 (never expires, unlimited leads inside each city sweep).</li>
        <li><strong>Monthly Tiers, Time Passes &amp; Developer API Passes:</strong> Instant activation across all 5 markets.</li>
      </ul>
      ${footerLinksHtml}
    </main>${pageCss}`
  },
  {
    urlPath: '/contact',
    priority: '0.88',
    title: 'Contact Sales, Billing Support & Grievance Officer (IN, US, UK, AU, UAE) | Scraper',
    description: 'Contact Scraper for custom city scrapes, enterprise API volume, Razorpay UPI or Stripe billing invoices, and 48-hour GDPR/DPDP Opt-Out & DMCA requests across India, US, UK, Australia & UAE.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Contact Us', path: '/contact' }],
    extraSchema: {
      '@type': 'ContactPage',
      name: 'Contact Scraper',
      url: `${siteOrigin}/contact`,
      mainEntity: {
        '@type': 'ContactPoint',
        contactType: 'sales and customer service',
        email: 'support@scraper.co.in',
        areaServed: ['IN', 'US', 'GB', 'AU', 'AE'],
        availableLanguage: ['English']
      }
    },
    content: `<main id="seo-page" class="seo-static-page">
      <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Contact Us</nav>
      <h1>Contact Scraper — 5-Country Sales, Billing &amp; Compliance Desk</h1>
      <p>Direct Email: <a href="mailto:support@scraper.co.in">support@scraper.co.in</a> · Operating Headquarters: Hyderabad, Telangana, India.</p>
      <ul>
        <li><strong>India (IN):</strong> INR billing via Razorpay UPI, QR &amp; Cards · DPDP Act 2023 &amp; IT Rules 2021 Grievance Officer Desk.</li>
        <li><strong>United States (US), UK (GB), Australia (AU) &amp; UAE (AE):</strong> USD/GBP/AUD/AED cards &amp; Apple Pay via Stripe · CCPA, UK GDPR, AU Privacy Act &amp; UAE PDPL 48-hour delisting desk.</li>
      </ul>
      ${dualCtaBar('IN')}
      ${footerLinksHtml}
    </main>${pageCss}`
  },
  {
    urlPath: '/open-csv',
    priority: '0.75',
    title: 'Open CSV Leads in Google Sheets & Interactive Table | Scraper',
    description: 'Instantly view, filter, copy TSV cleanly into Google Sheets, and export Excel (.xls) or vCard on desktop and mobile.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Open CSV', path: '/open-csv' }],
    content: `<main id="seo-page" class="seo-static-page">
      <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Open CSV in Sheets</nav>
      <h1>Open Scraped CSV Lead Files Directly in Google Sheets</h1>
      <p>Preview, filter, copy tab-separated rows cleanly, and convert scraped CSV files on mobile and desktop.</p>
      ${footerLinksHtml}
    </main>${pageCss}`
  },
  {
    urlPath: '/terms', priority: '0.6',
    title: 'Terms of Service (India DPDP, US CFAA, UK GDPR, AU, UAE) | Scraper',
    description: 'Binding B2B Terms of Service for Scraper: neutral public open-web Data Processor terms and 5-country compliance.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Terms', path: '/terms' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Scraper Terms of Service</h1><p>Governing public commercial indexing across IN, US, GB, AU &amp; AE. <a href="/contact">Contact Us</a>.</p>${footerLinksHtml}</main>${pageCss}`
  },
  {
    urlPath: '/privacy', priority: '0.6',
    title: 'Privacy Policy (DPDP Act, CCPA, UK GDPR, AU APPs, UAE PDPL) | Scraper',
    description: 'Zero-SPDI Privacy Policy and 48-hour Opt-Out delisting across India, US, UK, Australia & UAE.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Privacy Policy', path: '/privacy' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Scraper Privacy Policy</h1><p>Covers subscriber metadata and publicly available commercial business listings. Email support@scraper.co.in for 48-hour delisting.</p>${footerLinksHtml}</main>${pageCss}`
  },
  {
    urlPath: '/acceptable-use', priority: '0.55',
    title: 'Acceptable Use & Anti-Spam Policy (TRAI DND, TCPA, PECR, DNCR) | Scraper',
    description: 'Mandatory outreach & anti-spam rules across India, US, UK, Australia & UAE.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Acceptable Use', path: '/acceptable-use' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Acceptable Use Policy</h1><p>Strict public-data indexing and DND/anti-spam outreach compliance across all 5 markets.</p>${footerLinksHtml}</main>${pageCss}`
  },
  {
    urlPath: '/dpa', priority: '0.55',
    title: 'Data Processing Addendum (DPDP, UK GDPR Art. 28, CCPA, UAE PDPL) | Scraper',
    description: 'B2B Data Fiduciary / Controller and Data Processor terms for Scraper.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'DPA', path: '/dpa' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Data Processing Addendum (DPA)</h1><p>Controller/Processor framework for workspaces, API keys, and CRM exports.</p>${footerLinksHtml}</main>${pageCss}`
  },
  {
    urlPath: '/refund-policy', priority: '0.6',
    title: 'Refund, Cancellation & Billing Policy (Razorpay & Stripe) | Scraper',
    description: 'Test with 1 Free Client + 1 Free Master scrape before buying. Clear 7-day refund & cancellation terms via Razorpay and Stripe.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Refund Policy', path: '/refund-policy' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Refund &amp; Billing Policy</h1><p>Test free first with 1 Client + 1 Master scrape (1 per device). Duplicate charges or verified activation failures refunded within 5–7 business days via Razorpay or Stripe.</p>${footerLinksHtml}</main>${pageCss}`
  },
  {
    urlPath: '/opt-out', priority: '0.6',
    title: 'Data Removal, Opt-Out & DMCA Takedown (48-Hour SLA) | Scraper',
    description: 'Request 48-hour public listing delisting or DMCA takedown at support@scraper.co.in.',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Opt-Out', path: '/opt-out' }],
    content: `<main id="seo-page" class="seo-static-page"><h1>Opt-Out &amp; DMCA Takedown</h1><p>Email support@scraper.co.in for 48-hour public listing delisting.</p>${footerLinksHtml}</main>${pageCss}`
  }
];

for (const page of corePlatformPages) {
  coreEntries.push(await writeStaticPage(page.urlPath, page));
}

for (const page of COMPARE_PAGES) {
  const rows = (page.matrixRows || []).map(([c, u, t]) => `<tr><td><strong>${escapeHtml(c)}</strong></td><td>${escapeHtml(u)}</td><td>${escapeHtml(t)}</td></tr>`).join('');
  const content = `<main id="seo-page" class="seo-static-page">
    <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / <a href="/why-us">Compare</a> / ${escapeHtml(page.competitor)} Alternative</nav>
    <h1>${escapeHtml(page.title)}</h1>
    <p>${escapeHtml(page.scraperWin)}</p>
    ${dualCtaBar('US')}
    <h2>Why teams switch from ${escapeHtml(page.competitor)}</h2>
    <p>${escapeHtml(page.competitorPain)}</p>
    <table class="seo-table"><thead><tr><th>Capability</th><th>Scraper</th><th>${escapeHtml(page.competitor)}</th></tr></thead><tbody>${rows}</tbody></table>
    ${renderFaqsHtml(page.faqs || [])}
    ${footerLinksHtml}
  </main>${pageCss}`;
  coreEntries.push(await writeStaticPage(page.path, {
    title: page.title,
    description: page.description,
    content,
    priority: '0.9',
    changefreq: 'weekly',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Compare', path: '/why-us' }, { name: `${page.competitor} Alternative`, path: page.path }],
    faqs: page.faqs || []
  }));
}

for (const page of PILLAR_PAGES) {
  const content = `<main id="seo-page" class="seo-static-page">
    <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / ${escapeHtml(page.headline)}</nav>
    <h1>${escapeHtml(page.headline)}</h1>
    <p>${escapeHtml(page.summary)}</p>
    ${dualCtaBar(page.slug === 'justdial-scraper' ? 'IN' : 'US')}
    <ul>${(page.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
    ${renderFaqsHtml(page.faqs || [])}
    ${footerLinksHtml}
  </main>${pageCss}`;
  coreEntries.push(await writeStaticPage(page.path, {
    title: page.title,
    description: page.description,
    content,
    priority: '0.92',
    changefreq: 'weekly',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: page.headline, path: page.path }],
    faqs: page.faqs || []
  }));
}

for (const page of USE_CASE_PAGES) {
  const content = `<main id="seo-page" class="seo-static-page">
    <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / <a href="/why-us">Use Cases</a> / ${escapeHtml(page.audience)}</nav>
    <h1>${escapeHtml(page.headline)}</h1>
    <p>${escapeHtml(page.summary)}</p>
    ${dualCtaBar('IN')}
    <ul>${(page.highlights || []).map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
    ${renderFaqsHtml(page.faqs || [])}
    ${footerLinksHtml}
  </main>${pageCss}`;
  coreEntries.push(await writeStaticPage(page.path, {
    title: page.title,
    description: page.description,
    content,
    priority: '0.9',
    changefreq: 'weekly',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Use Cases', path: '/why-us' }, { name: page.audience, path: page.path }],
    faqs: page.faqs || []
  }));
}

for (const country of COUNTRIES) {
  const countrySlug = country.code.toLowerCase();
  const countryPages = SEO_PAGES.filter((page) => page.countryCode === country.code);
  const marketFaqs = [
    { q: `How does Scraper extract local business leads in ${country.name}?`, a: `Scraper maps cities and districts in ${country.name} using its ${country.adminHierarchy} grid, returning verified mobile numbers (${country.phone}), WhatsApp links, websites, emails & CSV exports.` },
    { q: `How much does a full ${country.name} city scrape cost?`, a: `Start with 1 Free Client + 1 Free Master scrape (1 per device), then buy pay-per-scrape packs in ${country.currency} via ${country.paymentRail}.` }
  ];
  const content = `<main id="seo-page" class="seo-static-page">
    <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / <a href="/directory">Markets</a> / ${escapeHtml(country.name)}</nav>
    <h1>Google Maps &amp; Business Lead Scraper in ${escapeHtml(country.name)}</h1>
    <p>Extract verified B2B phones (${escapeHtml(country.phone)}), WhatsApp links, emails, and websites across ${escapeHtml(country.name)} using our ~80 MB Zero-Chromium User-RAM engine following ${escapeHtml(country.adminHierarchy)}.</p>
    ${dualCtaBar(country.code)}
    <h2>Published ${escapeHtml(country.name)} Category &amp; City Guides</h2>
    <ul>${countryPages.slice(0, 60).map((p) => `<li><a href="${escapeHtml(p.path)}">${escapeHtml(p.category)} in ${escapeHtml(p.city)}, ${escapeHtml(p.state)}</a></li>`).join('')}</ul>
    <h2>Supported Cities &amp; Hubs</h2>
    <p>${Array.from(new Set(countryPages.map((p) => p.city))).map(escapeHtml).join(' · ')}</p>
    ${renderFaqsHtml(marketFaqs)}
    ${footerLinksHtml}
  </main>${pageCss}`;
  coreEntries.push(await writeStaticPage(`/leads/${countrySlug}`, {
    title: `Google Maps & Business Lead Scraper in ${country.name} | Scraper`,
    description: `Extract verified mobile phones, WhatsApp links, emails & CSV exports across ${country.name} (${country.adminHierarchy}). Includes 1 Free Test Scrape.`,
    content,
    priority: '0.88',
    changefreq: 'weekly',
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Markets', path: '/directory' }, { name: country.name, path: `/leads/${countrySlug}` }],
    faqs: marketFaqs
  }));
}

const directoryContent = `<main id="seo-page" class="seo-static-page">
  <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / Markets Directory</nav>
  <h1>5-Market Business Scraper Directory (IN, US, GB, AU &amp; AE)</h1>
  <p>Browse curated city and industry guides engineered for complete ward, town, mandal, ZIP, and postcode coverage.</p>
  ${dualCtaBar('IN')}
  ${COUNTRIES.map((country) => {
    const code = country.code.toLowerCase();
    const pages = SEO_PAGES.filter((page) => page.countryCode === country.code);
    return `<section><h2><a href="/leads/${code}">${escapeHtml(country.name)} (${pages.length} guides)</a></h2><ul>${pages.slice(0, 24).map((p) => `<li><a href="${escapeHtml(p.path)}">${escapeHtml(p.category)} in ${escapeHtml(p.city)}</a></li>`).join('')}</ul></section>`;
  }).join('')}
  ${footerLinksHtml}
</main>${pageCss}`;

coreEntries.push(await writeStaticPage('/directory', {
  title: '5-Country Business Scraper Markets Directory (IN, US, GB, AU, AE) | Scraper',
  description: 'Browse verified B2B lead & Google Maps scraper guides across India, United States, United Kingdom, Australia, and UAE.',
  content: directoryContent,
  priority: '0.85',
  changefreq: 'weekly',
  breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Directory', path: '/directory' }]
}));

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]));
for (const page of SEO_PAGES) {
  const cInfo = COUNTRY_BY_CODE.get(page.countryCode);
  const sameCity = SEO_PAGES.filter((x) => x.countryCode === page.countryCode && x.city === page.city && x.path !== page.path).slice(0, 6);
  const sameCat = SEO_PAGES.filter((x) => x.countryCode === page.countryCode && x.category === page.category && x.path !== page.path).slice(0, 6);
  const workspace = `/command?${new URLSearchParams({ country: page.countryCode, q: page.category, city: page.city })}`;
  const faqs = buildLocationFaqs(page);
  const content = `<main id="seo-page" class="seo-static-page">
    <nav aria-label="Breadcrumb"><a href="/">Scraper</a> / <a href="/directory">Markets</a> / <a href="/leads/${page.countrySlug}">${escapeHtml(page.countryName)}</a> / ${escapeHtml(page.city)}</nav>
    <article>
      <h1>${escapeHtml(page.category)} Leads in ${escapeHtml(page.city)}, ${escapeHtml(page.state)}</h1>
      <p>Scrape verified <strong>${escapeHtml(page.category.toLowerCase())}</strong> in <strong>${escapeHtml(page.city)}, ${escapeHtml(page.state)}, ${escapeHtml(page.countryName)}</strong> across every spatial sector under ${escapeHtml(page.hierarchy)}. Unlike 20-pin single-viewport plugins, Scraper runs ~80 MB Zero-Chromium Web Workers inside your own browser RAM with strict state/postal clipping and 0-duplicate phone/name deduplication.</p>
      <p>Whether you are building an outreach pipeline, mapping ${escapeHtml(page.category.toLowerCase())} clinics, vendors, or agencies across ${escapeHtml(page.city)}, or automating nightly syncs through our 3-endpoint Developer API v1, every completed zone saves directly into your folder vault so interrupted sweeps resume cleanly at zero extra cost.</p>
      <p>Market Billing: <strong>${escapeHtml(cInfo?.currency || 'Local')}</strong> via ${escapeHtml(cInfo?.paymentRail || 'Razorpay / Stripe')} · Dial Prefix: <strong>${escapeHtml(cInfo?.phone || '')}</strong> · Test first with 1 Free Client + 1 Free Master Scrape (1 per device).</p>
      ${dualCtaBar(page.countryCode)}
      <p><a href="${escapeHtml(workspace)}">Launch Pre-Filled Workspace for ${escapeHtml(page.category)} in ${escapeHtml(page.city)} →</a></p>
    </article>
    <h2>Sample CSV Output Schema Preview (${escapeHtml(page.category)} in ${escapeHtml(page.city)})</h2>
    <table class="seo-table">
      <thead><tr><th>Business Name</th><th>Category</th><th>Verified Mobile</th><th>WhatsApp</th><th>Email &amp; Web</th><th>Zone / Ward</th><th>Dupes</th></tr></thead>
      <tbody>
        ${[1, 2, 3, 4, 5].map((n) => `<tr><td>${escapeHtml(page.city)} ${escapeHtml(page.category.split(' ')[0])} #${n}</td><td>${escapeHtml(page.category)}</td><td>${escapeHtml(cInfo?.phone || '+1')} ••••• •••${n}</td><td>wa.me link</td><td>contact@biz${n}.com</td><td>Zone ${n} (${escapeHtml(page.city)})</td><td>0</td></tr>`).join('')}
      </tbody>
    </table>
    <p><a href="${escapeHtml(workspace)}">Run Full Live Scrape in ${escapeHtml(page.city)} →</a></p>
    ${renderFaqsHtml(faqs)}
    <section>
      <h2>Other Sectors in ${escapeHtml(page.city)}</h2>
      <ul>${sameCity.map((s) => `<li><a href="${escapeHtml(s.path)}">${escapeHtml(s.category)} in ${escapeHtml(s.city)}</a></li>`).join('')}</ul>
      <h2>${escapeHtml(page.category)} in Nearby ${escapeHtml(page.countryName)} Hubs</h2>
      <ul>${sameCat.map((s) => `<li><a href="${escapeHtml(s.path)}">${escapeHtml(s.category)} in ${escapeHtml(s.city)}</a></li>`).join('')}</ul>
    </section>
    ${footerLinksHtml}
  </main>${pageCss}`;
  locationEntries.push(await writeStaticPage(page.path, {
    title: page.title,
    description: page.description,
    keywords: `${page.category} ${page.city} leads, ${page.category} phone numbers ${page.city}, ${page.countryName} B2B scraper, Google Maps scraper ${page.city}`,
    content,
    priority: '0.75',
    changefreq: 'weekly',
    breadcrumbs: [
      { name: 'Scraper', path: '/' },
      { name: 'Markets', path: '/directory' },
      { name: page.countryName, path: `/leads/${page.countrySlug}` },
      { name: `${page.category} in ${page.city}`, path: page.path }
    ],
    faqs
  }));
}

const renderUrlset = (entries) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map((e) => `  <url><loc>${siteOrigin}${e.url}</loc><lastmod>${buildDate}</lastmod><changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`).join('\n')}\n</urlset>\n`;
const allEntries = [...coreEntries, ...locationEntries];

await writeFile(path.join(distRoot, 'sitemap-core.xml'), renderUrlset(coreEntries), 'utf8');
await writeFile(path.join(distRoot, 'sitemap-locations.xml'), renderUrlset(locationEntries), 'utf8');
await writeFile(path.join(distRoot, 'sitemap.xml'), renderUrlset(allEntries), 'utf8');
const sitemapIndex = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${siteOrigin}/sitemap-core.xml</loc><lastmod>${buildDate}</lastmod></sitemap>\n  <sitemap><loc>${siteOrigin}/sitemap-locations.xml</loc><lastmod>${buildDate}</lastmod></sitemap>\n</sitemapindex>\n`;
await writeFile(path.join(distRoot, 'sitemap-index.xml'), sitemapIndex, 'utf8');

const robotsTxt = `User-agent: *\nAllow: /\nAllow: /llms.txt\nAllow: /llms-full.txt\nAllow: /contact\nDisallow: /command\nDisallow: /folders\nDisallow: /login\nDisallow: /signup\nSitemap: ${siteOrigin}/sitemap.xml\nSitemap: ${siteOrigin}/sitemap-index.xml\n`;
await writeFile(path.join(distRoot, 'robots.txt'), robotsTxt, 'utf8');

console.log(`Generated ${allEntries.length} static SEO pages (${coreEntries.length} core/compare/pillar/market, ${locationEntries.length} city-category) + sitemap.xml + sitemap-index.xml.`);
