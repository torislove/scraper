'use strict';

/**
 * local-engine/practoRealPhones.js
 * Finds the doctor's / clinic's OWN phone number for every Practo lead.
 *
 * Practo gives a call-tracking virtual line. The real number is published in
 * other places. This script looks in those places, in this order:
 *
 *   1. Google Maps listing  (name + area + lat/lng -> sidecar /lookup/gmap-place)
 *   2. The clinic's own website (tel: links and phone text, name must match)
 *   3. Facebook / Instagram page (contact info in the page HTML)
 *   4. Search results (Bing/Yahoo via the existing serp engine) as last resort
 *
 * Every hit keeps its source and a confidence level. A number that equals the
 * virtual line is thrown away. Nothing is guessed: a masked number stays
 * masked. Network work goes through the local TLS sidecar (port 5003).
 *
 *   node local-engine/practoRealPhones.js                  # all leads
 *   node local-engine/practoRealPhones.js --limit=20       # first 20
 *   node local-engine/practoRealPhones.js --concurrency=4
 */

const fs = require('fs');
const path = require('path');

const { lookupPlaceInGoogleMaps } = require('../server/src/engines/gmapDirect');
const { searchSerpCards } = require('../server/src/engines/serp');
const { parsePhoneDetails, isDummyPhoneDigits, isVirtualProxyInPhone } = require('../server/src/engines/phoneUtils');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const EXPORT_FILE = path.join(DATA_ROOT, 'export', 'practo-all-leads.jsonl');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const OUT_FILE = path.join(DATA_ROOT, 'export', 'practo-real-phones.jsonl');
const STATS_FILE = path.join(DATA_ROOT, 'export', 'real-phone-stats.json');
const SIDECAR = (process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').replace(/\/+$/, '');

const NAME_STOP = new Set(['dr', 'doctor', 'clinic', 'hospital', 'centre', 'center', 'care', 'the', 'and', 'of', 'pvt', 'ltd', 'private', 'limited', 'medical', 'health', 'multispeciality', 'multi', 'speciality']);

function arg(name, fallback) {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? found.split('=').slice(1).join('=') : fallback;
}

function digits10(value) {
  const d = String(value || '').replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
}

function tokens(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !NAME_STOP.has(t));
}

function nameMatches(text, lead) {
  const hay = String(text || '').toLowerCase();
  if (!hay) return false;
  const tok = tokens(lead.name);
  const city = String(lead.city || '').toLowerCase();
  const cityHit = !city || hay.includes(city);
  if (tok.length === 0) return cityHit;
  const hits = tok.filter((t) => hay.includes(t)).length;
  if (tok.length === 1) return hits === 1 && cityHit;
  return hits >= Math.min(2, tok.length) && cityHit;
}

function leadVirtualDigits(lead) {
  const set = new Set();
  for (const p of Array.isArray(lead.phonesDetail) ? lead.phonesDetail : []) {
    if (p && String(p.type) === 'virtual') set.add(digits10(p.number));
  }
  return set;
}

async function sidecarFetch(url, timeout = 12) {
  try {
    const res = await fetch(`${SIDECAR}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, timeout, unwrap: true }),
      signal: AbortSignal.timeout(timeout * 1000 + 2000)
    });
    if (!res.ok) return '';
    const data = await res.json();
    return typeof data?.text === 'string' ? data.text : '';
  } catch (_) {
    return '';
  }
}

/** tel: links + phone text from any HTML page. */
function phonesFromHtml(html) {
  const out = new Set();
  const text = String(html || '');
  for (const m of text.matchAll(/tel:\s*([+0-9][0-9\s\-()]{7,18})/gi)) out.add(m[1]);
  for (const m of text.matchAll(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g)) out.add(m[0]);
  for (const m of text.matchAll(/(?:\+91[\s-]?)?0?(?:11|22|33|44|40|80|20|79|124|141|522|562|731|863)\d{8}\b/g)) out.add(m[0]);
  return [...out];
}

function websiteOf(lead) {
  const raw = String(lead.website || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  return '';
}

function socialOf(lead) {
  const list = [];
  for (const key of ['facebook', 'instagram']) {
    const v = String(lead[key] || '').trim();
    if (/^https?:\/\//i.test(v)) list.push(v);
  }
  return list;
}

function addReal(acc, raw, { source, url = '', confidence, lead, blocked }) {
  const info = parsePhoneDetails(raw, 'IN');
  if (!info.primary) return;
  const d10 = digits10(info.primary);
  if (!d10 || blocked.has(d10)) return;
  if (isDummyPhoneDigits(d10, { isLandline: info.isLandline }) || isVirtualProxyInPhone(d10)) return;
  const key = `${d10}|${source}`;
  if (acc.seen.has(key)) return;
  acc.seen.add(key);
  acc.list.push({
    number: info.mobile || info.primary,
    digits: d10,
    kind: info.isMobile ? 'mobile' : 'landline',
    verified: info.isMobile ? 'Yes' : 'No',
    source,
    url,
    confidence
  });
  if (info.isMobile && acc.best === null) acc.best = acc.list[acc.list.length - 1];
}

async function resolveLead(lead) {
  const blocked = leadVirtualDigits(lead);
  const acc = { list: [], seen: new Set(), best: null, placeName: '', placeAddress: '' };
  const trail = [];

  // 1. Google Maps listing (same business, found by name + area + pin).
  {
    const place = await lookupPlaceInGoogleMaps({
      name: lead.name,
      locality: lead.area || lead.locality || '',
      city: lead.city || '',
      lat: lead.lat ?? null,
      lng: lead.lng ?? null,
      country: 'IN'
    }).catch(() => null);
    const hay = `${place.name || ''} ${place.address || ''}`;
    // A doctor's own name on the listing = their number. A clinic/hospital name
    // = the workplace's number: still real and reachable, but medium confidence.
    const ownListing = nameMatches(hay, lead);
    if (place && (ownListing || (lead.lat && place.lat && Math.abs(place.lat - lead.lat) < 0.01))) {
      trail.push('google_maps');
      acc.placeName = place.name || '';
      acc.placeAddress = place.address || '';
      for (const p of [place.phone, place.mobilePhone, place.landlinePhone, ...(place.phones || [])].filter(Boolean)) {
        addReal(acc, p, { source: 'google_maps', url: place.mapsLink || '', confidence: ownListing ? 'high' : 'medium', lead, blocked });
      }
      if (place.website && !websiteOf(lead)) lead.website = place.website;
      if (place.facebook && !lead.facebook) lead.facebook = place.facebook;
      if (place.instagram && !lead.instagram) lead.instagram = place.instagram;
    }
  }

  // 2. The clinic's own website.
  const site = websiteOf(lead);
  if (site) {
    for (const page of [site, `${site.replace(/\/+$/, '')}/contact`, `${site.replace(/\/+$/, '')}/contact-us`]) {
      const html = await sidecarFetch(page, 12);
      if (!html) continue;
      const matched = nameMatches(html.slice(0, 40000), lead);
      for (const raw of phonesFromHtml(html)) {
        addReal(acc, raw, {
          source: 'website', url: page,
          confidence: matched ? 'high' : 'low',
          lead, blocked
        });
      }
      if (acc.best) break;
    }
    trail.push('website');
  }

  // 3. Facebook / Instagram contact block.
  for (const social of socialOf(lead)) {
    const html = await sidecarFetch(social, 12);
    if (!html) continue;
    for (const raw of phonesFromHtml(html)) {
      addReal(acc, raw, { source: social.includes('instagram') ? 'instagram' : 'facebook', url: social, confidence: 'medium', lead, blocked });
    }
    trail.push(social.includes('instagram') ? 'instagram' : 'facebook');
  }

  // 4. Search results (only if nothing real yet).
  if (!acc.best) {
    const q = `"${lead.name}" ${lead.city || ''} phone OR contact OR mobile`;
    const cards = await searchSerpCards(q.replace(/\s+/g, ' ').trim(), 0).catch(() => []);
    let siteHit = '';
    for (const card of Array.isArray(cards) ? cards : []) {
      const blob = `${card.title || ''} ${card.snippet || ''}`;
      if (!nameMatches(blob, lead)) continue;
      for (const raw of phonesFromHtml(blob)) {
        addReal(acc, raw, { source: 'serp', url: card.url || '', confidence: 'medium', lead, blocked });
      }
      if (!siteHit && /^https?:\/\//i.test(card.url || '') && !/(facebook|instagram|practo|justdial|sulekha|lybrate|linkedin|wikipedia|youtube)/i.test(card.url)) {
        siteHit = card.url;
      }
    }
    if (siteHit) {
      const html = await sidecarFetch(siteHit, 12);
      if (html && nameMatches(html.slice(0, 40000), lead)) {
        for (const raw of phonesFromHtml(html)) {
          addReal(acc, raw, { source: 'website', url: siteHit, confidence: 'high', lead, blocked });
        }
      }
      trail.push('serp');
    }
  }

  const realMobile = acc.best || acc.list.find((p) => p.kind === 'mobile') || null;
  const realAny = realMobile || acc.list[0] || null;
  return {
    ...lead,
    realPhoneStatus: realAny ? (realMobile ? 'mobile_found' : 'landline_found') : 'virtual_only',
    realPhone: realAny ? realAny.number : '',
    realMobile: realMobile ? realMobile.number : '',
    realPhones: acc.list,
    realPlaceName: acc.placeName,
    realPlaceAddress: acc.placeAddress,
    realPhoneTrail: [...new Set(trail)]
  };
}

async function pool(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(1, limit) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return out;
}

function readLeads() {
  const file = fs.existsSync(EXPORT_FILE) ? EXPORT_FILE : '';
  if (file) {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  }
  const leads = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.jsonl$/i.test(e.name)) {
        for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
          if (line.trim()) { try { leads.push(JSON.parse(line)); } catch (_) {} }
        }
      }
    }
  };
  walk(LEAD_ROOT);
  return leads;
}

async function main() {
  const limit = Number(arg('limit', '0')) || 0;
  const concurrency = Math.max(1, Math.min(8, Number(arg('concurrency', '3')) || 3));
  let leads = readLeads();
  if (limit > 0) leads = leads.slice(0, limit);
  if (!leads.length) {
    console.log('no Practo leads found under', LEAD_ROOT);
    process.exit(0);
  }
  console.log(`checking ${leads.length} leads | concurrency=${concurrency} | sidecar=${SIDECAR}`);

  let done = 0;
  const enriched = await pool(leads, concurrency, async (lead) => {
    let row;
    try {
      row = await resolveLead(lead);
    } catch (err) {
      row = { ...lead, realPhoneStatus: 'error', realPhones: [], realPhoneError: String(err && err.message || err) };
    }
    done += 1;
    if (done % 10 === 0 || done === leads.length) {
      console.log(`  ${done}/${leads.length} ${row.name} -> ${row.realMobile || row.realPhone || 'no real number'}`);
    }
    return row;
  });

  const tmp = `${OUT_FILE}.tmp`;
  const stream = fs.createWriteStream(tmp);
  for (const row of enriched) stream.write(`${JSON.stringify(row)}\n`);
  await new Promise((res) => stream.end(res));
  fs.renameSync(tmp, OUT_FILE);

  const count = (s) => enriched.filter((r) => r.realPhoneStatus === s).length;
  const bySource = {};
  for (const row of enriched) {
    for (const p of row.realPhones || []) bySource[p.source] = (bySource[p.source] || 0) + 1;
  }
  const stats = {
    generatedAt: new Date().toISOString(),
    leads: enriched.length,
    mobileFound: count('mobile_found'),
    landlineFound: count('landline_found'),
    virtualOnly: count('virtual_only'),
    errors: count('error'),
    bySource
  };
  fs.writeFileSync(STATS_FILE, JSON.stringify(stats, null, 2));
  console.log(`REAL NUMBERS ${stats.mobileFound} mobiles + ${stats.landlineFound} landlines out of ${stats.leads} leads | still virtual only: ${stats.virtualOnly}`);
  console.log('sources', JSON.stringify(bySource));
  console.log('file:', OUT_FILE);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('failed:', err && err.stack || err);
    process.exit(1);
  });
}

module.exports = { main, resolveLead, phonesFromHtml, nameMatches, OUT_FILE, STATS_FILE };
