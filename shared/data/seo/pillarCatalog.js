export const PILLAR_PAGES = [
  {
    slug: 'google-maps-scraper',
    path: '/google-maps-scraper',
    title: 'Google Maps Scraper — All-Zones City & District Lead Extractor | Scraper',
    description: 'Extract complete Google Maps business leads across every ward, town, mandal & spatial zone in India, US, UK, Australia & UAE. Zero Chromium (~80 MB RAM) + 1 Free Test Scrape.',
    headline: 'All-Zones Google Maps Scraper & Local Lead Extractor',
    summary: 'Auto-splits every city and district into named wards, towns, mandals, and gap-filled spatial sectors so you capture full territory coverage instead of stopping at the first 20 map pins.',
    highlights: [
      'Captures Business Name, Primary Mobile, Secondary/STD Phone, Email, Website, Social Links, Rating, Reviews & Full Address.',
      'Runs in ~80 MB User-RAM Web Workers across desktop Chrome/Edge/Safari/Firefox and Android/iOS PWA without any Chrome extension.',
      'Every completed zone checkpoints immediately to PostgreSQL/SQLite and browser IndexedDB — resume interrupted sweeps anytime at 0 extra credits.'
    ],
    faqs: [
      { q: 'Why do normal Google Maps scrapers miss most businesses in a city?', a: 'Map search caps any single viewport query around 20–120 nearby listings. Scraper divides the entire metro, town, or district into dozens or hundreds of spatial zones and runs them concurrently.' },
      { q: 'Can I try the Google Maps scraper for free?', a: 'Yes. Every new user gets 1 Free Client city scrape and 1 Free Master territory sample (1 per device) before purchasing a ₹299 / $9 1-Scrape Pack or monthly tier.' },
      { q: 'Does it filter out businesses from neighboring states?', a: 'Yes. Every lead passes strict city/district/state bounding box validation and regional postal code verification before entering your folder vault.' }
    ]
  },
  {
    slug: 'whatsapp-business-finder',
    path: '/whatsapp-business-finder',
    title: 'WhatsApp Business Number Scraper & Mobile Lead Extractor | Scraper',
    description: 'Find verified local business mobile numbers and one-click WhatsApp links (wa.me) across India, US, UK, Australia & UAE. Export clean CSV, vCard, or push to CRM.',
    headline: 'Verified Mobile & WhatsApp Business Number Scraper',
    summary: 'Separates verified carrier mobile phones from STD/landline relays, constructs clean wa.me click-to-chat links, and exports ready-to-import CSV & vCard (.vcf) contact sheets.',
    highlights: [
      'Automatic Mobile vs Landline classifier tuned cleanly for +91 (India), +1 (US), +44 (UK), +61 (AU), and +971 (UAE).',
      'Formula-injection-safe CSV formatting and 1-click vCard downloads for instant phone contact sync.',
      'Direct CRM integrations for HubSpot, Zoho CRM, Salesforce, Pipedrive, GoHighLevel, and Google Sheets.'
    ],
    faqs: [
      { q: 'How does Scraper verify WhatsApp-capable numbers?', a: 'Our normalization pipeline validates regional carrier mobile number prefixes separately from landlines/toll-free numbers and attaches direct wa.me outreach links for verified mobile entries.' },
      { q: 'Will mobile numbers get mangled in Excel or Google Sheets?', a: 'No — exported CSV cells preserve E.164 formatting cleanly and protect against spreadsheet formula injection while allowing instant Google Sheets & Excel viewing.' },
      { q: 'Is the 1 Free Scrape full-featured for testing mobile accuracy?', a: 'Yes — your free Client & Master test scrapes output real unmasked mobile numbers, WhatsApp links, websites, and full CSV exports.' }
    ]
  },
  {
    slug: 'b2b-lead-api',
    path: '/b2b-lead-api',
    title: 'Developer B2B Lead & Web Scraper API v1 (3 Endpoints + SSE) | Scraper',
    description: 'Automate Taxonomies, Multi-Zone Planning, and Live Scraping with just 3 bundled REST/SSE endpoints. Includes AI prompt packs, HMAC-SHA256 webhooks & API Day/Week passes.',
    headline: '3-Endpoint Developer Lead & Zones Extraction API v1',
    summary: 'One x-api-key unlocks category taxonomies, spatial zone manifests, and live SSE/REST scraping for both City Client and State/District Master scopes.',
    highlights: [
      'Zero complex Actor configs: call /api/v1/taxonomies, /api/v1/zones, and POST /api/v1/search (or /master/search).',
      'Stream deduplicated leads in real time over Server-Sent Events (SSE) or receive signed HMAC-SHA256 completion webhooks.',
      'Flexible API pricing: Pay-Per-Call Packs (25 / 100 calls), 24h Day Passes, 7d Week Passes, and Builder/Scale/Enterprise subscriptions.'
    ],
    faqs: [
      { q: 'What formats can the Developer API export?', a: 'Poll normalized JSON arrays, stream live SSE vendor events, or download ready RFC-compliant CSV and vCard files directly via job export endpoints.' },
      { q: 'Do resumed API jobs cost extra API calls?', a: 'No. Resuming an interrupted job from /api/v1/jobs/:id/resume finishes remaining zones with zero double-charging.' },
      { q: 'How is authentication handled?', a: 'Authenticate securely using your x-api-key header (or Authorization: Bearer sk_live_...) generated inside the Developer API Portal.' }
    ]
  },
  {
    slug: 'web-scraper',
    path: '/web-scraper',
    title: 'Fast Zero-Chromium Web Scraper (~80 MB User-RAM Engine) | Scraper',
    description: '40x lighter than headless Chrome web scrapers. Run parallel User-RAM Web Worker sweeps on any browser or Android/iOS phone with instant server persistence.',
    headline: '40x Lighter Web Scraper Powered by User-RAM Web Workers',
    summary: 'Engineered from scratch without bulky 2.5–3.4 GB headless Chromium containers — delivering high-concurrency business directory, registry, and website contact extraction directly in your browser.',
    highlights: [
      'Hardware-adaptive Web Worker lanes scale automatically with your device CPU cores, RAM, and IndexedDB WAL persistence.',
      'Extracts business websites, public emails, social handles (Instagram, Facebook, LinkedIn, YouTube), hours, and ratings.',
      'Stateless micro-fetch backend keeps cloud latency razor sharp while protecting every lead inside persistent SQL folders.'
    ],
    faqs: [
      { q: 'How does a zero-Chromium web scraper run faster?', a: 'Instead of booting multi-gigabyte browser instances per task, Scraper parses structured directory endpoints directly via light HTTP workers inside ~80 MB RAM.' },
      { q: 'Does it work on laptops with 8 GB RAM or mobile phones?', a: 'Yes — adaptive worker concurrency prevents tab crashes on mobile phones while scaling up fast lanes on multi-core desktops.' },
      { q: 'Where are extracted records stored?', a: 'Records stream into your Workspace Table, IndexedDB WAL, and Server Folder Vault simultaneously so no data is ever lost on refresh.' }
    ]
  },
  {
    slug: 'lead-scraper',
    path: '/lead-scraper',
    title: 'B2B Lead Scraper & Business Data Extractor Across 5 Countries | Scraper',
    description: 'Generate targeted B2B lead lists across India, United States, United Kingdom, Australia & UAE. Try 1 Free Lead Scrape, export CSV/vCard, or share branded live portals.',
    headline: 'Precision B2B Lead Scraper & Verified Contact Engine',
    summary: 'Turn any industry keyword and location into a clean, deduplicated prospect list complete with decision-maker phones, WhatsApp links, websites, and CRM pipeline stages.',
    highlights: [
      'Search Anything: handles specific subcategories ("Dental Implants", "Eye Hospital") as well as broad multi-category umbrellas.',
      'Built-in branded share links (contacts.scraper.co.in) let agencies preview and deliver clean client lists without sending messy attachments.',
      'Start with 1 Free Client + 1 Free Master scrape, then scale affordably via 1-Scrape Packs (from ₹299 / $9) with unlimited leads per scrape.'
    ],
    faqs: [
      { q: 'Are there per-lead fees when a city returns thousands of businesses?', a: 'Never. Whether a city scrape returns 300 leads or 12,000+ leads, 1 scrape credit covers the entire city sweep.' },
      { q: 'How accurate is city and state filtering?', a: 'Dual geo-bounding boxes and state/postal validators ensure leads stay strictly inside your chosen target city or state.' },
      { q: 'Can agencies share scraped lists directly with clients?', a: 'Yes — generate interactive public or password-protected Share Portals with downloadable CSV, vCard, and Sheet Viewer access.' }
    ]
  },
  {
    slug: 'justdial-scraper',
    path: '/justdial-scraper',
    title: 'India Business, Ward, Mandal & Justdial-Grade Lead Scraper | Scraper',
    description: 'Extract complete Indian B2B leads across States, Districts, Towns, Mandals & Municipal Wards without Chrome extensions. Try 1 Free Scrape today.',
    headline: 'Complete India Territory Scraper (Wards, Towns & Mandals)',
    summary: 'Built in India for Indian commercial geography — combining Google Maps, Indian local directories, and domain registries across Tier-1 metros and Tier-2/3 districts.',
    highlights: [
      'Deep administrative coverage spanning Districts, Mandal headquarters, Gram Panchayats, and municipal city wards.',
      'Instant +91 mobile phone normalization, STD code awareness, and one-click WhatsApp outreach links.',
      'Supports UPI / QR / Cards natively via Razorpay with flat INR pay-per-scrape pricing starting at ₹299.'
    ],
    faqs: [
      { q: 'Which Indian regions are supported?', a: 'All 28 states and 8 union territories — including Telangana, Andhra Pradesh, Karnataka, Maharashtra, Tamil Nadu, Uttar Pradesh, Gujarat, West Bengal, Delhi NCR, Sikkim, and Rajasthan.' },
      { q: 'Can I scrape an entire Indian district or state at once?', a: 'Yes — Master Edition resolves district headquarters, towns, and mandals across the whole state or district with exact checkpointed resumes.' },
      { q: 'Do I need any third-party plugin?', a: 'Zero extensions needed. Sign up on any browser or Android phone and run your 1 Free Test Scrape immediately.' }
    ]
  }
];
