'use strict';

/**
 * engines/sulekha/index.js
 * Sulekha (IN) directory scraper via the TLS sidecar (:5003/fetch).
 * Parses server-rendered business cards: businessName, tel: link, category chip and area.
 */

const http = require('http');
const { normalizeLead } = require('../contract');
const { parsePhoneDetails } = require('../phoneUtils');
const { serpSemaphore, localHttpAgent } = require('../../services/concurrency');
const { getLegacyDirectoryAlias } = require('../../geo/geoCanonical');

const CARD_SPLIT_RE = /businessId="(\d+)"[^>]*?businessName="([^"]*)"/g;
const TEL_RE = /href="tel:([^"]+)"/i;
const RATING_RE = /([345]\.\d)\s*(?:\/\s*5)?/;
const CHIP_RE = /bg-gray-100 inline leading-6 p-1 px-2 py-0 rounded text-gray-600">([^<]{2,60})</g;

function toSlug(s) {
  return String(s || '').toLowerCase().trim().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const SULEKHA_SIDECAR = new URL(process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003');
function fetchViaSidecar(url, timeoutMs = 16000) {
  return serpSemaphore.run(() => new Promise((resolve) => {
    try {
      const payload = JSON.stringify({ url, timeout: 8 });
      const req = http.request({
        hostname: SULEKHA_SIDECAR.hostname,
        port: Number(SULEKHA_SIDECAR.port) || 5003,
        path: '/fetch',
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: timeoutMs
      }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          try { const j = JSON.parse(body); resolve(j?.text || j?.html || ''); } catch (_) { resolve(''); }
        });
      });
      req.on('error', () => resolve(''));
      req.on('timeout', () => { req.destroy(); resolve(''); });
      req.write(payload);
      req.end();
    } catch (_) { resolve(''); }
  }));
}

function decodeEntities(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();
}

function parseSulekhaCards(html, city, queryLabel) {
  const out = [];
  if (!html) return out;
  CARD_SPLIT_RE.lastIndex = 0;
  const matches = [];
  let m;
  while ((m = CARD_SPLIT_RE.exec(html)) !== null) {
    matches.push({ idx: m.index, id: m[1], name: decodeEntities(m[2]) });
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const name = cur.name;
    if (!name || name.length < 3) continue;
    const endIdx = i + 1 < matches.length ? matches[i + 1].idx : Math.min(html.length, cur.idx + 2800);
    const cardHtml = html.slice(cur.idx, endIdx);
    const before = html.slice(Math.max(0, cur.idx - 1200), cur.idx);

    const telM = cardHtml.match(TEL_RE);
    const rawTel = telM ? decodeURIComponent(telM[1]) : '';
    const info = rawTel ? parsePhoneDetails(rawTel, 'IN') : { primary: '', mobile: '', landline: '', isMobile: false, isLandline: false, whatsappLink: '' };

    let chip = '';
    let cm;
    const chipScope = cardHtml + ' ' + before;
    CHIP_RE.lastIndex = 0;
    while ((cm = CHIP_RE.exec(chipScope)) !== null) chip = decodeEntities(cm[1]);

    const areaMatch = (before + cardHtml).match(/alt="[^"]*? in ([^",]+), [^"]*"/i);
    let area = areaMatch ? decodeEntities(areaMatch[1]) : '';
    if (!area) {
      const locSpan = cardHtml.match(/(?:locality|addressLocality|city-name|sk-addr)[^>]*>([^<]{2,60})</i);
      if (locSpan) area = decodeEntities(locSpan[1]);
    }

    const rM = cardHtml.match(RATING_RE);
    const rating = rM ? Number(rM[1]) : null;
    const siteM = cardHtml.match(/href="(https?:\/\/(?!(?:www\.)?sulekha\.com|wa\.me|facebook\.com|instagram\.com|twitter\.com)[^"]{6,120})"/i);
    const website = siteM ? siteM[1] : '';

    out.push(normalizeLead({
      name,
      phone: info.primary,
      mobilePhone: info.mobile,
      landlinePhone: info.landline,
      isMobile: info.isMobile,
      isLandline: info.isLandline,
      whatsappAvailable: Boolean(info.whatsappLink),
      whatsappLink: info.whatsappLink,
      website,
      rating: Number.isFinite(rating) ? rating : null,
      address: area ? `${area}, ${city}` : city,
      locality: area || city,
      city,
      country: 'IN',
      category: chip || '',
      matchedSubcategory: queryLabel,
      source: 'sulekha_directory',
      verified: Boolean(info.primary || website)
    }, 'sulekha_directory'));
  }
  return out;
}

async function scrapeSulekha({ category, city, maxPages = 5, onLead, signal }) {
  const catSlug = toSlug(category);
  const rawBaseCity = String(city || '').split(',')[0].trim();
  const primarySlug = toSlug(city);
  const aliasCity = getLegacyDirectoryAlias(rawBaseCity);
  const citySlugs = Array.from(new Set([primarySlug, aliasCity ? toSlug(aliasCity) : ''].filter(Boolean)));
  if (!catSlug || !citySlugs.length) return [];
  const seen = new Set();
  const leads = [];
  for (const citySlug of citySlugs) {
    if (signal?.aborted) break;
    let cityAdded = 0;
    for (let page = 1; page <= maxPages; page++) {
      if (signal?.aborted) break;
      const url = page === 1
        ? `https://www.sulekha.com/${catSlug}/${citySlug}`
        : `https://www.sulekha.com/${catSlug}/${citySlug}?page=${page}`;
      let html = '';
      for (let attempt = 0; attempt < 2 && !signal?.aborted; attempt++) {
        html = await fetchViaSidecar(url, 8000);
        if (!html) {
          try {
            const { fetchChain } = require('../lanes');
            const ch = await fetchChain(url, { kind: 'html', timeout: 8000, skipSidecar: true, signal });
            if (ch.ok && ch.body) html = ch.body;
          } catch (_) {}
        }
        if (html && (html.includes('businessName=') || html.length > 50000)) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      const cards = parseSulekhaCards(html, city, category);
      let added = 0;
      for (const lead of cards) {
        const key = `${lead.name.toLowerCase()}_${(lead.mobilePhone || lead.phone || lead.locality || '').replace(/\W/g, '')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        added++;
        cityAdded++;
        leads.push(lead);
        if (typeof onLead === 'function') onLead(lead);
      }
      if (added === 0) break;
    }
    if (cityAdded > 0) break;
  }
  // Bounded Google Maps phone rescue for phone-less Sulekha cards
  const phoneless = leads.filter((l) => !l.phone && !l.mobilePhone && !l.landlinePhone).slice(0, 8);
  if (phoneless.length > 0 && !signal?.aborted) {
    try {
      const { lookupPlaceInGoogleMaps } = require('../gmapDirect');
      let idx = 0;
      const runRescue = async () => {
        while (idx < phoneless.length && !signal?.aborted) {
          const lead = phoneless[idx++];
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
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, phoneless.length) }, () => runRescue()));
    } catch (_) {}
  }
  return leads;
}

module.exports = { scrapeSulekha, parseSulekhaCards };
