/**
 * shared/workers/scrapeOrchestratorWorker.js
 * Extension-free User-RAM Web Worker Orchestrator (Deployed + Localhost).
 * Runs zone scheduling, bounded LRU deduplication, micro-batch server ingest,
 * exact set-based resume, and off-thread CSV/vCard generation in the user's RAM.
 */

import { buildCsv, buildVcf } from './exportFormats.js';
import { createWorkerEtaTracker, createCoalescedUploader } from './workerEtaAndIngest.js';
import { sleep, probeLocalEngine, ingestBatch, fetchSingleZoneWithFallback, consumeZoneStream } from './workerTransport.js';

const SEEN_DEFAULT = 80000;
const INGEST_BATCH_MAX = 100;

let running = false;
let paused = false;
let stopped = false;
let activeSeenMax = SEEN_DEFAULT;
let abortController = null;
const seenKeys = new Set();
const activeReaders = new Set();

function leadAllKeys(l) {
  if (!l) return [];
  const keys = [];
  if (l.fp || l.placeId) keys.push(`fp:${l.fp || l.placeId}`);
  const mob = String(l.mobilePhone || l.phone || '').replace(/\D/g, '').slice(-10);
  const std = String(l.landlinePhone || '').replace(/\D/g, '').slice(-10);
  const slugName = String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const isDoc = l.entityType === 'doctor' || l.entityType === 'individual' || /^dr\.?\s/i.test(String(l.name || '').trim());
  if (mob.length >= 10) {
    keys.push(isDoc ? `doc:${mob}:${slugName.slice(0, 24)}` : `m:${mob}`);
  }
  if (std.length >= 8 && std !== mob && !isDoc) {
    keys.push(`p:${std}`);
  }
  const cityLow = String(l.city || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (slugName.length >= 6 && cityLow) {
    keys.push(`nc:${slugName.slice(0, 32)}|${cityLow}`);
  }
  if (!keys.length) {
    const lat = Number(l.lat), lng = Number(l.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && slugName) {
      keys.push(`geo:${slugName}|${Math.round(lat * 20)}_${Math.round(lng * 20)}`);
    } else if (slugName) {
      keys.push(`n:${slugName}|${String(l.state || l.city || '').toLowerCase().trim()}`);
    }
  }
  return keys;
}

function leadKey(l) {
  return leadAllKeys(l)[0] || '';
}

function rememberLead(l) {
  const keys = leadAllKeys(l);
  if (!keys.length) return false;
  for (const k of keys) {
    if (seenKeys.has(k)) {
      // Cross-register any newly discovered secondary keys (e.g. Maps placeId + phone) so later duplicates also merge cleanly
      for (const extra of keys) seenKeys.add(extra);
      return false;
    }
  }
  if (seenKeys.size >= activeSeenMax) {
    let drop = Math.ceil(activeSeenMax / 2);
    for (const k of seenKeys) {
      seenKeys.delete(k);
      if (--drop <= 0) break;
    }
  }
  for (const k of keys) seenKeys.add(k);
  return true;
}

async function runOrchestration(cfg) {
  running = true;
  paused = false;
  stopped = false;
  abortController = new AbortController();
  const { signal } = abortController;

  const hw = cfg.hardwareProfile || {};
  activeSeenMax = Math.max(8000, Math.min(1200000, Number(hw.seenMax) || SEEN_DEFAULT));
  const batchSize = Math.max(10, Math.min(INGEST_BATCH_MAX, Number(hw.ingestBatchSize) || INGEST_BATCH_MAX));
  seenKeys.clear();
  if (Array.isArray(cfg.preSeedLeads)) {
    for (const prevLead of cfg.preSeedLeads) {
      rememberLead(prevLead);
    }
  }

  const apiBase = String(cfg.apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const authToken = String(cfg.authToken || '').trim();
  const extraHeaders = cfg.deviceHeaders && typeof cfg.deviceHeaders === 'object' ? cfg.deviceHeaders : {};
  const headers = { 'Content-Type': 'application/json', ...extraHeaders, ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) };
  const zones = Array.isArray(cfg.zones) ? [...cfg.zones] : [];
  const dynamicSubdivCap = cfg.isMaster ? Math.max(80, Math.min(360, Math.ceil(zones.length * 0.5))) : Math.max(48, Math.min(240, Math.ceil(zones.length * 0.75)));
  let dynamicSubdivAdded = 0;
  const zoneRetryCounts = new Map();
  const knownZoneNames = new Set(zones.map((z) => String(z?.name || '').toLowerCase().trim()).filter(Boolean));
  const doneSet = new Set((Array.isArray(cfg.completedZoneIndices) ? cfg.completedZoneIndices : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0));
  const pendingIndices = [];
  for (let i = 0; i < zones.length; i += 1) {
    if (!doneSet.has(i)) pendingIndices.push(i);
  }

  const localUrl = cfg.allowLocalProbe ? String(cfg.localEngineUrl || 'http://127.0.0.1:5055').replace(/\/+$/, '') : '';
  const localAvailable = localUrl ? await probeLocalEngine(localUrl) : false;
  const hwCap = Number(hw.httpFetchLanes || hw.lanes || cfg.maxLanes || 6);
  const policyCap = Number(cfg.policy?.maxLanes) || hwCap;
  const serverFetchCap = Number(cfg.policy?.serverFetchLanes) || policyCap;
  const localTarget = hw.isMobile ? 4 : Math.max(12, Math.min(cfg.isMaster ? 26 : 24, Number(hw.cpuCores || 16)));
  const liveDesktopCap = hw.isMobile ? (hw.tier === 'mobile_low' ? 3 : 6) : (cfg.isMaster ? 24 : 20);
  const maxLanes = localAvailable ? localTarget : Math.max(2, Math.min(liveDesktopCap, serverFetchCap, policyCap, hwCap));
  const isSingleZoneBurst = zones.length <= 4;
  // Fast-start: burst all lanes immediately for single-zone scrapes, or 4..12 priority lanes for full cities before ramping to maxLanes on first lead.
  const initialLanes = isSingleZoneBurst
    ? Math.max(1, pendingIndices.length)
    : Math.min(Math.max(1, pendingIndices.length), localAvailable ? Math.min(12, maxLanes) : (hw.isHttp1Loopback ? Math.min(4, maxLanes) : Math.min(cfg.isMaster ? 12 : 10, maxLanes)));
  const targetLeads = Math.max(0, Number(cfg.targetLeads || 0));
  const etaTracker = createWorkerEtaTracker({ totalZones: zones.length, concurrency: maxLanes, completedZones: doneSet.size, initialZoneSec: localAvailable ? 4.2 : 6.0 });
  self.postMessage({
    type: 'STARTED', sessionId: cfg.sessionId, folderId: cfg.folderId,
    totalZones: zones.length, completedZones: doneSet.size, remainingZones: pendingIndices.length,
    lanes: maxLanes, localEngineDetected: localAvailable, hardwareProfile: hw, ...etaTracker.snapshot(maxLanes)
  });

  let cursor = 0;
  let totalSaved = Math.max(0, Number(cfg.existingLeadsCount || 0));
  let sessionHarvested = 0;
  let targetReached = false;
  let aimdDelayMs = 0;
  let healthyStreak = 0;
  let consecutiveFailures = 0;
  let spawnedLanes = 0;
  let firstLeadRamped = false;
  let lastEtaPushMs = 0;
  const activeWorkersMap = new Map();
  const recentZones = [];
  const lanePromises = [];

  const uploader = createCoalescedUploader({
    batchSize,
    uploadSlots: hw.isMobile ? 1 : 4,
    maxRetries: 3,
    getCumulativeZones: () => Array.from(doneSet).sort((a, b) => a - b),
    sendChunk: (payload) => ingestBatch({
      apiBase, authToken, extraHeaders, jobToken: cfg.jobToken, sessionId: cfg.sessionId, folderId: cfg.folderId,
      query: cfg.query, city: cfg.city, country: cfg.country, batchSize, signal: AbortSignal.timeout(15000),
      ...payload
    }),
    onAck: (zoneIndices, meta, sentLeads = []) => {
      const ackedKeys = Array.isArray(sentLeads) ? sentLeads.map((item) => leadKey(item)).filter(Boolean) : [];
      self.postMessage({
        type: 'INGEST_ACK',
        sessionId: cfg.sessionId,
        folderId: cfg.folderId,
        zoneIndices,
        ackedKeys,
        ...(Number.isFinite(meta?.folderTotalLeads) ? { folderTotalLeads: meta.folderTotalLeads } : {})
      });
    },
    onFail: (failedLeads, failedZones, err) => {
      self.postMessage({
        type: 'INGEST_FAIL',
        sessionId: cfg.sessionId,
        folderId: cfg.folderId,
        failedCount: Array.isArray(failedLeads) ? failedLeads.length : 0,
        failedZones: Array.isArray(failedZones) ? failedZones : [],
        error: String(err?.message || 'Batch kept locally in IndexedDB WAL')
      });
    },
    onWarn: (error) => {
      self.postMessage({ type: 'INGEST_WARN', sessionId: cfg.sessionId, error });
    }
  });
  const enqueueIngest = (payload) => uploader.enqueue(payload);

  const emitWorkerActive = () => {
    self.postMessage({
      type: 'WORKER_ACTIVE',
      sessionId: cfg.sessionId,
      folderId: cfg.folderId,
      activeWorkers: Array.from(activeWorkersMap.values()),
      recentZones: recentZones.slice(-12),
      completedZones: doneSet.size,
      totalZones: zones.length,
      totalSaved,
      sessionHarvested,
      ...etaTracker.snapshot(Math.max(activeWorkersMap.size, spawnedLanes))
    });
  };

  let hydratingDone = !(cfg.progressiveHydrating && (cfg.stateName || cfg.cityName) && apiBase);
  const workerLoop = async (workerId) => {
    while (!stopped && !signal.aborted && !targetReached) {
      while (paused && !stopped && !signal.aborted) await sleep(200);
      if (stopped || signal.aborted || targetReached) break;
      const batchCursor = cursor;
      if (batchCursor >= pendingIndices.length) {
        if (!hydratingDone) {
          await sleep(250);
          continue;
        }
        break;
      }
      cursor += 1;
      const zIdx = pendingIndices[batchCursor];
      const zone = zones[zIdx];
      if (!zone) continue;

      if (aimdDelayMs > 0) await sleep(aimdDelayMs);
      const zoneStartMs = Date.now();
      etaTracker.begin(zIdx);
      activeWorkersMap.set(workerId, { zoneIndex: zIdx, name: zone.name || `Zone ${zIdx + 1}`, stage: localAvailable ? 'Local RAM' : 'Thin Fetch', leadsInZone: 0 });
      emitWorkerActive();

      try {
        const fetchPayload = {
          jobToken: cfg.jobToken,
          sessionId: cfg.sessionId,
          zoneIndex: zIdx,
          totalZones: zones.length,
          isSingleZoneBurst,
          isFirstBatchZone: batchCursor === 0,
          hardwareTier: hw.tier || 'desktop_std',
          zone,
          query: cfg.query,
          queries: cfg.queries || [cfg.query],
          country: cfg.country,
          city: cfg.city,
          stateName: cfg.stateName || zone.stateName || '',
          bounds: cfg.bounds || null,
          scope: cfg.scope,
          isMaster: Boolean(cfg.isMaster)
        };

        let fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
        if (!fetched.res.ok && (fetched.res.status === 502 || fetched.res.status === 504)) {
          healthyStreak = 0;
          consecutiveFailures += 1;
          if (consecutiveFailures >= 3) aimdDelayMs = Math.min(900, 220 * (consecutiveFailures - 1));
          await sleep(Math.min(1200, 280 * consecutiveFailures + Math.round(Math.random() * 140)));
          fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
          if (fetched.res.ok) {
            consecutiveFailures = 0;
            aimdDelayMs = 0;
          }
        } else if (!fetched.res.ok && (fetched.res.status === 429 || fetched.res.status === 503 || fetched.res.status >= 500)) {
          healthyStreak = 0;
          await sleep(220 + Math.round(Math.random() * 180));
          fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
          if (fetched.res.ok) aimdDelayMs = 0;
        } else if (fetched.res.ok) {
          consecutiveFailures = 0;
          aimdDelayMs = 0;
        }

        if (fetched.res.status === 409) {
          const stRes = await fetchJsonWithRetry(`${apiBase}/api/scrape/jobs/${encodeURIComponent(cfg.sessionId)}`, { headers }, signal, 1).catch(() => null);
          const stJson = stRes?.ok ? await stRes.json().catch(() => null) : null;
          if (stJson && (stJson.status === 'stopped' || stJson.stopReason === 'user_stopped')) {
            stopped = true;
            try { abortController?.abort(); } catch (_) {}
            activeWorkersMap.delete(workerId);
            break;
          }
          throw new Error('Zone session conflict retryable');
        }
        if (!fetched.res.ok) {
          throw new Error(`Zone HTTP ${fetched.res.status}`);
        }

        const zoneFresh = [];
        await consumeZoneStream({
          res: fetched.res,
          signal,
          isStopped: () => stopped,
          activeReaders,
          onDone: (meta) => {
            if (!meta?.needsSubdivision || !Array.isArray(meta.subdivisionZones) || dynamicSubdivAdded >= dynamicSubdivCap) return;
            for (const sub of meta.subdivisionZones) {
              if (dynamicSubdivAdded >= dynamicSubdivCap || !sub?.name) break;
              const k = String(sub.name).toLowerCase().trim();
              if (!k || knownZoneNames.has(k)) continue;
              knownZoneNames.add(k);
              const nextIdx = zones.length;
              zones.push(sub);
              pendingIndices.push(nextIdx);
              dynamicSubdivAdded += 1;
            }
          },
          onChunk: (chunkLeads) => {
            const accepted = [];
            for (const lead of chunkLeads) {
              if (targetReached) break;
              if (rememberLead(lead)) {
                accepted.push(lead);
                zoneFresh.push(lead);
                if (targetLeads > 0 && (totalSaved + zoneFresh.length) >= targetLeads) {
                  targetReached = true;
                  break;
                }
              }
            }
            if (accepted.length > 0) {
              if (!firstLeadRamped) {
                firstLeadRamped = true;
                while (spawnedLanes < maxLanes && cursor < pendingIndices.length) lanePromises.push(workerLoop(++spawnedLanes));
              }
              totalSaved += accepted.length;
              sessionHarvested += accepted.length;
              const wEntry = activeWorkersMap.get(workerId);
              if (wEntry) wEntry.leadsInZone = zoneFresh.length;
              enqueueIngest({ leads: accepted, completedZoneIndices: [], status: 'running' });
              const nowMs = Date.now();
              const etaSnap = nowMs - lastEtaPushMs >= 750 ? (lastEtaPushMs = nowMs, etaTracker.snapshot(Math.max(activeWorkersMap.size, spawnedLanes))) : {};
              self.postMessage({
                type: 'ZONE_PARTIAL',
                sessionId: cfg.sessionId,
                folderId: cfg.folderId,
                zoneIndex: zIdx,
                zoneName: zone.name,
                leads: accepted,
                activeWorkers: Array.from(activeWorkersMap.values()),
                completedZones: doneSet.size,
                completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
                totalZones: zones.length,
                totalSaved,
                sessionHarvested,
                uiFlushMs: Number(hw.uiFlushMs || 80),
                via: fetched.via,
                ...etaSnap
              });
            }
          }
        });

        if (stopped || signal.aborted) {
          activeWorkersMap.delete(workerId);
          break;
        }
        const zoneElapsedSec = Math.max(0.4, (Date.now() - zoneStartMs) / 1000);
        etaTracker.finish(zIdx, zoneElapsedSec);
        if (zoneElapsedSec <= 6.5 && aimdDelayMs === 0) {
          healthyStreak += 1;
          if (healthyStreak >= 3 && spawnedLanes < maxLanes && cursor < pendingIndices.length) {
            healthyStreak = 0;
            const nextLane = ++spawnedLanes;
            lanePromises.push(workerLoop(nextLane));
          }
        } else {
          healthyStreak = 0;
        }
        doneSet.add(zIdx);
        const completedArr = Array.from(doneSet).sort((a, b) => a - b);
        recentZones.push({ zoneIndex: zIdx, name: zone.name || `Zone ${zIdx + 1}`, leads: zoneFresh.length, via: fetched.via });
        activeWorkersMap.delete(workerId);

        enqueueIngest({
          leads: [],
          completedZoneIndices: [zIdx],
          status: targetReached ? 'target_reached' : (completedArr.length >= zones.length ? 'complete' : 'running')
        });

        self.postMessage({
          type: 'ZONE_DONE',
          sessionId: cfg.sessionId,
          folderId: cfg.folderId,
          zoneIndex: zIdx,
          zoneName: zone.name,
          leads: zoneFresh,
          alreadyEmittedLeads: true,
          activeWorkers: Array.from(activeWorkersMap.values()),
          recentZones: recentZones.slice(-12),
          completedZones: completedArr.length,
          completedZoneIndices: completedArr,
          totalZones: zones.length,
          totalSaved,
          sessionHarvested,
          uiFlushMs: Number(hw.uiFlushMs || 80),
          via: fetched.via,
          ...etaTracker.snapshot(Math.max(activeWorkersMap.size, spawnedLanes))
        });
      } catch (err) {
        etaTracker.finish(zIdx);
        healthyStreak = 0;
        consecutiveFailures += 1;
        if (!stopped && !signal.aborted && !localAvailable && consecutiveFailures >= 2) {
          aimdDelayMs = Math.min(2400, 500 * consecutiveFailures);
          await sleep(Math.min(2600, 700 * consecutiveFailures));
        }
        activeWorkersMap.delete(workerId);
        if (!stopped && !signal.aborted) {
          const prevTries = zoneRetryCounts.get(zIdx) || 0;
          if (err?.retryable ? prevTries < 5 : prevTries < 3) {
            zoneRetryCounts.set(zIdx, prevTries + 1);
            pendingIndices.push(zIdx);
          }
          self.postMessage({
            type: 'ZONE_ERROR',
            sessionId: cfg.sessionId,
            zoneIndex: zIdx,
            zoneName: zone.name,
            activeWorkers: Array.from(activeWorkersMap.values()),
            error: String(err?.message || 'zone fetch failed')
          });
        }
      }
    }
    activeWorkersMap.delete(workerId);
  };

  for (let idx = 0; idx < initialLanes; idx += 1) {
    spawnedLanes += 1;
    lanePromises.push(workerLoop(spawnedLanes));
  }
  let stopHydratePoll = false;
  if (!hydratingDone) {
    (async () => {
      try {
        for (let t = 0; t < 60 && !stopHydratePoll && !stopped && !signal.aborted; t += 1) {
          await sleep(2500);
          if (stopHydratePoll || stopped || signal.aborted) break;
          const r = await fetchJsonWithRetry(`${apiBase}/api/scrape/master-hydrated?sessionId=${encodeURIComponent(cfg.sessionId)}&stateName=${encodeURIComponent(cfg.stateName || '')}&city=${encodeURIComponent(cfg.cityName || '')}&country=${encodeURIComponent(cfg.country || 'IN')}&offset=${zones.length}`, { headers }, signal, 1).catch(() => null);
          const hData = r?.ok ? await r.json().catch(() => null) : null;
          if (hData && Array.isArray(hData.zones)) {
            for (const hz of hData.zones) {
              const k = String(hz?.name || '').toLowerCase().trim();
              if (!k || knownZoneNames.has(k)) continue;
              knownZoneNames.add(k);
              pendingIndices.push(zones.length);
              zones.push(hz);
            }
            if (!hData.progressiveHydrating) break;
          }
        }
      } finally {
        hydratingDone = true;
      }
    })();
  }
  while (lanePromises.length > 0) {
    const batch = lanePromises.splice(0, lanePromises.length);
    await Promise.allSettled(batch);
  }
  stopHydratePoll = true;
  await uploader.drain().catch(() => {});

  const finalStatus = targetReached ? 'target_reached' : (stopped || signal.aborted ? 'stopped' : (doneSet.size >= zones.length ? 'complete' : 'stopped'));
  const terminalDrainTimeout = (finalStatus === 'complete' || finalStatus === 'target_reached') ? 8000 : 3000;
  try {
    await ingestBatch({
      apiBase, authToken, extraHeaders, jobToken: cfg.jobToken, sessionId: cfg.sessionId, folderId: cfg.folderId,
      query: cfg.query, city: cfg.city, country: cfg.country, batchSize, signal: AbortSignal.timeout(terminalDrainTimeout),
      leads: [],
      completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
      status: finalStatus
    });
  } catch (_) {}

  running = false;
  self.postMessage({
    type: 'COMPLETE',
    sessionId: cfg.sessionId,
    folderId: cfg.folderId,
    status: finalStatus,
    completedZones: doneSet.size,
    completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
    totalZones: zones.length,
    totalSaved,
    sessionHarvested
  });
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  const status = msg.type;
  if (status === 'START' && !running) {
    runOrchestration(msg.config || {}).catch((err) => { running = false; self.postMessage({ type: 'ERROR', error: String(err?.message || err) }); });
  } else if (status === 'PAUSE') { paused = true; self.postMessage({ type: 'PAUSED' }); }
  else if (status === 'RESUME') { paused = false; self.postMessage({ type: 'RESUMED' }); }
  else if (status === 'STOP') {
    stopped = true; paused = false;
    try { abortController?.abort(); } catch (_) {}
    for (const reader of activeReaders) { try { reader.cancel().catch(() => {}); } catch (_) {} }
    activeReaders.clear();
  } else if (status === 'BUILD_CSV') { self.postMessage({ type: 'CSV_READY', jobId: msg.jobId, csv: buildCsv(msg.leads || []) }); }
  else if (status === 'BUILD_VCARD') { self.postMessage({ type: 'VCARD_READY', jobId: msg.jobId, vcf: buildVcf(msg.leads || []) }); }
};
