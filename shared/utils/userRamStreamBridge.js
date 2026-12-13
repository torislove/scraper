/**
 * shared/utils/userRamStreamBridge.js
 * Shared bridge connecting Client & Master sweep hooks + folder resume
 * to the extension-free User-RAM Web Worker Orchestrator with 60fps UI coalescing.
 */

import { createUserRamOrchestrator } from './userRamOrchestrator';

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
  finalizeIfTerminal
} = {}) {
  let activeOrchestrator = null;
  let startedAtMs = 0;
  let leadFlushTimer = null;
  let queuedLeads = [];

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
        if (msg.type === 'STARTED') {
          startedAtMs = Date.now();
          setSweepProgress?.((prev) => ({
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || prev.folderId || '',
            status: 'running',
            overallCompletedMandals: Number(msg.completedZones || 0),
            totalMandalsAcrossAll: Number(msg.totalZones || prev.totalMandalsAcrossAll || 1),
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
        } else if (msg.type === 'ZONE_DONE') {
          if (Array.isArray(msg.leads) && msg.leads.length > 0) {
            queuedLeads.push(...msg.leads);
            const flushDelay = Math.max(60, Math.min(250, msg.uiFlushMs || uiDelay));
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
          setSweepProgress?.((prev) => ({
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || prev.folderId || '',
            status: 'running',
            overallCompletedMandals: Number(msg.completedZones || 0),
            totalMandalsAcrossAll: Number(msg.totalZones || prev.totalZones || 1),
            completedZoneIndices: Array.isArray(msg.completedZoneIndices) ? msg.completedZoneIndices : prev.completedZoneIndices,
            vendorsFound: Number(msg.totalSaved ?? prev.vendorsFound ?? 0),
            currentZone: w0?.name || msg.zoneName || prev.currentZone || '',
            recentZones: msg.recentZones || prev.recentZones || [],
            speed: `${rate}/min`
          }));
          try { window.dispatchEvent(new Event('scraper:folders-refresh')); } catch (_) {}
        } else if (msg.type === 'ZONE_ERROR') {
          const w0 = msg.activeWorkers?.[0];
          setActivePoint?.((prev) => ({
            ...(prev || {}),
            activeWorkers: msg.activeWorkers || [],
            name: w0?.name || prev?.name || ''
          }));
        } else if (msg.type === 'COMPLETE') {
          flushLeadQueue(sid);
          const status = msg.status || 'complete';
          setSweepProgress?.((prev) => ({
            ...prev,
            sessionId: sid,
            folderId: msg.folderId || prev.folderId || '',
            status,
            overallCompletedMandals: Number(msg.completedZones ?? prev.overallCompletedMandals ?? 0),
            totalMandalsAcrossAll: Number(msg.totalZones ?? prev.totalMandalsAcrossAll ?? 1),
            completedZoneIndices: Array.isArray(msg.completedZoneIndices) ? msg.completedZoneIndices : prev.completedZoneIndices,
            vendorsFound: Number(msg.totalSaved ?? prev.vendorsFound ?? 0)
          }));
          finalizeIfTerminal?.({
            sessionId: sid,
            folderId: msg.folderId,
            status,
            vendorsFound: Number(msg.totalSaved || 0),
            overallCompletedMandals: Number(msg.completedZones || 0),
            totalMandalsAcrossAll: Number(msg.totalZones || 1),
            serverConfirmed: true
          });
          activeOrchestrator = null;
          setStopping?.(false);
        } else if (msg.type === 'ERROR') {
          flushLeadQueue(sid);
          setScanning?.(false);
          setStopping?.(false);
          activeOrchestrator = null;
        }
      }
    });
  };

  async function startSweepWithWorker(opts = {}) {
    activeOrchestrator?.destroy?.();
    queuedLeads = [];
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
      idempotencyKey: opts.idempotencyKey
    });

    const sid = data.sessionId || '';
    if (activeSessionIdRef) activeSessionIdRef.current = sid;
    if (terminalSessionIdRef) terminalSessionIdRef.current = '';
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
    queuedLeads = [];
    startedAtMs = Date.now();
    activeOrchestrator = buildOrchestrator();

    const data = await activeOrchestrator.resumePaidFolder(folderId, {
      targetLeads: Number(opts.targetLeads || 0)
    });

    const sid = data.sessionId || '';
    if (activeSessionIdRef) activeSessionIdRef.current = sid;
    if (terminalSessionIdRef) terminalSessionIdRef.current = '';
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
    activeOrchestrator.stop();
    return true;
  }

  function destroy() {
    if (leadFlushTimer) clearTimeout(leadFlushTimer);
    queuedLeads = [];
    activeOrchestrator?.destroy?.();
    activeOrchestrator = null;
  }

  return {
    hasActiveWorker: () => Boolean(activeOrchestrator),
    startSweepWithWorker,
    resumeFolderWithWorker,
    stopWorker,
    destroy
  };
}

