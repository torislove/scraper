'use strict';

/**
 * server/src/services/jobToken.js
 * Stateless HMAC-SHA256 signed jobToken utility for the thin server API.
 * Binds { userId, sessionId, folderId, query, city, country, scope, isMaster }
 * so subsequent zone-fetch & client-ingest requests verify paid authorization
 * in O(1) without storing job state in server RAM or re-charging credits.
 */

const crypto = require('crypto');

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (refreshable via /resume-plan)

function getSecret() {
  const s = String(
    process.env.JOB_TOKEN_SECRET ||
    process.env.JWT_SECRET ||
    process.env.MASTER_KEY ||
    'scraper-local-job-token-secret-v1'
  ).trim();
  return s || 'scraper-local-job-token-secret-v1';
}

function signJobToken(payload = {}, ttlMs = DEFAULT_TTL_MS) {
  const now = Date.now();
  const rawBounds = payload.b || payload.bounds;
  const compactBounds = Array.isArray(rawBounds) && rawBounds.length === 4
    ? rawBounds.map((n) => Math.round(Number(n) * 10000) / 10000)
    : (rawBounds && Number.isFinite(Number(rawBounds.minLat)) && Number.isFinite(Number(rawBounds.maxLat))
      && Number.isFinite(Number(rawBounds.minLng)) && Number.isFinite(Number(rawBounds.maxLng))
      ? [rawBounds.minLat, rawBounds.maxLat, rawBounds.minLng, rawBounds.maxLng].map((n) => Math.round(Number(n) * 10000) / 10000)
      : null);
  const body = {
    uid: String(payload.userId || payload.uid || '').trim(),
    sid: String(payload.sessionId || payload.sid || '').trim(),
    fid: String(payload.folderId || payload.fid || '').trim(),
    q: String(payload.query || payload.q || '').trim().slice(0, 120),
    city: String(payload.city || '').trim().slice(0, 100),
    st: String(payload.stateName || payload.targetState || payload.st || '').trim().slice(0, 80),
    cc: String(payload.country || payload.cc || 'IN').toUpperCase().slice(0, 4),
    scope: String(payload.scope || 'city').toLowerCase(),
    m: Boolean(payload.isMaster || payload.m),
    ...(compactBounds ? { b: compactBounds } : {}),
    iat: now,
    exp: now + Math.max(60_000, Number(ttlMs) || DEFAULT_TTL_MS)
  };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyJobToken(token, opts = {}) {
  const expectedUserId = opts.expectedUserId || opts.userId || '';
  const expectedSessionId = opts.expectedSessionId || opts.sessionId || '';
  const raw = String(token || '').trim();
  if (!raw || !raw.includes('.')) return { ok: false, error: 'Missing or malformed jobToken.' };
  const parts = raw.split('.');
  if (parts.length !== 2) return { ok: false, error: 'Malformed jobToken.' };
  const [encoded, providedSig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(expectedSig, 'utf8');
  const b = Buffer.from(providedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Invalid jobToken signature.' };
  }
  let claims;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch (_) {
    return { ok: false, error: 'Corrupt jobToken payload.' };
  }
  if (!claims || !claims.sid || !claims.exp || Date.now() > Number(claims.exp)) {
    return { ok: false, error: 'jobToken expired. Call /api/folders/:id/resume-plan to refresh.' };
  }
  if (expectedUserId && claims.uid && String(claims.uid) !== String(expectedUserId)) {
    return { ok: false, error: 'jobToken belongs to another account.' };
  }
  if (expectedSessionId && String(claims.sid) !== String(expectedSessionId)) {
    return { ok: false, error: 'jobToken sessionId mismatch.' };
  }
  return { ok: true, claims };
}

module.exports = { signJobToken, verifyJobToken };
