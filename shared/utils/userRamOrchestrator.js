/**
 * shared/utils/userRamOrchestrator.js
 * Main-thread controller for the extension-free User-RAM Web Worker Orchestrator.
 * Connects paid job-init / 0-credit resume-plan -> Web Worker -> IndexedDB WAL -> live UI.
 */

import { spillLeadsToVault, readVaultLeads, clearVaultFolder } from './idbLeadVault';

export function createUserRamOrchestrator({ apiBase = '', authToken = '', onEvent } = {}) {
  const base = String(apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const token = String(authToken || '').trim();
  let worker = null;
  let activeFolderId = '';

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  });

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('../workers/scrapeOrchestratorWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = async (ev) => {
      const msg = ev.data || {};
      if (msg.type === 'ZONE_DONE' && Array.isArray(msg.leads) && msg.leads.length > 0 && activeFolderId) {
        await spillLeadsToVault(activeFolderId, msg.leads).catch(() => {});
      }
      onEvent?.(msg);
    };
    worker.onerror = (err) => {
      onEvent?.({ type: 'ERROR', error: String(err?.message || 'Worker error') });
    };
    return worker;
  }

  async function startPaidJob({ query, location, country = 'IN', scope = 'auto', isMaster = false, zoneMode = 'all', subcategories = [], maxZones = 0 } = {}) {
    const res = await fetch(`${base}/api/scrape/job-init`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ query, location, country, scope, isMaster, zoneMode, subcategories, maxZones })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `Job init failed (HTTP ${res.status})`);
      err.statusCode = res.status;
      err.upgradeRequired = Boolean(data.upgradeRequired);
      throw err;
    }
    activeFolderId = data.folderId || data.sessionId;
    const hwCores = typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency) > 0
      ? Number(navigator.hardwareConcurrency)
      : 4;
    const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '');
    const maxLanes = isMobile ? Math.min(2, data.policy?.maxLanes || 2) : Math.min(data.policy?.maxLanes || 4, hwCores);

    ensureWorker().postMessage({
      type: 'START',
      config: {
        apiBase: base,
        authToken: token,
        jobToken: data.jobToken,
        sessionId: data.sessionId,
        folderId: data.folderId,
        query: data.query,
        queries: data.queriesToRun || [data.query],
        city: data.cityName,
        country: data.country,
        scope: data.scope,
        isMaster: Boolean(data.isMaster),
        zones: data.zones || [],
        completedZoneIndices: data.completedZoneIndices || [],
        policy: data.policy || {},
        maxLanes
      }
    });
    return data;
  }

  async function resumePaidFolder(folderId) {
    const res = await fetch(`${base}/api/folders/${encodeURIComponent(folderId)}/resume-plan`, {
      method: 'GET',
      headers: authHeaders()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Resume plan failed (HTTP ${res.status})`);
    }
    activeFolderId = data.folderId;
    const cachedWal = await readVaultLeads(activeFolderId).catch(() => []);
    const hwCores = typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency) > 0
      ? Number(navigator.hardwareConcurrency)
      : 4;
    ensureWorker().postMessage({
      type: 'START',
      config: {
        apiBase: base,
        authToken: token,
        jobToken: data.jobToken,
        sessionId: data.sessionId,
        folderId: data.folderId,
        query: data.query,
        queries: data.queriesToRun || [data.query],
        city: data.city,
        country: data.country,
        scope: data.scope,
        isMaster: Boolean(data.isMaster),
        zones: data.zonesSnapshot || [],
        completedZoneIndices: data.completedZoneIndices || [],
        maxLanes: Math.min(6, hwCores)
      }
    });
    return { ...data, cachedWalCount: cachedWal.length };
  }

  return {
    startPaidJob,
    resumePaidFolder,
    pause: () => worker?.postMessage({ type: 'PAUSE' }),
    resume: () => worker?.postMessage({ type: 'RESUME' }),
    stop: () => worker?.postMessage({ type: 'STOP' }),
    clearWal: (fid) => clearVaultFolder(fid || activeFolderId),
    destroy: () => {
      try { worker?.terminate(); } catch (_) {}
      worker = null;
    }
  };
}
