'use strict';

/**
 * server/src/engines/registries/practoJsonEngine.js
 * Practo's own JSON surfaces, used exactly the way the website uses them:
 *
 *   doctors     GET /marketplace-api/dweb/search/provider/v2?...&page=N   (10/page, unbounded depth)
 *   contact     GET /health/api/vn/vnpractice?practice_doctor_id=<id>     (this is "Contact Clinic")
 *   hospitals   GET /<city>/hospitals?page=N  + <city>/clinics?page=N      (SSR state, 10/page)
 *
 * Zero keys, zero proxy spend, zero browser. Every network call goes through
 * the paced lane chain and can never throw into the orchestrator.
 */

const { normalizeLead } = require('../contract');
const { direct, sidecar, translate, fetchChain, minTranslateCooldownMs } = require('../lanes');
const { isUnsafeLeadOrUrl } = require('../../taxonomy/safetyFilter');
const { classifyQuery, passesUniversalPurityGate } = require('../../taxonomy/classifier');
const {
  parseDoctorSearchPayload,
  parseEstablishmentPage,
  mapDoctorEntity,
  mergePhones,
  parseProfilePhones,
  primaryPhoneFrom
} = require('./practoState');
const { localitySlug } = require('./practoTaxonomy');
const { parseAreaLinks } = require('./practoEngine');
const { getLegacyDirectoryAlias } = require('../../geo/geoCanonical');

const API_BASE = 'https://www.practo.com/marketplace-api/dweb/search/provider/v2';
const VN_BASE = 'https://www.practo.com/health/api/vn/vnpractice';
const PAGE_SIZE = 10;

const CITY_ALIASES = {
  bengaluru: 'bangalore', gurugram: 'gurgaon', mysuru: 'mysore', mangaluru: 'mangalore',
  belagavi: 'belgaum', hubballi: 'hubli', shivamogga: 'shimoga', prayagraj: 'allahabad',
  puducherry: 'pondicherry', kochi: 'cochin', kozhikode: 'calicut',
  thiruvananthapuram: 'trivandrum', tiruchirappalli: 'trichy',
  ballari: 'bellary', kalaburagi: 'gulbarga', tumakuru: 'tumkur',
  vijayapura: 'bijapur', hosapete: 'hospet', chikkamagaluru: 'chikmagalur',
  sambhajinagar: 'aurangabad', chhatrapatisambhajinagar: 'aurangabad', ayodhya: 'faizabad',
  rajamahendravaram: 'rajahmundry'
};

const stats = {
  doctorPages: 0,
  relations: 0,
  phones: 0,
  establishments: 0,
  establishmentPages: 0,
  profilePages: 0,
  vnCalls: 0,
  vnHits: 0,
  laneFailures: 0
};

function citySlug(city) {
  const base = String(city || '').split(',')[0].trim().toLowerCase();
  const compact = base.replace(/[^a-z0-9]/g, '');
  return CITY_ALIASES[base] || CITY_ALIASES[compact] || getLegacyDirectoryAlias(base) || base.replace(/\s+/g, '-');
}

function withQuery(url, params) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  return u.toString();
}

/** GET JSON with sidecar-preferred fallback for Practo v2 JSON. Never throws. */
async function getJson(url, { lane = 'practo:json', interval = 200, signal } = {}) {
  if (signal?.aborted) return null;
  // Practo v2 JSON blocks/empties plain datacenter Node TLS frequently on Tier-2/3 cities.
  let res = await sidecar(url, {
    laneName: `${lane}:sidecar`,
    headers: { Accept: 'application/json, text/plain, */*', Referer: 'https://www.practo.com/', Origin: 'https://www.practo.com' }
  });
  if ((!res.ok || !res.body) && !signal?.aborted) {
    const dir = await direct(url, {
      laneName: lane,
      interval,
      headers: { Accept: 'application/json, text/plain, */*', Referer: 'https://www.practo.com/', Origin: 'https://www.practo.com' }
    });
    if (dir.ok && dir.body) res = dir;
  }
  if ((!res.ok || !res.body) && !signal?.aborted && typeof translate === 'function') {
    const tr = await translate(url, { kind: 'json', tries: 3, timeout: 18000, signal });
    if (tr.ok && tr.body) res = tr; else stats.laneFailures += 1;
  } else if (!res.ok || !res.body) {
    stats.laneFailures += 1;
  }
  if (!res.ok || !res.body) return null;
  try { return JSON.parse(res.body); } catch (_) { return null; }
}

function parseVnPayload(payload) {
  const vn = payload && payload.vn_phone_number;
  const number = vn && (vn.number || vn);
  if (!number) return null;
  return { number: String(number), extension: String((vn && vn.extension) || payload.extension || '') };
}

/**
 * "Contact Clinic" — resolves the number Practo itself dials.
 * @returns {{number:string, extension:string}|null}
 */
async function fetchVnNumber(relationId, { signal, lane = 'practo:vn', interval = 160 } = {}) {
  if (!relationId || signal?.aborted) return null;
  const url = withQuery(VN_BASE, { practice_doctor_id: relationId });
  stats.vnCalls += 1;
  const payload = await getJson(url, { lane, interval, signal });
  const parsed = parseVnPayload(payload);
  if (!parsed) return null;
  stats.vnHits += 1;
  return parsed;
}

function relationKey(r) {
  return r.relationId || `${r.doctorId}:${r.practiceId}`;
}

/** Fetch one listing page (10 relations), using Practo's exact v2 q=[...] schema. */
async function fetchDoctorPage(city, page, { sortBy = '', word = 'doctor', category = 'doctor', signal } = {}) {
  const cleanWord = String(word || 'doctor').trim();
  const qSpec = JSON.stringify([{
    word: cleanWord,
    autocompleted: true,
    category: category === 'doctor' ? 'subspeciality' : category
  }]);
  const url = withQuery(API_BASE, {
    city: citySlug(city),
    results_type: 'doctor',
    q: qSpec,
    page,
    sort_by: sortBy
  });
  const payload = await getJson(url, { signal });
  if (!payload) return { relations: [], total: null, empty: false, failed: true };
  const parsed = parseDoctorSearchPayload(payload, { city, category: cleanWord !== 'doctor' ? cleanWord : undefined });
  stats.doctorPages += 1;
  return { ...parsed, empty: parsed.rawCount === 0, failed: false };
}

/**
 * Enumerate every doctor relation in a city.
 * Passes: default order, then experience/fee orders to prove coverage,
 * plus optional specialty word queries so niche specialists never hide.
 */
async function enumerateCityDoctors(city, { maxPages = 0, deep = true, doctorSlugs = [], isBroad = false, signal, onRelations } = {}) {
  const seen = new Set();
  const collected = [];

  // Specialty-targeted JSON passes: run FIRST and exclusively when a specific specialty
  // (e.g., "dental hospitals" -> ['dentist', 'orthodontist', ...]) was requested so we
  // never pollute specialty sweeps with unrelated neurologists/pulmonologists.
  const specWords = [...new Set(
    (Array.isArray(doctorSlugs) ? doctorSlugs : [])
      .map((s) => String(s || '').replace(/-/g, ' ').trim().toLowerCase())
      .filter((s) => s && s !== 'doctors' && s !== 'doctor')
  )];
  const runTargetedOnly = specWords.length > 0 && !isBroad;

  if (specWords.length > 0) {
    const specMaxPages = maxPages > 0 ? Math.min(maxPages, runTargetedOnly ? 10 : 15) : (deep ? 25 : 5);
    for (const word of specWords.slice(0, runTargetedOnly ? 6 : 12)) {
      if (signal?.aborted) break;
      let failedStreak = 0;
      let noNewStreak = 0;
      for (let page = 1; page <= specMaxPages; page += 1) {
        if (signal?.aborted) break;
        const { relations, empty, failed } = await fetchDoctorPage(city, page, { word, category: 'subspeciality', signal });
        if (failed) {
          failedStreak += 1;
          if (failedStreak >= 2) break;
          continue;
        }
        failedStreak = 0;
        if (empty) break;
        let pageNew = 0;
        for (const r of relations) {
          const key = relationKey(r);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          r.matchedSubcategory = r.matchedSubcategory || word;
          collected.push(r);
          pageNew += 1;
        }
        if (typeof onRelations === 'function' && relations.length) onRelations(relations);
        if (pageNew === 0) {
          noNewStreak += 1;
          if (noNewStreak >= 2) break;
        } else {
          noNewStreak = 0;
        }
      }
    }
  }

  if (!runTargetedOnly) {
    const passes = deep ? ['', 'experience', 'fee'] : [''];
    for (const sortBy of passes) {
      if (signal?.aborted) break;
      let emptyStreak = 0;
      let added = 0;
      for (let page = 1; ; page += 1) {
        if (signal?.aborted) break;
        if (maxPages > 0 && page > maxPages) break;
        const { relations, empty, failed } = await fetchDoctorPage(city, page, { sortBy, signal });
        if (failed) { emptyStreak += 1; if (emptyStreak >= 2) break; continue; }
        if (empty) break;
        for (const r of relations) {
          const key = relationKey(r);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          collected.push(r);
          added += 1;
        }
        if (typeof onRelations === 'function' && relations.length) onRelations(relations);
      }
      if (sortBy !== '' && added === 0) break;
    }
  }

  stats.relations += collected.length;
  return collected;
}

/**
 * Run VN lookups with bounded concurrency, in place. Work is spread across
 * several pace lanes so the adaptive limiter can converge on the real ceiling
 * instead of being capped by a single serial queue.
 */
async function enrichPhones(relations, {
  concurrency = 8, lanes = 4, interval = 220, signal, onEnriched
} = {}) {
  const queue = [...relations];
  const laneCount = Math.max(1, Math.min(lanes, concurrency));
  const workers = new Array(Math.max(1, Math.min(concurrency, queue.length || 1))).fill(0).map(async (_v, idx) => {
    const lane = `practo:vn:${idx % laneCount}`;
    for (;;) {
      if (signal?.aborted) return;
      const r = queue.shift();
      if (!r) return;
      const vn = r.relationId ? await fetchVnNumber(r.relationId, { signal, lane, interval }) : null;
      if (vn && vn.number) {
        r.phone = vn.number;
        r.phones = mergePhones(
          Array.isArray(r.phones) ? r.phones : [],
          [{ number: vn.number, type: 'virtual', extension: vn.extension, source: 'vnpractice' }]
        );
        r.phoneExtension = vn.extension;
        r.isMobile = /^\+?91[6-9]\d{9}$/.test(vn.number.replace(/\s+/g, ''));
        stats.phones += 1;
      }
      if (typeof onEnriched === 'function') onEnriched(r);
    }
  });
  await Promise.all(workers);
  return relations;
}

function emit(raw, { city, category, entityType, purityCategory }, onLead, collected, seen) {
  const key = raw.practoUrl
    ? `${raw.practoUrl.toLowerCase()}|${raw.practiceId || ''}`
    : `${String(raw.name).toLowerCase()}|${raw.practiceId || ''}|${raw.locality || ''}`;
  if (seen.has(key)) return false;
  const puritySpec = classifyQuery(purityCategory || category, 'IN');
  const lead = normalizeLead(raw, 'practo_registry');
  if (isUnsafeLeadOrUrl(lead) || !passesUniversalPurityGate(lead, puritySpec)) return false;
  seen.add(key);
  collected.push(lead);
  if (typeof onLead === 'function') onLead(lead);
  return true;
}

/**
 * Normalize one Practo record for durable storage/uplink without a specialty
 * gate: the directory itself is authoritative medical data, so a specialty the
 * taxonomy has not seen yet must never drop a lead. Every published number is
 * preserved in `phonesDetail` alongside the flat `phones` list.
 */
function buildPractoLead(raw) {
  const lead = normalizeLead(raw, 'practo_registry');
  if (!lead || !lead.name || isUnsafeLeadOrUrl(lead)) return null;
  const detail = Array.isArray(raw.phones) ? raw.phones.filter((p) => p && p.number) : [];
  const flat = [];
  for (const p of detail) {
    if (!flat.includes(p.number)) flat.push(p.number);
  }
  lead.sourceId = String(raw.relationId || raw.practiceId || '');
  lead.id = lead.id || (lead.sourceId ? `practo_${lead.entityType || 'lead'}_${lead.sourceId}` : '');
  lead.relationId = String(raw.relationId || '');
  lead.practiceId = String(raw.practiceId || '');
  lead.phoneExtension = String(raw.phoneExtension || '');
  lead.phonesDetail = detail;
  if (flat.length > 0) {
    lead.phones = flat;
    if (!lead.phone) lead.phone = flat[0];
  }
  if (lead.phone) lead.verified = true;
  lead.entityType = raw.entityType || lead.entityType;
  return lead;
}

/**
 * Primary doctors lane. Returns normalized leads (also streamed via onLead).
 */
async function scrapePractoJsonDoctors({
  city = 'Hyderabad', category = 'doctors', doctorSlugs = [], isBroad = false, maxPages = 0, deep = true,
  concurrency = 8, lanes = 4, interval = 220, onLead, signal
} = {}) {
  const collected = [];
  const seen = new Set();
  const relations = await enumerateCityDoctors(city, { maxPages, deep, doctorSlugs, isBroad, signal });
  await enrichPhones(relations, { concurrency, lanes, interval, signal });
  const targeted = !isBroad && Array.isArray(doctorSlugs) && doctorSlugs.some((s) => s && s !== 'doctors' && s !== 'doctor');
  const purityCategory = targeted ? category : 'doctors';
  for (const raw of relations) {
    if (signal?.aborted) break;
    emit(raw, { city, category, entityType: 'individual', purityCategory }, onLead, collected, seen);
  }
  return collected;
}

/**
 * Hospitals + clinics lane (SSR HTML through the translation edge).
 * Sweeps ALL requested hospital & clinic subcategory slugs for the searched city,
 * plus discovered/mapped localities when `includeLocalities` is enabled, so every
 * hospital/clinic category, subcategory, and zone in the city is covered.
 * Strictly scoped to `city` — never touches other cities.
 */
async function scrapePractoEstablishments({
  city = 'Hyderabad', category = 'hospitals', kinds = ['hospitals', 'clinics'],
  slugs = [], zones = [], includeLocalities = true,
  maxPages = 0, includeDoctors = true, enrichProfiles = false,
  concurrency = 6, lanes = 4, interval = 220,
  startPage = {}, onLead, onPage, signal
} = {}) {
  const collected = [];
  const seen = new Set();
  const cSlug = citySlug(city);
  const slugList = Array.from(new Set([
    ...(Array.isArray(slugs) && slugs.length > 0 ? slugs : kinds)
  ].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)));
  const discoveredLocalityUrls = new Set();
  const zoneLocalitySlugs = new Set(
    (Array.isArray(zones) ? zones : [])
      .map((z) => localitySlug(typeof z === 'string' ? z : z?.name))
      .filter((s) => s && s !== cSlug && s.length >= 3)
  );

  const fetchWithCooldown = async (url) => {
    let res = await fetchChain(url, { kind: 'html', timeout: 22000, skipDirect: true, signal });
    if ((!res.ok || !res.body) && !signal?.aborted) {
      const waitMs = Math.min(2500, Math.max(400, minTranslateCooldownMs()));
      await new Promise((r) => setTimeout(r, waitMs));
      if (!signal?.aborted) {
        res = await fetchChain(url, { kind: 'html', timeout: 22000, skipDirect: true, signal });
      }
    }
    return res;
  };

  const pendingDoctors = [];

  const handleParsedPage = async (parsed, ctx, slugLabel, page) => {
    const beforeCount = collected.length;
    for (const est of parsed.establishments) {
      if (signal?.aborted) break;
      if (enrichProfiles && est.practoUrl) {
        const profile = await fetchChain(est.practoUrl, { kind: 'html', timeout: 20000, skipDirect: true, signal });
        if (profile.ok && profile.body) {
          mergePhones(est.phones, parseProfilePhones(profile.body));
          const p = primaryPhoneFrom(est.phones);
          est.phone = p.number;
          est.phoneExtension = p.extension;
          stats.profilePages = (stats.profilePages || 0) + 1;
        }
      }
      stats.establishments += 1;
      emit(est, { ...ctx, entityType: 'establishment' }, onLead, collected, seen);
    }
    if (includeDoctors && parsed.doctors.length) {
      // Emit establishment-linked doctors immediately with clinic context & queue VN phone lookup after pagination
      for (const doc of parsed.doctors) pendingDoctors.push({ doc, ctx });
    }
    if (typeof onPage === 'function') {
      onPage({ kind: slugLabel, page, establishments: parsed.establishments.length, doctors: parsed.doctors.length, total: parsed.total });
    }
    return collected.length - beforeCount;
  };

  const crawlListingUrl = async (baseUrl, slugLabel, pageLimit) => {
    const slugCat = slugLabel.replace(/-/g, ' ');
    const purityCategory = /^(?:hospitals?|clinics?|multispeciality[- ]hospitals?|nursing[- ]homes?)$/i.test(slugCat)
      ? (category || 'hospitals')
      : slugCat;
    const ctx = { city, category: slugCat, purityCategory };
    const firstPage = Number(startPage[slugLabel] || 1) || 1;
    const url1 = firstPage === 1 ? baseUrl : `${baseUrl}?page=${firstPage}`;
    const res1 = await fetchWithCooldown(url1);
    if (!res1.ok || !res1.body) return;
    if (firstPage === 1 && includeLocalities) {
      for (const areaUrl of parseAreaLinks(res1.body, cSlug, slugLabel)) {
        discoveredLocalityUrls.add(areaUrl);
      }
    }
    const parsed1 = parseEstablishmentPage(res1.body, ctx);
    stats.establishmentPages += 1;
    if (!parsed1.establishments.length) return;
    await handleParsedPage(parsed1, ctx, slugLabel, firstPage);

    const maxAllowed = pageLimit > 0 ? pageLimit : (parsed1.total ? Math.ceil(parsed1.total / PAGE_SIZE) : 40);
    const totalPagesCap = parsed1.total
      ? Math.min(maxAllowed, Math.ceil(parsed1.total / PAGE_SIZE))
      : maxAllowed;

    let noNewPages = 0;
    const waveSize = 3;
    for (let page = firstPage + 1; page <= totalPagesCap; page += waveSize) {
      if (signal?.aborted) break;
      const batchPages = [];
      for (let p = page; p < page + waveSize && p <= totalPagesCap; p += 1) batchPages.push(p);
      const responses = await Promise.all(
        batchPages.map(async (p) => {
          const r = await fetchWithCooldown(`${baseUrl}?page=${p}`);
          return { p, r };
        })
      );
      let anyEstablishments = false;
      let waveNew = 0;
      for (const { p, r } of responses) {
        if (signal?.aborted || !r.ok || !r.body) continue;
        const parsed = parseEstablishmentPage(r.body, ctx);
        stats.establishmentPages += 1;
        if (!parsed.establishments.length) continue;
        anyEstablishments = true;
        waveNew += await handleParsedPage(parsed, ctx, slugLabel, p);
      }
      if (!anyEstablishments) break;
      if (waveNew === 0) {
        noNewPages += batchPages.length;
        if (noNewPages >= 4) break;
      } else {
        noNewPages = 0;
      }
    }
  };

  // 1. Sweep hospital & clinic category/subcategory slugs in parallel waves of 2 (so hospitals & clinics start immediately at t=0)
  for (let i = 0; i < slugList.length; i += 2) {
    if (signal?.aborted) break;
    await Promise.all(
      slugList.slice(i, i + 2).map(async (slug) => {
        if (signal?.aborted) return;
        const isCore = slug === 'hospitals' || slug === 'clinics' || slug === 'multispeciality-hospitals';
        const limit = isCore ? maxPages : (maxPages > 0 ? Math.min(maxPages, 12) : 20);
        await crawlListingUrl(`https://www.practo.com/${cSlug}/${slug}`, slug, limit);
      })
    );
  }

  // Enrich & emit hospital-affiliated doctors after establishments finish streaming (never stalling hospital pagination)
  if (includeDoctors && pendingDoctors.length > 0 && !signal?.aborted) {
    const docs = pendingDoctors.map((x) => x.doc);
    await enrichPhones(docs, { concurrency: Math.max(concurrency, 8), lanes, interval, signal });
    for (const { doc, ctx } of pendingDoctors) {
      if (signal?.aborted) break;
      emit(doc, { ...ctx, entityType: 'individual', purityCategory: 'doctors' }, onLead, collected, seen);
    }
  }

  // 2. Locality/zone-level sweep for this city (discovered area links + matching zone slugs) in parallel waves.
  if (includeLocalities && !signal?.aborted) {
    const localityTargets = new Set(discoveredLocalityUrls);
    for (const loc of [...zoneLocalitySlugs].slice(0, 120)) {
      localityTargets.add(`https://www.practo.com/${cSlug}/hospitals/${loc}`);
      localityTargets.add(`https://www.practo.com/${cSlug}/clinics/${loc}`);
    }
    const locList = Array.from(localityTargets);
    const locPageLimit = maxPages > 0 ? Math.min(maxPages, 5) : 6;
    for (let li = 0; li < locList.length; li += 4) {
      if (signal?.aborted) break;
      await Promise.all(
        locList.slice(li, li + 4).map(async (locUrl) => {
          if (signal?.aborted) return;
          const parts = locUrl.replace('https://www.practo.com/', '').split('/');
          const slugLabel = parts[1] || 'hospitals';
          await crawlListingUrl(locUrl, slugLabel, locPageLimit);
        })
      );
    }
  }

  return collected;
}

function practoJsonStats() {
  return { ...stats };
}

module.exports = {
  scrapePractoJsonDoctors,
  scrapePractoEstablishments,
  fetchVnNumber,
  parseVnPayload,
  fetchDoctorPage,
  enumerateCityDoctors,
  enrichPhones,
  buildPractoLead,
  practoJsonStats,
  citySlug,
  mapDoctorEntity
};
