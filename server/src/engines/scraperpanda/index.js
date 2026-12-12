'use strict';

/**
 * engines/scraperpanda/index.js
 * ─────────────────────────────────────────────────────────────────────────
 * ScraperPanda — our own proprietary headless JS-renderer interface.
 * Copyright (c) Scraper.co.in. All rights reserved. PROPRIETARY CODE.
 *
 * Full Lightpanda-class feature parity (HTML / PDF / screenshot / version),
 * hardened with benefits a stock CDP client does not have:
 *   1. SSRF safety gate    — every render target must pass the public-host
 *                            resolver (private/loopback/link-local blocked).
 *   2. TTL render cache    — repeat HTML URLs within CACHE_TTL_MS never re-render.
 *   3. In-flight dedup     — N concurrent callers for the same URL share ONE render.
 *   4. RAM-safe limiter    — at most MAX_CONCURRENT renders at once; extra callers
 *                            queue instead of spawning browser load on a 512 MB box.
 *   5. Circuit breaker     — after CB_THRESHOLD consecutive failures the circuit
 *                            OPENS and fast-fails for CB_COOLDOWN_MS, so a dead
 *                            container never burns sweep timeouts.
 *   6. Retry w/ backoff    — transient render blips are retried with linear backoff.
 *   7. Stats & telemetry   — renders / cache hits / dedup / failures / retries /
 *                            circuit breaks / avg latency, ready for diagnostics.
 *   8. Fail-proof          — every failure path degrades to '' / null / cached data;
 *                            the module never throws and never crashes a sweep.
 *
 * Container-safe HTTP/CDP interface. Gracefully degrades when no ScraperPanda
 * container sidecar is configured. Older containers reporting "Lightpanda" are
 * accepted as valid renderers (same CDP surface).
 * ─────────────────────────────────────────────────────────────────────────
 */

const { resolveSafePublicHost } = require('../../middleware/security');

const SCRAPERPANDA_ENGINE = 'scraperpanda';
const SCRAPERPANDA_VERSION = '1.1.0';

const SCRAPERPANDA_CDP_URL = String(
  process.env.SCRAPERPANDA_CDP_URL || process.env.LIGHTPANDA_CDP_URL || ''
).trim();

if (!process.env.SCRAPERPANDA_CDP_URL && process.env.LIGHTPANDA_CDP_URL) {
  // Deprecated fallback: old env name kept for one release.
  console.warn('[scraperpanda] LIGHTPANDA_CDP_URL is deprecated; rename to SCRAPERPANDA_CDP_URL.');
}

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const num = (v, dflt) => { const n = Number(v); return Number.isFinite(n) ? n : dflt; };

const MAX_CONCURRENT = clamp(num(process.env.SCRAPERPANDA_MAX_CONCURRENT, 2), 1, 8);
const CACHE_TTL_MS = clamp(num(process.env.SCRAPERPANDA_CACHE_TTL_MS, 6 * 60 * 60 * 1000), 1000, 24 * 60 * 60 * 1000);
const CACHE_MAX_ENTRIES = clamp(num(process.env.SCRAPERPANDA_CACHE_MAX, 400), 16, 5000);
const RETRY_ATTEMPTS = clamp(num(process.env.SCRAPERPANDA_RETRIES, 2), 1, 5);
const RETRY_BASE_DELAY_MS = clamp(num(process.env.SCRAPERPANDA_RETRY_DELAY_MS, 250), 50, 5000);
const CB_THRESHOLD = clamp(num(process.env.SCRAPERPANDA_CB_THRESHOLD, 3), 1, 20);
const CB_COOLDOWN_MS = clamp(num(process.env.SCRAPERPANDA_CB_COOLDOWN_MS, 30000), 1000, 10 * 60 * 1000);

// Endpoint paths — Lightpanda-compatible, overridable if a container differs.
const ENDPOINTS = Object.freeze({
  html: String(process.env.SCRAPERPANDA_EP_HTML || '/fetch'),
  pdf: String(process.env.SCRAPERPANDA_EP_PDF || '/pdf'),
  screenshot: String(process.env.SCRAPERPANDA_EP_SCREENSHOT || '/screenshot'),
  version: '/json/version'
});

// ── Stats / telemetry ────────────────────────────────────────────────────
const stats = {
  renders: 0,          // HTML renders sent to the container
  pdfs: 0,             // PDF renders sent to the container
  screenshots: 0,      // screenshot renders sent to the container
  cacheHits: 0,        // served from TTL cache
  dedupJoins: 0,       // callers that joined an in-flight render
  retries: 0,          // retry attempts performed
  failures: 0,         // renders that errored / timed out / non-OK
  blockedTargets: 0,   // SSRF gate rejections
  circuitBreaks: 0,    // requests fast-failed by an open circuit
  avgLatencyMs: 0
};

// ── TTL cache ────────────────────────────────────────────────────────────
const cache = new Map(); // url -> { html, expiresAt }

function cacheGet(url) {
  const hit = cache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) { cache.delete(url); return null; }
  return hit.html;
}

function cacheSet(url, html) {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const overflow = cache.size - CACHE_MAX_ENTRIES + 1;
    let dropped = 0;
    for (const key of cache.keys()) { if (dropped++ >= overflow) break; cache.delete(key); }
  }
  cache.set(url, { html, expiresAt: Date.now() + CACHE_TTL_MS });
}

// ── In-flight dedup ──────────────────────────────────────────────────────
const inflight = new Map(); // url -> Promise

// ── RAM-safe concurrency limiter ─────────────────────────────────────────
let activeRenders = 0;
const waiters = [];

function acquireSlot() {
  if (activeRenders < MAX_CONCURRENT) { activeRenders += 1; return Promise.resolve(); }
  return new Promise((resolve) => waiters.push(resolve));
}

function releaseSlot() {
  const next = waiters.shift();
  if (next) next(); // slot transfers directly to the next waiter
  else activeRenders = Math.max(0, activeRenders - 1);
}

// ── Circuit breaker ──────────────────────────────────────────────────────
const breaker = { consecutive: 0, openUntil: 0 };
const circuitIsOpen = () => Date.now() < breaker.openUntil;
function breakerRecordSuccess() { breaker.consecutive = 0; breaker.openUntil = 0; }
function breakerRecordFailure() {
  breaker.consecutive += 1;
  if (breaker.consecutive >= CB_THRESHOLD) {
    breaker.openUntil = Date.now() + CB_COOLDOWN_MS;
    breaker.consecutive = 0; // re-arm after the cooldown
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── SSRF safety gate ─────────────────────────────────────────────────────
async function isRenderTargetAllowed(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return Boolean(await resolveSafePublicHost(parsed.hostname));
  } catch (_) { return false; }
}

// ── Core sidecar request: breaker -> limiter -> retry/backoff -> stats ───
async function sidecarRequest(pathname, url, { asBuffer = false, timeoutMs = 12000 } = {}) {
  if (!SCRAPERPANDA_CDP_URL) return null;
  if (circuitIsOpen()) { stats.circuitBreaks += 1; return null; }

  await acquireSlot();
  try {
    let lastError = null;
    for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt += 1) {
      const started = Date.now();
      try {
        const res = await fetch(`${SCRAPERPANDA_CDP_URL.replace(/\/+$/, '')}${pathname}?url=${encodeURIComponent(url)}`, {
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (res.ok) {
          breakerRecordSuccess();
          stats.avgLatencyMs = Math.round((stats.avgLatencyMs * 0.8 + (Date.now() - started) * 0.2) * 10) / 10;
          return asBuffer ? Buffer.from(await res.arrayBuffer()) : await res.text();
        }
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) { lastError = err; }
      if (attempt < RETRY_ATTEMPTS) { stats.retries += 1; await sleep(RETRY_BASE_DELAY_MS * attempt); }
    }
    breakerRecordFailure();
    stats.failures += 1;
    return null;
  } finally {
    releaseSlot();
  }
}

// ── Public API ───────────────────────────────────────────────────────────

async function isScraperpandaAvailable() {
  if (!SCRAPERPANDA_CDP_URL) return false;
  try {
    const res = await fetch(`${SCRAPERPANDA_CDP_URL.replace(/\/+$/, '')}${ENDPOINTS.version}`, { signal: AbortSignal.timeout(1000) });
    if (res.ok) {
      const data = await res.json();
      const browser = String(data?.Browser || '');
      // Accept our own ScraperPanda builds; older containers reporting
      // "Lightpanda" are also valid renderers (same CDP surface).
      return Boolean(browser) && !/chrome|edge/i.test(browser);
    }
  } catch (_) {}
  return false;
}

async function getScraperpandaVersion() {
  if (!SCRAPERPANDA_CDP_URL) return null;
  try {
    const res = await fetch(`${SCRAPERPANDA_CDP_URL.replace(/\/+$/, '')}${ENDPOINTS.version}`, { signal: AbortSignal.timeout(1500) });
    if (res.ok) { const d = await res.json(); return String(d?.Browser || d?.['Protocol-Version'] || '') || null; }
  } catch (_) {}
  return null;
}

/**
 * Renders a JS-heavy URL to HTML via the configured ScraperPanda sidecar.
 * Benefits applied in order: safety gate -> cache -> dedup -> limiter/retry.
 * @returns {Promise<string>} rendered HTML or '' (never throws)
 */
async function renderPageScraperpanda(url, options = {}) {
  try {
    if (!SCRAPERPANDA_CDP_URL || !url) return '';
    const timeoutMs = clamp(num(options.timeout, 12000), 1000, 120000);

    if (!(await isRenderTargetAllowed(url))) { stats.blockedTargets += 1; return ''; }
    if (!options.skipCache) {
      const cached = cacheGet(url);
      if (cached !== null) { stats.cacheHits += 1; return cached; }
    }

    const running = inflight.get(url);
    if (running) { stats.dedupJoins += 1; return await running; }

    const task = (async () => {
      stats.renders += 1;
      const html = await sidecarRequest(ENDPOINTS.html, url, { timeoutMs });
      const out = html || '';
      if (out) cacheSet(url, out);
      return out;
    })();

    inflight.set(url, task);
    try { return await task; } finally { if (inflight.get(url) === task) inflight.delete(url); }
  } catch (_) { return ''; }
}

/**
 * Renders a JS-heavy URL to PDF bytes (Lightpanda /pdf parity).
 * @returns {Promise<Buffer|null>} PDF bytes or null (never throws)
 */
async function renderPdfScraperpanda(url, options = {}) {
  try {
    if (!SCRAPERPANDA_CDP_URL || !url) return null;
    if (!(await isRenderTargetAllowed(url))) { stats.blockedTargets += 1; return null; }
    stats.pdfs += 1;
    return await sidecarRequest(ENDPOINTS.pdf, url, { asBuffer: true, timeoutMs: clamp(num(options.timeout, 20000), 1000, 120000) });
  } catch (_) { return null; }
}

/**
 * Renders a JS-heavy URL to a PNG screenshot (Lightpanda /screenshot parity).
 * @returns {Promise<Buffer|null>} PNG bytes or null (never throws)
 */
async function renderScreenshotScraperpanda(url, options = {}) {
  try {
    if (!SCRAPERPANDA_CDP_URL || !url) return null;
    if (!(await isRenderTargetAllowed(url))) { stats.blockedTargets += 1; return null; }
    stats.screenshots += 1;
    return await sidecarRequest(ENDPOINTS.screenshot, url, { asBuffer: true, timeoutMs: clamp(num(options.timeout, 20000), 1000, 120000) });
  } catch (_) { return null; }
}

function getScraperpandaStats() {
  return {
    engine: SCRAPERPANDA_ENGINE,
    version: SCRAPERPANDA_VERSION,
    configured: Boolean(SCRAPERPANDA_CDP_URL),
    maxConcurrent: MAX_CONCURRENT,
    activeRenders,
    queued: waiters.length,
    cacheEntries: cache.size,
    cacheTtlMs: CACHE_TTL_MS,
    circuitOpen: circuitIsOpen(),
    ...stats
  };
}

module.exports = {
  SCRAPERPANDA_ENGINE,
  SCRAPERPANDA_VERSION,
  isScraperpandaAvailable,
  getScraperpandaVersion,
  isRenderTargetAllowed,
  renderPageScraperpanda,
  renderPdfScraperpanda,
  renderScreenshotScraperpanda,
  getScraperpandaStats
};