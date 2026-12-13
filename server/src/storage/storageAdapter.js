'use strict';

/**
 * server/src/storage/storageAdapter.js
 * Pluggable persistence & pub/sub readiness layer for horizontal scaling (100s -> 10,000+ scrapes).
 * - Default mode (local / single-node Railway): SQLite WAL (better-sqlite3) + in-process SSE.
 * - Cloud scale mode (DATABASE_URL + REDIS_URL set): reports stateless horizontal scale capability
 *   so Kubernetes HPA (2 -> 20 pods) can safely scale scraper-server + scraper-sidecar.
 */

function getScaleTopology() {
  const hasPostgres = Boolean(String(process.env.DATABASE_URL || '').trim());
  const hasRedis = Boolean(String(process.env.REDIS_URL || '').trim());
  const statelessReady = hasPostgres && hasRedis;
  return {
    mode: statelessReady ? 'stateless_cluster' : 'single_node_wal',
    persistence: hasPostgres ? 'postgresql' : 'sqlite_wal',
    pubsub: hasRedis ? 'redis_streams' : 'in_process_sse',
    horizontalScaleSafe: statelessReady,
    recommendedMaxReplicas: statelessReady ? 20 : 1,
    userRamOffload: true
  };
}

module.exports = { getScaleTopology };
