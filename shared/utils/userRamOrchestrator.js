/**
 * shared/utils/userRamOrchestrator.js
 * Main-thread controller for the extension-free User-RAM Web Worker Orchestrator.
 * Connects paid job-init / 0-credit resume-plan -> CPU/RAM/GPU profiler -> Web Worker -> IndexedDB WAL -> live UI.
 */

import {
  spillLeadsToVault,
  readVaultLeads,
  clearVaultFolder,
  appendWalLeads,
  readUnsyncedWal,
  markWalSynced,
  mergeJobCheckpoint,
  readJobCheckpoint
} from './idbLeadVault';
import { getDeviceHeaders } from './deviceFingerprint';
import { resolveUserHardwareProfile, probeBrowserStorageQuota } from './hardwareProfile';

function shouldAllowLocalProbe() {
  if (typeof window === 'undefined') return false;
  const h = String(window.location?.hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export function mergeLeadsUnique(serverLeads = [], localLeads = []) {
  const out = [];
  const seen = new Set();
  const keysForItem = (item) => {
    const keys = [];
    const fp = String(item?.fp || item?.placeId || '').trim();
    if (fp) keys.push(`fp:${fp}`);
    const mob = String(item?.mobilePhone || item?.phone || '').replace(/\D/g, '').slice(-10);
    if (mob.length >= 10) keys.push(`m:${mob}`);
    const namePart = String(item?.name || item?.title || '').toLowerCase().trim();
    const locPart = String(item?.state || item?.city || '').toLowerCase().trim();
    if (namePart) keys.push(`n:${namePart}|${locPart}`);
    if (item?.id) keys.push(`id:${item.id}`);
    return keys;
  };
  const pushItem = (item) => {
    if (!item || (!item.name && !item.title)) return;
    const keys = keysForItem(item);
    if (keys.length === 0 || keys.some((k) => seen.has(k))) return;
    for (const k of keys) seen.add(k);
    out.push(item);
  };
  for (const l of serverLeads) pushItem(l);
  for (const l of localLeads) pushItem(l);
  return out;
}

export function createUserRamOrchestrator({ apiBase = '', authToken = '', onEvent } = {}) {
  const base = String(apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const token = String(authToken || '').trim();
  let worker = null;
  let activeFolderId = '';
  let activeSessionId = '';
  const pendingWalByKey = new Map();
  let latestHardware = null;
  let forceKillTimer = null;
  let initAbortCtrl = null;
  let destroyed = false;
  let cancelled = false;
  let isDrainingOnDetach = false;
  let detachResolve = null;

  const stopSessionServerSide = (sid, fid = '') => {
    if (!sid && !fid) return;
    fetch(`${base}/api/scrape/jobs/stop-all`, {
      method: 'POST',
      keepalive: true,
      credentials: 'include',
      headers: authHeaders(),
      body: JSON.stringify({ ...(sid ? { sessionId: sid } : {}), ...(fid ? { folderId: fid } : {}) })
    }).catch(() => {});
  };

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...getDeviceHeaders(),
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  });

  function workerLeadKey(l) {
    if (!l) return '';
    if (l.fp || l.placeId) return `fp:${l.fp || l.placeId}`;
    const mob = String(l.mobilePhone || l.phone || '').replace(/\D/g, '').slice(-10);
    const slugName = String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (mob.length >= 10) {
      if (l.entityType === 'doctor' || /^dr\b/i.test(String(l.name || '').trim())) return `doc:${mob}:${slugName.slice(0, 24)}`;
      return `m:${mob}`;
    }
    const lat = Number(l.lat), lng = Number(l.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && slugName) {
      return `geo:${slugName}|${Math.round(lat * 20)}_${Math.round(lng * 20)}`;
    }
    return `n:${slugName}|${String(l.state || l.city || '').toLowerCase().trim()}`;
  }

  function trackWalKeys(leads = [], walKeys = []) {
    for (let i = 0; i < walKeys.length; i += 1) {
      const wk = walKeys[i];
      const lk = workerLeadKey(leads[i]) || wk;
      const list = pendingWalByKey.get(lk) || [];
      list.push(wk);
      pendingWalByKey.set(lk, list);
    }
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('../workers/scrapeOrchestratorWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = async (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'ZONE_PARTIAL') {
        const fid = msg.folderId || activeFolderId;
        const sid = msg.sessionId || activeSessionId;
        if (Array.isArray(msg.leads) && msg.leads.length > 0) {
          if (fid) spillLeadsToVault(fid, msg.leads).catch(() => {});
          if (sid) {
            appendWalLeads(sid, msg.leads)
              .then((keys) => trackWalKeys(msg.leads, keys))
              .catch(() => {});
          }
        }
        if (fid && Array.isArray(msg.completedZoneIndices) && msg.completedZoneIndices.length > 0) {
          mergeJobCheckpoint(fid, {
            sessionId: sid,
            completedZoneIndices: msg.completedZoneIndices,
            totalZones: msg.totalZones || 0,
            status: 'running'
          }).catch(() => {});
        }
      } else if (msg.type === 'ZONE_DONE') {
        const fid = msg.folderId || activeFolderId;
        const sid = msg.sessionId || activeSessionId;
        if (Array.isArray(msg.leads) && msg.leads.length > 0 && fid && !msg.alreadyEmittedLeads) {
          spillLeadsToVault(fid, msg.leads).catch(() => {});
          appendWalLeads(sid, msg.leads)
            .then((keys) => trackWalKeys(msg.leads, keys))
            .catch(() => {});
        }
        if (fid) {
          mergeJobCheckpoint(fid, {
            sessionId: sid,
            completedZoneIndices: msg.completedZoneIndices || [],
            totalZones: msg.totalZones || 0,
            status: 'running'
          }).catch(() => {});
        }
      } else if (msg.type === 'INGEST_ACK') {
        if (Array.isArray(msg.ackedKeys) && msg.ackedKeys.length > 0) {
          const syncedBatch = [];
          for (const lk of msg.ackedKeys) {
            const list = pendingWalByKey.get(lk);
            if (Array.isArray(list) && list.length > 0) {
              syncedBatch.push(...list);
              pendingWalByKey.delete(lk);
            }
          }
          if (syncedBatch.length > 0) markWalSynced(syncedBatch).catch(() => {});
        }
        const fid = msg.folderId || activeFolderId;
        if (fid && Array.isArray(msg.zoneIndices) && msg.zoneIndices.length > 0) {
          mergeJobCheckpoint(fid, {
            sessionId: msg.sessionId || activeSessionId,
            syncedZoneIndices: msg.zoneIndices,
            completedZoneIndices: msg.zoneIndices
          }).catch(() => {});
        }
      } else if (msg.type === 'COMPLETE') {
        if (forceKillTimer) {
          clearTimeout(forceKillTimer);
          forceKillTimer = null;
        }
        const fid = msg.folderId || activeFolderId;
        if (fid) {
          mergeJobCheckpoint(fid, {
            sessionId: msg.sessionId || activeSessionId,
            completedZoneIndices: msg.completedZoneIndices || [],
            totalZones: msg.totalZones || 0,
            status: msg.status || 'complete',
            completed: msg.status === 'complete' || msg.status === 'target_reached'
          }).catch(() => {});
        }
        if (isDrainingOnDetach) {
          try { worker?.terminate(); } catch (_) {}
          worker = null;
          detachResolve?.();
          detachResolve = null;
        }
      }
      if (!isDrainingOnDetach) onEvent?.(msg);
    };
    worker.onerror = (err) => {
      onEvent?.({ type: 'ERROR', error: String(err?.message || 'Worker error') });
    };
    return worker;
  }

  async function flushUnsyncedWalForSession(sid, meta) {
    if (!sid) return;
    try {
      const items = await readUnsyncedWal(sid);
      if (!Array.isArray(items) || items.length === 0) return;
      const batchSize = Math.min(100, latestHardware?.ingestBatchSize || 100);
      const syncedKeys = [];
      for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        const res = await fetch(`${base}/api/scrape/client-ingest`, {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(),
          body: JSON.stringify({
            jobToken: meta.jobToken,
            sessionId: sid,
            folderId: meta.folderId,
            query: meta.query,
            city: meta.city,
            country: meta.country,
            leads: chunk.map((c) => c.lead).filter(Boolean),
            completedZoneIndices: Array.isArray(meta?.completedZoneIndices) ? meta.completedZoneIndices : []
          })
        });
        if (res.ok) syncedKeys.push(...chunk.map((c) => c.walKey));
      }
      if (syncedKeys.length > 0) await markWalSynced(syncedKeys);
    } catch (_) {}
  }

  async function startPaidJob({
    query, location, country = 'IN', scope = 'auto', isMaster = false,
    zoneMode = 'all', subcategories = [], selectedZones, maxZones = 0,
    targetLeads = 0, locationMeta = null, idempotencyKey
  } = {}) {
    cancelled = false;
    initAbortCtrl = new AbortController();
    const devHeaders = getDeviceHeaders();
    let res;
    try {
      res = await fetch(`${base}/api/scrape/job-init`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...authHeaders(),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
        },
        body: JSON.stringify({
          query,
          location,
          country,
          scope,
          isMaster,
          zoneMode,
          subcategories,
          selectedZones: Array.isArray(selectedZones) && selectedZones.length > 0 ? selectedZones : undefined,
          maxZones,
          locationMeta: locationMeta || undefined
        }),
        signal: initAbortCtrl.signal
      });
    } catch (err) {
      if (destroyed || cancelled || initAbortCtrl?.signal?.aborted) {
        return { ok: true, cancelled: true, status: 'stopped', sessionId: '', folderId: '' };
      }
      throw err;
    } finally {
      initAbortCtrl = null;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      if (destroyed || cancelled) return { ok: true, cancelled: true, status: 'stopped', sessionId: '', folderId: '' };
      const err = new Error(data.error || `Job init failed (HTTP ${res.status})`);
      err.statusCode = res.status;
      err.upgradeRequired = Boolean(data.upgradeRequired);
      err.upgradeReason = data.reason;
      throw err;
    }
    if (destroyed || cancelled) {
      stopSessionServerSide(data.sessionId, data.folderId);
      return { ...data, ok: true, cancelled: true, status: 'stopped' };
    }

    activeFolderId = data.folderId || data.sessionId;
    activeSessionId = data.sessionId || '';
    pendingWalByKey.clear();
    void mergeJobCheckpoint(activeFolderId, {
      sessionId: activeSessionId,
      query: data.query,
      city: data.cityName,
      country: data.country,
      scope: data.scope,
      isMaster: Boolean(data.isMaster),
      zonesSnapshot: data.zones || [],
      completedZoneIndices: data.completedZoneIndices || [],
      totalZones: data.totalZones || (data.zones?.length || 1),
      status: 'running'
    });
    const allowLocal = shouldAllowLocalProbe();
    let localUp = false;
    if (allowLocal) {
      try { localUp = (await fetch('http://127.0.0.1:5055/health', { signal: AbortSignal.timeout(350) })).ok; } catch (_) {}
    }
    const quota = await probeBrowserStorageQuota().catch(() => ({ quotaGb: 2.0 }));
    latestHardware = { ...resolveUserHardwareProfile({ localEngineAvailable: localUp, policyMaxLanes: data.policy?.maxLanes || 4, isMaster: Boolean(data.isMaster) }), storageQuotaGb: quota.quotaGb || 2.0 };

    ensureWorker().postMessage({
      type: 'START',
      config: {
        apiBase: base,
        authToken: token,
        deviceHeaders: devHeaders,
        allowLocalProbe: allowLocal,
        localEngineUrl: 'http://127.0.0.1:5055',
        jobToken: data.jobToken,
        sessionId: data.sessionId,
        folderId: data.folderId,
        query: data.query,
        queries: data.queriesToRun || [data.query],
        city: data.cityName,
        stateName: data.stateName || '',
        bounds: data.bounds || null,
        country: data.country,
        scope: data.scope,
        isMaster: Boolean(data.isMaster),
        progressiveHydrating: Boolean(data.progressiveHydrating),
        zones: data.zones || [],
        completedZoneIndices: data.completedZoneIndices || [],
        policy: data.policy || {},
        hardwareProfile: latestHardware,
        maxLanes: latestHardware.lanes,
        targetLeads: Number(targetLeads) || 0
      }
    });
    return { ...data, hardwareProfile: latestHardware };
  }

  async function resumePaidFolder(folderId, { targetLeads = 0 } = {}) {
    cancelled = false;
    initAbortCtrl = new AbortController();
    const devHeaders = getDeviceHeaders();
    const [preCp, preCachedLeads] = await Promise.all([
      readJobCheckpoint(folderId).catch(() => null),
      readVaultLeads(folderId).catch(() => [])
    ]);
    let res;
    try {
      const knownCompletedZoneIndices = Array.isArray(preCp?.completedZoneIndices) ? preCp.completedZoneIndices : [];
      const knownZonesSnapshot = Array.isArray(preCp?.zonesSnapshot) && preCp.zonesSnapshot.length > 0 ? preCp.zonesSnapshot : undefined;
      res = await fetch(`${base}/api/folders/${encodeURIComponent(folderId)}/resume-plan`, {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
        body: JSON.stringify({
          knownCompletedZoneIndices,
          ...(knownZonesSnapshot ? { zonesSnapshot: knownZonesSnapshot } : {})
        }),
        signal: initAbortCtrl.signal
      });
    } catch (err) {
      if (destroyed || cancelled || initAbortCtrl?.signal?.aborted) {
        return { ok: true, cancelled: true, status: 'stopped', sessionId: '', folderId };
      }
      throw err;
    } finally {
      initAbortCtrl = null;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      if (destroyed || cancelled) return { ok: true, cancelled: true, status: 'stopped', sessionId: '', folderId };
      const err = new Error(data.error || `Resume plan failed (HTTP ${res.status})`);
      err.statusCode = res.status;
      throw err;
    }

    activeFolderId = data.folderId || folderId;
    activeSessionId = data.sessionId || '';
    pendingWalByKey.clear();
    const allowLocal = shouldAllowLocalProbe();
    let localUp = false;
    if (allowLocal) {
      try { localUp = (await fetch('http://127.0.0.1:5055/health', { signal: AbortSignal.timeout(350) })).ok; } catch (_) {}
    }
    const quota = await probeBrowserStorageQuota().catch(() => ({ quotaGb: 2.0 }));
    latestHardware = { ...resolveUserHardwareProfile({ localEngineAvailable: localUp, policyMaxLanes: data.policy?.maxLanes || 6, isMaster: Boolean(data.isMaster) }), storageQuotaGb: quota.quotaGb || 2.0 };

    const candidateSids = Array.from(new Set([activeSessionId, ...(Array.isArray(preCp?.sessionIds) ? preCp.sessionIds : []), preCp?.sessionId].filter(Boolean)));
    const walLists = await Promise.all(candidateSids.map((sid) => readUnsyncedWal(sid).catch(() => [])));
    const walItems = walLists.flat();
    const cachedLocalLeads = preCachedLeads.length ? preCachedLeads : await readVaultLeads(activeFolderId).catch(() => []);
    const localCp = await readJobCheckpoint(activeFolderId).catch(() => preCp);
    const walLeads = Array.isArray(walItems) ? walItems.map((x) => x.lead).filter(Boolean) : [];
    const restoredLeads = mergeLeadsUnique(data.existingLeads || [], [...cachedLocalLeads, ...walLeads]);
    const mergedDoneIndices = Array.from(new Set([
      ...(Array.isArray(data.completedZoneIndices) ? data.completedZoneIndices : []),
      ...(Array.isArray(localCp?.completedZoneIndices) ? localCp.completedZoneIndices : [])
    ])).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b);
    await Promise.race([
      Promise.allSettled(candidateSids.map((sid) => flushUnsyncedWalForSession(sid, { ...data, completedZoneIndices: mergedDoneIndices }))),
      new Promise((r) => setTimeout(r, 2500))
    ]);
    if (allowLocal && activeSessionId) {
      await fetch('http://127.0.0.1:5055/api/local-engine/resume-clear', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeSessionId }),
        signal: AbortSignal.timeout(1200)
      }).catch(() => {});
    }
    if (destroyed || cancelled) {
      stopSessionServerSide(data.sessionId, data.folderId || folderId);
      return { ...data, ok: true, cancelled: true, status: 'stopped', existingLeads: restoredLeads, existingLeadsCount: restoredLeads.length };
    }

    ensureWorker().postMessage({
      type: 'START',
      config: {
        apiBase: base,
        authToken: token,
        deviceHeaders: devHeaders,
        allowLocalProbe: allowLocal,
        localEngineUrl: 'http://127.0.0.1:5055',
        jobToken: data.jobToken,
        sessionId: data.sessionId,
        folderId: data.folderId,
        query: data.query,
        queries: data.queriesToRun || [data.query],
        city: data.city,
        stateName: data.stateName || '',
        bounds: data.bounds || null,
        country: data.country,
        scope: data.scope,
        isMaster: Boolean(data.isMaster),
        zones: data.zonesSnapshot || [],
        completedZoneIndices: mergedDoneIndices,
        existingLeadsCount: restoredLeads.length,
        preSeedLeads: restoredLeads,
        policy: data.policy || {},
        hardwareProfile: latestHardware,
        maxLanes: latestHardware.lanes,
        targetLeads: Number(targetLeads) || 0
      }
    });

    return {
      ...data,
      existingLeads: restoredLeads,
      existingLeadsCount: restoredLeads.length,
      cachedWalCount: cachedLocalLeads.length,
      hardwareProfile: latestHardware
    };
  }

  return {
    startPaidJob,
    resumePaidFolder,
    getHardwareProfile: () => latestHardware,
    pause: () => worker?.postMessage({ type: 'PAUSE' }),
    resume: () => worker?.postMessage({ type: 'RESUME' }),
    stop: () => worker?.postMessage({ type: 'STOP' }),
    forceStop: () => {
      cancelled = true;
      try { initAbortCtrl?.abort(); } catch (_) {}
      try { worker?.postMessage({ type: 'STOP' }); } catch (_) {}
      if (forceKillTimer) clearTimeout(forceKillTimer);
      forceKillTimer = setTimeout(() => {
        forceKillTimer = null;
        try { worker?.terminate(); } catch (_) {}
        worker = null;
      }, 12000);
    },
    clearWal: (fid) => clearVaultFolder(fid || activeFolderId),
    destroy: () => {
      destroyed = true;
      cancelled = true;
      isDrainingOnDetach = true;
      try { initAbortCtrl?.abort(); } catch (_) {}
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      if (!worker) return;
      try { worker.postMessage({ type: 'STOP' }); } catch (_) {}
      stopSessionServerSide(activeSessionId, activeFolderId);
      forceKillTimer = setTimeout(() => {
        forceKillTimer = null;
        try { worker?.terminate(); } catch (_) {}
        worker = null;
        detachResolve?.();
        detachResolve = null;
      }, 8000);
    }
  };
}
