'use strict';

/**
 * server/src/engines/gmapBulk/index.js
 * Proprietary Bulk Zone Engine bridge (zero-browser, zero API key).
 * Mirrors the legacy zone-batch bridge contract (runZoneBatch / runSingleZone)
 * so orchestrator call sites can swap between them without changes.
 *
 * Talks to the TLS sidecar :5003/scrape/gmap-zone-batch which runs a staged
 * sweep per query (tight probe -> parallel offset scan -> hex-ring subdivision
 * -> optional variants) with placeId / name+phone / ~400m spatial dedup.
 * Low RAM: thread-local curl_cffi sessions inside the sidecar, Node side only
 * holds normalized lead objects.
 */

const { gmapBulkSemaphore, localHttpAgent } = require('../../services/concurrency');
const { isTlsSidecarHealthy } = require('../tlsSidecar');
const { classifyAndBuildGmapLead } = require('../gmapDirect');
const http = require('http');

const SIDECAR_URL = new URL(process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003');
const ZONES_PER_CALL = 5;
const DEFAULT_CHUNK_TIMEOUT_MS = 90000;

function postSidecarJson(pathName, payload, timeoutMs = DEFAULT_CHUNK_TIMEOUT_MS, signal = null) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    let settled = false;
    let req = null;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      try { req?.destroy(); } catch (_) {}
      resolve(null);
    };
    const finish = (val) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(val);
    };
    try {
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const body = JSON.stringify(payload);
      req = http.request({
        hostname: SIDECAR_URL.hostname,
        port: Number(SIDECAR_URL.port) || 5003,
        path: pathName,
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        timeout: timeoutMs
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try { finish(JSON.parse(data)); } catch (_) { finish(null); }
        });
      });
      req.on('error', () => finish(null));
      req.on('timeout', () => { req.destroy(); finish(null); });
      req.write(body);
      req.end();
    } catch (_) {
      finish(null);
    }
  });
}

function buildZoneQuery(cleanQ, safeZoneName, safeBaseCity) {
  const hasCity = !safeBaseCity || safeZoneName.toLowerCase().includes(safeBaseCity.toLowerCase());
  return hasCity ? `${cleanQ} in ${safeZoneName}` : `${cleanQ} in ${safeZoneName}, ${safeBaseCity}`;
}

function normalizeQueryEntry(q) {
  if (q && typeof q === 'object') {
    return {
      q: String(q.q || q.query || '').trim(),
      variants: Array.isArray(q.variants) ? q.variants.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 3) : []
    };
  }
  return { q: String(q || '').trim(), variants: [] };
}

async function runGmapBulkZoneBatch({
  queries = [],
  zone,
  baseCity,
  countryCode = 'IN',
  radius = 12000,
  depth = 5,
  concurrency = 4,
  timeoutMs = DEFAULT_CHUNK_TIMEOUT_MS,
  signal,
  onLead,
  log = () => {}
}) {
  const safeBaseCity = String(baseCity || zone?.name || '').trim();
  const safeZoneName = String(zone?.name || safeBaseCity || '').trim();
  const cc = String(countryCode || 'IN').toUpperCase();

  const entries = queries.map(normalizeQueryEntry).filter((e) => e.q);
  if (!entries.length || signal?.aborted) return [];
  if (!(await isTlsSidecarHealthy())) return [];

  const zoneObjects = entries.map((e) => ({
    q: buildZoneQuery(e.q, safeZoneName, safeBaseCity),
    variants: e.variants,
    lat: zone?.lat ?? null,
    lng: zone?.lng ?? null
  }));

  const maxPages = Math.max(1, Math.min(7, Number(depth) || 5));
  const workers = Math.max(2, Math.min(10, Number(concurrency) || 4));
  const chunkTimeout = Math.max(10000, Number(timeoutMs) || DEFAULT_CHUNK_TIMEOUT_MS);

  const seen = new Set();
  const results = [];

  for (let i = 0; i < zoneObjects.length; i += ZONES_PER_CALL) {
    if (signal?.aborted) break;
    const chunk = zoneObjects.slice(i, i + ZONES_PER_CALL);
    const res = await gmapBulkSemaphore.run(() => {
      if (signal?.aborted) return null;
      return postSidecarJson('/scrape/gmap-zone-batch', {
        zones: chunk,
        country: cc,
        maxPages,
        radius,
        workers,
        dedupRadiusM: 400
      }, chunkTimeout, signal);
    });

    const rawLeads = Array.isArray(res?.leads) ? res.leads : [];
    log(`[gmapBulk] zone chunk ${Math.floor(i / ZONES_PER_CALL) + 1}: ${rawLeads.length} raw leads`);
    for (const raw of rawLeads) {
      if (signal?.aborted) break;
      const qIdx = Number(raw._queryIndex) || 0;
      const matchedQuery = entries[qIdx]?.q || entries[0].q;
      const lead = classifyAndBuildGmapLead(raw, zone, safeBaseCity, cc, matchedQuery, 'gmap_bulk_rpc');
      if (!lead) continue;
      lead.matchedSubcategory = matchedQuery;
      const key = lead.placeId || `${lead.name.toLowerCase()}::${(lead.mobilePhone || lead.phone || '').replace(/\D/g, '')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(lead);
      if (typeof onLead === 'function') {
        try { await onLead(lead); } catch (_) {}
      }
    }
  }
  return results;
}

async function runGmapBulkSingleZone(opts) {
  const { category, zone, baseCity } = opts;
  const safeBaseCity = String(baseCity || zone?.name || '').trim();
  const safeZoneName = String(zone?.name || safeBaseCity || '').trim();
  return runGmapBulkZoneBatch({ ...opts, baseCity: safeBaseCity, queries: [category], zone: { ...zone, name: safeZoneName } });
}

async function isGmapBulkAvailable() {
  try {
    return await isTlsSidecarHealthy();
  } catch (_) {
    return false;
  }
}

module.exports = {
  runGmapBulkSingleZone,
  runGmapBulkZoneBatch,
  isGmapBulkAvailable,
  postSidecarJson
};
