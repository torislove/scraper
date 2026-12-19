'use strict';

/**
 * server/src/engines/sidecarPost.js
 * Single shared JSON POST transport for the Python TLS sidecar (:5003).
 *
 * Why this exists: the sidecar used to answer `503 {"error":"Sidecar busy"}`
 * the instant more than three POSTs were in flight, and every engine treated
 * that as an empty result. A whole zone (or sub-category) would then be marked
 * "complete" while producing zero leads — leads silently vanished even though
 * the sweep reported success. Centralising the transport lets every engine
 * retry a saturated sidecar instead of dropping work on the floor, and lets us
 * report exactly how many calls were shed.
 */

const http = require('http');
const dns = require('dns');
const { localHttpAgent } = require('../services/concurrency');

function parseSidecarUrls() {
  const listRaw = String(process.env.TLS_SIDECAR_URLS || '').trim();
  const singleRaw = String(process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').trim();
  const parts = (listRaw ? listRaw.split(',') : [singleRaw])
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const out = [];
  for (const p of parts) {
    try { out.push(new URL(p)); } catch (_) {}
  }
  return out.length ? out : [new URL('http://127.0.0.1:5003')];
}

function parseEnrichSidecarUrl() {
  const raw = String(process.env.TLS_ENRICH_SIDECAR_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  try { return new URL(raw); } catch (_) { return null; }
}

let SCRAPE_POOL = parseSidecarUrls();
let ENRICH_POOL = parseEnrichSidecarUrl() ? [parseEnrichSidecarUrl()] : [];
const ENRICH_PATHS = new Set(['/crawl/website', '/crawl/contacts-batch', '/enrich/lead']);
const nodeInFlight = new Map(); // host:port -> active request count
let rrCursor = 0;

if (process.env.SIDECAR_DNS_DISCOVERY === '1' || process.env.KUBERNETES_SERVICE_HOST) {
  const expandHeadlessPool = async (seeds) => {
    const out = [];
    for (const u of seeds) {
      if (/^(?:\d+\.){3}\d+$|127\.0\.0\.1|localhost/i.test(u.hostname)) { out.push(u); continue; }
      try {
        const addrs = await dns.promises.lookup(u.hostname, { all: true });
        if (addrs.length > 0) {
          for (const a of addrs) out.push(new URL(`${u.protocol}//${a.address}:${u.port || 5003}`));
        } else { out.push(u); }
      } catch (_) { out.push(u); }
    }
    return out.length ? out : seeds;
  };
  const baseScrape = [...SCRAPE_POOL];
  const baseEnrich = [...ENRICH_POOL];
  const refresh = () => {
    expandHeadlessPool(baseScrape).then((p) => { SCRAPE_POOL = p; }).catch(() => {});
    if (baseEnrich.length) expandHeadlessPool(baseEnrich).then((p) => { ENRICH_POOL = p; }).catch(() => {});
  };
  refresh();
  setInterval(refresh, 30000).unref?.();
}

function pickFromPool(pool, excludeKey = '') {
  if (!pool.length) return null;
  if (pool.length === 1) return pool[0];
  let best = null;
  let bestLoad = Infinity;
  const start = rrCursor % pool.length;
  rrCursor += 1;
  for (let i = 0; i < pool.length; i += 1) {
    const node = pool[(start + i) % pool.length];
    const key = node.origin;
    if (excludeKey && key === excludeKey && pool.length > 1) continue;
    const load = nodeInFlight.get(key) || 0;
    if (load < bestLoad) {
      bestLoad = load;
      best = node;
    }
  }
  return best || pool[0];
}

function pickTargetNode(pathName, excludeKey = '') {
  const cleanPath = String(pathName || '').split('?')[0];
  if (ENRICH_POOL.length && ENRICH_PATHS.has(cleanPath) && !excludeKey) {
    return pickFromPool(ENRICH_POOL, '');
  }
  return pickFromPool(SCRAPE_POOL, excludeKey) || SCRAPE_POOL[0];
}

function getPoolUrls() {
  return SCRAPE_POOL.map((u) => u.origin);
}

const MAX_ATTEMPTS = Math.max(1, Math.min(6, Number(process.env.SIDECAR_POST_ATTEMPTS) || 4));
const BACKOFF_MS = [60, 180, 400, 800];

const stats = {
  requests: 0,
  ok: 0,
  busy: 0,
  busyRetries: 0,
  busyExhausted: 0,
  timeouts: 0,
  errors: 0,
  failovers: 0
};
const errorStatuses = {};

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    let timer = null;
    const done = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

function isBusyPayload(statusCode, body) {
  if (statusCode === 503 || statusCode === 429) return true;
  const err = String(body?.error || '').toLowerCase();
  return err.includes('busy') || err.includes('retry shortly') || err.includes('rate limit');
}

function postOnce(targetNode, pathName, payload, timeoutMs, signal) {
  const nodeKey = targetNode.origin;
  nodeInFlight.set(nodeKey, (nodeInFlight.get(nodeKey) || 0) + 1);
  return new Promise((resolve) => {
    if (signal?.aborted) {
      nodeInFlight.set(nodeKey, Math.max(0, (nodeInFlight.get(nodeKey) || 1) - 1));
      return resolve({ aborted: true });
    }
    let settled = false;
    let req = null;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      nodeInFlight.set(nodeKey, Math.max(0, (nodeInFlight.get(nodeKey) || 1) - 1));
      try { signal?.removeEventListener?.('abort', onAbort); } catch (_) {}
      resolve(val);
    };
    const onAbort = () => {
      try { req?.destroy(); } catch (_) {}
      finish({ aborted: true });
    };
    try {
      const body = JSON.stringify(payload || {});
      req = http.request({
        hostname: targetNode.hostname,
        port: Number(targetNode.port) || 5003,
        path: pathName,
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        timeout: timeoutMs
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(data); } catch (_) { parsed = null; }
          finish({ statusCode: res.statusCode, body: parsed });
        });
      });
      req.on('error', (err) => finish({ transportError: err?.code || err?.message || 'error' }));
      req.on('timeout', () => {
        req.destroy();
        finish({ timedOut: true });
      });
      signal?.addEventListener?.('abort', onAbort, { once: true });
      req.write(body);
      req.end();
    } catch (err) {
      finish({ transportError: err?.message || 'error' });
    }
  });
}

/**
 * POST JSON to the least-busy healthy sidecar in the pool, failing over automatically
 * across sibling processes when one reports saturation or transport error.
 */
async function postSidecarJson(pathName, payload, timeoutMs = 15000, signal = null) {
  let lastNodeKey = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) return null;
    const node = pickTargetNode(pathName, attempt > 0 ? lastNodeKey : '');
    if (attempt > 0 && node.origin !== lastNodeKey) stats.failovers += 1;
    lastNodeKey = node.origin;
    stats.requests += 1;
    const res = await postOnce(node, pathName, payload, timeoutMs, signal);
    if (res?.aborted) return null;
    if (res?.timedOut) {
      stats.timeouts += 1;
      return null;
    }
    if (res?.transportError) {
      stats.errors += 1;
      if (attempt + 1 < MAX_ATTEMPTS) {
        await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)], signal);
        continue;
      }
      return null;
    }
    if (isBusyPayload(res?.statusCode, res?.body)) {
      stats.busy += 1;
      if (attempt + 1 < MAX_ATTEMPTS) {
        stats.busyRetries += 1;
        await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)], signal);
        continue;
      }
      stats.busyExhausted += 1;
      return null;
    }
    const status = Number(res?.statusCode) || 0;
    if (status >= 400) {
      stats.errors += 1;
      errorStatuses[status] = (errorStatuses[status] || 0) + 1;
      return null;
    }
    stats.ok += 1;
    return res?.body ?? null;
  }
  return null;
}

function getSidecarPostStats() {
  return {
    ...stats,
    poolSize: SCRAPE_POOL.length,
    poolUrls: getPoolUrls(),
    enrichNode: ENRICH_POOL.length ? ENRICH_POOL[0].origin : null,
    inFlight: Object.fromEntries(nodeInFlight.entries()),
    errorStatuses: { ...errorStatuses }
  };
}

function resetSidecarPostStats() {
  for (const k of Object.keys(stats)) stats[k] = 0;
  for (const k of Object.keys(errorStatuses)) delete errorStatuses[k];
}

module.exports = {
  postSidecarJson,
  getSidecarPostStats,
  resetSidecarPostStats,
  getPoolUrls,
  pickTargetNode,
  isBusyPayload,
  BACKOFF_MS
};
