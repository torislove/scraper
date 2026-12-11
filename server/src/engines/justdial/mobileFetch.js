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

function isJdMobileBlocked() {
  return Date.now() < _jdMobileBlockedUntil;
}

function markJdMobileBlocked(ms = 5 * 60 * 1000) {
  _jdMobileBlockedUntil = Date.now() + ms;
}

function httpsPost(url, postBody, signal = null) {
  if (signal?.aborted || isJdMobileBlocked()) return Promise.resolve(null);
  return justdialSemaphore.run(() => new Promise((resolve) => {
    if (signal?.aborted || isJdMobileBlocked()) return resolve(null);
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
            markJdMobileBlocked();
            return finish(null);
          }
          try {
            finish(JSON.parse(d));
          } catch (_) {
            finish(null);
          }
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
  }));
}

function tlsSidecarFetchText(targetUrl, timeoutSec = 8) {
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
            resolve(String(parsed?.text || parsed?.html || ''));
          } catch (_) {
            resolve('');
          }
        });
      });
      req.on('error', () => resolve(''));
      req.on('timeout', () => { req.destroy(); resolve(''); });
      req.write(payload);
      req.end();
    } catch (_) {
      resolve('');
    }
  }));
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
  isJdMobileBlocked,
  markJdMobileBlocked,
  httpsPost,
  tlsSidecarFetchText,
  httpsGet
};