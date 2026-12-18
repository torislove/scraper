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

async function scrapeJustdialTls({ category, city, onLead, log = console.log }) {
  if (!(await isTlsSidecarHealthy())) return { success: false, leads: [] };
  try {
    const res = await fetch(`${TLS_URL}/scrape/justdial`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, city }),
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) return { success: false, leads: [] };
    const data = await res.json();
    const leads = data.leads || [];

    if (typeof onLead === 'function') {
      for (const lead of leads) {
        onLead(lead);
      }
    }
    return { success: true, count: leads.length, leads };
  } catch (err) {
    log(`[TLS Sidecar Justdial] Notice: ${err.message}`);
    return { success: false, error: err.message, leads: [] };
  }
}

async function scrapeYellowpagesTls({ category, city, state, country = 'US', maxPages = 3, signal, onLead, log = console.log }) {
  if (signal?.aborted || !(await isTlsSidecarHealthy())) return { success: false, leads: [] };
  const ypKey = `${String(country).toUpperCase()}::yellowpages`;
  if ((EMPTY_DIR_CACHE.get(ypKey) || 0) > Date.now()) return { success: false, leads: [] };
  return tlsSemaphore.run(async () => {
    if (signal?.aborted) return { success: false, leads: [] };
    try {
      const res = await fetch(`${TLS_URL}/scrape/yellowpages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, city, state, country, maxPages }),
        signal: combinedSignal(8500, signal)
      });

      if (!res.ok) return { success: false, leads: [] };
      const data = await res.json();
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
      if (err?.name !== 'AbortError') log(`[TLS Sidecar YellowPages] Notice: ${err.message}`);
      return { success: false, error: err.message, leads: [] };
    }
  });
}

async function crawlWebsiteContactsTls(url, timeoutSec = 8, signal) {
  if (signal?.aborted || !(await isTlsSidecarHealthy())) return null;
  return tlsSemaphore.run(async () => {
    try {
      const res = await fetch(`${TLS_URL}/crawl/website`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, timeout: timeoutSec }),
        signal: combinedSignal((timeoutSec + 3) * 1000, signal)
      });

      if (!res.ok) return null;
      const data = await res.json();
      return data.contacts || null;
    } catch (_) {
      return null;
    }
  });
}

async function crawlWebsiteContactsBatchTls(urls = [], timeoutSec = 6, maxWorkers = 8, signal) {
  const list = Array.isArray(urls) ? urls.filter(Boolean).slice(0, 16) : [];
  if (!list.length || signal?.aborted || !(await isTlsSidecarHealthy())) return {};
  return tlsSemaphore.run(async () => {
    try {
      const httpTimeoutMs = Math.max(18000, Math.round(timeoutSec * 3200));
      const data = await postTlsSidecar('/crawl/contacts-batch', {
        urls: list, timeout: timeoutSec, maxWorkers
      }, httpTimeoutMs, signal);
      if (!data?.results || typeof data.results !== 'object') {
        console.warn(`[TLS Contacts Batch] Empty/invalid response for ${list.length} urls (ok=${data?.ok})`);
        return {};
      }
      return data.results;
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.warn(`[TLS Contacts Batch] Error (${list.length} urls): ${err.message}`);
      }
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
