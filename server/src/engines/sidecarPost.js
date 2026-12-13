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
const { localHttpAgent } = require('../services/concurrency');

const SIDECAR_URL = new URL(process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003');
const MAX_ATTEMPTS = Math.max(1, Math.min(6, Number(process.env.SIDECAR_POST_ATTEMPTS) || 4));
const BACKOFF_MS = [400, 1200, 2600, 4000, 5000];

const stats = {
  requests: 0,
  ok: 0,
  busy: 0,
  busyRetries: 0,
  busyExhausted: 0,
  timeouts: 0,
  errors: 0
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

function postOnce(pathName, payload, timeoutMs, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ aborted: true });
    let settled = false;
    let req = null;
    const finish = (val) => {
      if (settled) return;
      settled = true;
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
 * POST JSON to the sidecar, retrying while it reports saturation.
 * Resolves the parsed body, or null when the call could not be served.
 */
async function postSidecarJson(pathName, payload, timeoutMs = 15000, signal = null) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) return null;
    stats.requests += 1;
    const res = await postOnce(pathName, payload, timeoutMs, signal);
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
      // Real endpoint/parse failure: surface it as "no data" without retrying.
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
  return { ...stats, errorStatuses: { ...errorStatuses } };
}

function resetSidecarPostStats() {
  for (const k of Object.keys(stats)) stats[k] = 0;
  for (const k of Object.keys(errorStatuses)) delete errorStatuses[k];
}

module.exports = {
  postSidecarJson,
  getSidecarPostStats,
  resetSidecarPostStats,
  isBusyPayload,
  BACKOFF_MS
};
