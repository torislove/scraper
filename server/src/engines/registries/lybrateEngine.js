'use strict';

/**
 * server/src/engines/registries/lybrateEngine.js
 * Sovereign Lybrate Doctor & Clinic Engine (India).
 *
 * Lybrate publishes schema.org Physician/LocalBusiness JSON-LD on every city
 * and area listing page, plus a `totalCount`. Pagination via `?page=N` is
 * CDN-cached to page 1 for anonymous clients, so exhaustive coverage walks the
 * area sub-listings (`/<city>/<specialty>/<area>-<city>`) that the page links.
 *
 * Zero API keys, zero Chromium, native HTTP only.
 */

const { normalizeLead } = require('../contract');
const { extractPhonesFromText } = require('../phoneUtils');
const { isUnsafeLeadOrUrl } = require('../../taxonomy/safetyFilter');
const { classifyQuery, passesUniversalPurityGate } = require('../../taxonomy/classifier');
const { getLegacyDirectoryAlias } = require('../../geo/geoCanonical');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const SIDECAR = () => (process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').replace(/\/+$/, '');
const MAX_AREAS = 90;
const AREA_CONCURRENCY = 3;

const LYBRATE_SPECIALTIES = [
  'dentist', 'dermatologist', 'gynecologist', 'pediatrician', 'general-physician',
  'orthopedist', 'cardiologist', 'psychiatrist', 'ophthalmologist', 'ent-specialist',
  'gastroenterologist', 'urologist', 'endocrinologist', 'oncologist', 'neurologist',
  'physiotherapist', 'dietician', 'homeopath', 'ayurveda', 'cosmetic-surgeon',
  'hospital', 'clinic'
];

const LYBRATE_CITY_ALIASES = {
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
  prayagraj: 'allahabad',
  puducherry: 'pondicherry',
  kochi: 'cochin',
  kozhikode: 'calicut',
  thiruvananthapuram: 'trivandrum',
  tiruchirappalli: 'trichy'
};

const SPECIALTY_MAP = {
  dentist: 'dentist', dental: 'dentist', orthodont: 'orthodontist',
  dermatolog: 'dermatologist', gynecolog: 'gynecologist', gynecology: 'gynecologist',
  pediatric: 'pediatrician', paediatric: 'pediatrician', physician: 'general-physician',
  orthopedic: 'orthopedist', orthopedist: 'orthopedist', cardiolog: 'cardiologist',
  psychiatrist: 'psychiatrist', psycholog: 'psychiatrist', ophthalmolog: 'ophthalmologist',
  'eye doctor': 'ophthalmologist', ent: 'ent-specialist', gastro: 'gastroenterologist',
  urolog: 'urologist', endocrinolog: 'endocrinologist', oncolog: 'oncologist',
  neurolog: 'neurologist', physiotherap: 'physiotherapist', diet: 'dietician',
  homeopath: 'homeopath', ayurved: 'ayurveda', surgeon: 'cosmetic-surgeon',
  doctor: 'general-physician', hospital: 'hospital', clinic: 'clinic'
};

function resolveLybrateSlug(category = '') {
  const low = String(category || '').toLowerCase().trim();
  for (const [key, slug] of Object.entries(SPECIALTY_MAP)) {
    if (low.includes(key)) return slug;
  }
  return 'general-physician';
}

async function fetchHtml(url, signal) {
  if (signal?.aborted) return '';
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-IN,en;q=0.9' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000)
    });
    if (res.ok) {
      const txt = await res.text();
      if (txt && /application\/ld\+json/i.test(txt)) return txt;
    }
  } catch (_) {}

  try {
    const res = await fetch(`${SIDECAR()}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, timeout: 18 }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000)
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => null);
    return data?.text || data?.html || '';
  } catch (_) {
    return '';
  }
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Parse schema.org Physician / LocalBusiness JSON-LD blocks.
 * Returns raw lead objects (not yet normalized).
 */
function parseLybrateJsonLd(html, { city, category, citySlug = '' }) {
  const out = [];
  const targetCitySlug = String(citySlug || city || '').toLowerCase().replace(/\s+/g, '-');
  const ldRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = ldRe.exec(html)) !== null) {
    let parsed;
    try { parsed = JSON.parse(m[1]); } catch (_) { continue; }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const node of nodes) {
      const type = String(node?.['@type'] || '');
      if (!/Physician|Dentist|MedicalClinic|Hospital|LocalBusiness|Person/i.test(type)) continue;
      const name = stripTags(node.name);
      if (!name || name.length < 3 || /^(?:dentists?|doctors?|clinics?|hospitals?)$/i.test(name)) continue;

      // Only keep entries whose profile URL lives in this city's listing tree;
      // Lybrate injects cross-city promos into city pages.
      const profileUrl = String(node.url || '').split('?')[0];
      if (!/lybrate\.com\//i.test(profileUrl)) continue;
      if (!/\/(?:doctor|clinic|hospital)\//i.test(profileUrl)) continue;
      if (targetCitySlug && !profileUrl.toLowerCase().includes(`/${targetCitySlug}/`)) continue;

      const addrList = Array.isArray(node.address) ? node.address : (node.address ? [node.address] : []);
      const addr = addrList.find((a) => a && typeof a === 'object') || {};
      const locality = stripTags(addr.addressLocality || addr.addressRegion || city);
      const region = stripTags(addr.addressRegion || '');
      const street = stripTags(addr.streetAddress || '');
      const pincode = stripTags(addr.postalCode || '');

      const geo = node.geo || {};
      const lat = Number(geo.latitude);
      const lng = Number(geo.longitude);

      const specialty = stripTags(node.medicalSpecialty?.name || node.medicalSpecialty || '');
      const isOrg = /MedicalClinic|Hospital|LocalBusiness/i.test(type);
      const priceRange = stripTags(node.priceRange || '');
      const fee = (priceRange.match(/(\d{2,6})/) || [])[1] || '';

      out.push({
        name,
        category: specialty ? `${specialty} · Doctors & Medical Practitioners` : 'Doctors & Medical Practitioners',
        matchedSubcategory: specialty || category,
        address: [street, locality, region, pincode].filter(Boolean).join(', ') || city,
        locality: locality || city,
        city,
        state: region,
        pincode,
        country: 'IN',
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null,
        consultationFee: fee ? `₹${fee}` : '',
        profileUrl,
        photo: String(node.image || ''),
        rating: Number(node.aggregateRating?.ratingValue) || null,
        reviewsCount: Number(node.aggregateRating?.reviewCount) || null,
        entityType: isOrg ? 'establishment' : 'individual',
        source: 'lybrate_registry',
        verified: true
      });
    }
  }
  return out;
}

/** Area sub-listing URLs linked from a city/specialty page. */
function parseLybrateAreaLinks(html, citySlug, specialtySlug) {
  const seen = new Set();
  const re = new RegExp(`href="(?:https://www\\.lybrate\\.com)?(/${citySlug}/${specialtySlug}/[a-z0-9-]+)"`, 'gi');
  let m;
  while ((m = re.exec(html)) !== null) {
    if (seen.size >= MAX_AREAS) break;
    seen.add(`https://www.lybrate.com${m[1]}`);
  }
  return [...seen];
}

function totalCountFrom(html) {
  const m = String(html || '').match(/"totalCount"\s*:\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
}

function toLeads(raws, category, onLead, collected, seenKeys) {
  const puritySpec = classifyQuery(category, 'IN');
  for (const raw of raws) {
    const key = (raw.profileUrl || `${raw.name}|${raw.locality}`).toLowerCase();
    if (seenKeys.has(key)) continue;
    const lead = normalizeLead(raw, 'lybrate_registry');
    if (isUnsafeLeadOrUrl(lead) || !passesUniversalPurityGate(lead, puritySpec)) continue;
    seenKeys.add(key);
    collected.push(lead);
    if (typeof onLead === 'function') onLead(lead);
  }
}

async function mapLimited(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const next = queue.shift();
      await worker(next);
    }
  });
  await Promise.all(runners);
}

/**
 * Deep sweep: city hub + every linked area listing page.
 * `maxAreas` bounds the walk; 0 = all linked areas.
 */
async function scrapeLybrateDoctors({
  city = 'Hyderabad',
  category = 'doctors',
  maxAreas = MAX_AREAS,
  onLead,
  signal
}) {
  const rawBaseCity = String(city || 'Hyderabad').split(',')[0].trim();
  const citySlug = LYBRATE_CITY_ALIASES[rawBaseCity.toLowerCase()] || getLegacyDirectoryAlias(rawBaseCity) || rawBaseCity.toLowerCase().replace(/\s+/g, '-');
  const specialtySlug = resolveLybrateSlug(category);
  const collected = [];
  const seenKeys = new Set();
  const hubUrl = `https://www.lybrate.com/${citySlug}/${specialtySlug}`;

  const hubHtml = await fetchHtml(hubUrl, signal);
  if (!hubHtml) return collected;
  const total = totalCountFrom(hubHtml);
  toLeads(parseLybrateJsonLd(hubHtml, { city: rawBaseCity, category, citySlug }), category, onLead, collected, seenKeys);

  let areas = parseLybrateAreaLinks(hubHtml, citySlug, specialtySlug);
  if (maxAreas > 0) areas = areas.slice(0, maxAreas);

  await mapLimited(areas, AREA_CONCURRENCY, async (areaUrl) => {
    if (signal?.aborted) return;
    const html = await fetchHtml(areaUrl, signal);
    if (!html) return;
    toLeads(parseLybrateJsonLd(html, { city: rawBaseCity, category, citySlug }), category, onLead, collected, seenKeys);
  });

  if (typeof onLead === 'function') onLead.__lybrateTotal = total;
  // Bounded Google Maps phone rescue for phone-less Lybrate doctor listings
  const phoneless = collected.filter((l) => !l.phone && !l.mobilePhone && !l.landlinePhone).slice(0, 10);
  if (phoneless.length > 0 && !signal?.aborted) {
    try {
      const { lookupPlaceInGoogleMaps } = require('../gmapDirect');
      await mapLimited(phoneless, 4, async (lead) => {
        if (signal?.aborted) return;
        const found = await lookupPlaceInGoogleMaps({ name: lead.name, locality: lead.locality, city: rawBaseCity, country: 'IN' }).catch(() => null);
        if (found && (found.phone || found.mobilePhone || found.landlinePhone)) {
          lead.phone = found.phone || lead.phone;
          lead.mobilePhone = found.mobilePhone || lead.mobilePhone;
          lead.landlinePhone = found.landlinePhone || lead.landlinePhone;
          lead.isMobile = Boolean(found.isMobile || lead.isMobile);
          lead.whatsappLink = found.whatsappLink || lead.whatsappLink;
          lead.website = lead.website || found.website || '';
          lead.verified = true;
          if (typeof onLead === 'function') onLead(lead);
        }
      });
    } catch (_) {}
  }
  return collected;
}

/** Every Lybrate specialty for one city. */
async function sweepLybrateCity({ city = 'Hyderabad', onLead, signal }) {
  const all = [];
  for (const slug of LYBRATE_SPECIALTIES) {
    if (signal?.aborted) break;
    const category = slug.replace(/-/g, ' ');
    const leads = await scrapeLybrateDoctors({ city, category, onLead, signal });
    all.push(...leads);
  }
  return all;
}

module.exports = {
  scrapeLybrateDoctors,
  sweepLybrateCity,
  parseLybrateJsonLd,
  parseLybrateAreaLinks,
  resolveLybrateSlug,
  LYBRATE_SPECIALTIES,
  LYBRATE_CITY_ALIASES
};