'use strict';

/**
 * engines/tlsSidecar/index.js
 * Node.js client for Python TLS Impersonation Sidecar (curl_cffi + primp).
 * Bypasses Cloudflare on Justdial, YellowPages, PagesJaunes, and Yell with ~15MB RAM.
 */

const { tlsSemaphore } = require('../../services/concurrency');
const { postSidecarJson } = require('../sidecarPost');

const TLS_URL = process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003';
const TLS_PARSED = new URL(TLS_URL);
const EMPTY_DIR_CACHE = new Map();

// Directory/batch POSTs now retry a saturated sidecar instead of silently
// returning "no leads" the first time it answers 503 {"error":"Sidecar busy"}.
function postTlsSidecar(pathName, payload, timeoutMs = 15000, signal = null) {
  return postSidecarJson(pathName, payload, timeoutMs, signal);
}

function combinedSignal(timeoutMs, signal) {
  const timer = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

let _tlsHealthCache = { healthy: null, checkedAt: 0 };
async function isTlsSidecarHealthy(force = false) {
  const now = Date.now();
  const ttl = _tlsHealthCache.healthy ? 15000 : 1500;
  if (!force && _tlsHealthCache.healthy !== null && now - _tlsHealthCache.checkedAt < ttl) {
    return _tlsHealthCache.healthy;
  }
  _tlsHealthCache.checkedAt = now;
  try {
    const res = await fetch(`${TLS_URL}/health`, { signal: AbortSignal.timeout(800) });
    if (res.ok) {
      const data = await res.json();
      _tlsHealthCache.healthy = data.status === 'ok';
      return _tlsHealthCache.healthy;
    }
  } catch (_) {}
  _tlsHealthCache.healthy = false;
  return false;
}

async function scrapeJustdialTls({ category, city, onLead }) {
  if (!(await isTlsSidecarHealthy())) return { success: false, leads: [] };
  try {
    const data = await postTlsSidecar('/scrape/justdial', { category, city }, 15000);
    if (!data) return { success: false, leads: [] };
    const leads = data.leads || [];

    if (typeof onLead === 'function') {
      for (const lead of leads) {
        onLead(lead);
      }
    }
    return { success: true, count: leads.length, leads };
  } catch (err) {
    return { success: false, error: err.message, leads: [] };
  }
}

async function scrapeYellowpagesTls({ category, city, state, country = 'US', maxPages = 3, signal, onLead }) {
  if (signal?.aborted || !(await isTlsSidecarHealthy())) return { success: false, leads: [] };
  const ypKey = `${String(country).toUpperCase()}::yellowpages`;
  if ((EMPTY_DIR_CACHE.get(ypKey) || 0) > Date.now()) return { success: false, leads: [] };
  return tlsSemaphore.run(async () => {
    if (signal?.aborted) return { success: false, leads: [] };
    try {
      const data = await postTlsSidecar('/scrape/yellowpages', { category, city, state, country, maxPages }, 10000, signal);
      if (!data) return { success: false, leads: [] };
      const leads = data.leads || [];
      if (leads.length === 0) {
        if (EMPTY_DIR_CACHE.size > 100) EMPTY_DIR_CACHE.clear();
        EMPTY_DIR_CACHE.set(ypKey, Date.now() + 90 * 1000);
      }

      if (typeof onLead === 'function') {
        for (const lead of leads) {
          onLead(lead);
        }
      }
      return { success: true, count: leads.length, leads };
    } catch (err) {
      return { success: false, error: err.message, leads: [] };
    }
  });
}

async function crawlWebsiteContactsTls(url, timeoutSec = 8, signal) {
  if (signal?.aborted || !(await isTlsSidecarHealthy())) return null;
  return tlsSemaphore.run(async () => {
    try {
      const data = await postTlsSidecar('/crawl/website', { url, timeout: timeoutSec }, (timeoutSec + 3) * 1000, signal);
      return data?.contacts || null;
    } catch (_) {
      return null;
    }
  });
}

async function crawlWebsiteContactsBatchTls(urls = [], timeoutSec = 6, maxWorkers = 8, signal) {
  const list = Array.isArray(urls) ? urls.filter(Boolean).slice(0, 16) : [];
  if (!list.length || signal?.aborted || !(await isTlsSidecarHealthy())) return {};

  const runSubBatch = async (subUrls) => {
    const httpTimeoutMs = Math.max(24000, Math.round(timeoutSec * 4200));
    const data = await postTlsSidecar('/crawl/contacts-batch', {
      urls: subUrls, timeout: timeoutSec, maxWorkers: Math.min(maxWorkers, subUrls.length)
    }, httpTimeoutMs, signal);
    return data?.results && typeof data.results === 'object' ? data.results : null;
  };

  return tlsSemaphore.run(async () => {
    try {
      const direct = await runSubBatch(list);
      if (direct) return direct;

      // Batch saturated/timed out: split into resilient micro-batches of 2 URLs
      const merged = {};
      if (list.length > 2) {
        for (let i = 0; i < list.length; i += 2) {
          if (signal?.aborted) break;
          const chunk = list.slice(i, i + 2);
          const partial = await runSubBatch(chunk).catch(() => null);
          if (partial) Object.assign(merged, partial);
        }
      }
      if (Object.keys(merged).length > 0) return merged;

      // Final per-URL fallback so slow domains never drop fast ones
      await Promise.allSettled(list.slice(0, 4).map(async (u) => {
        if (signal?.aborted) return;
        const single = await postTlsSidecar('/crawl/website', { url: u, timeout: timeoutSec }, (timeoutSec + 4) * 1000, signal).catch(() => null);
        if (single?.contacts) merged[u] = single.contacts;
      }));
      return merged;
    } catch (_) {
      return {};
    }
  });
}

async function scrapeDirectoryTls({ category, city, country = 'GB', engine = '', maxPages = 2, signal, onLead, log = () => {} }) {
  if (signal?.aborted || !(await isTlsSidecarHealthy())) return { success: false, leads: [] };
  const dirKey = `${String(country).toUpperCase()}::${engine || 'primary'}`;
  if ((EMPTY_DIR_CACHE.get(dirKey) || 0) > Date.now()) return { success: false, leads: [] };

  return tlsSemaphore.run(async () => {
    if (signal?.aborted) return { success: false, leads: [] };
    try {
      const data = await postTlsSidecar('/scrape/directory', { category, city, country, engine, maxPages }, 12000, signal);
      if (!data) return { success: false, leads: [] };
      const leads = data.leads || [];
      if (leads.length === 0) {
        if (EMPTY_DIR_CACHE.size > 100) EMPTY_DIR_CACHE.clear();
        EMPTY_DIR_CACHE.set(dirKey, Date.now() + 90 * 1000);
      }
      if (typeof onLead === 'function') {
        for (const lead of leads) onLead(lead);
      }
      return { success: true, count: leads.length, leads };
    } catch (err) {
      if (err?.name !== 'AbortError') log(`[TLS Directory ${country}] Notice: ${err.message}`);
      return { success: false, error: err.message, leads: [] };
    }
  });
}

async function scrapeDirectoryBatchTls({ jobs = [], signal, onLead }) {
  if (signal?.aborted || !Array.isArray(jobs) || jobs.length === 0 || !(await isTlsSidecarHealthy())) {
    return { success: false, leads: [] };
  }
  const activeJobs = jobs.filter((j) => {
    const dirKey = `${String(j.country || 'GB').toUpperCase()}::${j.engine || 'primary'}`;
    return (EMPTY_DIR_CACHE.get(dirKey) || 0) <= Date.now();
  });
  if (activeJobs.length === 0) return { success: false, leads: [] };

  return tlsSemaphore.run(async () => {
    if (signal?.aborted) return { success: false, leads: [] };
    const data = await postTlsSidecar('/scrape/directory-batch', { jobs: activeJobs }, 14000, signal);
    const leads = data?.leads || [];
    if (typeof onLead === 'function') {
      for (const lead of leads) onLead(lead);
    }
    return { success: Boolean(data?.success), count: leads.length, leads };
  });
}

module.exports = {
  isTlsSidecarHealthy,
  scrapeJustdialTls,
  scrapeYellowpagesTls,
  scrapeDirectoryTls,
  scrapeDirectoryBatchTls,
  crawlWebsiteContactsTls,
  crawlWebsiteContactsBatchTls,
  postTlsSidecar
};
