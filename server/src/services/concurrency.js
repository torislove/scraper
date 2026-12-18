'use strict';

/**
 * server/src/services/concurrency.js
 * Shared Zero-Contention Concurrency Semaphores & HTTP Keep-Alive Agents.
 * Prevents sidecar CPU thrashing, Python :5003 thread storms, and socket exhaustion.
 */

const http = require('http');
const https = require('https');

function createSemaphore(maxConcurrent = 4) {
  let limit = Math.max(1, Number(maxConcurrent) || 1);
  let active = 0;
  const queue = [];

  const next = () => {
    while (active < limit && queue.length > 0) {
      const { fn, resolve, reject } = queue.shift();
      active += 1;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          active = Math.max(0, active - 1);
          next();
        });
    }
  };

  return {
    setLimit(value) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 1) {
        limit = Math.max(1, Math.floor(parsed));
        next();
      }
    },
    run(fn) {
      return new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
      });
    },
    stats() {
      return { active, queued: queue.length, limit };
    }
  };
}

const gmapRpcSemaphore = createSemaphore(3);
const gmapBulkSemaphore = createSemaphore(2);
const rescueRpcSemaphore = createSemaphore(2);
const justdialSemaphore = createSemaphore(6);
const serpSemaphore = createSemaphore(6);
const tlsSemaphore = createSemaphore(8);
const osmSemaphore = createSemaphore(3);

function applyResourceProfile(profile = {}) {
  const effectiveGb = Number(profile.totalGb) || 1;
  const isCompact512 = effectiveGb <= 0.8;
  const isCompact = effectiveGb <= 1.2 || Boolean(profile.isThrottled);
  const isLocal10Gb = profile.tier === 'local_10gb_ultraturbo';
  const isLocalTurbo = isLocal10Gb || profile.tier === 'local_6gb_ultraturbo';
  const envMax = Number(process.env.MAX_CONCURRENT_CLOUD_SWEEPS || 0);
  const isVpsBig = effectiveGb >= 8;
  const gmapCap = isCompact512 || profile.isThrottled
    ? Math.max(1, Math.min(2, Number(profile.gmapDirectConcurrency) || 2))
    : (isLocal10Gb ? 16 : (isLocalTurbo ? 12 : (isVpsBig ? Math.max(12, envMax || 12) : Math.max(4, Number(profile.gmapDirectConcurrency) || 4))));
  gmapRpcSemaphore.setLimit(gmapCap);
  // Bulk zone engine: strict 1 on 512MB cloud to stay within container RAM headroom,
  // 2 on 1GB compact, 4 on 2-4GB cloud, 10 on 6-8GB local/VPS turbo, 16 on 10GB+ ultra.
  const bulkLimit = isCompact512 || profile.isThrottled
    ? 1
    : (isLocal10Gb ? 16 : (isLocalTurbo || effectiveGb >= 10 ? 12 : (isCompact ? 2 : (isVpsBig ? 8 : 4))));
  gmapBulkSemaphore.setLimit(bulkLimit);
  rescueRpcSemaphore.setLimit(isCompact512 || profile.isThrottled ? 1 : (isVpsBig ? 12 : Math.max(2, Number(profile.huntWorkers) || 4)));
  // Respect compact512 / throttled cgroup ceilings while giving VPS 12GB worker & desktop tiers full parallel lanes
  justdialSemaphore.setLimit(isCompact512 || profile.isThrottled ? 4 : (isCompact ? 10 : (isLocal10Gb || effectiveGb >= 10 ? 28 : (isLocalTurbo || isVpsBig ? 18 : Math.max(12, Math.min(24, (Number(profile.directoryConcurrency) || 4) * 3))))));
  serpSemaphore.setLimit(isCompact512 || profile.isThrottled ? 4 : (isCompact ? 10 : (isLocal10Gb || effectiveGb >= 10 ? 28 : (isLocalTurbo || isVpsBig ? 18 : Math.max(12, Math.min(24, (Number(profile.directoryConcurrency) || 4) * 3))))));
  tlsSemaphore.setLimit(isCompact512 || profile.isThrottled ? 6 : (isCompact ? 14 : (isLocal10Gb || effectiveGb >= 10 ? 48 : (isLocalTurbo || isVpsBig ? 32 : Math.max(16, Math.min(32, (Number(profile.directoryConcurrency) || 4) * 4))))));
  osmSemaphore.setLimit(isCompact512 || profile.isThrottled ? 2 : (isCompact ? 4 : (isLocal10Gb || effectiveGb >= 10 ? 16 : (isLocalTurbo || isVpsBig ? 12 : Math.max(6, Math.min(10, Number(profile.directoryConcurrency) || 6))))));
}

const localHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 96, maxFreeSockets: 48 });
const sharedHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 96, maxFreeSockets: 48 });

/**
 * Global cross-user cloud sweep admission gate.
 * Prevents concurrent multi-user sweeps from OOM-killing small 512 MB–2 GB cloud containers
 * by queuing excess runs in a strict FIFO order with abort cleanup.
 */
function createCloudSweepGate() {
  let active = 0;
  let limit = 1;
  const waiters = [];

  const notifyPositions = () => {
    for (let i = 0; i < waiters.length; i += 1) {
      const w = waiters[i];
      const pos = i + 1;
      if (!w.cancelled && w.lastPos !== pos && typeof w.onPosition === 'function') {
        w.lastPos = pos;
        try { w.onPosition(pos, waiters.length); } catch (_) {}
      }
    }
  };

  const pump = () => {
    while (active < limit && waiters.length > 0) {
      const w = waiters.shift();
      if (w.cancelled) continue;
      active += 1;
      w.granted = true;
      if (w.cleanupAbort) w.cleanupAbort();
      let released = false;
      w.resolve({
        acquired: true,
        release: () => {
          if (released) return;
          released = true;
          active = Math.max(0, active - 1);
          pump();
        }
      });
    }
    notifyPositions();
  };

  return {
    setLimit(value) {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) {
        limit = Math.max(1, Math.floor(n));
        pump();
      }
    },
    resolveLimitForProfile(profile = {}) {
      const envMax = Number(process.env.MAX_CONCURRENT_CLOUD_SWEEPS || 0);
      if (Number.isFinite(envMax) && envMax >= 1) return Math.floor(envMax);
      const effectiveGb = Number(profile.totalGb) || 1;
      if (effectiveGb <= 0.85) return 1;
      if (effectiveGb <= 2.5) return 2;
      if (effectiveGb <= 7.5) return 4;
      return 6;
    },
    stats() {
      return { active, queued: waiters.length, limit };
    },
    acquire({ signal = null, onPosition = null } = {}) {
      if (signal?.aborted) return Promise.resolve({ acquired: false, aborted: true, release: () => {} });
      if (active < limit && waiters.length === 0) {
        active += 1;
        let released = false;
        return Promise.resolve({
          acquired: true,
          queued: false,
          position: 0,
          release: () => {
            if (released) return;
            released = true;
            active = Math.max(0, active - 1);
            pump();
          }
        });
      }
      return new Promise((resolve) => {
        const waiter = { granted: false, cancelled: false, onPosition, resolve, cleanupAbort: null };
        const onAbort = () => {
          if (waiter.granted || waiter.cancelled) return;
          waiter.cancelled = true;
          const idx = waiters.indexOf(waiter);
          if (idx >= 0) waiters.splice(idx, 1);
          notifyPositions();
          resolve({ acquired: false, aborted: true, release: () => {} });
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
          waiter.cleanupAbort = () => {
            try { signal.removeEventListener('abort', onAbort); } catch (_) {}
          };
        }
        waiters.push(waiter);
        notifyPositions();
      });
    }
  };
}

const cloudSweepGate = createCloudSweepGate();

module.exports = {
  createSemaphore,
  createCloudSweepGate,
  cloudSweepGate,
  applyResourceProfile,
  gmapRpcSemaphore,
  gmapBulkSemaphore,
  rescueRpcSemaphore,
  justdialSemaphore,
  serpSemaphore,
  tlsSemaphore,
  osmSemaphore,
  localHttpAgent,
  sharedHttpsAgent
};
