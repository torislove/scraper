'use strict';

/**
 * server/src/services/turboLeaseCoordinator.js
 * Redis-backed (with local-dev memory fallback) Hybrid Desktop Turbo Lease Coordinator.
 *
 * - Tracks connected Companion MV3 Extension workers per user (`turbo:ext:{uid}:{workerId}`, 45s TTL).
 * - Queues website/social enrichment tasks as soon as ANY zone yields leads (pipelined).
 * - Leases parallel batches (10-16 URLs, 30s TTL) to the user's Desktop Extension over WSS.
 * - Reclaims any expired lease (>30s) or unserviced task automatically onto the SkyRainCloud
 *   12 GiB worker pool so scrapes NEVER stall.
 * - Populates the shared 7-day Redis + SQLite domainContactCache for all future users.
 */

const crypto = require('crypto');
const redisClient = require('./redisClient');
const domainCache = require('./domainContactCache');
const store = require('../store');
const sse = require('../sse');
const { isValidBusinessEmail, getRegistrableDomain, sanitizeSocialUrl } = require('../taxonomy/safetyFilter');
const { sanitizePublicLead } = require('./leadSanitizer');

const DEFAULT_LEASE_TTL_SEC = 30;
const EXT_PRESENCE_TTL_SEC = 45;

// Local memory fallback when REDIS_URL is not configured
const memQueues = new Map();       // uid -> Array<task>
const memActiveLeases = new Map(); // leaseId -> { task, workerId, expiresAt }
const memExtensions = new Map();   // `${uid}:${workerId}` -> { uid, workerId, meta, expiresAt }

function cleanUid(uid = 'default') {
  return String(uid || 'default').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
}

function cleanDomainFromUrl(url = '') {
  try {
    const raw = String(url || '').trim();
    if (!raw) return '';
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(withProto).hostname.toLowerCase().replace(/^www\./, '');
    return getRegistrableDomain(host) || host;
  } catch (_) {
    return '';
  }
}

async function registerExtensionWorker(ownerUserId, workerId, meta = {}) {
  const uid = cleanUid(ownerUserId);
  const wid = String(workerId || 'ext').slice(0, 48);
  const payload = {
    uid,
    workerId: wid,
    version: String(meta.version || '1.0.0').slice(0, 24),
    browser: String(meta.browser || 'chrome').slice(0, 24),
    concurrency: Math.max(4, Math.min(20, Number(meta.concurrency) || 12)),
    nativeBridge: Boolean(meta.nativeBridge),
    updatedAt: Date.now()
  };
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      await q.set(`turbo:ext:${uid}:${wid}`, JSON.stringify(payload), 'EX', EXT_PRESENCE_TTL_SEC);
      return payload;
    } catch (_) {}
  }
  memExtensions.set(`${uid}:${wid}`, { ...payload, expiresAt: Date.now() + EXT_PRESENCE_TTL_SEC * 1000 });
  return payload;
}

async function unregisterExtensionWorker(ownerUserId, workerId) {
  const uid = cleanUid(ownerUserId);
  const wid = String(workerId || 'ext').slice(0, 48);
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try { await q.del(`turbo:ext:${uid}:${wid}`); } catch (_) {}
  }
  memExtensions.delete(`${uid}:${wid}`);
}

async function listActiveExtensions(ownerUserId) {
  const uid = cleanUid(ownerUserId);
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      const keys = await q.keys(`turbo:ext:${uid}:*`);
      if (!keys.length) return [];
      const vals = await q.mget(...keys);
      return vals.map((v) => { try { return v ? JSON.parse(v) : null; } catch (_) { return null; } }).filter(Boolean);
    } catch (_) {}
  }
  const now = Date.now();
  const out = [];
  for (const [k, v] of memExtensions.entries()) {
    if (v.expiresAt <= now) { memExtensions.delete(k); continue; }
    if (v.uid === uid) out.push(v);
  }
  return out;
}

async function hasActiveExtension(ownerUserId) {
  const list = await listActiveExtensions(ownerUserId);
  return list.length > 0;
}

async function enqueueEnrichTask({ sessionId = '', ownerUserId = 'default', leadId = '', website = '', name = '', city = '', country = 'IN' } = {}) {
  const domain = cleanDomainFromUrl(website);
  if (!domain || !leadId) return { queued: false, reason: 'missing_domain' };

  // Check shared 7-day Redis + SQLite domain cache first — instant hit!
  const cached = await domainCache.getCachedDomainContactsAsync(domain);
  if (cached && ((cached.emails && cached.emails.length) || cached.instagram || cached.facebook || cached.linkedin || cached.youtube || cached.twitter || cached.mobilePhone)) {
    applyEnrichedContactsToLead(leadId, sessionId, ownerUserId, cached);
    return { queued: false, cacheHit: true, domain };
  }

  const uid = cleanUid(ownerUserId);
  const leaseId = `ls_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const task = {
    leaseId,
    kind: 'enrich',
    sessionId: String(sessionId || ''),
    ownerUserId: uid,
    leadId: String(leadId),
    domain,
    website: /^https?:\/\//i.test(website) ? website : `https://${website}`,
    name: String(name || '').slice(0, 140),
    city: String(city || '').slice(0, 80),
    country: String(country || 'IN').toUpperCase(),
    createdAt: Date.now()
  };

  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      const dedupeKey = `turbo:seen:${uid}:${domain}`;
      const isNew = await q.set(dedupeKey, leaseId, 'EX', 600, 'NX');
      if (!isNew) return { queued: false, duplicate: true, domain };
      await q.rpush(`turbo:q:enrich:${uid}`, JSON.stringify(task));
      await q.expire(`turbo:q:enrich:${uid}`, 1800);
      await q.sadd('turbo:q:owners', uid);
      return { queued: true, leaseId, domain };
    } catch (_) {}
  }

  if (!memQueues.has(uid)) memQueues.set(uid, []);
  const arr = memQueues.get(uid);
  if (arr.some((t) => t.domain === domain)) return { queued: false, duplicate: true, domain };
  arr.push(task);
  return { queued: true, leaseId, domain };
}

async function claimEnrichLeaseBatch(ownerUserId, workerId, maxItems = 12, ttlSec = DEFAULT_LEASE_TTL_SEC) {
  const uid = cleanUid(ownerUserId);
  const cap = Math.max(1, Math.min(20, Number(maxItems) || 12));
  const ttl = Math.max(10, Math.min(90, Number(ttlSec) || DEFAULT_LEASE_TTL_SEC));
  const expiresAt = Date.now() + ttl * 1000;
  const leased = [];

  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      const qKey = `turbo:q:enrich:${uid}`;
      for (let i = 0; i < cap; i += 1) {
        const raw = await q.lpop(qKey);
        if (!raw) break;
        const task = JSON.parse(raw);
        const rec = { ...task, workerId: String(workerId || 'ext'), expiresAt };
        await q.set(`turbo:lease:${task.leaseId}`, JSON.stringify(rec), 'EX', ttl + 15);
        await q.zadd('turbo:leases:exp', expiresAt, task.leaseId);
        leased.push(rec);
      }
      return leased;
    } catch (_) {}
  }

  const arr = memQueues.get(uid) || [];
  while (leased.length < cap && arr.length > 0) {
    const task = arr.shift();
    const rec = { ...task, workerId: String(workerId || 'ext'), expiresAt };
    memActiveLeases.set(task.leaseId, rec);
    leased.push(rec);
  }
  return leased;
}

async function heartbeatLeases(leaseIds = [], workerId = '', ttlSec = DEFAULT_LEASE_TTL_SEC) {
  const ids = Array.isArray(leaseIds) ? leaseIds.filter(Boolean).slice(0, 40) : [];
  if (!ids.length) return 0;
  const ttl = Math.max(10, Math.min(90, Number(ttlSec) || DEFAULT_LEASE_TTL_SEC));
  const expiresAt = Date.now() + ttl * 1000;
  let renewed = 0;

  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    for (const id of ids) {
      try {
        const raw = await q.get(`turbo:lease:${id}`);
        if (!raw) continue;
        const rec = JSON.parse(raw);
        if (workerId && rec.workerId && rec.workerId !== workerId) continue;
        rec.expiresAt = expiresAt;
        await q.set(`turbo:lease:${id}`, JSON.stringify(rec), 'EX', ttl + 15);
        await q.zadd('turbo:leases:exp', expiresAt, id);
        renewed += 1;
      } catch (_) {}
    }
    return renewed;
  }

  for (const id of ids) {
    const rec = memActiveLeases.get(id);
    if (!rec) continue;
    rec.expiresAt = expiresAt;
    renewed += 1;
  }
  return renewed;
}

function sanitizeExtractedContacts(raw = {}) {
  const emails = [];
  const rawEmails = Array.isArray(raw.emails) ? raw.emails : (raw.email ? [raw.email] : []);
  for (const e of rawEmails) {
    const cleaned = String(e || '').trim().toLowerCase();
    if (cleaned && isValidBusinessEmail(cleaned) && !emails.includes(cleaned)) emails.push(cleaned);
  }
  const cleanSoc = (platform, val) => {
    const s = String(val || '').trim();
    if (!s) return '';
    return sanitizeSocialUrl(s, platform) || '';
  };
  return {
    emails: emails.slice(0, 6),
    mobilePhone: String(raw.mobilePhone || '').trim().slice(0, 24),
    landlinePhone: String(raw.landlinePhone || '').trim().slice(0, 24),
    whatsappLink: /^https?:\/\/(?:wa\.me|api\.whatsapp\.com)\//i.test(String(raw.whatsappLink || '')) ? String(raw.whatsappLink).trim() : '',
    instagram: cleanSoc('instagram', raw.instagram),
    facebook: cleanSoc('facebook', raw.facebook),
    linkedin: cleanSoc('linkedin', raw.linkedin),
    youtube: cleanSoc('youtube', raw.youtube),
    twitter: cleanSoc('twitter', raw.twitter),
    tiktok: cleanSoc('tiktok', raw.tiktok)
  };
}

function applyEnrichedContactsToLead(leadId, sessionId, ownerUserId, contacts) {
  const existing = store.getVendorById(leadId);
  if (!existing) return null;
  let changed = false;
  if (contacts.emails?.length) {
    const merged = Array.from(new Set([...(existing.emails || []), ...(existing.email ? [existing.email] : []), ...contacts.emails])).slice(0, 6);
    if (merged.length > (existing.emails?.length || 0) || !existing.email) {
      existing.emails = merged;
      if (!existing.email) existing.email = merged[0];
      changed = true;
    }
  }
  if (contacts.mobilePhone && !existing.mobilePhone) {
    existing.mobilePhone = contacts.mobilePhone;
    if (!existing.phone) existing.phone = contacts.mobilePhone;
    existing.isMobile = true;
    changed = true;
  }
  if (contacts.landlinePhone && !existing.landlinePhone) {
    existing.landlinePhone = contacts.landlinePhone;
    changed = true;
  }
  if (contacts.whatsappLink && !existing.whatsappLink) {
    existing.whatsappLink = contacts.whatsappLink;
    changed = true;
  }
  for (const field of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok']) {
    if (contacts[field] && !existing[field]) {
      existing[field] = contacts[field];
      changed = true;
    }
  }
  if (changed) {
    existing.enrichedAt = Date.now();
    existing.updatedAt = Date.now();
    store.persistVendorUpdate(existing);
    if (sessionId) {
      sse.broadcastVendor(sanitizePublicLead(existing), sessionId, { ownerUserId: existing.ownerUserId || ownerUserId });
    }
  }
  return existing;
}

async function completeLease(leaseId, ownerUserId, rawResult = {}) {
  const uid = cleanUid(ownerUserId);
  let rec = null;
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      const raw = await q.get(`turbo:lease:${leaseId}`);
      if (raw) rec = JSON.parse(raw);
      await q.del(`turbo:lease:${leaseId}`);
      await q.zrem('turbo:leases:exp', leaseId);
    } catch (_) {}
  } else {
    rec = memActiveLeases.get(leaseId) || null;
    memActiveLeases.delete(leaseId);
  }
  if (!rec) return { ok: false, reason: 'lease_not_found' };
  if (rec.ownerUserId && rec.ownerUserId !== uid && uid !== 'admin') {
    return { ok: false, reason: 'forbidden_lease' };
  }

  const clean = sanitizeExtractedContacts(rawResult);
  const hasUseful = clean.emails.length > 0 || clean.mobilePhone || clean.instagram || clean.facebook || clean.linkedin || clean.youtube || clean.twitter || clean.tiktok;
  if (hasUseful && rec.domain) {
    domainCache.setCachedDomainContacts(rec.domain, clean);
  }
  const updated = hasUseful
    ? applyEnrichedContactsToLead(rec.leadId, rec.sessionId, rec.ownerUserId, clean)
    : null;
  return { ok: true, leaseId, domain: rec.domain, updated: Boolean(updated), contactsFound: hasUseful };
}

/**
 * Reclaim expired leases (>30s without completion/heartbeat) AND unserviced tasks
 * when no extension is connected — handing them cleanly to the SkyRainCloud VPS worker pool.
 */
async function reclaimExpiredAndUnserviced(onFallbackTask, maxReclaim = 16) {
  const now = Date.now();
  const reclaimed = [];
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;

  if (q && redisClient.isQueueReady()) {
    try {
      const expiredIds = await q.zrangebyscore('turbo:leases:exp', '-inf', now, 'LIMIT', 0, maxReclaim);
      for (const id of expiredIds) {
        const raw = await q.get(`turbo:lease:${id}`);
        await q.zrem('turbo:leases:exp', id);
        await q.del(`turbo:lease:${id}`);
        if (raw) {
          try { reclaimed.push(JSON.parse(raw)); } catch (_) {}
        }
      }
      // Also drain queues whose owner has NO active extension connected (older than 3s)
      const owners = await q.smembers('turbo:q:owners');
      for (const uid of owners) {
        if (reclaimed.length >= maxReclaim) break;
        const extActive = await hasActiveExtension(uid);
        if (extActive) continue;
        while (reclaimed.length < maxReclaim) {
          const head = await q.lindex(`turbo:q:enrich:${uid}`, 0);
          if (!head) {
            await q.srem('turbo:q:owners', uid);
            break;
          }
          const parsed = JSON.parse(head);
          if ((now - Number(parsed.createdAt || 0)) < 2500) break;
          await q.lpop(`turbo:q:enrich:${uid}`);
          reclaimed.push(parsed);
        }
      }
    } catch (_) {}
  } else {
    for (const [id, rec] of memActiveLeases.entries()) {
      if (reclaimed.length >= maxReclaim) break;
      if (rec.expiresAt <= now) {
        memActiveLeases.delete(id);
        reclaimed.push(rec);
      }
    }
    for (const [uid, arr] of memQueues.entries()) {
      if (reclaimed.length >= maxReclaim) break;
      if (await hasActiveExtension(uid)) continue;
      while (reclaimed.length < maxReclaim && arr.length > 0) {
        if ((now - Number(arr[0].createdAt || 0)) < 2500) break;
        reclaimed.push(arr.shift());
      }
    }
  }

  if (typeof onFallbackTask === 'function' && reclaimed.length > 0) {
    await Promise.allSettled(reclaimed.map((task) => onFallbackTask(task)));
  }
  return reclaimed.length;
}

let reclaimerTimer = null;
function startLeaseReclaimerLoop(onFallbackTask, intervalMs = 5000) {
  if (reclaimerTimer) return reclaimerTimer;
  reclaimerTimer = setInterval(() => {
    reclaimExpiredAndUnserviced(onFallbackTask, 16).catch(() => {});
  }, intervalMs);
  if (typeof reclaimerTimer.unref === 'function') reclaimerTimer.unref();
  return reclaimerTimer;
}

module.exports = {
  DEFAULT_LEASE_TTL_SEC,
  cleanDomainFromUrl,
  registerExtensionWorker,
  unregisterExtensionWorker,
  listActiveExtensions,
  hasActiveExtension,
  enqueueEnrichTask,
  claimEnrichLeaseBatch,
  heartbeatLeases,
  completeLease,
  sanitizeExtractedContacts,
  applyEnrichedContactsToLead,
  reclaimExpiredAndUnserviced,
  startLeaseReclaimerLoop
};
