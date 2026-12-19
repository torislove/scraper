'use strict';

/**
 * server/src/services/turboLeaseCoordinator.js
 * Extension-Free Redis Enrichment Queue for SkyRainCloud `scraper-worker` (12 GiB / 4 vCPU).
 *
 * - Checks shared 7-day L1 Redis + L2 SQLite `domainContactCache` first (instant hit!).
 * - Queues website & online-dossier enrichment tasks onto Redis with 0ms hold delay so
 *   `scraper-worker` drains and enriches immediately in parallel (zero browser extensions).
 * - Persists enriched contacts synchronously into SQLite WAL + broadcasts live SSE patches.
 */

const crypto = require('crypto');
const redisClient = require('./redisClient');
const domainCache = require('./domainContactCache');
const store = require('../store');
const sse = require('../sse');
const { isValidBusinessEmail, getRegistrableDomain, sanitizeSocialUrl, isSharedDirectoryHost } = require('../taxonomy/safetyFilter');
const { sanitizePublicLead } = require('./leadSanitizer');

const memQueues = new Map(); // Local fallback when REDIS_URL is not configured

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

async function enqueueEnrichTask({ sessionId = '', ownerUserId = 'default', leadId = '', website = '', name = '', locality = '', city = '', country = 'IN', placeId = '', phone = '', isMobile = false, landlinePhone = '' } = {}) {
  const domain = cleanDomainFromUrl(website);
  const cleanName = String(name || '').trim().slice(0, 140);
  if (!leadId || (!domain && !cleanName)) return { queued: false, reason: 'missing_target' };

  // Instant 7-day shared Redis + SQLite domain contact cache hit
  if (domain) {
    const cached = await domainCache.getCachedDomainContactsAsync(domain);
    const hasRichCached = cached && ((cached.emails && cached.emails.length) || cached.instagram || cached.facebook || cached.linkedin || cached.youtube || cached.twitter || cached.tiktok || cached.threads || cached.mobilePhone);
    if (hasRichCached) {
      applyEnrichedContactsToLead(leadId, sessionId, ownerUserId, cached);
      // Do not treat domain cache as a full skip when lead still lacks mobilePhone and cached domain also had no mobilePhone
      if (isMobile || cached.mobilePhone) {
        return { queued: false, cacheHit: true, domain };
      }
    }
  }

  const uid = cleanUid(ownerUserId);
  const taskId = `enr_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
  const dedupeToken = domain || `lead_${String(leadId).slice(0, 48)}`;
  const task = {
    leaseId: taskId,
    kind: domain ? 'enrich' : 'dossier',
    sessionId: String(sessionId || ''),
    ownerUserId: uid,
    leadId: String(leadId),
    domain,
    website: domain ? (/^https?:\/\//i.test(website) ? website : `https://${website}`) : '',
    name: cleanName,
    locality: String(locality || '').trim().slice(0, 80),
    city: String(city || '').trim().slice(0, 80),
    country: String(country || 'IN').toUpperCase(),
    placeId: String(placeId || '').trim().slice(0, 120),
    phone: String(phone || '').trim().slice(0, 32),
    isMobile: Boolean(isMobile),
    landlinePhone: String(landlinePhone || '').trim().slice(0, 32),
    createdAt: Date.now()
  };

  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
  if (q && redisClient.isQueueReady()) {
    try {
      const dedupeKey = `turbo:seen:${uid}:${dedupeToken}`;
      const isNew = await q.set(dedupeKey, taskId, 'EX', 600, 'NX');
      if (!isNew) return { queued: false, duplicate: true, domain: dedupeToken };
      await q.rpush(`turbo:q:enrich:${uid}`, JSON.stringify(task));
      await q.expire(`turbo:q:enrich:${uid}`, 1800);
      await q.sadd('turbo:q:owners', uid);
      return { queued: true, leaseId: taskId, domain: dedupeToken };
    } catch (_) {}
  }

  if (!memQueues.has(uid)) memQueues.set(uid, []);
  const arr = memQueues.get(uid);
  if (arr.some((t) => (t.domain || `lead_${t.leadId}`) === dedupeToken)) return { queued: false, duplicate: true, domain: dedupeToken };
  arr.push(task);
  return { queued: true, leaseId: taskId, domain: dedupeToken };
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
  const rawSite = String(raw.website || '').trim();
  const cleanSite = (rawSite && /^https?:\/\//i.test(rawSite) && !isSharedDirectoryHost(rawSite)) ? rawSite.slice(0, 260) : '';
  return {
    emails: emails.slice(0, 6),
    website: cleanSite,
    mobilePhone: String(raw.mobilePhone || '').trim().slice(0, 24),
    landlinePhone: String(raw.landlinePhone || '').trim().slice(0, 24),
    whatsappLink: /^https?:\/\/(?:wa\.me|api\.whatsapp\.com)\//i.test(String(raw.whatsappLink || '')) ? String(raw.whatsappLink).trim() : '',
    instagram: cleanSoc('instagram', raw.instagram),
    facebook: cleanSoc('facebook', raw.facebook),
    linkedin: cleanSoc('linkedin', raw.linkedin),
    youtube: cleanSoc('youtube', raw.youtube),
    twitter: cleanSoc('twitter', raw.twitter),
    tiktok: cleanSoc('tiktok', raw.tiktok),
    threads: cleanSoc('threads', raw.threads),
    decisionMaker: raw.decisionMaker && typeof raw.decisionMaker === 'object' ? raw.decisionMaker : null,
    description: String(raw.description || '').trim().slice(0, 300),
    openingHours: String(raw.openingHours || '').trim().slice(0, 120),
    registrationId: String(raw.registrationId || '').trim().slice(0, 60),
    postalCode: String(raw.postalCode || '').trim().slice(0, 16)
  };
}

function applyEnrichedContactsToLead(leadId, sessionId, ownerUserId, contacts, fallbackLead = null) {
  let existing = store.getVendorById(leadId);
  if (!existing && fallbackLead && fallbackLead.name) {
    existing = { ...fallbackLead, id: leadId, sessionId: sessionId || '', ownerUserId: ownerUserId || 'default' };
  }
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
  if (contacts.website && !existing.website && !isSharedDirectoryHost(contacts.website)) {
    existing.website = contacts.website;
    changed = true;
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
    existing.whatsappAvailable = true;
    changed = true;
  }
  for (const field of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok', 'threads']) {
    if (contacts[field] && !existing[field]) {
      existing[field] = contacts[field];
      changed = true;
    }
  }
  if (contacts.decisionMaker && !existing.decisionMaker) {
    existing.decisionMaker = contacts.decisionMaker;
    changed = true;
  }
  for (const metaField of ['description', 'openingHours', 'registrationId', 'postalCode']) {
    if (contacts[metaField] && !existing[metaField]) {
      existing[metaField] = contacts[metaField];
      changed = true;
    }
  }
  if (changed) {
    existing.enrichedAt = Date.now();
    existing.updatedAt = Date.now();
    store.persistVendorUpdate(existing, { immediateSqlite: true });
    const targetSid = sessionId || existing.sessionId || (Array.isArray(existing.sessionIds) ? existing.sessionIds[0] : '');
    if (targetSid) {
      sse.broadcastVendor(sanitizePublicLead(existing), targetSid, { ownerUserId: existing.ownerUserId || ownerUserId });
    }
  }
  return existing;
}

/**
 * Drain queued enrichment tasks immediately (0 ms delay) on the SkyRainCloud 12 GiB scraper-worker.
 */
async function reclaimExpiredAndUnserviced(onTask, maxBatch = 20) {
  const batch = [];
  const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;

  if (q && redisClient.isQueueReady()) {
    try {
      const owners = await q.smembers('turbo:q:owners');
      for (const uid of owners) {
        if (batch.length >= maxBatch) break;
        while (batch.length < maxBatch) {
          const raw = await q.lpop(`turbo:q:enrich:${uid}`);
          if (!raw) {
            await q.srem('turbo:q:owners', uid);
            break;
          }
          try { batch.push(JSON.parse(raw)); } catch (_) {}
        }
      }
    } catch (_) {}
  } else {
    for (const [uid, arr] of memQueues.entries()) {
      while (batch.length < maxBatch && arr.length > 0) {
        batch.push(arr.shift());
      }
      if (arr.length === 0) memQueues.delete(uid);
      if (batch.length >= maxBatch) break;
    }
  }

  if (typeof onTask === 'function' && batch.length > 0) {
    await Promise.allSettled(batch.map((task) => onTask(task)));
  }
  return batch.length;
}

let reclaimerTimer = null;
let reclaimerRunning = false;
function startLeaseReclaimerLoop(onTask, intervalMs = 600, maxBatch = 24) {
  if (reclaimerTimer) return reclaimerTimer;
  reclaimerTimer = setInterval(() => {
    if (reclaimerRunning) return;
    reclaimerRunning = true;
    reclaimExpiredAndUnserviced(onTask, maxBatch)
      .catch(() => {})
      .finally(() => { reclaimerRunning = false; });
  }, intervalMs);
  if (typeof reclaimerTimer.unref === 'function') reclaimerTimer.unref();
  return reclaimerTimer;
}

module.exports = {
  cleanDomainFromUrl,
  enqueueEnrichTask,
  sanitizeExtractedContacts,
  applyEnrichedContactsToLead,
  reclaimExpiredAndUnserviced,
  startLeaseReclaimerLoop
};
