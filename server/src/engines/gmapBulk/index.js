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

const { gmapBulkSemaphore } = require('../../services/concurrency');
const { isTlsSidecarHealthy } = require('../tlsSidecar');
const { classifyAndBuildGmapLead } = require('../gmapDirect');
const { postSidecarJson: postSidecarJsonShared, getSidecarPostStats } = require('../sidecarPost');

const ZONES_PER_CALL = 3;
const DEFAULT_CHUNK_TIMEOUT_MS = 24000;

// Kept as a named export for existing call sites; now a busy-retrying transport.
function postSidecarJson(pathName, payload, timeoutMs = DEFAULT_CHUNK_TIMEOUT_MS, signal = null) {
  return postSidecarJsonShared(pathName, payload, timeoutMs, signal);
}

function isSyntheticSectorName(zoneName = '') {
  return /·|\bsector\b|\d+(?:\.\d+)?\s*km\s*sector/i.test(String(zoneName || ''));
}

function buildZoneQuery(cleanQ, safeZoneName, safeBaseCity, zoneMeta = null) {
  const isSector = zoneMeta?.placeTag === 'sector' || zoneMeta?.source === 'polygon_grid' || isSyntheticSectorName(safeZoneName);
  if (!safeZoneName || isSector) return `${cleanQ} in ${safeBaseCity}`;
  const zLow = safeZoneName.toLowerCase().trim();
  const bLow = String(safeBaseCity || '').toLowerCase().trim();
  if (!bLow || zLow.includes(bLow)) return `${cleanQ} in ${safeZoneName}`;
  if (bLow === zLow || bLow.startsWith(`${zLow},`)) return `${cleanQ} in ${safeBaseCity}`;
  return `${cleanQ} in ${safeZoneName}, ${safeBaseCity}`;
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
  depth = 8,
  concurrency = 4,
  timeoutMs = DEFAULT_CHUNK_TIMEOUT_MS,
  fastFirstStrike = false,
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
    q: buildZoneQuery(e.q, safeZoneName, safeBaseCity, zone),
    variants: e.variants,
    lat: zone?.lat ?? null,
    lng: zone?.lng ?? null
  }));
  // Include uncovered geometric nook-and-corner subCells attached to this real parent zone
  if (Array.isArray(zone?.subCells) && zone.subCells.length > 0 && entries[0]) {
    for (const sc of zone.subCells.slice(0, 3)) {
      const sLat = Number(sc?.lat);
      const sLng = Number(sc?.lng);
      if (!Number.isFinite(sLat) || !Number.isFinite(sLng)) continue;
      zoneObjects.push({
        q: buildZoneQuery(entries[0].q, safeZoneName, safeBaseCity, zone),
        variants: entries[0].variants,
        lat: sLat,
        lng: sLng
      });
    }
  }

  const maxPages = Math.max(1, Math.min(12, Number(depth) || 8));
  const workers = Math.max(2, Math.min(10, Number(concurrency) || 4));
  const chunkTimeout = Math.max(10000, Number(timeoutMs) || DEFAULT_CHUNK_TIMEOUT_MS);

  const seen = new Set();
  const results = [];

  const chunks = [];
  for (let i = 0; i < zoneObjects.length; i += ZONES_PER_CALL) {
    chunks.push({ offset: i, chunk: zoneObjects.slice(i, i + ZONES_PER_CALL) });
  }

  const emitRawChunk = async (rawLeads, offset) => {
    for (const raw of rawLeads) {
      if (signal?.aborted) break;
      const qIdx = Number(raw._queryIndex) || 0;
      const matchedQuery = entries[offset + qIdx]?.q || entries[qIdx]?.q || entries[0].q;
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
  };

  const quickStrikePromise = (fastFirstStrike && maxPages > 2 && zoneObjects[0] && !signal?.aborted)
    ? gmapBulkSemaphore.run(() => {
        if (signal?.aborted) return null;
        return postSidecarJson('/scrape/gmap-zone-batch', {
          zones: [zoneObjects[0]],
          country: cc,
          maxPages: 1,
          radius,
          workers: 2,
          dedupRadiusM: 400
        }, Math.min(8000, chunkTimeout), signal);
      }).then((res) => emitRawChunk(Array.isArray(res?.leads) ? res.leads : [], 0)).catch(() => {})
    : Promise.resolve();

  await Promise.all([
    quickStrikePromise,
    ...chunks.map(async ({ offset, chunk }) => {
      if (signal?.aborted) return;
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
      log(`[gmapBulk] zone chunk ${Math.floor(offset / ZONES_PER_CALL) + 1}: ${rawLeads.length} raw leads`);
      await emitRawChunk(rawLeads, offset);
    })
  ]);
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
  buildZoneQuery,
  postSidecarJson,
  getGmapBulkStats: getSidecarPostStats
};
