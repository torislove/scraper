import { COUNTRIES } from './countries.js';

const GLOBAL_CITY_MATRIX = {
  IN: [
    ['Hyderabad', 'Telangana'], ['Bengaluru', 'Karnataka'], ['Mumbai', 'Maharashtra'],
    ['Delhi', 'Delhi'], ['Agra', 'Uttar Pradesh'], ['Chennai', 'Tamil Nadu'],
    ['Kolkata', 'West Bengal'], ['Pune', 'Maharashtra'], ['Ahmedabad', 'Gujarat'],
    ['Jaipur', 'Rajasthan'], ['Guntur', 'Andhra Pradesh']
  ],
  US: [
    ['New York', 'New York'], ['Dallas', 'Texas'], ['Austin', 'Texas'],
    ['Houston', 'Texas'], ['Chicago', 'Illinois'], ['Miami', 'Florida']
  ],
  GB: [
    ['London', 'England'], ['Manchester', 'England'], ['Birmingham', 'England'], ['Leeds', 'England']
  ],
  AU: [
    ['Sydney', 'New South Wales'], ['Melbourne', 'Victoria'], ['Brisbane', 'Queensland'], ['Perth', 'Western Australia']
  ],
  AE: [
    ['Dubai', 'Dubai'], ['Abu Dhabi', 'Abu Dhabi'], ['Sharjah', 'Sharjah']
  ]
};

const CORE_CATEGORIES = [
  'Hospitals',
  'Doctors & Clinics',
  'Dental Clinics',
  'Real Estate Agencies',
  'Hotels & Resorts',
  'Chartered Accountants',
  'Lawyers & Law Firms',
  'Restaurants & Cafes'
];

function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function createPage(country, city, category, state) {
  const countrySlug = country.code.toLowerCase();
  const stateSlug = slugify(state);
  const citySlug = slugify(city);
  const categorySlug = slugify(category);
  return {
    countryCode: country.code,
    countryName: country.name,
    countrySlug,
    state,
    stateSlug,
    city,
    citySlug,
    category,
    categorySlug,
    path: `/leads/${countrySlug}/${stateSlug}/${citySlug}/${categorySlug}`,
    title: `${category} in ${city}, ${state} (${country.name}) — Verified B2B Leads | Scraper`,
    description: `Extract verified ${category.toLowerCase()} in ${city}, ${state} (${country.name}) across every named ward and spatial zone. Instant mobile phones, WhatsApp links, emails, CSV/vCard export & CRM sync.`,
    hierarchy: country.adminHierarchy
  };
}

const rawPages = COUNTRIES.flatMap((country) => {
  const cities = GLOBAL_CITY_MATRIX[country.code] || [];
  const generated = [];
  for (const [city, state] of cities) {
    for (const category of CORE_CATEGORIES) {
      generated.push(createPage(country, city, category, state));
    }
  }
  return generated;
});

// Deduplicate by path
const pagesByPath = new Map();
for (const page of rawPages) {
  if (!pagesByPath.has(page.path)) pagesByPath.set(page.path, page);
}

export const SEO_PAGES = Array.from(pagesByPath.values());

export const COMPARE_PAGES = [
  {
    slug: 'outscraper-alternative',
    competitor: 'Outscraper',
    path: '/compare/outscraper-alternative',
    title: 'Best Outscraper Alternative (Pay Per Scrape, Never Per Lead) | Scraper',
    description: 'Compare Scraper vs Outscraper: 1 full city scrape from ₹299 / $9 with unlimited leads inside, 40x lighter ~80 MB engine, all-zones ward coverage, and free checkpoint resume.',
    competitorPain: 'Charges per extracted record plus separate add-on fees for email enrichment and phone verification.',
    scraperWin: 'Flat pay-per-scrape starting at ₹299 / $9 — unlimited leads inside every city or district sweep, with phones, emails, WhatsApp, and free resume included.'
  },
  {
    slug: 'apify-alternative',
    competitor: 'Apify',
    path: '/compare/apify-alternative',
    title: 'Best Apify Google Maps Alternative (Zero Actors, ~80 MB RAM) | Scraper',
    description: 'Compare Scraper vs Apify: zero JSON Actor configs, zero 3 GB headless Chrome containers, plain-English category + city search, and 3 bundled Developer APIs.',
    competitorPain: 'Requires managing complex Actors, proxy pools, compute units, and heavy headless Chromium containers.',
    scraperWin: 'Type plain English ("Hospitals in Hyderabad") — automatic ward/mandal splitting, User-RAM Web Workers, and 3 clean REST/SSE endpoints.'
  },
  {
    slug: 'apollo-alternative',
    competitor: 'Apollo.io',
    path: '/compare/apollo-alternative',
    title: 'Best Apollo.io Alternative for Local & Hyperlocal B2B Leads | Scraper',
    description: 'Compare Scraper vs Apollo.io: live zone-by-zone local business discovery across India, US, UK, Australia & UAE with direct mobile numbers & WhatsApp links.',
    competitorPain: 'Static corporate database with stale SMB/clinic/retail records and expensive per-credit mobile reveals.',
    scraperWin: 'Live hyperlocal discovery across every city ward, town, and district with verified mobile phones, WhatsApp links, and instant CSV/CRM push.'
  },
  {
    slug: 'phantombuster-alternative',
    competitor: 'PhantomBuster',
    path: '/compare/phantombuster-alternative',
    title: 'Best PhantomBuster Alternative (Zero Browser Extensions or Cookies) | Scraper',
    description: 'Compare Scraper vs PhantomBuster: zero session cookie hijacking, zero browser extensions, instant all-zones city coverage, and native CRM sync.',
    competitorPain: 'Relies on fragile browser extensions, session cookies, and strict execution-hour caps.',
    scraperWin: '100% extension-free, zero-cookie architecture powered by User-RAM Web Workers and stateless cloud micro-fetches.'
  },
  {
    slug: 'instant-data-scraper-alternative',
    competitor: 'Instant Data Scraper',
    path: '/compare/instant-data-scraper-alternative',
    title: 'Best Instant Data Scraper Alternative (Full City & State Coverage) | Scraper',
    description: 'Compare Scraper vs Instant Data Scraper: move beyond single-tab 20-result limits to full 140–500+ zone city & state sweeps with instant server save.',
    competitorPain: 'Chrome extension limited to a single visible tab, manual pagination, and zero phone/email enrichment.',
    scraperWin: 'Full-city and full-state multi-zone coverage, automatic deduplication, instant server persistence, and 1-click CRM/CSV/vCard export.'
  }
];

export const PILLAR_PAGES = [
  {
    slug: 'google-maps-scraper',
    path: '/google-maps-scraper',
    title: 'Google Maps Scraper — All-Zones City & District Lead Extractor | Scraper',
    description: 'Extract complete business lists across every named ward and spatial zone in India, US, UK, Australia & UAE. Zero Chromium, ~80 MB RAM, pay-per-scrape from ₹299 / $9.',
    headline: 'All-Zones Google Maps & Local Business Scraper',
    summary: 'Auto-splits every city and district into named wards, towns, mandals, and gap-filled spatial sectors so you capture complete territory coverage instead of the top 20 results.'
  },
  {
    slug: 'whatsapp-business-finder',
    path: '/whatsapp-business-finder',
    title: 'WhatsApp Business Number Finder & Mobile Lead Extractor | Scraper',
    description: 'Find verified local business mobile numbers and direct WhatsApp links across 5 countries. Export clean CSV, vCard, or push directly to HubSpot, Zoho & GoHighLevel.',
    headline: 'Verified Mobile & WhatsApp Business Finder',
    summary: 'Separates verified mobile numbers from landlines, generates clean one-click WhatsApp links, and exports ready-to-dial CSV & vCard files.'
  },
  {
    slug: 'b2b-lead-api',
    path: '/b2b-lead-api',
    title: 'Developer B2B Lead Extraction API (3 Bundled Endpoints + SSE) | Scraper',
    description: 'Integrate Taxonomies, Zones, and Live Scraping with only 3 bundled REST/SSE endpoints for Client & Master. Includes AI prompts, HMAC webhooks, and Day/Week passes.',
    headline: '3-Endpoint Developer Lead & Zones API',
    summary: 'One API key powers Taxonomies, Zones, and Live Scraping with SSE streaming, 0-credit job resume, CSV/JSON/vCard exports, and HMAC-SHA256 webhooks.'
  }
];

export function getSeoPagesForCountry(countryCode) {
  const cc = String(countryCode || '').toUpperCase().trim();
  return SEO_PAGES.filter((p) => p.countryCode === cc);
}

export function getSeoPage(countryCode, stateSlug, citySlug, categorySlug) {
  const path = `/leads/${String(countryCode || '').toLowerCase()}/${slugify(stateSlug)}/${slugify(citySlug)}/${slugify(categorySlug)}`;
  return pagesByPath.get(path) || null;
}

export function getComparePage(slug) {
  const clean = String(slug || '').toLowerCase().trim();
  return COMPARE_PAGES.find((p) => p.slug === clean) || null;
}

export function getPillarPage(slug) {
  const clean = String(slug || '').toLowerCase().trim();
  return PILLAR_PAGES.find((p) => p.slug === clean) || null;
}
