'use strict';

/**
 * server/src/services/redisClient.js
 * Lazy Redis 7 connection manager (ioredis) with graceful no-Redis fallback.
 * - db 0: Cache (allkeys-lru) — canonical zone cache, 7d domain cache, folder list cache
 * - db 1: Queue / Locks / Heartbeats — fair multi-user slots & active job leases
 * - Pub/Sub: Dedicated subscriber connection for worker -> API SSE live fanout
 */

let Redis = null;
try {
  Redis = require('ioredis');
} catch (_) {
  Redis = null;
}

const REDIS_URL = String(process.env.REDIS_URL || '').trim();
const clients = {
  cache: null,
  queue: null,
  sub: null
};
const readyState = {
  cache: false,
  queue: false,
  sub: false
};

function isConfigured() {
  return Boolean(REDIS_URL && Redis);
}

function buildOptions(db = 0, name = 'cache', isSub = false) {
  return {
    db,
    connectionName: `scraper-${process.env.ROLE || 'all'}-${name}`,
    lazyConnect: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: isSub ? null : 1,
    connectTimeout: 2500,
    commandTimeout: isSub ? undefined : 1500,
    retryStrategy(times) {
      if (times > 30) return 5000;
      return Math.min(200 * times, 2500);
    },
    reconnectOnError(err) {
      const msg = String(err?.message || '');
      return msg.includes('READONLY') || msg.includes('ECONNRESET');
    }
  };
}

function createManagedClient(key, db, isSub = false) {
  if (!isConfigured()) return null;
  if (clients[key]) return clients[key];
  try {
    const client = new Redis(REDIS_URL, buildOptions(db, key, isSub));
    client.on('ready', () => {
      readyState[key] = true;
    });
    client.on('close', () => {
      readyState[key] = false;
    });
    client.on('end', () => {
      readyState[key] = false;
    });
    client.on('error', (err) => {
      readyState[key] = false;
      if (process.env.REDIS_DEBUG === '1') {
        console.warn(`[Redis:${key}]`, err?.message || err);
      }
    });
    clients[key] = client;
    return client;
  } catch (err) {
    console.warn(`[Redis:${key}] init skipped:`, err?.message || err);
    return null;
  }
}

function getCacheClient() {
  return createManagedClient('cache', Number(process.env.REDIS_CACHE_DB || 0), false);
}

function getQueueClient() {
  return createManagedClient('queue', Number(process.env.REDIS_QUEUE_DB || 1), false);
}

function getSubClient() {
  return createManagedClient('sub', Number(process.env.REDIS_QUEUE_DB || 1), true);
}

function isCacheReady() {
  return Boolean(clients.cache && readyState.cache);
}

function isQueueReady() {
  return Boolean(clients.queue && readyState.queue);
}

function isSubReady() {
  return Boolean(clients.sub && readyState.sub);
}

function getRedisStatus() {
  return {
    configured: isConfigured(),
    cacheReady: isCacheReady(),
    queueReady: isQueueReady(),
    subReady: isSubReady(),
    role: process.env.ROLE || 'all'
  };
}

async function closeAll() {
  const keys = Object.keys(clients);
  await Promise.all(keys.map(async (k) => {
    const c = clients[k];
    clients[k] = null;
    readyState[k] = false;
    if (c) {
      try { await c.quit(); } catch (_) {
        try { c.disconnect(); } catch (__) {}
      }
    }
  }));
}

module.exports = {
  isConfigured,
  getCacheClient,
  getQueueClient,
  getSubClient,
  isCacheReady,
  isQueueReady,
  isSubReady,
  getRedisStatus,
  closeAll
};
