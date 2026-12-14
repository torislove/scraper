/**
 * shared/workers/workerEtaAndIngest.js
 * Lightweight calibrated EMA ETA tracker & 2-slot coalescing batch ingest uploader
 * for the User-RAM Web Worker Orchestrator.
 */

export function createWorkerEtaTracker({ totalZones = 0, concurrency = 4, completedZones = 0, initialZoneSec = 5 } = {}) {
  const total = Math.max(0, Math.round(Number(totalZones) || 0));
  const startMs = Date.now();
  let completed = Math.max(0, Math.min(total, Math.round(Number(completedZones) || 0)));
  let emaSec = Math.max(1.5, Math.min(30, Number(initialZoneSec) || 5));
  let samples = 0;
  const active = new Map();

  return {
    begin(zoneIndex) {
      active.set(Number(zoneIndex), Date.now());
    },
    finish(zoneIndex, observedSec) {
      const idx = Number(zoneIndex);
      const began = active.get(idx);
      active.delete(idx);
      const rawSec = Number.isFinite(Number(observedSec))
        ? Number(observedSec)
        : (began ? Math.max(0.5, (Date.now() - began) / 1000) : emaSec);
      const clamped = Math.max(0.6, Math.min(60, rawSec));
      emaSec = samples === 0 ? Math.min(18, clamped) : (emaSec * 0.68 + clamped * 0.32);
      samples += 1;
      completed = Math.min(total, completed + 1);
    },
    setCompleted(val) {
      completed = Math.max(0, Math.min(total, Math.round(Number(val) || 0)));
    },
    snapshot(currentLanes = concurrency) {
      const now = Date.now();
      const effLanes = Math.max(1, Number(currentLanes) || active.size || 1);
      const activeCount = active.size;
      const queued = Math.max(0, total - completed - activeCount);
      const avg = Math.max(1.2, emaSec);
      let activeTailSec = 0;
      for (const beganAt of active.values()) {
        const spent = Math.max(0, (now - beganAt) / 1000);
        activeTailSec = Math.max(activeTailSec, Math.max(0, avg - spent));
      }
      const etaSec = queued === 0 && activeCount === 0 && completed >= total
        ? 0
        : Math.max(1, Math.round(activeTailSec + (queued / effLanes) * avg));
      const confidence = completed >= 5 || samples >= 4 ? 'high' : (completed >= 2 || samples >= 2 ? 'medium' : 'low');
      const spread = confidence === 'high' ? 0.15 : (confidence === 'medium' ? 0.25 : 0.4);
      return {
        etaSec,
        cityEtaSec: etaSec,
        etaLowSec: Math.max(0, Math.round(etaSec * (1 - spread))),
        etaHighSec: Math.max(1, Math.round(etaSec * (1 + spread))),
        zoneAvgSec: Math.round(avg * 10) / 10,
        etaConfidence: confidence,
        elapsedSec: Math.round((now - startMs) / 1000)
      };
    }
  };
}

/**
 * Coalescing multi-slot lead uploader: batches streaming chunks up to `batchSize` (<= 100)
 * and runs up to `uploadSlots` (default 2) concurrent HTTP POSTs to eliminate serial lag.
 */
export function createCoalescedUploader({
  batchSize = 100,
  uploadSlots = 2,
  maxRetries = 3,
  sendChunk,
  getCumulativeZones = null,
  onAck,
  onWarn,
  onFail
}) {
  const maxBatch = Math.max(10, Math.min(100, Number(batchSize) || 100));
  const slots = Math.max(1, Math.min(4, Number(uploadSlots) || 2));
  const retryLimit = Math.max(0, Math.min(5, Number(maxRetries) || 3));
  const leadQueue = [];
  const zoneSet = new Set();
  let pendingStatus = '';
  let inFlight = 0;
  let flushTimer = null;
  const retryTimers = new Set();
  const idleWaiters = [];

  const notifyIdle = () => {
    if (inFlight === 0 && leadQueue.length === 0 && zoneSet.size === 0 && !pendingStatus && retryTimers.size === 0) {
      while (idleWaiters.length > 0) idleWaiters.shift()();
    }
  };

  const pump = () => {
    if (flushTimer && (leadQueue.length >= maxBatch || zoneSet.size > 0 || pendingStatus)) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    while (inFlight < slots && (leadQueue.length > 0 || zoneSet.size > 0 || pendingStatus)) {
      const leads = leadQueue.splice(0, maxBatch);
      const batchZones = Array.from(zoneSet).sort((a, b) => a - b);
      zoneSet.clear();
      const cumulZones = typeof getCumulativeZones === 'function' ? getCumulativeZones() : [];
      const mergedZones = Array.from(new Set([...batchZones, ...(Array.isArray(cumulZones) ? cumulZones : [])])).sort((a, b) => a - b);
      const status = (leadQueue.length === 0 && zoneSet.size === 0) ? pendingStatus : '';
      if (status) pendingStatus = '';
      if (leads.length === 0 && mergedZones.length === 0 && !status) break;

      const sendWithRetry = (attempt) => {
        Promise.resolve()
          .then(() => sendChunk({ leads, completedZoneIndices: mergedZones, status: status || undefined }))
          .then((res) => {
            if (mergedZones.length > 0 || Number.isFinite(res?.folderTotalLeads) || leads.length > 0) {
              onAck?.(mergedZones, res || {}, leads);
            }
            inFlight -= 1;
            pump();
            notifyIdle();
          })
          .catch((err) => {
            if (attempt < retryLimit) {
              const delayMs = Math.min(4500, 600 * (2 ** attempt));
              const timer = setTimeout(() => {
                retryTimers.delete(timer);
                sendWithRetry(attempt + 1);
              }, delayMs);
              retryTimers.add(timer);
              return;
            }
            for (const z of mergedZones) zoneSet.add(z);
            onFail?.(leads, mergedZones, err);
            onWarn?.(String(err?.message || 'Background save delayed'));
            inFlight -= 1;
            pump();
            notifyIdle();
          });
      };

      inFlight += 1;
      sendWithRetry(0);
    }
    if ((leadQueue.length > 0 || zoneSet.size > 0) && inFlight < slots && !flushTimer) {
      flushTimer = setTimeout(() => { flushTimer = null; pump(); }, 220);
    }
    notifyIdle();
  };

  return {
    enqueue({ leads = [], completedZoneIndices = [], status = '' } = {}) {
      if (Array.isArray(leads) && leads.length > 0) leadQueue.push(...leads);
      if (Array.isArray(completedZoneIndices) && completedZoneIndices.length > 0) {
        for (const z of completedZoneIndices) {
          const n = Number(z);
          if (Number.isInteger(n) && n >= 0) zoneSet.add(n);
        }
      }
      if (status) pendingStatus = status;
      if (leadQueue.length >= maxBatch || zoneSet.size > 0 || pendingStatus) {
        pump();
      } else if (!flushTimer) {
        flushTimer = setTimeout(() => { flushTimer = null; pump(); }, 220);
      }
    },
    drain() {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      pump();
      if (inFlight === 0 && leadQueue.length === 0 && zoneSet.size === 0 && !pendingStatus && retryTimers.size === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => idleWaiters.push(resolve));
    }
  };
}
