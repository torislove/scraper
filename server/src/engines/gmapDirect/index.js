'use strict';

/**
 * server/src/engines/gmapDirect/index.js
 * Direct Google Maps `tbm=map` Parallel Paginated Extractor & Single-Place Lookup.
 * Calls Chrome-TLS Python Sidecar (:5003/scrape/gmap & /lookup/gmap-place) to capture
 * paginated cards (offsets 0..100) and all `tel:` / `+91` / `0`-prefixed phones directly.
 */

const { normalizeLead } = require('../contract');
const { parsePhoneDetails } = require('../phoneUtils');
const { gmapRpcSemaphore, rescueRpcSemaphore } = require('../../services/concurrency');
const { isTlsSidecarHealthy } = require('../tlsSidecar');
const { postSidecarJson, getSidecarPostStats } = require('../sidecarPost');

function classifyAndBuildGmapLead(raw, zone, baseCity, countryCode, matchedCategory, source = 'gmap_direct_rpc') {
  if (!raw || !raw.name || String(raw.businessStatus || '').toUpperCase() === 'CLOSED_PERMANENTLY') return null;
  const cc = String(countryCode || 'IN').toUpperCase();
  const candidates = Array.from(new Set([raw.phone, ...(Array.isArray(raw.phones) ? raw.phones : [])].filter(Boolean)));
  let mobile = '';
  let landline = '';
  let primary = '';
  let waLink = '';
  let mobileVerified = 'No';
  const phonesList = [];

  for (const cand of candidates) {
    const info = parsePhoneDetails(cand, cc);
    if (info.primary) phonesList.push(info.primary);
    if (!primary && info.primary) primary = info.primary;
    if (info.isMobile && !mobile) {
      mobile = info.mobile || info.primary;
      primary = info.primary || info.mobile;
      waLink = info.whatsappLink;
      mobileVerified = 'Yes';
    } else if (info.isLandline && !landline) {
      landline = info.landline || info.primary;
    } else if (info.mobileVerified === 'Unverified' && mobileVerified === 'No') {
      mobileVerified = 'Unverified';
    }
  }

  return normalizeLead({
    name: raw.name,
    phone: primary || raw.phone || '',
    mobilePhone: mobile,
    mobileVerified,
    landlinePhone: landline,
    phones: Array.from(new Set(phonesList)),
    isMobile: Boolean(mobile),
    isLandline: Boolean(landline && !mobile),
    whatsappAvailable: Boolean(waLink || mobile),
    whatsappLink: waLink,
    website: raw.website || '',
    address: raw.address || '',
    locality: raw.locality || '',
    searchZone: zone?.name || '',
    city: baseCity,
    country: cc,
    lat: raw.lat ?? zone?.lat ?? null,
    lng: raw.lng ?? zone?.lng ?? null,
    rating: raw.rating ?? null,
    reviewsCount: raw.reviewsCount ?? null,
    businessStatus: raw.businessStatus || 'OPERATIONAL',
    placeId: raw.placeId || '',
    mapsLink: raw.mapsLink || '',
    category: String(raw.category || '').trim(),
    matchedSubcategory: matchedCategory,
    photo: raw.photo || '',
    logo: raw.logo || '',
    photos: Array.isArray(raw.photos) ? raw.photos : (raw.photo ? [raw.photo] : []),
    source,
    verified: Boolean(mobile || primary)
  }, source);
}

function isSyntheticSectorName(zoneName = '') {
  return /·|\bsector\b|\d+(?:\.\d+)?\s*km\s*sector/i.test(String(zoneName || ''));
}

function buildDirectZoneQuery(cleanQ, zoneName, baseCity, zoneMeta = null) {
  const z = String(zoneName || '').trim();
  const b = String(baseCity || '').trim();
  const isSector = zoneMeta?.placeTag === 'sector' || zoneMeta?.source === 'polygon_grid' || isSyntheticSectorName(z);
  if (!z || isSector) return `${cleanQ} in ${b}`;
  const zLow = z.toLowerCase();
  const bLow = b.toLowerCase();
  if (!bLow || zLow.includes(bLow)) return `${cleanQ} in ${z}`;
  if (bLow === zLow || bLow.startsWith(`${zLow},`)) return `${cleanQ} in ${b}`;
  return `${cleanQ} in ${z}, ${b}`;
}

async function scrapeDirectGoogleMapsBatch({
  queries = [],
  zone,
  baseCity,
  countryCode = 'IN',
  radius = 12000,
  maxPages = 6,
  secondaryMaxPages = 4,
  concurrency = 6,
  signal,
  onLead
}) {
  if (signal?.aborted || !queries.length || !(await isTlsSidecarHealthy())) return [];
  const cc = String(countryCode || 'IN').toUpperCase();
  const seen = new Set();
  const results = [];

  const cleanQueries = queries.map((q) => String(q || '').trim()).filter(Boolean);
  const step = Math.max(1, Math.min(6, Number(concurrency || 3)));

  const ingest = async (rawLeads, labelFor) => {
    for (const raw of rawLeads || []) {
      if (signal?.aborted) break;
      const lead = classifyAndBuildGmapLead(raw, zone, baseCity, cc, labelFor(raw));
      if (!lead) continue;
      const key = lead.placeId || `${lead.name.toLowerCase()}::${(lead.mobilePhone || lead.phone || '').replace(/\D/g, '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(lead);
      if (typeof onLead === 'function') await onLead(lead);
    }
  };

  // Chunks run CONCURRENTLY: the global gmapRpcSemaphore already bounds total
  // sidecar pressure, and serialising chunks used to blow the per-zone deadline
  // (14-18 s) before the later sub-categories were ever requested — the zone
  // then completed with only its first chunk's leads.
  const runChunk = async (batch, offset) => {
    if (signal?.aborted) return;
    const fullQueries = batch.map((cleanQ) => buildDirectZoneQuery(cleanQ, zone?.name, baseCity, zone));

    if (batch.length > 1) {
      const batchRes = await gmapRpcSemaphore.run(() => {
        if (signal?.aborted) return null;
        return postSidecarJson('/scrape/gmap-batch', {
          queries: fullQueries,
          lat: zone?.lat ?? null,
          lng: zone?.lng ?? null,
          radius,
          country: cc,
          maxPages,
          secondaryMaxPages
        }, 38000, signal);
      });
      if (Array.isArray(batchRes?.leads)) {
        await ingest(batchRes.leads, (raw) => batch[Number(raw._queryIndex) || 0] || batch[0]);
        return;
      }
    }

    await Promise.all(batch.map(async (cleanQ, idxInBatch) => {
      if (signal?.aborted) return;
      const qIdx = offset + idxInBatch;
      const pagesForQuery = qIdx <= 1 ? maxPages : Math.max(1, Math.min(maxPages, secondaryMaxPages));
      const fullQuery = fullQueries[idxInBatch];

      const res = await gmapRpcSemaphore.run(() => {
        if (signal?.aborted) return null;
        return postSidecarJson('/scrape/gmap', {
          query: fullQuery,
          lat: zone?.lat ?? null,
          lng: zone?.lng ?? null,
          radius,
          country: cc,
          maxPages: pagesForQuery
        }, 30000, signal);
      });

      await ingest(res?.leads, () => cleanQ);
    }));
  };

  const chunks = [];
  for (let i = 0; i < cleanQueries.length; i += step) chunks.push({ batch: cleanQueries.slice(i, i + step), offset: i });
  await Promise.all(chunks.map((c) => runChunk(c.batch, c.offset)));
  return results;
}

async function lookupPlaceInGoogleMaps({ name, locality = '', city = '', lat = null, lng = null, country = 'IN', placeId = '' }) {
  if ((!name && !placeId) || !(await isTlsSidecarHealthy())) return null;
  const res = await rescueRpcSemaphore.run(() =>
    postSidecarJson('/lookup/gmap-place', { name, locality, city, lat, lng, country, placeId }, 12000)
  );
  if (!res?.place) return null;
  return classifyAndBuildGmapLead(res.place, { name: locality, lat, lng }, city, country, res.place.category || '');
}

module.exports = {
  scrapeDirectGoogleMapsBatch,
  lookupPlaceInGoogleMaps,
  classifyAndBuildGmapLead,
  buildDirectZoneQuery,
  getGmapDirectStats: getSidecarPostStats
};
