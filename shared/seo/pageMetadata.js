const SITE_ORIGIN = 'https://scraper.co.in';

export function absoluteCanonical(path = '/') {
  const clean = String(path || '/').startsWith('/') ? String(path) : `/${path}`;
  return `${SITE_ORIGIN}${clean}`;
}

export function buildPageMetadata({
  title = 'Scraper — Global B2B Lead Extraction & Hyperlocal Map Scraper (IN, US, GB, AU, AE)',
  description = 'Zero-Chromium ~80 MB User-RAM engine (40x lighter than headless Chrome). Full ward, town, mandal & district lead extraction across India, US, UK, Australia & UAE. Pay-per-scrape from ₹299 / $9 with free checkpoint resumes & Developer API v1.',
  path = '/',
  robots = 'index,follow',
  image = `${SITE_ORIGIN}/og-image.svg`,
  keywords = 'Scraper, business lead scraper, Google Maps scraper, B2B contact extractor, WhatsApp business finder, Outscraper alternative, Apollo alternative, Apify alternative, developer lead API'
} = {}) {
  const canonical = absoluteCanonical(path);
  return { title, description, canonical, robots, image, keywords };
}

export function buildDefaultJsonLd(meta, extra = null) {
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${SITE_ORIGIN}/#org`,
      name: 'Scraper',
      url: SITE_ORIGIN,
      logo: `${SITE_ORIGIN}/icons/icon-512.png`,
      foundingLocation: { '@type': 'Country', name: 'India' },
      description: 'Global hyperlocal & enterprise B2B lead intelligence platform covering India, US, UK, Australia & UAE.'
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_ORIGIN}/#website`,
      url: SITE_ORIGIN,
      name: 'Scraper',
      publisher: { '@id': `${SITE_ORIGIN}/#org` },
      potentialAction: {
        '@type': 'SearchAction',
        target: `${SITE_ORIGIN}/?q={search_term_string}`,
        'query-input': 'required name=search_term_string'
      }
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_ORIGIN}/#software`,
      name: 'Scraper (Client & Master)',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Chrome, Edge, Firefox, Safari, Android PWA',
      url: SITE_ORIGIN,
      countryOfOrigin: 'IN',
      description: meta.description,
      offers: {
        '@type': 'AggregateOffer',
        lowPrice: '299',
        highPrice: '39999',
        priceCurrency: 'INR',
        offerCount: '12',
        description: 'Pay-Per-Scrape starting at ₹299 / $9 (unlimited leads inside, never expires, free checkpoint resume) plus Time Passes, Subscriptions & Developer API v1.'
      }
    },
    {
      '@type': 'WebPage',
      name: meta.title,
      description: meta.description,
      url: meta.canonical
    }
  ];
  if (extra && typeof extra === 'object') graph.push(extra);
  return { '@context': 'https://schema.org', '@graph': graph };
}

export function serializeJsonLd(value) {
  return JSON.stringify(value).replace(/</g, '\u003c');
}
