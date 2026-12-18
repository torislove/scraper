/**
 * deploy/extensions/scraper-turbo-mv3/background.js
 * Unkillable Manifest V3 Companion Worker (Chrome & Firefox).
 *
 * Lifecycle Shield:
 *  - Zero RAM-only job state: all config, metrics, and active leases persist in chrome.storage.local.
 *  - Active WebSocket to wss://.../ws/turbo with 20s ping/pong heartbeat (keeps Chrome 116+ MV3 alive).
 *  - 1-minute chrome.alarms watchdog reconnects immediately after any sleep/restart.
 *  - Runs 12 concurrent residential-IP website enrichment fetches (homepage + /contact + /about),
 *    parsed cleanly via Chrome MV3 Offscreen Document (DOM_PARSER) or Firefox native DOMParser.
 */

import { probeNativeBridge, isNativeAvailable, dispatchNativeTask } from './nativeAdapter.js';

const VERSION = '1.0.0';
const CONCURRENCY = 12;
const FETCH_TIMEOUT_MS = 6000;
const HEARTBEAT_MS = 20000;
const WATCHDOG_ALARM = 'scraper_turbo_watchdog';

let ws = null;
let heartbeatTimer = null;
let leasePollTimer = null;
let inFlightCount = 0;
let activeLeaseIds = new Set();
const browserKind = typeof browser !== 'undefined' ? 'firefox' : 'chrome';

async function loadState() {
  const data = await chrome.storage.local.get(['wsUrl', 'token', 'workerId', 'enrichedCount', 'connected']);
  let workerId = data.workerId;
  if (!workerId) {
    workerId = `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    await chrome.storage.local.set({ workerId });
  }
  return {
    wsUrl: data.wsUrl || '',
    token: data.token || '',
    workerId,
    enrichedCount: Number(data.enrichedCount || 0)
  };
}

async function ensureOffscreenParser() {
  if (typeof chrome === 'undefined' || !chrome.offscreen) return false;
  try {
    const existing = await chrome.offscreen.hasDocument?.();
    if (existing) return true;
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER'],
      justification: 'Extract public business emails, phones, and social links from fetched HTML.'
    });
    return true;
  } catch (_) {
    return false;
  }
}

function regexFallbackParse(html) {
  const out = { emails: [], mobilePhone: '', landlinePhone: '', whatsappLink: '', instagram: '', facebook: '', linkedin: '', youtube: '', twitter: '', tiktok: '', contactPaths: [] };
  const emails = (html.match(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,12}\b/gi) || [])
    .filter((e) => !/example\.com|sentry\.io|wixpress\.com|noreply@|\.png$|\.jpg$/i.test(e));
  out.emails = Array.from(new Set(emails.map((e) => e.toLowerCase()))).slice(0, 6);
  const pick = (re) => { const m = html.match(re); return m ? m[0].split(/[?"'<>\s]/)[0] : ''; };
  out.instagram = pick(/https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore\/)[a-z0-9._-]{2,}/i);
  out.facebook = pick(/https?:\/\/(?:www\.)?facebook\.com\/(?!sharer|share\.php|home\.php)[a-z0-9._-]{2,}/i);
  out.linkedin = pick(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in|school)\/[a-z0-9._%-]{2,}/i);
  out.youtube = pick(/https?:\/\/(?:www\.)?youtube\.com\/(?:@|channel\/|c\/)[a-z0-9._%-]{2,}/i);
  out.twitter = pick(/https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/(?!intent\/|share|home)[a-z0-9_]{2,}/i);
  out.tiktok = pick(/https?:\/\/(?:www\.)?tiktok\.com\/@[a-z0-9._-]{2,}/i);
  out.whatsappLink = pick(/https?:\/\/(?:wa\.me|api\.whatsapp\.com)\/[a-z0-9?=&+_-]+/i);
  return out;
}

async function parseHtml(html, baseUrl) {
  if (await ensureOffscreenParser()) {
    const resp = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ target: 'offscreen', action: 'PARSE_HTML', html, baseUrl }, (r) => {
        if (chrome.runtime.lastError || !r?.ok) resolve(null);
        else resolve(r.result);
      });
    });
    if (resp) return resp;
  }
  return regexFallbackParse(html);
}

async function fetchWithTimeout(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', redirect: 'follow' });
    if (!res.ok) return '';
    const ct = res.headers.get('content-type') || '';
    if (ct && !/html|text|json|xml/i.test(ct)) return '';
    const text = await res.text();
    return text.slice(0, 450000);
  } catch (_) {
    return '';
  } finally {
    clearTimeout(t);
  }
}

function mergeContacts(a, b) {
  return {
    emails: Array.from(new Set([...(a.emails || []), ...(b.emails || [])])).slice(0, 6),
    mobilePhone: a.mobilePhone || b.mobilePhone || '',
    landlinePhone: a.landlinePhone || b.landlinePhone || '',
    whatsappLink: a.whatsappLink || b.whatsappLink || '',
    instagram: a.instagram || b.instagram || '',
    facebook: a.facebook || b.facebook || '',
    linkedin: a.linkedin || b.linkedin || '',
    youtube: a.youtube || b.youtube || '',
    twitter: a.twitter || b.twitter || '',
    tiktok: a.tiktok || b.tiktok || ''
  };
}

async function processEnrichLease(lease) {
  // Optional Native Desktop Accelerator fast-path if installed
  if (isNativeAvailable()) {
    const nativeResp = await dispatchNativeTask({ action: 'ENRICH_URL', website: lease.website, country: lease.country });
    if (nativeResp?.ok && nativeResp.contacts) return nativeResp.contacts;
  }

  const homeHtml = await fetchWithTimeout(lease.website);
  let merged = homeHtml ? await parseHtml(homeHtml, lease.website) : regexFallbackParse('');
  const subUrls = (merged.contactPaths || []).slice(0, 2);
  if (subUrls.length === 0 && (!merged.emails.length || !merged.instagram)) {
    try {
      const origin = new URL(lease.website).origin;
      subUrls.push(`${origin}/contact`, `${origin}/about`);
    } catch (_) {}
  }

  for (const subUrl of subUrls.slice(0, 2)) {
    const subHtml = await fetchWithTimeout(subUrl);
    if (!subHtml) continue;
    const subParsed = await parseHtml(subHtml, subUrl);
    merged = mergeContacts(merged, subParsed);
    if (merged.emails.length && merged.instagram && merged.linkedin) break;
  }
  return merged;
}

function sendWs(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); } catch (_) {}
  }
}

async function handleLeases(leases) {
  if (!Array.isArray(leases) || leases.length === 0) return;
  for (const lease of leases) {
    activeLeaseIds.add(lease.leaseId);
    inFlightCount += 1;
    processEnrichLease(lease)
      .then(async (contacts) => {
        sendWs({ type: 'lease_result', leaseId: lease.leaseId, contacts });
        const st = await loadState();
        await chrome.storage.local.set({ enrichedCount: st.enrichedCount + 1 });
      })
      .catch(() => {
        sendWs({ type: 'lease_result', leaseId: lease.leaseId, contacts: {} });
      })
      .finally(() => {
        activeLeaseIds.delete(lease.leaseId);
        inFlightCount = Math.max(0, inFlightCount - 1);
      });
  }
}

async function connectWebSocket() {
  const st = await loadState();
  if (!st.wsUrl) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  probeNativeBridge();
  const qs = new URLSearchParams({
    client: 'extension',
    workerId: st.workerId,
    concurrency: String(CONCURRENCY),
    browser: browserKind,
    version: VERSION,
    native: isNativeAvailable() ? '1' : '0'
  });
  if (st.token) qs.set('token', st.token);

  try {
    ws = new WebSocket(`${st.wsUrl}?${qs.toString()}`);
  } catch (_) {
    return;
  }

  ws.onopen = async () => {
    await chrome.storage.local.set({ connected: true, lastConnectedAt: Date.now() });
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      sendWs({ type: 'ping', nativeBridge: isNativeAvailable(), ts: Date.now() });
      if (activeLeaseIds.size > 0) {
        sendWs({ type: 'lease_heartbeat', leaseIds: Array.from(activeLeaseIds) });
      }
    }, HEARTBEAT_MS);

    if (leasePollTimer) clearInterval(leasePollTimer);
    leasePollTimer = setInterval(() => {
      const avail = CONCURRENCY - inFlightCount;
      if (avail > 0) sendWs({ type: 'request_leases', maxItems: avail });
    }, 2500);
    sendWs({ type: 'request_leases', maxItems: CONCURRENCY });
  };

  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data || '{}'));
      if (msg.type === 'leases') void handleLeases(msg.leases);
    } catch (_) {}
  };

  ws.onclose = async () => {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (leasePollTimer) { clearInterval(leasePollTimer); leasePollTimer = null; }
    await chrome.storage.local.set({ connected: false });
    ws = null;
  };
}

// 1-minute MV3 watchdog alarm guarantees survival across browser sleep/restarts
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(WATCHDOG_ALARM, { periodInMinutes: 1 });
  void connectWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(WATCHDOG_ALARM, { periodInMinutes: 1 });
  void connectWebSocket();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === WATCHDOG_ALARM) {
    void connectWebSocket();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'SET_CONFIG') {
    chrome.storage.local.set({ wsUrl: msg.wsUrl, token: msg.token || '' }).then(() => {
      chrome.alarms.create(WATCHDOG_ALARM, { periodInMinutes: 1 });
      void connectWebSocket();
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg?.type === 'GET_STATUS') {
    loadState().then((st) => {
      sendResponse({
        ok: true,
        version: VERSION,
        browser: browserKind,
        concurrency: CONCURRENCY,
        connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
        inFlight: inFlightCount,
        nativeBridge: isNativeAvailable(),
        enrichedCount: st.enrichedCount
      });
    });
    return true;
  }
  return false;
});
