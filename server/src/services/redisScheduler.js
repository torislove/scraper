'use strict';

/**
 * server/src/services/redisScheduler.js
 * Fair Multi-User Concurrency Scheduler + Shared Gzipped Zone Cache +
 * Folder List Cache + Active Job Heartbeat Leases.
 *
 * Uses Redis 7 when REDIS_URL is configured and gracefully degrades to an
 * in-memory fair scheduler on localhost dev without Redis.
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const redisClient = require('./redisClient');

let _localZoneCacheDb = null;
function getLocalZoneCacheDb() {
  if (_localZoneCacheDb) return _localZoneCacheDb;
  try {
    const dbDir = process.env.STORAGE_ROOT
      ? path.resolve(process.env.STORAGE_ROOT, 'db')
      : path.resolve(__dirname, '../../db');
    fs.mkdirSync(dbDir, { recursive: true });
    const db = new Database(path.join(dbDir, 'zone_cache.sqlite'));
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS zone_cache (
        cache_key TEXT PRIMARY KEY,
        payload BLOB NOT NULL,
        expires_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_zone_cache_exp ON zone_cache(expires_at);
    `);
    _localZoneCacheDb = db;
    return db;
  } catch (_) {
    return null;
  }
}

const GLOBAL_ZONE_SLOTS = Math.max(4, Number(process.env.GLOBAL_ZONE_SLOTS || 48));
const GLOBAL_ENRICH_SLOTS = Math.max(8, Number(process.env.GLOBAL_ENRICH_SLOTS || 96));
const PER_USER_ZONE_BASE = Math.max(2, Number(process.env.PER_USER_ZONE_BASE || 10));
const PER_USER_ZONE_BURST = Math.max(PER_USER_ZONE_BASE, Number(process.env.PER_USER_ZONE_BURST || 24));
const SLOT_LEASE_SEC = 45;
const ZONE_CACHE_TTL_SEC = Math.max(3600, Number(process.env.ZONE_CACHE_TTL_SEC || 48 * 3600)); // 48h default (24-72h)
const ZONE_PLAN_TTL_SEC = 7 * 24 * 3600; // 7-day city/district zone split cache (<10ms instant zones)
const FOLDER_LIST_TTL_SEC = Math.max(15, Number(process.env.FOLDER_LIST_CACHE_TTL_SEC || 60));

const ACQUIRE_SLOT_LUA = `
  local globalKey = KEYS[1]
  local userKey = KEYS[2]
  local now = tonumber(ARGV[1])
  local expireAt = tonumber(ARGV[2])
  local token = ARGV[3]
  local globalMax = tonumber(ARGV[4])
  local userBase = tonumber(ARGV[5])
  local userBurst = tonumber(ARGV[6])

  redis.call('ZREMRANGEBYSCORE', globalKey, '-inf', now)
  redis.call('ZREMRANGEBYSCORE', userKey, '-inf', now)

  local gCount = redis.call('ZCARD', globalKey)
  local uCount = redis.call('ZCARD', userKey)
  local userMax = userBase
  if gCount < (globalMax * 0.5) then
    userMax = userBurst
  elseif gCount >= (globalMax * 0.85) then
    userMax = math.max(2, math.floor(userBase / 2))
  end

  if gCount >= globalMax or uCount >= userMax then
    return 0
  end

  redis.call('ZADD', globalKey, expireAt, token)
  redis.call('ZADD', userKey, expireAt, token)
  redis.call('EXPIRE', globalKey, 120)
  redis.call('EXPIRE', userKey, 120)
  return 1
`;

const RELEASE_SLOT_LUA = `
  redis.call('ZREM', KEYS[1], ARGV[1])
  redis.call('ZREM', KEYS[2], ARGV[1])
  return 1
`;

// In-memory fallback tracker when Redis is absent
const memGlobalActive = { zone: 0, enrich: 0 };
const memUserActive = { zone: new Map(), enrich: new Map() };
let scriptsRegistered = false;

function ensureScripts(client) {
  if (!client || scriptsRegistered) return;
  try {
    client.defineCommand('acquireFairSlot', { numberOfKeys: 2, lua: ACQUIRE_SLOT_LUA });
    client.defineCommand('releaseFairSlot', { numberOfKeys: 2, lua: RELEASE_SLOT_LUA });
    scriptsRegistered = true;
  } catch (_) {}
}

function slugPart(str = '') {
  return String(str || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}

function buildZoneCacheKey({ country = 'IN', city = '', category = '', zone = '' } = {}) {
  return `zone:v1:${slugPart(country)}:${slugPart(city)}:${slugPart(category)}:${slugPart(zone)}`;
}

async function getCachedZoneLeads(cacheKey) {
  if (!cacheKey) return null;
  if (!redisClient.isConfigured() || !redisClient.isCacheReady()) {
    try {
      const db = getLocalZoneCacheDb();
      if (!db) return null;
      const row = db.prepare('SELECT payload, expires_at FROM zone_cache WHERE cache_key = ?').get(cacheKey);
      if (!row || row.expires_at <= Date.now()) return null;
      const parsed = JSON.parse(zlib.gunzipSync(row.payload).toString('utf8'));
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    } catch (_) {
      return null;
    }
  }
  const c = redisClient.getCacheClient();
  if (!c) return null;
  try {
    const buf = await c.getBuffer(cacheKey);
    if (!buf || buf.length === 0) return null;
    const raw = zlib.gunzipSync(buf).toString('utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function setCachedZoneLeads(cacheKey, leads, ttlSec = ZONE_CACHE_TTL_SEC) {
  if (!cacheKey || !Array.isArray(leads) || leads.length === 0) return false;
  if (!redisClient.isConfigured() || !redisClient.isCacheReady()) {
    try {
      const db = getLocalZoneCacheDb();
      if (!db) return false;
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify(leads), 'utf8'));
      const now = Date.now();
      const exp = now + Math.max(300, Number(ttlSec) || ZONE_CACHE_TTL_SEC) * 1000;
      db.prepare('INSERT OR REPLACE INTO zone_cache (cache_key, payload, expires_at, updated_at) VALUES (?, ?, ?, ?)').run(cacheKey, gz, exp, now);
      if (Math.random() < 0.05) {
        db.prepare('DELETE FROM zone_cache WHERE expires_at < ?').run(now);
        db.prepare('DELETE FROM zone_cache WHERE cache_key IN (SELECT cache_key FROM zone_cache ORDER BY updated_at DESC LIMIT -1 OFFSET 4000)').run();
      }
      return true;
    } catch (_) {
      return false;
    }
  }
  const c = redisClient.getCacheClient();
  if (!c) return false;
  try {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(leads), 'utf8'));
    await c.set(cacheKey, gz, 'EX', Math.max(300, Number(ttlSec) || ZONE_CACHE_TTL_SEC));
    return true;
  } catch (_) {
    return false;
  }
}

async function getCachedZonePlan(planKey) {
  if (!planKey || !redisClient.isConfigured()) return null;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return null;
  try {
    const buf = await c.getBuffer(planKey);
    if (!buf || buf.length === 0) return null;
    const parsed = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
    return parsed && Array.isArray(parsed.zones) && parsed.zones.length > 0 ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function setCachedZonePlan(planKey, planObj) {
  if (!planKey || !planObj || !Array.isArray(planObj.zones) || planObj.zones.length === 0 || !redisClient.isConfigured()) return false;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return false;
  try {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(planObj), 'utf8'));
    await c.set(planKey, gz, 'EX', ZONE_PLAN_TTL_SEC);
    return true;
  } catch (_) {
    return false;
  }
}

async function getCachedFolderList(uidKey = 'anon') {
  if (!redisClient.isConfigured()) return null;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return null;
  try {
    const raw = await c.get(`folders:list:v2:${uidKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function setCachedFolderList(uidKey = 'anon', folders = []) {
  if (!Array.isArray(folders) || !redisClient.isConfigured()) return false;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return false;
  try {
    await c.set(`folders:list:v2:${uidKey}`, JSON.stringify(folders), 'EX', FOLDER_LIST_TTL_SEC);
    return true;
  } catch (_) {
    return false;
  }
}

async function invalidateFolderListCache(uidKey = '') {
  if (!redisClient.isConfigured()) return;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return;
  try {
    if (uidKey) {
      await c.del(`folders:list:v2:${uidKey}`, 'folders:list:v2:admin');
    } else {
      const keys = await c.keys('folders:list:v2:*');
      if (keys.length > 0) await c.del(...keys);
    }
  } catch (_) {}
}

function tryAcquireMem(kind, uid, globalMax, userBase, userBurst) {
  const gCount = memGlobalActive[kind] || 0;
  const uMap = memUserActive[kind];
  const uCount = uMap.get(uid) || 0;
  let userMax = userBase;
  if (gCount < (globalMax * 0.5)) userMax = userBurst;
  else if (gCount >= (globalMax * 0.85)) userMax = Math.max(2, Math.floor(userBase / 2));
  if (gCount >= globalMax || uCount >= userMax) return false;
  memGlobalActive[kind] = gCount + 1;
  uMap.set(uid, uCount + 1);
  return true;
}

function releaseMem(kind, uid) {
  memGlobalActive[kind] = Math.max(0, (memGlobalActive[kind] || 0) - 1);
  const uMap = memUserActive[kind];
  const next = Math.max(0, (uMap.get(uid) || 0) - 1);
  if (next === 0) uMap.delete(uid);
  else uMap.set(uid, next);
}

/**
 * Acquire a weighted fair multi-user slot (zone | enrich) with bounded wait + abort cleanup.
 * Always returns a { release, mode } handle.
 */
async function acquireFairSlot(kind = 'zone', userId = 'default', { signal = null, maxWaitMs = 45000 } = {}) {
  const slotKind = kind === 'enrich' ? 'enrich' : 'zone';
  const uid = slugPart(userId || 'default');
  const globalMax = slotKind === 'enrich' ? GLOBAL_ENRICH_SLOTS : GLOBAL_ZONE_SLOTS;
  const userBase = slotKind === 'enrich' ? Math.max(8, Math.floor(GLOBAL_ENRICH_SLOTS / 4)) : PER_USER_ZONE_BASE;
  const userBurst = slotKind === 'enrich' ? Math.max(16, Math.floor(GLOBAL_ENRICH_SLOTS / 2)) : PER_USER_ZONE_BURST;
  const startedAt = Date.now();
  const token = `${uid}:${crypto.randomBytes(6).toString('hex')}`;
  const gKey = `sched:slots:${slotKind}:global`;
  const uKey = `sched:slots:${slotKind}:u:${uid}`;

  while (true) {
    if (signal?.aborted) {
      return { acquired: false, aborted: true, mode: 'none', release: () => {} };
    }
    const q = redisClient.isConfigured() ? redisClient.getQueueClient() : null;
    if (q && redisClient.isQueueReady()) {
      ensureScripts(q);
      try {
        const now = Math.floor(Date.now() / 1000);
        const ok = await q.acquireFairSlot(gKey, uKey, now, now + SLOT_LEASE_SEC, token, globalMax, userBase, userBurst);
        if (Number(ok) === 1) {
          let released = false;
          return {
            acquired: true,
            mode: 'redis',
            release: async () => {
              if (released) return;
              released = true;
              try {
                const qc = redisClient.getQueueClient();
                if (qc && redisClient.isQueueReady()) {
                  await qc.releaseFairSlot(gKey, uKey, token);
                }
              } catch (_) {}
            }
          };
        }
      } catch (_) {
        // Transient Redis hiccup: fall back immediately to local fair tracker
        if (tryAcquireMem(slotKind, uid, globalMax, userBase, userBurst)) {
          let released = false;
          return { acquired: true, mode: 'memory-fallback', release: () => { if (!released) { released = true; releaseMem(slotKind, uid); } } };
        }
      }
    } else if (tryAcquireMem(slotKind, uid, globalMax, userBase, userBurst)) {
      let released = false;
      return { acquired: true, mode: 'memory', release: () => { if (!released) { released = true; releaseMem(slotKind, uid); } } };
    }

    if (Date.now() - startedAt >= maxWaitMs) {
      return { acquired: false, timedOut: true, mode: 'none', release: () => {} };
    }
    await new Promise((r) => setTimeout(r, 120 + Math.floor(Math.random() * 140)));
  }
}

async function runWithFairSlot(kind, userId, fn, opts = {}) {
  const lease = await acquireFairSlot(kind, userId, opts);
  if (!lease.acquired) return null;
  try {
    return await fn();
  } finally {
    await lease.release();
  }
}

async function touchJobLease(sessionId, meta = {}) {
  if (!sessionId || !redisClient.isConfigured()) return;
  const q = redisClient.getQueueClient();
  if (!q || !redisClient.isQueueReady()) return;
  try {
    const payload = JSON.stringify({ ...meta, sessionId, workerRole: process.env.ROLE || 'all', ts: Date.now() });
    await q.set(`jobs:active:${sessionId}`, payload, 'EX', 45);
  } catch (_) {}
}

async function releaseJobLease(sessionId) {
  if (!sessionId || !redisClient.isConfigured()) return;
  const q = redisClient.getQueueClient();
  if (!q || !redisClient.isQueueReady()) return;
  try {
    await q.del(`jobs:active:${sessionId}`);
  } catch (_) {}
}

let localVaultEpoch = String(Date.now());

async function getVaultEpoch() {
  if (!redisClient.isConfigured()) return localVaultEpoch;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return localVaultEpoch;
  try {
    const val = await c.get('vault:epoch');
    if (val) {
      localVaultEpoch = String(val);
      return localVaultEpoch;
    }
    await c.set('vault:epoch', localVaultEpoch);
  } catch (_) {}
  return localVaultEpoch;
}

async function bumpVaultEpoch() {
  localVaultEpoch = String(Date.now());
  if (!redisClient.isConfigured()) return localVaultEpoch;
  const c = redisClient.getCacheClient();
  if (!c || !redisClient.isCacheReady()) return localVaultEpoch;
  try {
    await c.set('vault:epoch', localVaultEpoch);
  } catch (_) {}
  return localVaultEpoch;
}

async function flushAllScrapeCaches({ flushZoneCache = true } = {}) {
  try {
    if (flushZoneCache) db.exec('DELETE FROM zone_cache;');
  } catch (_) {}
  const nextEpoch = await bumpVaultEpoch();
  if (redisClient.isConfigured()) {
    const c = redisClient.getCacheClient();
    const q = redisClient.getQueueClient();
    for (const pattern of (flushZoneCache ? ['folders:list:v2:*', 'zone_cache:*', 'zone_plan:*'] : ['folders:list:v2:*'])) {
      try {
        if (c && redisClient.isCacheReady()) {
          const keys = await c.keys(pattern);
          if (keys.length > 0) await c.del(...keys);
        }
      } catch (_) {}
    }
    try {
      if (q && redisClient.isQueueReady()) {
        const leaseKeys = await q.keys('jobs:active:*');
        if (leaseKeys.length > 0) await q.del(...leaseKeys);
      }
    } catch (_) {}
  }
  return { ok: true, vaultEpoch: nextEpoch };
}

async function listActiveJobLeases() {
  if (!redisClient.isConfigured()) return [];
  const q = redisClient.getQueueClient();
  if (!q || !redisClient.isQueueReady()) return [];
  try {
    const keys = await q.keys('jobs:active:*');
    if (!keys.length) return [];
    const vals = await q.mget(...keys);
    return vals.map((v) => { try { return v ? JSON.parse(v) : null; } catch (_) { return null; } }).filter(Boolean);
  } catch (_) {
    return [];
  }
}

module.exports = {
  GLOBAL_ZONE_SLOTS,
  GLOBAL_ENRICH_SLOTS,
  PER_USER_ZONE_BASE,
  PER_USER_ZONE_BURST,
  buildZoneCacheKey,
  getCachedZoneLeads,
  setCachedZoneLeads,
  getCachedZonePlan,
  setCachedZonePlan,
  getCachedFolderList,
  setCachedFolderList,
  invalidateFolderListCache,
  getVaultEpoch,
  bumpVaultEpoch,
  flushAllScrapeCaches,
  acquireFairSlot,
  runWithFairSlot,
  touchJobLease,
  releaseJobLease,
  listActiveJobLeases
};
