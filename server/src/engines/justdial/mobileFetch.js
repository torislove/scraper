'use strict';

/**
 * engines/justdial/mobileFetch.js
 * Raw HTTP transport layer for the JustDial engine: mobile JSON API
 * (m.justdial.com), TLS sidecar passthrough, and plain HTTPS GET.
 * Split out of index.js (all-area upgrade Step 1) — behavior identical.
 */

const https = require('https');
const http = require('http');
const { justdialSemaphore, sharedHttpsAgent, localHttpAgent } = require('../../services/concurrency');

const RESULTS_URL = 'https://m.justdial.com/verticals/hotel/searchziva?source=2';
const JD_SIDECAR = new URL(process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003');
let _jdMobileBlockedUntil = 0;

// All-area upgrade Step 3: randomized pacing (150-600ms) + exponential backoff
// (1s/2s/4s, max 3 retries) on 429/5xx for every JustDial request.
const JD_PACING_MIN_MS = 150;
const JD_PACING_MAX_MS = 600;
const JD_BACKOFF_MS = [1000, 2000, 4000];

function jdJitterMs() {
  return JD_PACING_MIN_MS + Math.floor(Math.random() * (JD_PACING_MAX_MS - JD_PACING_MIN_MS + 1));
}

function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function onAbort() { clearTimeout(t); resolve(); }
    function done() {
      clearTimeout(t);
      if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (_) {} }
      resolve();
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isJdMobileBlocked() {
  return Date.now() < _jdMobileBlockedUntil;
}

function markJdMobileBlocked(ms = 5 * 60 * 1000) {
  _jdMobileBlockedUntil = Date.now() + ms;
}

/** Single POST attempt. Resolves { data, statusCode } or null on transport error. */
function httpsPostOnce(url, postBody, signal = null) {
  return new Promise((resolve) => {
    let done = false;
    let onAbort = null;
    const finish = (val) => {
      if (done) return;
      done = true;
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch (_) {}
      }
      resolve(val);
    };
    try {
      const u = new URL(url);
      const req = https.request({
        hostname: u.hostname,
        port: 443,
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        agent: sharedHttpsAgent,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postBody),
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
        },
        timeout: 2500
      }, (res) => {
        let d = '';
        res.on('data', chunk => { d += chunk; });
        res.on('end', () => {
          if (res.statusCode === 403 || /Access Denied/i.test(d)) {
            return finish({ data: null, statusCode: 403, blocked: true });
          }
          let parsed = null;
          try { parsed = JSON.parse(d); } catch (_) { /* non-JSON body */ }
          finish({ data: parsed, statusCode: Number(res.statusCode) || 0, blocked: false });
        });
      });
      onAbort = () => {
        try { req.destroy(); } catch (_) {}
        finish(null);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      req.on('error', () => finish(null));
      req.on('timeout', () => { try { req.destroy(); } catch (_) {} finish(null); });
      req.write(postBody);
      req.end();
    } catch (_) {
      finish(null);
    }
  });
}

function httpsPost(url, postBody, signal = null) {
  if (signal?.aborted || isJdMobileBlocked()) return Promise.resolve(null);
  return justdialSemaphore.run(async () => {
    for (let attempt = 0; attempt <= JD_BACKOFF_MS.length; attempt++) {
      if (signal?.aborted || isJdMobileBlocked()) return null;
      // Randomized jitter pacing before every attempt.
      await abortableSleep(jdJitterMs(), signal);
      if (signal?.aborted || isJdMobileBlocked()) return null;
      const out = await httpsPostOnce(url, postBody, signal);
      if (!out) {
        // Transport error/timeout: back off and retry like a server hiccup.
        if (attempt < JD_BACKOFF_MS.length) {
          await abortableSleep(JD_BACKOFF_MS[attempt], signal);
          continue;
        }
        return null;
      }
      if (out.blocked || out.statusCode === 403) {
        markJdMobileBlocked();
        return null;
      }
      if (out.statusCode === 429 || out.statusCode >= 500) {
        if (attempt < JD_BACKOFF_MS.length) {
          await abortableSleep(JD_BACKOFF_MS[attempt], signal);
          continue;
        }
        return null;
      }
      return out.data;
    }
    return null;
  });
}

/** Sidecar /fetch passthrough. Returns { text, statusCode } — the sidecar JSON
 * already carries the upstream status_code (tls_engine.py), which the SSR
 * paging loop needs for 429/5xx backoff decisions. */
function tlsSidecarFetch(targetUrl, timeoutSec = 8) {
  return justdialSemaphore.run(() => new Promise((resolve) => {
    try {
      const payload = JSON.stringify({ url: targetUrl, timeout: timeoutSec });
      const req = http.request({
        hostname: JD_SIDECAR.hostname,
        port: Number(JD_SIDECAR.port) || 5003,
        path: '/fetch',
        method: 'POST',
        agent: localHttpAgent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: (timeoutSec + 2) * 1000
      }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve({
              text: String(parsed?.text || parsed?.html || ''),
              statusCode: Number(parsed?.status_code) || 0
            });
          } catch (_) {
            resolve({ text: '', statusCode: 0 });
          }
        });
      });
      req.on('error', () => resolve({ text: '', statusCode: 0 }));
      req.on('timeout', () => { req.destroy(); resolve({ text: '', statusCode: 0 }); });
      req.write(payload);
      req.end();
    } catch (_) {
      resolve({ text: '', statusCode: 0 });
    }
  }));
}

function tlsSidecarFetchText(targetUrl, timeoutSec = 8) {
  return tlsSidecarFetch(targetUrl, timeoutSec).then((r) => r.text);
}

function httpsGet(url) {
  return new Promise((resolve) => {
    try {
      const req = https.get(url, { agent: sharedHttpsAgent, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Referer': 'https://www.justdial.com/' }, timeout: 5500 }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        let d = '';
        res.on('data', chunk => { d += chunk; });
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch (_) { resolve(null); } });
        res.on('error', () => resolve(null));
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch (_) { resolve(null); }
  });
}

module.exports = {
  RESULTS_URL,
  JD_SIDECAR,
  JD_PACING_MIN_MS,
  JD_PACING_MAX_MS,
  JD_BACKOFF_MS,
  jdJitterMs,
  abortableSleep,
  isJdMobileBlocked,
  markJdMobileBlocked,
  httpsPost,
  tlsSidecarFetch,
  tlsSidecarFetchText,
  httpsGet
};