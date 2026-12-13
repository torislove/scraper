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
  saveJobCheckpoint
} from './idbLeadVault';
import { getDeviceHeaders } from './deviceFingerprint';
import { resolveUserHardwareProfile, probeBrowserStorageQuota } from './hardwareProfile';

function shouldAllowLocalProbe() {
  if (typeof window === 'undefined') return false;
  const h = String(window.location?.hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function mergeLeadsUnique(serverLeads = [], localLeads = []) {
  const out = [];
  const seen = new Set();
  const pushItem = (item) => {
    if (!item || (!item.name && !item.title)) return;
    const mob = String(item.mobilePhone || item.phone || '').replace(/\D/g, '').slice(-10);
    const key = item.id || (mob.length >= 10 ? `m:${mob}` : `n:${String(item.name).toLowerCase()}|${String(item.state || item.city || '').toLowerCase()}`);
    if (seen.has(key)) return;
    seen.add(key);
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
  let pendingWalKeys = [];
  let latestHardware = null;
  let forceKillTimer = null;
  let initAbortCtrl = null;
  let destroyed = false;
  let cancelled = false;

  const stopSessionServerSide = (sid, fid = '') => {
    if (!sid && !fid) return;
    fetch(`${base}/api/scrape/jobs/stop-all`, {
      method: 'POST',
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

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('../workers/scrapeOrchestratorWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = async (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'ZONE_DONE') {
        const fid = msg.folderId || activeFolderId;
        const sid = msg.sessionId || activeSessionId;
        if (Array.isArray(msg.leads) && msg.leads.length > 0 && fid) {
          spillLeadsToVault(fid, msg.leads).catch(() => {});
          appendWalLeads(sid, msg.leads)
            .then((keys) => { if (keys.length) pendingWalKeys.push(...keys); })
            .catch(() => {});
        }
        if (fid) {
          saveJobCheckpoint(fid, {
            sessionId: sid,
            completedZoneIndices: msg.completedZoneIndices || [],
            totalZones: msg.totalZones || 0,
            status: 'running'
          }).catch(() => {});
        }
      } else if (msg.type === 'INGEST_ACK' && pendingWalKeys.length > 0) {
        const syncedBatch = pendingWalKeys.splice(0, pendingWalKeys.length);
        markWalSynced(syncedBatch).catch(() => {});
      } else if (msg.type === 'COMPLETE') {
        if (forceKillTimer) {
          clearTimeout(forceKillTimer);
          forceKillTimer = null;
        }
        const fid = msg.folderId || activeFolderId;
        if (fid) {
          saveJobCheckpoint(fid, {
            sessionId: msg.sessionId || activeSessionId,
            completedZoneIndices: msg.completedZoneIndices || [],
            totalZones: msg.totalZones || 0,
            status: msg.status || 'complete',
            completed: msg.status === 'complete' || msg.status === 'target_reached'
          }).catch(() => {});
        }
      }
      onEvent?.(msg);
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
            completedZoneIndices: []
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
    targetLeads = 0, idempotencyKey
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
          maxZones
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
    pendingWalKeys = [];
    const [allowLocal, quota] = [shouldAllowLocalProbe(), await probeBrowserStorageQuota().catch(() => ({ quotaGb: 2.0 }))];
    latestHardware = {
      ...resolveUserHardwareProfile({
        localEngineAvailable: false,
        policyMaxLanes: data.policy?.maxLanes || 4
      }),
      storageQuotaGb: quota.quotaGb || 2.0
    };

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
    let res;
    try {
      res = await fetch(`${base}/api/folders/${encodeURIComponent(folderId)}/resume-plan`, {
        method: 'GET',
        credentials: 'include',
        headers: authHeaders(),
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
    pendingWalKeys = [];
    const allowLocal = shouldAllowLocalProbe();
    const quota = await probeBrowserStorageQuota().catch(() => ({ quotaGb: 2.0 }));
    latestHardware = {
      ...resolveUserHardwareProfile({
        localEngineAvailable: false,
        policyMaxLanes: data.policy?.maxLanes || 6
      }),
      storageQuotaGb: quota.quotaGb || 2.0
    };

    const cachedLocalLeads = await readVaultLeads(activeFolderId).catch(() => []);
    const restoredLeads = mergeLeadsUnique(data.existingLeads || [], cachedLocalLeads);
    void flushUnsyncedWalForSession(activeSessionId, data);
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
        completedZoneIndices: data.completedZoneIndices || [],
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
      }, 4500);
    },
    clearWal: (fid) => clearVaultFolder(fid || activeFolderId),
    destroy: () => {
      destroyed = true;
      cancelled = true;
      try { initAbortCtrl?.abort(); } catch (_) {}
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = null;
      }
      try { worker?.terminate(); } catch (_) {}
      worker = null;
    }
  };
}
