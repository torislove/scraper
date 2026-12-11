'use strict';

/**
 * engines/justdial/ssrFetch.js
 * Desktop SSR (__NEXT_DATA__ via TLS sidecar), extension-relay fallback,
 * and web-scrape fallback fetchers for the JustDial engine.
 * Split out of index.js (all-area upgrade Step 1) — behavior identical,
 * except the hard page cap is now env-tunable via JD_MAX_PAGES (default 30).
 */

const http = require('http');
const { localHttpAgent } = require('../../services/concurrency');
// Module-object reference (not destructured) so unit tests can stub the
// transport/pacing primitives without monkey-patching internals.
const mobileFetch = require('./mobileFetch');
const { JD_SIDECAR, JD_BACKOFF_MS } = mobileFetch;

// All-area upgrade: SSR sweep cap raised 18 -> 30 pages, tunable via JD_MAX_PAGES.
const JD_SSR_MAX_PAGE = Math.max(1, Number(process.env.JD_MAX_PAGES) || 30);

function parseJustdialSsrPayload(html) {
  try {
    const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { rows: [], total: 0 };
    const nd = JSON.parse(m[1]);
    const listData = nd?.props?.pageProps?.listData || {};
    const rows = listData?.results?.data || [];
    const total = Number(listData?.totalNumberofResults) || 0;
    return { rows: Array.isArray(rows) ? rows : [], total };
  } catch (_) {
    return { rows: [], total: 0 };
  }
}

function parseJustdialSsrHtml(html) {
  return parseJustdialSsrPayload(html).rows;
}

async function fetchJustdialSsrViaExtension({ url, ownerUserId, zoneName = '' }) {
  const pilot = String(process.env.SCRAPER_EXT_RELAY_PILOT || '').toLowerCase();
  if (['0', 'false', 'off'].includes(pilot)) return [];
  if (!url || !ownerUserId) return [];
  try {
    const { dispatchBlindTicket } = require('../../routes/extensionRoutes');
    const result = await dispatchBlindTicket({
      targetUrl: url,
      mode: 'fetch',
      userId: ownerUserId,
      businessName: `JustDial ${zoneName || 'SSR'}`.slice(0, 80),
      timeoutMs: 6000,
      edition: 'client'
    });
    if (!result?.ok) return [];
    return parseJustdialSsrHtml(String(result.rawBody || ''));
  } catch (_) {
    return [];
  }
}

function buildJustdialSsrUrl({ category, city, zoneName = '', ncatid, page = 1 }) {
  const toSlug = (s) => String(s || '').trim().replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const citySlug = toSlug(city);
  const catSlug = toSlug(category || 'Services');
  const areaSlug = toSlug(zoneName);
  const base = areaSlug && areaSlug.toLowerCase() !== citySlug.toLowerCase()
    ? `https://www.justdial.com/${citySlug}/${catSlug}-in-${areaSlug}`
    : `https://www.justdial.com/${citySlug}/${catSlug}`;
  const nctPart = ncatid ? `/nct-${ncatid}` : '';
  return `${base}${nctPart}?page=${Math.max(1, Number(page) || 1)}`;
}

async function fetchJustdialDesktopSsrRows({ category, city, zoneName = '', ncatid, page = 1, maxPages = 1, ownerUserId = '', sessionSeenDocIds = null, signal = null }) {
  if (!city) return [];
  const startPg = Math.max(1, Number(page) || 1);
  const endPg = Math.min(JD_SSR_MAX_PAGE, startPg + Math.max(1, Number(maxPages) || 1) - 1);
  const collected = [];
  const localDocIds = new Set();
  let lastPageSig = '';

  for (let pn = startPg; pn <= endPg; pn++) {
    if (signal?.aborted) break;
    const urlPath = buildJustdialSsrUrl({ category, city, zoneName, ncatid, page: pn });
    // All-area upgrade Step 3: randomized pacing between SSR pages (150-600ms).
    await mobileFetch.abortableSleep(mobileFetch.jdJitterMs(), signal);
    if (signal?.aborted) break;
    // 429/5xx: exponential backoff (1s/2s/4s, max 3 retries) using the
    // sidecar-reported upstream status_code — never hammer a throttled feed.
    let html = '';
    let pageOk = false;
    for (let attempt = 0; attempt <= JD_BACKOFF_MS.length; attempt++) {
      if (signal?.aborted) break;
      const fetched = await mobileFetch.tlsSidecarFetch(urlPath, 6);
      const st = Number(fetched.statusCode) || 0;
      if (st !== 429 && (st === 0 || st < 500)) {
        html = fetched.text;
        pageOk = true;
        break;
      }
      if (attempt < JD_BACKOFF_MS.length) await mobileFetch.abortableSleep(JD_BACKOFF_MS[attempt], signal);
    }
    if (!pageOk) break;
    let { rows, total } = parseJustdialSsrPayload(html);
    if (rows.length === 0 && pn === 1) {
      rows = await fetchJustdialSsrViaExtension({ url: urlPath, ownerUserId, zoneName });
    }
    if (!rows || rows.length === 0) break;

    const sig = rows.slice(0, 4).map((r) => String(r?.[0] || r?.[1] || '')).join('|');
    if (pn > startPg && sig && sig === lastPageSig) break;
    lastPageSig = sig;

    let addedOnPage = 0;
    for (const r of rows) {
      const docid = String(r?.[0] || r?.[1] || '').trim();
      if (docid && localDocIds.has(docid)) continue;
      if (docid) localDocIds.add(docid);
      if (sessionSeenDocIds && docid) sessionSeenDocIds.add(docid);
      collected.push(r);
      addedOnPage++;
    }
    if (addedOnPage === 0 && pn > startPg) continue;
    if (total > 0 && pn * 10 >= total) break;
  }
  return collected;
}

function fetchJustdialWebFallback({ category, city, ncatid = null, zone = '', maxPages = 3 }) {
  return new Promise((resolve) => {
    try {
      const data = JSON.stringify({ category, city, ncatid, zone, maxPages });
      const req = http.request({
        hostname: JD_SIDECAR.hostname,
        port: Number(JD_SIDECAR.port) || 5003,
        path: '/scrape/justdial',
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        timeout: 18000
      }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => { try { resolve(JSON.parse(body)?.leads || []); } catch (_) { resolve([]); } });
      });
      req.on('error', () => resolve([]));
      req.on('timeout', () => { req.destroy(); resolve([]); });
      req.write(data);
      req.end();
    } catch (_) { resolve([]); }
  });
}

module.exports = {
  JD_SSR_MAX_PAGE,
  parseJustdialSsrPayload,
  parseJustdialSsrHtml,
  fetchJustdialSsrViaExtension,
  buildJustdialSsrUrl,
  fetchJustdialDesktopSsrRows,
  fetchJustdialWebFallback
};