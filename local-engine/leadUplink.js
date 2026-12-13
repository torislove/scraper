'use strict';

/**
 * local-engine/leadUplink.js
 * Cache-free streaming uploader: forwards ONLY normalized, deduplicated leads
 * and folder metadata in compact batches (<= 100 leads, the server uplink cap)
 * directly to the live server, clearing uploaded batches from RAM immediately
 * on HTTP 200 ACK.
 */

function createLeadUplink({
  serverUrl = '',
  masterKey = '',
  bearerToken = '',
  fetchImpl = global.fetch,
  batchSize = 100,
  onStats = null
} = {}) {
  const cleanUrl = String(serverUrl || process.env.LIVE_SERVER_URL || process.env.ADMIN_VAULT_SYNC_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const mKey = String(masterKey || process.env.MASTER_KEY || '').trim();
  const token = String(bearerToken || '').trim();
  const isLoopbackTarget = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(cleanUrl);
  const enabled = Boolean(cleanUrl && (mKey || token || isLoopbackTarget) && typeof fetchImpl === 'function');
  const flushThreshold = Math.max(1, Math.min(batchSize, 15));
  let debounceTimer = null;

  const queue = [];
  const seenKeys = new Set();
  // Bounded dedup memory: when the cap is hit, evict the OLDEST half instead of
  // wiping everything. A full clear() previously re-admitted thousands of
  // duplicates already uploaded this session (dedup wipe bug). Sets iterate in
  // insertion order, so deleting the first N entries evicts the oldest keys.
  const SEEN_KEYS_MAX = 100000;
  function evictOldestSeenKeys() {
    const drop = Math.ceil(seenKeys.size / 2);
    let i = 0;
    for (const k of seenKeys) {
      seenKeys.delete(k);
      if (++i >= drop) break;
    }
  }
  const stats = {
    enabled,
    serverUrl: cleanUrl,
    queued: 0,
    uploaded: 0,
    batchesSent: 0,
    failedBatches: 0,
    requeued: 0,
    dropped: 0,
    lastError: ''
  };
  let flushing = null;
  let retryAt = 0;

  function buildHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (mKey) h['x-master-key'] = mKey;
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  }

  function emitStats() {
    stats.queued = queue.length;
    if (typeof onStats === 'function') {
      try { onStats({ ...stats }); } catch (_) {}
    }
  }

  async function initRemoteSession(meta = {}) {
    if (!enabled) return { ok: false, skipped: true };
    try {
      const res = await fetchImpl(`${cleanUrl}/api/local-uplink/session-start`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(meta),
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) {
        stats.lastError = `session-start HTTP ${res.status}`;
        return { ok: false, status: res.status };
      }
      return await res.json();
    } catch (err) {
      stats.lastError = err?.message || 'session-start failed';
      return { ok: false, error: stats.lastError };
    }
  }

  function leadKey(l) {
    return String(l?.placeId || l?.id || `${String(l?.name || '').toLowerCase()}::${String(l?.mobilePhone || l?.phone || '')}`);
  }

  function enqueueLead(lead) {
    if (!lead || !lead.name) return false;
    const k = leadKey(lead);
    if (seenKeys.has(k)) return false;
    if (seenKeys.size > SEEN_KEYS_MAX) evictOldestSeenKeys();
    seenKeys.add(k);
    if (!enabled) return false;
    queue.push(lead);
    emitStats();
    if (queue.length >= flushThreshold && !flushing && Date.now() >= retryAt) {
      if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
      flush({ maxBatches: 1 }).catch(() => {});
    } else if (!debounceTimer && !flushing && Date.now() >= retryAt) {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (queue.length > 0 && !flushing) flush({ maxBatches: 1 }).catch(() => {});
      }, 2000);
      if (typeof debounceTimer.unref === 'function') debounceTimer.unref();
    }
    return true;
  }

  async function sendBatch(leads, progress = null) {
    const payload = {
      leads,
      ...(progress && typeof progress === 'object' ? { progress } : {})
    };
    const res = await fetchImpl(`${cleanUrl}/api/local-uplink/leads`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      const err = new Error(`Uplink HTTP ${res.status}: ${txt.slice(0, 120)}`);
      err.statusCode = res.status;
      throw err;
    }
    return await res.json();
  }

  async function flush({ progress = null, maxBatches = 0 } = {}) {
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (!enabled) return { ok: true, skipped: true, uploaded: 0 };
    while (flushing) {
      if (maxBatches > 0 && !progress) return flushing;
      await flushing.catch(() => {});
    }
    flushing = (async () => {
      let sentThisCall = 0;
      let batches = 0;
      let chunk = [];
      try {
        while (queue.length > 0 || (progress && batches === 0)) {
          chunk = queue.splice(0, batchSize);
          if (chunk.length === 0 && !progress) break;
          try {
            await sendBatch(chunk, queue.length === 0 ? progress : null);
          } catch (err) {
            // Server refused the packet size (413): put every lead back and
            // retry with half the batch instead of dropping them.
            if (err?.statusCode === 413 && chunk.length > 1) {
              batchSize = Math.max(1, Math.floor(chunk.length / 2));
              stats.requeued += chunk.length;
              queue.unshift(...chunk);
              chunk = [];
              continue;
            }
            throw err;
          }
          const sentCount = chunk.length;
          stats.uploaded += sentCount;
          stats.batchesSent += 1;
          sentThisCall += sentCount;
          chunk = [];
          batches += 1;
          emitStats();
          if (sentCount === 0 || (maxBatches > 0 && batches >= maxBatches)) break;
        }
        stats.lastError = '';
        retryAt = 0;
        return { ok: true, uploaded: sentThisCall, stats: { ...stats } };
      } catch (err) {
        // Un-acknowledged leads stay queued: a transient outage or an uplink
        // restart must never delete leads that were never received.
        if (chunk.length > 0) {
          stats.requeued += chunk.length;
          queue.unshift(...chunk);
          chunk = [];
        }
        stats.failedBatches += 1;
        stats.lastError = err?.message || 'uplink error';
        retryAt = Date.now() + Math.min(60000, 2000 * Math.min(10, stats.failedBatches));
        emitStats();
        return { ok: false, error: stats.lastError, stats: { ...stats } };
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  }

  return {
    initRemoteSession,
    enqueueLead,
    flush,
    getStats: () => ({ ...stats, queued: queue.length })
  };
}

module.exports = { createLeadUplink };
