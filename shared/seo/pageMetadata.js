import { getSocialSameAsUrls } from '../data/socialLinks.js';

const SITE_ORIGIN = 'https://scraper.co.in';

export function absoluteCanonical(path = '/') {
  const clean = String(path || '/').startsWith('/') ? String(path) : `/${path}`;
  return `${SITE_ORIGIN}${clean}`;
}

export function buildPageMetadata({
  title = 'Scraper — #1 B2B Lead & Google Maps Scraper | 11 Countries (IN, US, UK, AU, AE, CA, DE, FR, IE, NZ, SG)',
  description = 'Scrape verified B2B leads, mobile numbers, WhatsApp links, emails & socials across every ward, ZIP & postcode across 11 countries: India, US, UK, Australia, UAE, Canada, Germany, France, Ireland, New Zealand & Singapore.',
  path = '/',
  robots = 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1',
  image = `${SITE_ORIGIN}/og-image.png`,
  keywords = 'scraper, scrape, web scraper, lead scraper, business scraper, google maps scraper, b2b lead scraper, phone number scraper, whatsapp number scraper, google maps scraper india, justdial data extractor, canada business scraper, germany b2b lead extractor, france business scraper, ireland lead scraper, new zealand business scraper, singapore b2b leads, outscraper alternative, apify google maps alternative, apollo alternative'
} = {}) {
  const canonical = absoluteCanonical(path);
  return { title, description, canonical, robots, image, keywords };
}

export function buildBreadcrumbSchema(items = []) {
  if (!Array.isArray(items) || !items.length) return null;
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: absoluteCanonical(item.path || '/')
    }))
  };
}

export function buildFaqSchema(faqs = []) {
  if (!Array.isArray(faqs) || !faqs.length) return null;
  return {
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a }
    }))
  };
}

export function buildDefaultJsonLd(meta, extra = null, { faqs = null, breadcrumbs = null } = {}) {
  const sameAs = getSocialSameAsUrls();
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${SITE_ORIGIN}/#org`,
      name: 'Scraper',
      url: SITE_ORIGIN,
      logo: `${SITE_ORIGIN}/icons/icon-512.png`,
      ...(sameAs.length ? { sameAs } : {}),
      foundingLocation: { '@type': 'Country', name: 'India' },
      description: 'Global hyperlocal & enterprise B2B lead extraction platform covering 11 sovereign countries: India, US, UK, Australia, UAE, Canada, Germany, France, Ireland, New Zealand & Singapore.',
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'customer service',
          email: 'support@scraper.co.in',
          areaServed: ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'],
          availableLanguage: ['English', 'German', 'French', 'Hindi']
        }
      ]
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
      featureList: [
        'Zero-Chromium ~80 MB User-RAM Web Worker Extraction Engine',
        'All-Zones City & District Splitting (Wards, Towns, Mandals, ZIP, Postcode)',
        '0-Duplicate Deduplication & Verified Mobile vs Landline Classifier',
        'WhatsApp Links, Email Enrichment, CSV/vCard Export & Google Sheets Ready'
      ],
      offers: {
        '@type': 'AggregateOffer',
        lowPrice: '299',
        highPrice: '39999',
        priceCurrency: 'INR',
        offerCount: '12',
        description: '1 Free Client + 1 Free Master Test Scrape per device, then Pay-Per-Scrape from ₹299 / $9 with unlimited leads and free checkpoint resume.'
      }
    },
    {
      '@type': 'WebPage',
      name: meta.title,
      description: meta.description,
      url: meta.canonical
    }
  ];

  const bc = buildBreadcrumbSchema(breadcrumbs);
  if (bc) graph.push(bc);
  const fq = buildFaqSchema(faqs);
  if (fq) graph.push(fq);
  if (Array.isArray(extra)) graph.push(...extra.filter(Boolean));
  else if (extra && typeof extra === 'object') graph.push(extra);

  return { '@context': 'https://schema.org', '@graph': graph };
}

export function serializeJsonLd(value) {
  return JSON.stringify(value).replace(/</g, '\u003c');
}
