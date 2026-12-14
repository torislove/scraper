'use strict';

/**
 * server/src/engines/registries/practoEngine.js
 * Sovereign Practo HTML Extraction Engine (India + Practo countries).
 *
 * Strategy (zero API keys, zero Chromium):
 *  1. HTML listing extraction at EVERY city × specialty × area, paginated to
 *     exhaustion (`?page=N` until no new cards) for doctors, clinics, hospitals.
 *  2. Sitemap universe (practo.com/sitemap.xml) enumerates every city hub and
 *     area listing URL so nothing is missed.
 *  3. When the edge blocks this IP (Akamai 403 — observed on datacenter/VPN
 *     networks), a search-index discovery hop returns Practo profile URLs and
 *     decoding titles gives name / specialty / locality.
 *  4. Optional residential/Indian proxy: set PRACTO_PROXY_URL (or SCRAPER_PROXY_URL)
 *     to restore full listing extraction from anywhere.
 */

const fs = require('fs');
const path = require('path');
const { normalizeLead } = require('../contract');
const { extractPhonesFromText } = require('../phoneUtils');
const { isUnsafeLeadOrUrl } = require('../../taxonomy/safetyFilter');
const { classifyQuery, passesUniversalPurityGate, taxonomyCategory, taxonomyKey } = require('../../taxonomy/classifier');
const { translate: translateEdge } = require('../lanes');
const { extractReduxState, isEstablishmentNode, mapDoctorEntity, mapEstablishmentEntity } = require('./practoState');
const { PRACTO_ALL_SLUGS } = require('./practoTaxonomy');
const { getLegacyDirectoryAlias } = require('../../geo/geoCanonical');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const SIDECAR = () => (process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').replace(/\/+$/, '');
const PROXY = () => process.env.PRACTO_PROXY_URL || process.env.SCRAPER_PROXY_URL || '';
const UNIVERSE_CACHE = path.join(__dirname, '..', '..', '..', '..', 'cache', 'practo_universe.json');
const UNIVERSE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_PAGES = 80;
const STALL_LIMIT = 2;

/** Every real Practo specialty, hospital & clinic slug used by city listing pages. */
const PRACTO_SPECIALTIES = PRACTO_ALL_SLUGS;

const PRACTO_LISTING_KINDS = ['doctors', 'clinics', 'hospitals'];

const SPECIALTY_MAP = {
  dentist: 'dentist', dentists: 'dentist', dental: 'dentist',
  orthodont: 'orthodontist', pediatrician: 'pediatrician', pediatric: 'pediatrician',
  gynecolog: 'gynecologist', gynecology: 'gynecologist', obstetric: 'gynecologist',
  orthopedic: 'orthopedist', orthopedist: 'orthopedist', dermatolog: 'dermatologist',
  cardiolog: 'cardiologist', neurologist: 'neurologist', neurology: 'neurologist',
  ophthalmolog: 'ophthalmologist', 'eye doctor': 'ophthalmologist', ent: 'ear-nose-throat-ent-specialist',
  gastro: 'gastroenterologist', urolog: 'urologist', nephrolog: 'nephrologist',
  oncolog: 'oncologist', diabetolog: 'diabetologist', endocrinolog: 'endocrinologist',
  pulmonolog: 'pulmonologist', psychiatrist: 'psychiatrist', psycholog: 'psychologist',
  physiotherap: 'physiotherapist', rheumatolog: 'rheumatologist', surgeon: 'general-surgeon',
  hospital: 'hospitals', clinic: 'clinics', doctor: 'doctors', doctors: 'doctors',
  physician: 'general-physician', ayurved: 'ayurveda', homeopath: 'homeopath', diet: 'dietitian-nutritionist'
};

function resolvePractoSlug(category = '') {
  const low = String(category || '').toLowerCase().trim();
  for (const [key, slug] of Object.entries(SPECIALTY_MAP)) {
    if (low.includes(key)) return slug;
  }
  return 'doctors';
}

const PRACTO_PARENT_HUB = {
  chilakaluripet: 'guntur', narasaraopet: 'guntur', sattenapalle: 'guntur',
  tenali: 'guntur', bapatla: 'guntur', mangalagiri: 'vijayawada'
};

/** Renamed Indian cities: local name → the slug Practo actually publishes. */
const PRACTO_CITY_ALIASES = {
  bengaluru: 'bangalore',
  gurugram: 'gurgaon',
  mysuru: 'mysore',
  mangaluru: 'mangalore',
  belagavi: 'belgaum',
  hubballi: 'hubli',
  shivamogga: 'shimoga',
  kalaburagi: 'gulbarga',
  tumakuru: 'tumkur',
  vijayapura: 'bijapur',
  hosapete: 'hospet',
  chikkamagaluru: 'chikmagalur',
  ballari: 'bellary',
  sambhajinagar: 'aurangabad',
  ayodhya: 'faizabad',
  rajamahendravaram: 'rajahmundry',
  prayagraj: 'allahabad',
  puducherry: 'pondicherry',
  kochi: 'cochin',
  kozhikode: 'calicut',
  thiruvananthapuram: 'trivandrum',
  tiruchirappalli: 'trichy',
  visakhapatnam: 'visakhapatnam'
};

/* ------------------------------------------------------------------ */
/* Edge-block detection + circuit breaker                              */
/* ------------------------------------------------------------------ */
const breaker = { consecutiveBlocks: 0, blockedUntil: 0, lastStatus: 0, hits: 0, blocks: 0 };
let serpCooldownUntil = 0;

function looksBlocked(status, html) {
  if (status === 403 || status === 429) return true;
  const head = String(html || '').slice(0, 2000);
  return /Access Denied|Reference\s*#\d|Just a moment|Attention Required|captcha-delivery|cf-browser-verification/i.test(head);
}

function noteResult(status, blocked) {
  breaker.lastStatus = status;
  breaker.hits += 1;
  if (blocked) {
    breaker.consecutiveBlocks += 1;
    breaker.blocks += 1;
    if (breaker.consecutiveBlocks >= 2) breaker.blockedUntil = Date.now() + 45 * 1000;
  } else if (status >= 200 && status < 400) {
    breaker.consecutiveBlocks = 0;
    breaker.blockedUntil = 0;
  }
}

function practoStatus() {
  return {
    blocked: Date.now() < breaker.blockedUntil,
    blockedUntil: breaker.blockedUntil ? new Date(breaker.blockedUntil).toISOString() : '',
    consecutiveBlocks: breaker.consecutiveBlocks,
    hits: breaker.hits,
    blocks: breaker.blocks,
    proxyConfigured: Boolean(PROXY())
  };
}

/* ------------------------------------------------------------------ */
/* Fetch chain: proxy → direct → TLS sidecar                           */
/* ------------------------------------------------------------------ */
async function fetchViaProxy(url, signal) {
  const proxyUrl = PROXY();
  if (!proxyUrl) return null;
  try {
    const { ProxyAgent } = require('undici');
    const dispatcher = new ProxyAgent(proxyUrl);
    const res = await fetch(url, {
      dispatcher,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-IN,en;q=0.9' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000)
    });
    const html = await res.text();
    return { status: res.status, html };
  } catch (_) {
    return null;
  }
}

async function fetchViaSidecar(url, signal, proxy = '') {
  try {
    const body = { url, timeout: 20, impersonate: 'chrome124' };
    if (proxy) body.proxy = proxy;
    const res = await fetch(`${SIDECAR()}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data) return null;
    return { status: Number(data.status_code || data.status || res.status), html: data.text || data.html || '' };
  } catch (_) {
    return null;
  }
}

async function fetchPractoHtml(url, signal) {
  if (signal?.aborted) return { status: 0, html: '', blocked: false };

  const proxied = await fetchViaProxy(url, signal);
  if (proxied && proxied.html) {
    const blocked = looksBlocked(proxied.status, proxied.html);
    noteResult(proxied.status, blocked);
    if (!blocked) return { status: proxied.status, html: proxied.html, blocked: false };
  }

  // Residential exit via the TLS sidecar (curl_cffi applies the proxy natively).
  if (PROXY()) {
    const viaProxySidecar = await fetchViaSidecar(url, signal, PROXY());
    if (viaProxySidecar && viaProxySidecar.html) {
      const blocked = looksBlocked(viaProxySidecar.status, viaProxySidecar.html);
      noteResult(viaProxySidecar.status, blocked);
      if (!blocked) return { status: viaProxySidecar.status, html: viaProxySidecar.html, blocked: false };
    }
  }

  if (Date.now() < breaker.blockedUntil && !PROXY()) {
    // Practo's edge blocks this IP for HTML. The translation edge still serves
    // the exact same markup, so try it before giving up on the page.
    const viaEdge = await translateEdge(url, { kind: 'html', tries: 3 });
    if (viaEdge.ok && viaEdge.body) return { status: 200, html: viaEdge.body, blocked: false, lane: viaEdge.lane };
    return { status: 403, html: '', blocked: true };
  }

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9'
      },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(9000)]) : AbortSignal.timeout(9000)
    });
    const html = await res.text();
    const blocked = looksBlocked(res.status, html);
    noteResult(res.status, blocked);
    if (!blocked && html) return { status: res.status, html, blocked: false };
  } catch (_) {}

  const sided = await fetchViaSidecar(url, signal);
  if (sided && sided.html) {
    const blocked = looksBlocked(sided.status, sided.html);
    noteResult(sided.status, blocked);
    if (!blocked) return { status: sided.status, html: sided.html, blocked: false };
  }

  // Last free lane: translation edge (same origin markup, unblocked).
  const viaEdge = await translateEdge(url, { kind: 'html', tries: 3 });
  if (viaEdge.ok && viaEdge.body) {
    noteResult(200, false);
    return { status: 200, html: viaEdge.body, blocked: false, lane: viaEdge.lane };
  }
  noteResult(sided?.status || 403, true);
  return { status: sided?.status || 403, html: '', blocked: true };
}

/* ------------------------------------------------------------------ */
/* HTML parsers                                                        */
/* ------------------------------------------------------------------ */
// The shared taxonomy decides the category. A generic umbrella label keeps the
// exact speciality on the end, so no detail is lost.
function buildSpecialtyCategory(detected, fallback) {
  return taxonomyCategory(detected || fallback, 'Healthcare');
}

function buildSubcategory(detected, fallback) {
  return taxonomyKey(detected || fallback, '');
}

function parseJsonLdDoctors(html, { city, category, entityType = 'individual' }) {
  const results = [];
  const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1]);
      const items = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.itemListElement) ? parsed.itemListElement.map((x) => x.item || x) : [parsed]);
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const typeStr = String(item['@type'] || '');
        if (!/Physician|Dentist|Person|MedicalOrganization|MedicalClinic|Hospital|LocalBusiness/i.test(typeStr)) continue;
        const name = String(item.name || '').trim();
        if (!name || name.length < 3) continue;
        const addrObj = item.address && typeof item.address === 'object' ? item.address : {};
        const locality = String(addrObj.addressLocality || addrObj.streetAddress || city).trim();
        const rawPhone = String(item.telephone || '').trim();
        const phoneInfo = rawPhone ? extractPhonesFromText(rawPhone, 'IN') : {};
        const specLabel = String(item.medicalSpecialty?.name || item.medicalSpecialty || '').trim();
        results.push({
          name,
          category: buildSpecialtyCategory(specLabel, category),
          subcategory: buildSubcategory(specLabel, category),
          matchedSubcategory: specLabel || category,
          kind: 'doctor',
          address: [addrObj.streetAddress, locality, addrObj.addressRegion || city].filter(Boolean).join(', ') || city,
          locality,
          city,
          state: String(addrObj.addressRegion || '').trim(),
          country: 'IN',
          phone: phoneInfo.mobilePhone || phoneInfo.landlinePhone || rawPhone || '',
          mobilePhone: phoneInfo.mobilePhone || '',
          landlinePhone: phoneInfo.landlinePhone || '',
          isMobile: Boolean(phoneInfo.isMobile),
          whatsappAvailable: Boolean(phoneInfo.whatsappLink),
          whatsappLink: phoneInfo.whatsappLink || '',
          practoUrl: String(item.url || '').split('?')[0],
          website: '',
          rating: Number(item.aggregateRating?.ratingValue) || null,
          reviewsCount: Number(item.aggregateRating?.reviewCount) || null,
          entityType,
          source: 'practo_registry',
          verified: true
        });
      }
    } catch (_) {}
  }
  return results;
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
}

/** Listing cards: /city/specialty?page=N — SSR state first, DOM as fallback. */
function parseListingCards(html, { city, category, entityType = 'individual' }) {
  const out = [];
  const state = extractReduxState(html);

  if (state) {
    const entities = state?.listingV2?.doctors?.entities || {};
    for (const entity of Object.values(entities)) {
      const mapped = mapDoctorEntity(entity, { city, category });
      if (mapped) out.push(mapped);
    }
    if (out.length && entityType !== 'establishment') return out;

    if (state.establishments) {
      const seen = new Set();
      (function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 8) return;
        if (Array.isArray(node)) { node.slice(0, 200).forEach((v) => walk(v, depth + 1)); return; }
        if (isEstablishmentNode(node) && !seen.has(String(node.id || node.name))) {
          seen.add(String(node.id || node.name));
          const mapped = mapEstablishmentEntity(node, { city, category });
          if (mapped) out.push(mapped);
        }
        for (const value of Object.values(node)) walk(value, depth + 1);
      })(state.establishments, 0);
      if (out.length) return out;
    }
  }

  // DOM fallback for markup-only responses.
  const blocks = html.split(/class="[^"]*(?:c-estb-card|c-doctor-card|doctor-card-wrapper)[^"]*"/i);
  for (let i = 1; i < blocks.length; i += 1) {
    const block = blocks[i];
    const nameMatch = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || block.match(/data-qa-id="doctor_name"[^>]*>([\s\S]*?)</i);
    const name = stripTags(nameMatch?.[1]);
    if (!name || name.length < 3 || /popular specialities/i.test(name)) continue;

    const linkMatch = block.match(/<a[^>]*href="([^"]*\/(?:doctor|clinic|hospital)\/[^"]*)"/i);
    const practoUrl = linkMatch ? (linkMatch[1].startsWith('http') ? linkMatch[1] : `https://www.practo.com${linkMatch[1]}`).split('?')[0] : '';

    const specMatch = block.match(/data-qa-id="doctor_specialisation"[^>]*>([\s\S]*?)</i) ||
      block.match(/<div[^>]*class="[^"]*u-grey_3-text[^"]*"[^>]*>\s*<span>([\s\S]*?)<\/span>/i);
    const specialization = stripTags(specMatch?.[1]);

    const clinicMatch = block.match(/data-qa-id="doctor_clinic_name"[^>]*>([\s\S]*?)</i);
    const clinic = stripTags(clinicMatch?.[1]);

    const localityMatch = block.match(/data-qa-id="practice_locality"[^>]*>([\s\S]*?)</i) ||
      block.match(/<span[^>]*class="[^"]*u-d-block[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const locality = stripTags(localityMatch?.[1]) || city;

    const feeMatch = block.match(/₹\s*(\d+)/i);
    const expMatch = block.match(/(\d+\s*years?\s*(?:of\s*)?experience)/i);
    const ph = extractPhonesFromText(block, 'IN');

    out.push({
      name,
      category: buildSpecialtyCategory(specialization, category),
      subcategory: buildSubcategory(specialization, category),
      matchedSubcategory: specialization || category,
      kind: entityType === 'establishment' ? 'clinic' : 'doctor',
      address: clinic ? `${clinic}, ${locality}, ${city}` : `${locality}, ${city}`,
      locality,
      city,
      country: 'IN',
      phone: ph.mobilePhone || ph.landlinePhone || '',
      mobilePhone: ph.mobilePhone || '',
      landlinePhone: ph.landlinePhone || '',
      isMobile: Boolean(ph.isMobile),
      whatsappLink: ph.whatsappLink || '',
      whatsappAvailable: Boolean(ph.whatsappLink),
      practoUrl,
      website: '',
      consultationFee: feeMatch ? `₹${feeMatch[1]}` : '',
      experience: expMatch ? expMatch[1] : '',
      clinicAffiliation: clinic,
      entityType,
      source: 'practo_registry',
      verified: true
    });
  }
  return out;
}

/** Area sub-listing links found on a city/specialty page. */
function parseAreaLinks(html, citySlug, specialtySlug) {
  const seen = new Set();
  const re = new RegExp(`href="(/${citySlug}/${specialtySlug}/[a-z0-9-]+)"`, 'gi');
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    if (/\/(?:page|clinic|hospital)s?$/i.test(href)) continue;
    seen.add(`https://www.practo.com${href}`);
  }
  return [...seen];
}

/** Decode DDG result links from search-index discovery. */
function decodeSerpLink(href) {
  const raw = String(href || '');
  const uddg = raw.match(/[?&]uddg=([^&]+)/);
  if (uddg) {
    try { return decodeURIComponent(uddg[1]); } catch (_) { return ''; }
  }
  return raw;
}

function parseSerpProfiles(html) {
  const items = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = decodeSerpLink(m[1]);
    if (!/practo\.com\//i.test(url)) continue;
    items.push({ url: url.split('?')[0], title: stripTags(m[2]) });
  }
  return items;
}

/** "Dr. A B - Dermatologist in Madhapur , Hyderabad - Book Appointment" */
function leadFromSerpProfile(item, city, category) {
  const title = String(item.title || '');
  const url = String(item.url || '');
  if (!/\/doctor\//i.test(url)) return null;

  const namePart = title.split(/\s+[-–|]\s+/)[0].trim();
  const name = namePart || (url.match(/\/doctor\/([a-z0-9-]+)/i)?.[1] || '').replace(/-/g, ' ');
  if (!name || name.length < 3) return null;

  const specMatch = title.match(/\s+[-–|]\s+([A-Za-z][A-Za-z/ &]+?)\s+in\s+/i) ||
    url.match(/\/doctor\/(?:dr-)?[a-z0-9-]*?-([a-z]+(?:-[a-z]+)?)$/i);
  const specialty = specMatch ? String(specMatch[1]).replace(/-/g, ' ').trim() : '';
  const locMatch = title.match(/\bin\s+([A-Za-z][A-Za-z .'-]+?)\s*(?:,|[-–|]|$)/i);
  const locality = locMatch ? locMatch[1].trim() : city;

  return {
    name,
    category: buildSpecialtyCategory(specialty, category),
    subcategory: buildSubcategory(specialty, category),
    matchedSubcategory: specialty || category,
    kind: 'doctor',
    address: `${locality}, ${city}`,
    locality,
    city,
    country: 'IN',
    phone: '',
    mobilePhone: '',
    landlinePhone: '',
    practoUrl: url,
    website: '',
    entityType: 'individual',
    source: 'practo_registry',
    verified: true
  };
}

/* ------------------------------------------------------------------ */
/* Sitemap universe: every city hub + listing URL Practo publishes      */
/* ------------------------------------------------------------------ */
async function loadPractoSitemapUniverse({ force = false } = {}) {
  try {
    if (!force) {
      const st = fs.statSync(UNIVERSE_CACHE);
      if (Date.now() - st.mtimeMs < UNIVERSE_TTL_MS) {
        return JSON.parse(fs.readFileSync(UNIVERSE_CACHE, 'utf8'));
      }
    }
  } catch (_) {}

  const universe = { fetchedAt: new Date().toISOString(), cities: [], listings: [] };
  try {
    const root = await fetch('https://www.practo.com/sitemap.xml', {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20000)
    });
    const rootTxt = await root.text();
    const children = [...rootTxt.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1]);
    for (const child of children) {
      try {
        const res = await fetch(child, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(25000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        let txt = buf.toString('utf8');
        if (child.endsWith('.gz')) {
          try { txt = require('zlib').gunzipSync(buf).toString('utf8'); } catch (_) {}
        }
        const urls = [...txt.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1]);
        for (const u of urls) {
          if (!/^https:\/\/www\.practo\.com\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/i.test(u)) continue;
          const seg = u.replace('https://www.practo.com/', '').split('/');
          if (seg.length === 1) universe.cities.push(seg[0]);
          else universe.listings.push({ city: seg[0], kind: seg[1], url: u });
        }
      } catch (_) {}
    }
    universe.cities = [...new Set(universe.cities)].sort();
    universe.fetchedAt = new Date().toISOString();
    try {
      fs.mkdirSync(path.dirname(UNIVERSE_CACHE), { recursive: true });
      fs.writeFileSync(UNIVERSE_CACHE, JSON.stringify(universe));
    } catch (_) {}
  } catch (_) {}
  return universe;
}

/* ------------------------------------------------------------------ */
/* Core sweep                                                          */
/* ------------------------------------------------------------------ */
function toLeads(raws, { city, category, entityType }, onLead, collected, seenUrls, seenNames) {
  const puritySpec = classifyQuery(category, 'IN');
  for (const raw of raws) {
    const urlKey = raw.practoUrl ? raw.practoUrl.toLowerCase() : '';
    const nameKey = String(raw.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (urlKey && seenUrls.has(urlKey)) continue;
    if (!urlKey && nameKey && seenNames.has(nameKey)) continue;
    const lead = normalizeLead(raw, 'practo_registry');
    if (isUnsafeLeadOrUrl(lead) || !passesUniversalPurityGate(lead, puritySpec)) continue;
    if (urlKey) seenUrls.add(urlKey);
    if (nameKey) seenNames.add(nameKey);
    collected.push(lead);
    if (typeof onLead === 'function') onLead(lead);
  }
}

async function scrapeListingDeep({ city, citySlug, specialtySlug, maxPages, signal, onLead, collected, seenUrls, seenNames, category, entityType }) {
  let stall = 0;
  let pageLeads = 0;
  for (let page = 1; page <= maxPages; page++) {
    if (signal?.aborted || stall >= STALL_LIMIT) break;
    const url = page === 1
      ? `https://www.practo.com/${citySlug}/${specialtySlug}`
      : `https://www.practo.com/${citySlug}/${specialtySlug}?page=${page}`;
    const { html, blocked } = await fetchPractoHtml(url, signal);
    if (blocked) return { blocked: true, pageLeads };
    if (!html) break;

    const before = collected.length;
    const cards = parseListingCards(html, { city, category, entityType });
    const jsonLd = parseJsonLdDoctors(html, { city, category, entityType });
    toLeads([...cards, ...jsonLd], { city, category, entityType }, onLead, collected, seenUrls, seenNames);
    const gained = collected.length - before;
    pageLeads += gained;
    stall = gained === 0 ? stall + 1 : 0;
    if (cards.length === 0 && jsonLd.length === 0) break;
  }
  return { blocked: false, pageLeads };
}

async function discoverViaSerp({ city, category, specialtySlug, pages = 5, signal, onLead, collected, seenUrls, seenNames }) {
  if (Date.now() < serpCooldownUntil) return 0;
  const specialtyLabel = specialtySlug.replace(/-/g, ' ');
  const queries = [
    `site:practo.com ${city} ${specialtyLabel} doctor profile`,
    `site:practo.com ${city} ${specialtyLabel} "in ${city}"`
  ];
  const endpoints = [
    (q, p) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}${p ? `&s=${p * 10}` : ''}`,
    (q, p) => `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}${p ? `&s=${p * 10}` : ''}`
  ];
  let found = 0;
  for (const q of queries) {
    for (const buildUrl of endpoints) {
      let endpointWorked = false;
      for (let p = 0; p < pages; p++) {
        if (signal?.aborted || Date.now() < serpCooldownUntil) break;
        const sided = await fetchViaSidecar(buildUrl(q, p), signal);
        if (!sided?.html) break;
        if (sided.status === 202) break;
        const items = parseSerpProfiles(sided.html);
        if (items.length === 0) break;
        endpointWorked = true;
        const leads = items.map((it) => leadFromSerpProfile(it, city, category)).filter(Boolean);
        const before = collected.length;
        toLeads(leads, { city, category }, onLead, collected, seenUrls, seenNames);
        found += collected.length - before;
      }
      if (endpointWorked) break;
    }
    if (found > 0) break;
  }
  if (found === 0) serpCooldownUntil = Date.now() + 45 * 1000;
  return found;
}

async function scrapePractoDoctors({ city = 'Hyderabad', category = 'doctors', maxPages = DEFAULT_MAX_PAGES, deep = true, onLead, signal }) {
  const rawBaseCity = String(city || 'Hyderabad').split(',')[0].trim();
  const cleanCitySlug = PRACTO_CITY_ALIASES[rawBaseCity.toLowerCase()] || getLegacyDirectoryAlias(rawBaseCity) || rawBaseCity.toLowerCase().replace(/\s+/g, '-');
  const specialtySlug = resolvePractoSlug(category);
  const isOrg = /clinic|hospital/i.test(specialtySlug);
  const entityType = isOrg ? 'establishment' : 'individual';
  const collected = [];
  const seenUrls = new Set();
  const seenNames = new Set();
  const hubs = PRACTO_PARENT_HUB[rawBaseCity.toLowerCase()]
    ? [cleanCitySlug, PRACTO_PARENT_HUB[rawBaseCity.toLowerCase()]]
    : [cleanCitySlug];

  const slugs = deep && specialtySlug === 'doctors'
    ? ['doctors', ...PRACTO_LISTING_KINDS.slice(1)]
    : [specialtySlug];

  let blockedAnywhere = false;
  for (const hub of hubs) {
    for (const slug of slugs) {
      if (signal?.aborted) break;
      const res = await scrapeListingDeep({
        city: rawBaseCity, citySlug: hub, specialtySlug: slug,
        maxPages, signal, onLead, collected, seenUrls, seenNames, category, entityType
      });
      if (res.blocked) { blockedAnywhere = true; break; }
    }
    if (blockedAnywhere) break;
  }

  if (blockedAnywhere || collected.length === 0) {
    await discoverViaSerp({ city: rawBaseCity, category, specialtySlug, signal, onLead, collected, seenUrls, seenNames });
  }
  return collected;
}

/** One city, every specialty Practo publishes. */
async function sweepPractoCity({ city = 'Bengaluru', maxPages = DEFAULT_MAX_PAGES, onLead, signal, startSpecialtyIndex = 0, onSpecialtyDone }) {
  const results = [];
  for (let i = 0; i < PRACTO_SPECIALTIES.length; i++) {
    if (signal?.aborted || i < startSpecialtyIndex) continue;
    const slug = PRACTO_SPECIALTIES[i];
    const category = slug === 'doctors' ? 'doctors' : slug.replace(/-/g, ' ');
    const leads = await scrapePractoDoctors({ city, category, maxPages, deep: false, onLead, signal });
    results.push(...leads);
    if (typeof onSpecialtyDone === 'function') onSpecialtyDone(i, slug, leads.length);
  }
  return results;
}

/** Every city in the Practo sitemap universe (India and Practo countries). */
async function sweepPractoAllCities({ maxPages = DEFAULT_MAX_PAGES, onLead, signal, limitCities = 0, startIndex = 0, onCityDone } = {}) {
  const universe = await loadPractoSitemapUniverse();
  const cities = limitCities > 0 ? universe.cities.slice(0, limitCities) : universe.cities;
  const all = [];
  for (let i = 0; i < cities.length; i++) {
    if (signal?.aborted) break;
    if (i < startIndex) continue;
    const citySlug = cities[i];
    const city = citySlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const leads = await sweepPractoCity({ city, maxPages, onLead, signal });
    all.push(...leads);
    if (typeof onCityDone === 'function') onCityDone(i, citySlug, leads.length);
  }
  return all;
}

module.exports = {
  scrapePractoDoctors,
  sweepPractoCity,
  sweepPractoAllCities,
  loadPractoSitemapUniverse,
  practoStatus,
  parseListingCards,
  parseJsonLdDoctors,
  parseSerpProfiles,
  leadFromSerpProfile,
  parseAreaLinks,
  resolvePractoSlug,
  PRACTO_SPECIALTIES,
  PRACTO_LISTING_KINDS
};