/**
 * shared/utils/userRamStreamBridge.js
 * Shared bridge connecting Client & Master sweep hooks + folder resume
 * to the extension-free User-RAM Web Worker Orchestrator with 60fps UI coalescing.
 */

import { createUserRamOrchestrator } from './userRamOrchestrator';

const activeBridgesBySession = new Map();

export function stopSessionWorkerDirect(sessionId = '', apiUrl = '', getToken = null, folderId = '') {
  const sid = String(sessionId || '').trim();
  const fid = String(folderId || '').trim();
  let stoppedAny = false;
  if (sid && activeBridgesBySession.has(sid)) {
    stoppedAny = activeBridgesBySession.get(sid)?.stopWorker?.() || stoppedAny;
  } else if (!sid && activeBridgesBySession.size > 0) {
    for (const bridge of Array.from(activeBridgesBySession.values())) {
      if (bridge?.stopWorker?.()) stoppedAny = true;
    }
  }
  if ((sid || fid) && !stoppedAny) {
    const rawBase = String(apiUrl || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
    const base = rawBase || (typeof window !== 'undefined' ? window.location.origin : '');
    const token = (typeof getToken === 'function' ? getToken() : '') || resolveSessionAuthToken();
    fetch(`${base}/api/scrape/jobs/stop-all`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ...(sid ? { sessionId: sid } : {}), ...(fid ? { folderId: fid } : {}) })
    }).catch(() => {});
    if (sid && typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(String(window.location?.hostname || '').toLowerCase())) {
      fetch('http://127.0.0.1:5055/api/local-engine/stop', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid })
      }).catch(() => {});
    }
  }
  return stoppedAny;
}

export function isUserRamWorkerSupported() {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

export function resolveSessionAuthToken() {
  try {
    const raw = window.localStorage.getItem('scraper.session.v1')
      || window.sessionStorage.getItem('scraper.session.v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token) return String(parsed.token);
    }
  } catch (_) {}
  return '';
}

export function createWorkerStreamBridge({
  apiUrl = '',
  getToken,
  mountedRef,
  activeSessionIdRef,
  terminalSessionIdRef,
  callbacksRef,
  setScanning,
  setStopping,
  setCurrentRun,
  setActivePoint,
  setSweepProgress,
  finalizeIfTerminal,
  onSessionBound
} = {}) {
  let activeOrchestrator = null;
  let startedAtMs = 0;
  let leadFlushTimer = null;
  let lastFolderRefreshMs = 0;
  let currentFolderId = '';
  let lastCompletedZones = 0;
  let lastTotalZones = 1;
  let stopIssued = false;
  let stopFallbackTimer = null;
  let queuedLeads = [];

  const maybeRefreshFolders = (force = false) => {
    const now = Date.now();
    if (!force && now - lastFolderRefreshMs < 25000) return;
    lastFolderRefreshMs = now;
    try { window.dispatchEvent(new Event('scraper:folders-refresh')); } catch (_) {}
  };

  const emitFolderCounts = (sid, folderId, folderTotalLeads, completedZones) => {
    try {
      window.dispatchEvent(new CustomEvent('scraper:folder-counts', {
        detail: {
          sessionId: sid,
          folderId: folderId || currentFolderId || '',
          ...(Number.isFinite(folderTotalLeads) ? { folderTotalLeads } : {}),
          ...(Number.isFinite(completedZones) ? { completedZones } : {})
        }
      }));
    } catch (_) {}
  };

  const flushLeadQueue = (sid) => {
    if (leadFlushTimer) {
      clearTimeout(leadFlushTimer);
      leadFlushTimer = null;
    }
    if (!queuedLeads.length || !mountedRef?.current) return;
    const batch = queuedLeads.splice(0, queuedLeads.length);
    for (const lead of batch) {
      callbacksRef?.current?.onVendorReceived?.(lead, sid);
    }
  };

  const buildOrchestrator = () => {
    const base = String(apiUrl || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
    const token = (typeof getToken === 'function' ? getToken() : '') || resolveSessionAuthToken();
    const uiDelay = 100;

    return createUserRamOrchestrator({
      apiBase: base,
      authToken: token,
      onEvent: (msg) => {
        if (!mountedRef?.current || !msg) return;
        const sid = String(msg.sessionId || activeSessionIdRef?.current || '');
        if (stopIssued && msg.type !== 'COMPLETE' && msg.type !== 'ERROR' && msg.type !== 'INGEST_ACK') return;
        if (msg.type === 'STARTED') {
          startedAtMs = Date.now();
          lastCompletedZones = Number(msg.completedZones || 0);
          lastTotalZones = Number(msg.totalZones || 1);
          setSweepProgress?.((prev) => ({
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || prev.folderId || '',
            status: 'running',
            overallCompletedMandals: Number(msg.completedZones || 0),
            totalMandalsAcrossAll: Number(msg.totalZones || prev.totalMandalsAcrossAll || 1),
            ...(Number.isFinite(msg.etaSec) ? { etaSec: msg.etaSec, cityEtaSec: msg.etaSec } : {}),
            ...(Number.isFinite(msg.zoneAvgSec) ? { zoneAvgSec: msg.zoneAvgSec } : {}),
            ...(msg.etaConfidence ? { etaConfidence: msg.etaConfidence } : {}),
            hardwareProfile: msg.hardwareProfile || prev.hardwareProfile
          }));
        } else if (msg.type === 'WORKER_ACTIVE') {
          const w0 = msg.activeWorkers?.[0];
          const pt = {
            sessionId: sid,
            name: w0?.name || '',
            zoneIndex: w0?.zoneIndex || 0,
            totalZones: Number(msg.totalZones || 1),
            completedZones: Number(msg.completedZones || 0),
            stage: w0?.stage || 'User RAM',
            activeWorkers: msg.activeWorkers || [],
            recentZones: msg.recentZones || []
          };
          setActivePoint?.(pt);
          callbacksRef?.current?.onActivePoint?.(pt);
          if (Number.isFinite(msg.etaSec)) {
            setSweepProgress?.((prev) => ({
              ...prev,
              etaSec: msg.etaSec,
              cityEtaSec: msg.etaSec,
              ...(Number.isFinite(msg.zoneAvgSec) ? { zoneAvgSec: msg.zoneAvgSec } : {}),
              ...(msg.etaConfidence ? { etaConfidence: msg.etaConfidence } : {})
            }));
          }
        } else if (msg.type === 'ZONE_PARTIAL' || msg.type === 'ZONE_DONE') {
          if (Array.isArray(msg.leads) && msg.leads.length > 0 && !msg.alreadyEmittedLeads) {
            queuedLeads.push(...msg.leads);
            const flushDelay = Math.max(40, Math.min(250, msg.uiFlushMs || uiDelay));
            if (!leadFlushTimer) {
              leadFlushTimer = setTimeout(() => flushLeadQueue(sid), flushDelay);
            }
          }
          const elapsedMin = Math.max(0.15, (Date.now() - (startedAtMs || Date.now())) / 60000);
          const rate = Math.round(Number(msg.sessionHarvested || msg.totalSaved || 0) / elapsedMin);
          const w0 = msg.activeWorkers?.[0];
          const pt = {
            sessionId: sid,
            name: w0?.name || msg.zoneName || '',
            zoneIndex: msg.zoneIndex || 0,
            totalZones: Number(msg.totalZones || 1),
            completedZones: Number(msg.completedZones || 0),
            stage: w0?.stage || (msg.via === 'local_engine' ? 'Local RAM' : 'User RAM'),
            activeWorkers: msg.activeWorkers || [],
            recentZones: msg.recentZones || []
          };
          setActivePoint?.(pt);
          callbacksRef?.current?.onActivePoint?.(pt);
          setSweepProgress?.((prev) => {
            lastCompletedZones = Number(msg.completedZones ?? prev.overallCompletedMandals ?? lastCompletedZones);
            lastTotalZones = Number(msg.totalZones || prev.totalMandalsAcrossAll || lastTotalZones || 1);
            return {
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || prev.folderId || '',
            status: 'running',
            overallCompletedMandals: lastCompletedZones,
            totalMandalsAcrossAll: lastTotalZones,
            completedZoneIndices: Array.isArray(msg.completedZoneIndices) ? msg.completedZoneIndices : prev.completedZoneIndices,
            vendorsFound: Number(msg.totalSaved ?? prev.vendorsFound ?? 0),
            currentZone: w0?.name || msg.zoneName || prev.currentZone || '',
            recentZones: msg.recentZones || prev.recentZones || [],
            ...(Number.isFinite(msg.etaSec) ? { etaSec: msg.etaSec, cityEtaSec: msg.etaSec } : {}),
            ...(Number.isFinite(msg.etaLowSec) ? { etaLowSec: msg.etaLowSec, etaHighSec: msg.etaHighSec } : {}),
            ...(Number.isFinite(msg.zoneAvgSec) ? { zoneAvgSec: msg.zoneAvgSec } : {}),
            ...(msg.etaConfidence ? { etaConfidence: msg.etaConfidence } : {}),
            speed: `${rate}/min`
          };
          });
          if (msg.type === 'ZONE_DONE') {
            emitFolderCounts(sid, msg.folderId, Number(msg.totalSaved), Number(msg.completedZones));
            maybeRefreshFolders(false);
          }
        } else if (msg.type === 'ZONE_ERROR') {
          const w0 = msg.activeWorkers?.[0];
          setActivePoint?.((prev) => ({
            ...(prev || {}),
            activeWorkers: msg.activeWorkers || [],
            name: w0?.name || prev?.name || ''
          }));
        } else if (msg.type === 'INGEST_ACK') {
          if (Number.isFinite(msg.folderTotalLeads)) {
            setSweepProgress?.((prev) => ({
              ...prev,
              vendorsFound: Math.max(0, Number(msg.folderTotalLeads))
            }));
          }
          emitFolderCounts(sid, msg.folderId, msg.folderTotalLeads, Array.isArray(msg.zoneIndices) ? msg.zoneIndices.length : undefined);
        } else if (msg.type === 'COMPLETE') {
          if (stopFallbackTimer) {
            clearTimeout(stopFallbackTimer);
            stopFallbackTimer = null;
          }
          flushLeadQueue(sid);
          const status = stopIssued ? 'stopped' : (msg.status || 'complete');
          setSweepProgress?.((prev) => ({
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || currentFolderId || prev.folderId || '',
            status,
            overallCompletedMandals: Number(msg.completedZones ?? prev.overallCompletedMandals ?? 0),
            totalMandalsAcrossAll: Number(msg.totalZones ?? prev.totalMandalsAcrossAll ?? 1),
            completedZoneIndices: Array.isArray(msg.completedZoneIndices) ? msg.completedZoneIndices : prev.completedZoneIndices,
            vendorsFound: Number(msg.totalSaved ?? prev.vendorsFound ?? 0)
          }));
          finalizeIfTerminal?.({
            sessionId: sid,
            folderId: msg.folderId || currentFolderId,
            status,
            vendorsFound: Number(msg.totalSaved || 0),
            overallCompletedMandals: Number(msg.completedZones || 0),
            totalMandalsAcrossAll: Number(msg.totalZones || 1),
            serverConfirmed: true
          });
          maybeRefreshFolders(true);
          if (sid) activeBridgesBySession.delete(sid);
          activeOrchestrator = null;
          setStopping?.(false);
        } else if (msg.type === 'ERROR') {
          if (stopFallbackTimer) {
            clearTimeout(stopFallbackTimer);
            stopFallbackTimer = null;
          }
          flushLeadQueue(sid);
          setScanning?.(false);
          setStopping?.(false);
          if (sid) activeBridgesBySession.delete(sid);
          activeOrchestrator = null;
        }
      }
    });
  };

  async function startSweepWithWorker(opts = {}) {
    const staleSid = String(activeSessionIdRef?.current || '');
    if (staleSid && !stopIssued) {
      try {
        stopSessionWorkerDirect(staleSid, apiUrl, getToken, currentFolderId);
      } catch (_) {}
    }
    activeOrchestrator?.destroy?.();
    if (stopFallbackTimer) { clearTimeout(stopFallbackTimer); stopFallbackTimer = null; }
    if (leadFlushTimer) { clearTimeout(leadFlushTimer); leadFlushTimer = null; }
    queuedLeads = [];
    stopIssued = false;
    startedAtMs = Date.now();
    activeOrchestrator = buildOrchestrator();

    const data = await activeOrchestrator.startPaidJob({
      query: opts.query,
      location: opts.location || opts.city,
      country: opts.country || 'IN',
      scope: opts.scope || (opts.isMaster ? 'district' : 'auto'),
      isMaster: Boolean(opts.isMaster),
      zoneMode: opts.zoneMode || 'all',
      subcategories: opts.subcategories,
      selectedZones: opts.selectedZones,
      maxZones: opts.maxZones || 0,
      targetLeads: opts.targetLeads || 0,
      locationMeta: opts.locationMeta || null,
      idempotencyKey: opts.idempotencyKey
    });

    const sid = data.sessionId || '';
    currentFolderId = data.folderId || '';
    if (data.cancelled) {
      stopIssued = true;
      activeOrchestrator = null;
      if (sid && activeSessionIdRef) activeSessionIdRef.current = sid;
      if (data.folderId) {
        setSweepProgress?.((prev) => ({
          ...prev,
          sessionId: sid || prev.sessionId || '',
          folderId: data.folderId,
          status: 'stopped',
          zones: Array.isArray(data.zones) ? data.zones : prev.zones,
          totalMandalsAcrossAll: Number(data.totalZones || prev.totalMandalsAcrossAll || 1)
        }));
      }
      finalizeIfTerminal?.({
        sessionId: sid,
        folderId: data.folderId || '',
        status: 'stopped',
        overallCompletedMandals: 0,
        totalMandalsAcrossAll: Number(data.totalZones || 1),
        serverConfirmed: true
      });
      return { ...data, runId: sid };
    }
    lastCompletedZones = 0;
    lastTotalZones = Number(data.totalZones || 1);
    if (sid) activeBridgesBySession.set(sid, bridgeApi);
    if (activeSessionIdRef) activeSessionIdRef.current = sid;
    if (terminalSessionIdRef) terminalSessionIdRef.current = '';
    if (sid) onSessionBound?.(sid);
    setCurrentRun?.({ ...data, runId: sid });
    setSweepProgress?.((prev) => ({
      ...prev,
      sessionId: sid,
      folderId: data.folderId || prev.folderId || '',
      status: 'running',
      overallCompletedMandals: 0,
      totalMandalsAcrossAll: Number(data.totalZones || 1),
      completedZoneIndices: [],
      zones: Array.isArray(data.zones) ? data.zones : [],
      currentZone: data.zones?.[0]?.name || '',
      vendorsFound: 0,
      maxLeads: Number(opts.targetLeads || 0),
      hardwareProfile: data.hardwareProfile
    }));
    return { ...data, runId: sid };
  }

  async function resumeFolderWithWorker(folderId, opts = {}) {
    activeOrchestrator?.destroy?.();
    if (stopFallbackTimer) { clearTimeout(stopFallbackTimer); stopFallbackTimer = null; }
    if (leadFlushTimer) { clearTimeout(leadFlushTimer); leadFlushTimer = null; }
    queuedLeads = [];
    stopIssued = false;
    startedAtMs = Date.now();
    currentFolderId = String(folderId || '');
    activeOrchestrator = buildOrchestrator();

    const data = await activeOrchestrator.resumePaidFolder(folderId, {
      targetLeads: Number(opts.targetLeads || 0)
    });

    const sid = data.sessionId || '';
    currentFolderId = data.folderId || folderId || '';
    if (data.cancelled) {
      stopIssued = true;
      activeOrchestrator = null;
      if (sid && activeSessionIdRef) activeSessionIdRef.current = sid;
      finalizeIfTerminal?.({
        sessionId: sid,
        folderId: currentFolderId,
        status: 'stopped',
        overallCompletedMandals: Array.isArray(data.completedZoneIndices) ? data.completedZoneIndices.length : 0,
        totalMandalsAcrossAll: Number(data.totalZones || 1),
        serverConfirmed: true
      });
      return { ...data, runId: sid };
    }
    lastCompletedZones = Array.isArray(data.completedZoneIndices) ? data.completedZoneIndices.length : 0;
    lastTotalZones = Number(data.totalZones || 1);
    if (sid) activeBridgesBySession.set(sid, bridgeApi);
    if (activeSessionIdRef) activeSessionIdRef.current = sid;
    if (terminalSessionIdRef) terminalSessionIdRef.current = '';
    if (sid) onSessionBound?.(sid);
    setCurrentRun?.({ ...data, runId: sid });
    setScanning?.(true);
    setStopping?.(false);
    setSweepProgress?.((prev) => ({
      ...prev,
      sessionId: sid,
      folderId: data.folderId || folderId,
      status: 'running',
      interrupted: false,
      overallCompletedMandals: Array.isArray(data.completedZoneIndices) ? data.completedZoneIndices.length : 0,
      totalMandalsAcrossAll: Number(data.totalZones || 1),
      completedZoneIndices: Array.isArray(data.completedZoneIndices) ? data.completedZoneIndices : [],
      zones: Array.isArray(data.zonesSnapshot) ? data.zonesSnapshot : [],
      vendorsFound: Number(data.existingLeadsCount || 0),
      hardwareProfile: data.hardwareProfile
    }));
    return { ...data, runId: sid };
  }

  function stopWorker() {
    if (!activeOrchestrator) return false;
    stopIssued = true;
    const orch = activeOrchestrator;
    const hasForceStop = typeof orch.forceStop === 'function';
    const sid = String(activeSessionIdRef?.current || '');
    const fid = String(currentFolderId || '');
    flushLeadQueue(sid);
    if (!hasForceStop) activeOrchestrator = null;
    if (stopFallbackTimer) {
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = null;
    }

    const rawBase = String(apiUrl || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
    const base = rawBase || (typeof window !== 'undefined' ? window.location.origin : '');
    const token = (typeof getToken === 'function' ? getToken() : '') || resolveSessionAuthToken();
    setStopping?.(hasForceStop);
    setActivePoint?.((prev) => (prev ? { ...prev, activeWorkers: [], stage: hasForceStop ? 'Saving leads & pausing...' : 'Paused' } : null));
    if (hasForceStop) orch.forceStop();
    else orch.stop?.();

    const emitStoppedFallback = () => {
      stopFallbackTimer = null;
      if (activeOrchestrator === orch) activeOrchestrator = null;
      if (sid) activeBridgesBySession.delete(sid);
      setStopping?.(false);
      setActivePoint?.((prev) => (prev ? { ...prev, activeWorkers: [], stage: 'Paused' } : null));
      setSweepProgress?.((prev) => ({ ...prev, status: 'stopped' }));
      finalizeIfTerminal?.({
        sessionId: sid,
        folderId: fid,
        status: 'stopped',
        overallCompletedMandals: lastCompletedZones,
        totalMandalsAcrossAll: lastTotalZones,
        serverConfirmed: true
      });
    };

    if (hasForceStop) {
      stopFallbackTimer = setTimeout(emitStoppedFallback, 2200);
    } else {
      emitStoppedFallback();
    }

    if (sid || fid) {
      fetch(`${base}/api/scrape/jobs/stop-all`, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ ...(sid ? { sessionId: sid } : {}), ...(fid ? { folderId: fid } : {}) })
      }).catch(() => {});
      if (sid && typeof window !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(String(window.location?.hostname || '').toLowerCase())) {
        fetch('http://127.0.0.1:5055/api/local-engine/stop', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid })
        }).catch(() => {});
      }
    }
    return true;
  }

  function destroy() {
    const sid = String(activeSessionIdRef?.current || '');
    if (stopFallbackTimer) { clearTimeout(stopFallbackTimer); stopFallbackTimer = null; }
    flushLeadQueue(sid);
    if (sid && activeBridgesBySession.get(sid) === bridgeApi) activeBridgesBySession.delete(sid);
    activeOrchestrator?.destroy?.();
    activeOrchestrator = null;
  }

  const bridgeApi = { hasActiveWorker: () => Boolean(activeOrchestrator), startSweepWithWorker, resumeFolderWithWorker, stopWorker, destroy };
  return bridgeApi;
}

