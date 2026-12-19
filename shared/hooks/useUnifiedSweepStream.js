/**
 * shared/hooks/useUnifiedSweepStream.js
 * Single shared SSE + User-RAM Web Worker + Local Engine stream hook used by
 * BOTH Client and Master cockpits so Master inherits 100% of Client speed,
 * resilience, WAL checkpointing, and live delta reconciliation.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { createWorkerStreamBridge, isUserRamWorkerSupported, stopSessionWorkerDirect } from '../utils/userRamStreamBridge';
import { reconcileFolderOrSessionLeads } from '../folders/resumeHelper';
import { createPollBackoff } from '../utils/pollBackoff';
import { syncSweepPermissionsOnStart, notifySweepTerminal } from '../utils/pwaPermissions';
import { bindUnifiedStreamSource, TERMINAL_SWEEP_STATES as TERMINAL_STATES } from './sweepStreamEvents';

export function useUnifiedSweepStream({
  isMaster = false,
  apiUrl = '',
  getToken,
  createLiveStream,
  streamUrl,
  fallbackStreamUrl,
  getHealth,
  getScrapeJobs,
  getJobStatus,
  getVendors,
  startFallbackSweep,
  stopFallbackSweep,
  setActiveStreamSessionId,
  getActiveStreamSessionId,
  bindSseSession,
  onVendorReceived,
  onActivePoint,
  onSweepFinished
} = {}) {
  const [sseStatus, setSseStatus] = useState('connecting');
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [health, setHealth] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [currentRun, setCurrentRun] = useState(null);
  const [activePoint, setActivePoint] = useState(null);
  const [sweepProgress, setSweepProgress] = useState({ current: 0, total: 0, speed: '0/min' });

  const streamRef = useRef(null);
  const activeSessionIdRef = useRef(getActiveStreamSessionId?.() || '');
  const selectedFolderRef = useRef(false);
  const startRequestRef = useRef(null);
  const startPendingRef = useRef(false);
  const stoppingRef = useRef(false);
  const terminalSessionIdRef = useRef('');
  const mountedRef = useRef(true);
  const lastDoneKeyRef = useRef('');
  const wasConnectedRef = useRef(false);
  const workerBridgeRef = useRef(null);
  const activeFolderIdRef = useRef('');

  const callbacksRef = useRef({ onVendorReceived, onActivePoint, onSweepFinished });
  callbacksRef.current = { onVendorReceived, onActivePoint, onSweepFinished };

  const reconcileSessionLeads = useCallback(async (sid, folderId = '') => {
    await reconcileFolderOrSessionLeads({
      sid,
      folderId: folderId || activeFolderIdRef.current,
      apiUrl,
      getToken,
      getVendors,
      isActive: () => mountedRef.current && String(sid) === activeSessionIdRef.current,
      onVendorReceived: (lead, s) => callbacksRef.current.onVendorReceived?.(lead, s)
    });
  }, [apiUrl, getToken, getVendors]);

  const finalizeIfTerminal = useCallback((payload) => {
    const st = String(payload?.status || '').toLowerCase();
    if (!TERMINAL_STATES.has(st)) return;
    setScanning(false);
    setStopping(false);
    stoppingRef.current = false;
    terminalSessionIdRef.current = String(payload?.sessionId || activeSessionIdRef.current || '');
    setActivePoint((prev) => (prev ? { ...prev, activeWorkers: [] } : null));
    const doneKey = `${payload?.sessionId || 'active'}:${st}`;
    if (lastDoneKeyRef.current === doneKey) return;
    lastDoneKeyRef.current = doneKey;
    const sid = payload?.sessionId || activeSessionIdRef.current;
    const fid = payload?.folderId || activeFolderIdRef.current;
    if (payload?.folderId) activeFolderIdRef.current = String(payload.folderId);
    notifySweepTerminal(payload, st, Boolean(isMaster));
    if (sid || fid) void reconcileSessionLeads(sid, fid);
    callbacksRef.current.onSweepFinished?.(payload);
  }, [isMaster, reconcileSessionLeads]);

  const healthBackoffRef = useRef(null);
  if (!healthBackoffRef.current) healthBackoffRef.current = createPollBackoff({ baseMs: 3000, maxMs: 15000 });

  const checkServerHealth = useCallback(async ({ fromTimer = false } = {}) => {
    if (healthBackoffRef.current.shouldSkip(fromTimer)) return;
    try {
      const data = await getHealth?.();
      healthBackoffRef.current.reset();
      if (mountedRef.current && data) {
        setHealth((prev) => (prev?.status === data?.status ? prev : data));
      }
      if (mountedRef.current && !startPendingRef.current && !workerBridgeRef.current?.hasActiveWorker?.()) {
        try {
          const jobsRes = await getScrapeJobs?.();
          if (!mountedRef.current || startPendingRef.current) return;
          const running = (jobsRes?.jobs || []).filter(
            (j) => ['running', 'enriching'].includes(String(j.status || '').toLowerCase()) && Boolean(j.isMaster) === Boolean(isMaster)
          );
          const live = running.find((job) => String(job.sessionId) === activeSessionIdRef.current)
            || (!activeSessionIdRef.current && !selectedFolderRef.current ? running[0] : null);
          if (live && mountedRef.current) {
            const attached = activeSessionIdRef.current !== String(live.sessionId);
            activeSessionIdRef.current = String(live.sessionId);
            terminalSessionIdRef.current = '';
            setActiveStreamSessionId?.(live.sessionId);
            setCurrentRun((prev) => (String(prev?.sessionId || prev?.runId || '') === String(live.sessionId) ? prev : live));
            setScanning(true);
            setSweepProgress((prev) => ({ ...prev, ...live }));
            if (attached) {
              if (typeof bindSseSession === 'function') {
                void bindSseSession(live.sessionId, Boolean(isMaster)).then((ok) => {
                  if (!ok) streamRef.current?.reconnect();
                });
              } else {
                streamRef.current?.reconnect();
              }
            }
          } else if (activeSessionIdRef.current && !selectedFolderRef.current && mountedRef.current) {
            const selectedId = activeSessionIdRef.current;
            const saved = await getJobStatus?.(selectedId);
            const savedStatus = String(saved?.status || '').toLowerCase();
            const isOrphanedUram = selectedId.startsWith('uram_') && (savedStatus === 'running' || savedStatus === 'enriching');
            if (
              saved?.ok &&
              selectedId === activeSessionIdRef.current &&
              selectedId !== terminalSessionIdRef.current &&
              !startPendingRef.current &&
              (isOrphanedUram || TERMINAL_STATES.has(savedStatus))
            ) {
              const normalized = isOrphanedUram ? { ...saved, status: 'stopped', interrupted: true } : saved;
              setSweepProgress((prev) => ({ ...prev, ...normalized }));
              finalizeIfTerminal(normalized);
            }
          }
        } catch (_) {}
      }
    } catch {
      healthBackoffRef.current.recordFailure();
      if (mountedRef.current) setHealth(null);
    }
  }, [isMaster, getHealth, getScrapeJobs, getJobStatus, setActiveStreamSessionId, bindSseSession, finalizeIfTerminal]);

  useEffect(() => syncSweepPermissionsOnStart(scanning), [scanning]);

  useEffect(() => {
    mountedRef.current = true;
    void checkServerHealth();

    const bindSource = (es) => bindUnifiedStreamSource(es, {
      mountedRef, startPendingRef, activeSessionIdRef, terminalSessionIdRef,
      lastDoneKeyRef, callbacksRef, setActivePoint, setTelemetry,
      setSweepProgress, setScanning, setActiveStreamSessionId,
      checkServerHealth, finalizeIfTerminal
    });

    const stream = createLiveStream({
      url: streamUrl,
      fallbackUrl: fallbackStreamUrl,
      onSource: bindSource,
      onStatus: (st) => {
        if (!mountedRef.current) return;
        setSseStatus(st);
        if (st === 'open') {
          void checkServerHealth();
          if (wasConnectedRef.current && activeSessionIdRef.current) {
            void reconcileSessionLeads(activeSessionIdRef.current);
          }
          wasConnectedRef.current = true;
        }
      },
      onAttempt: (count) => { if (mountedRef.current) setReconnectAttempts(count); }
    });

    streamRef.current = stream;
    stream.start();
    const healthTimer = setInterval(() => { void checkServerHealth({ fromTimer: true }); }, 20000);
    return () => {
      mountedRef.current = false;
      clearInterval(healthTimer);
      stream.stop();
    };
  }, [createLiveStream, streamUrl, fallbackStreamUrl, checkServerHealth, finalizeIfTerminal, reconcileSessionLeads, setActiveStreamSessionId]);

  useEffect(() => () => {
    const bridge = workerBridgeRef.current;
    setTimeout(() => {
      if (!mountedRef.current) {
        bridge?.destroy?.();
        if (workerBridgeRef.current === bridge) workerBridgeRef.current = null;
      }
    }, 0);
  }, []);

  useEffect(() => {
    if (!scanning) return undefined;
    let cancelled = false;
    const syncJob = async () => {
      const sid = activeSessionIdRef.current;
      if (!sid || startPendingRef.current || workerBridgeRef.current?.hasActiveWorker?.()) return;
      try {
        const job = await getJobStatus?.(sid);
        if (cancelled || !mountedRef.current || !job?.ok || sid !== activeSessionIdRef.current || startPendingRef.current) return;
        setSweepProgress((prev) => ({ ...prev, ...job }));
        if (job.currentZone || (Array.isArray(job.activeWorkers) && job.activeWorkers.length > 0)) {
          const w0 = job.activeWorkers?.[0];
          setActivePoint((prev) => ({
            ...(prev || {}),
            name: w0?.name || job.currentZone || prev?.name || '',
            zoneIndex: w0?.zoneIndex || prev?.zoneIndex || 0,
            totalZones: job.totalMandalsAcrossAll || prev?.totalZones || 0,
            completedZones: job.overallCompletedMandals ?? prev?.completedZones ?? 0,
            stage: w0?.stage || prev?.stage || '',
            activeWorkers: job.activeWorkers || [],
            recentZones: job.recentZones || prev?.recentZones || [],
            cityEtaSec: job.cityEtaSec
          }));
        }
        if (TERMINAL_STATES.has(String(job.status || '').toLowerCase())) {
          finalizeIfTerminal(job);
        }
        try {
          window.dispatchEvent(new CustomEvent('scraper:folder-counts', {
            detail: { sessionId: sid, folderId: job.folderId || '', folderTotalLeads: job.vendorsFound, completedZones: job.overallCompletedMandals }
          }));
        } catch (_) {}
      } catch (_) {}
    };
    const timer = setInterval(syncJob, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [scanning, getJobStatus, finalizeIfTerminal]);

  const ensureWorkerBridge = useCallback(() => {
    if (!workerBridgeRef.current) {
      workerBridgeRef.current = createWorkerStreamBridge({
        apiUrl,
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
        onSessionBound: (sid) => {
          if (!sid) return;
          setActiveStreamSessionId?.(sid);
          if (typeof bindSseSession === 'function') {
            void bindSseSession(sid, Boolean(isMaster)).then((ok) => {
              if (!ok) { try { streamRef.current?.reconnect(); } catch (_) {} }
            });
          } else {
            try { streamRef.current?.reconnect(); } catch (_) {}
          }
        }
      });
    }
    return workerBridgeRef.current;
  }, [apiUrl, getToken, isMaster, setActiveStreamSessionId, bindSseSession, finalizeIfTerminal]);

  const resumeFolderWithWorker = useCallback(async (folderId, opts = {}) => {
    lastDoneKeyRef.current = '';
    terminalSessionIdRef.current = '';
    selectedFolderRef.current = false;
    setScanning(true);
    setStopping(false);
    setActivePoint(null);
    return ensureWorkerBridge().resumeFolderWithWorker(folderId, opts);
  }, [ensureWorkerBridge]);

  const startSweep = useCallback(async (params = {}) => {
    const {
      query, city, location, country = 'IN', strategy = 'smart', zoneMode = 'all',
      selectedZones, subcategories, targetLeads = 0, fastSweep = true,
      sessionName = '', startZoneIndex = 0, maxStateDistricts = 12,
      locationMeta, sessionId, resumeSessionId, resumeFolderId
    } = params;
    const loc = location || city || '';
    try {
      lastDoneKeyRef.current = '';
      terminalSessionIdRef.current = '';
      selectedFolderRef.current = false;
      startPendingRef.current = true;
      setScanning(true);
      setStopping(false);
      setActivePoint(null);
      setSweepProgress({
        current: Number(startZoneIndex || 0),
        total: 0,
        overallCompletedMandals: Number(startZoneIndex || 0),
        totalMandalsAcrossAll: 0,
        maxLeads: Number(targetLeads) || 0,
        vendorsFound: 0,
        recentZones: [],
        speed: '0/min'
      });
      const generatedRequestId = sessionId || [Date.now(), Math.random().toString(36).slice(2, 10)].join('-');
      const resumeSourceId = resumeFolderId || resumeSessionId;
      const prefix = isMaster ? 'master' : 'client';
      const idempotencyKey = resumeSourceId
        ? `${prefix}-resume:${resumeSourceId}:${Number(startZoneIndex || 0)}`
        : `${prefix}:${generatedRequestId}`;

      if (isUserRamWorkerSupported()) {
        const bridge = ensureWorkerBridge();
        const scope = locationMeta?.scope || (isMaster ? 'auto' : 'city');
        const res = resumeFolderId
          ? await bridge.resumeFolderWithWorker(resumeFolderId, { targetLeads })
          : await bridge.startSweepWithWorker({
              query, location: loc, city: loc, country, scope, isMaster: Boolean(isMaster),
              zoneMode: isMaster ? 'all' : zoneMode, selectedZones, subcategories,
              targetLeads, locationMeta, idempotencyKey
            });
        return res;
      }

      const requestedSessionId = sessionId || resumeSessionId;
      activeSessionIdRef.current = requestedSessionId ? String(requestedSessionId) : '';
      setActiveStreamSessionId?.(requestedSessionId || '');
      const startRequest = startFallbackSweep({
        query, city: loc, location: loc, country, strategy, zoneMode,
        selectedZones: Array.isArray(selectedZones) && selectedZones.length > 0 ? selectedZones : undefined,
        subcategories: Array.isArray(subcategories) && subcategories.length > 0 ? subcategories : undefined,
        targetLeads: Number(targetLeads) > 0 ? Number(targetLeads) : 0, fastSweep,
        startZoneIndex: Number(startZoneIndex || 0), maxStateDistricts,
        name: sessionName || `${query} in ${loc}`,
        locationMeta, sessionId, resumeSessionId, resumeFolderId, idempotencyKey
      });
      startRequestRef.current = startRequest;
      const res = await startRequest;
      if (res?.runId || res?.sessionId) {
        setCurrentRun(res);
        const sid = res.sessionId || res.runId;
        const doneCount = Number(res.completedZones ?? startZoneIndex ?? 0);
        activeSessionIdRef.current = String(sid);
        if (res?.folderId) activeFolderIdRef.current = String(res.folderId);
        setActiveStreamSessionId?.(sid);
        setSweepProgress((prev) => ({
          ...prev,
          sessionId: sid,
          folderId: res.folderId || resumeFolderId || prev.folderId || '',
          status: 'running',
          overallCompletedMandals: doneCount,
          totalMandalsAcrossAll: Number(res.totalZones || prev.totalMandalsAcrossAll || 0),
          vendorsFound: Number(res.existingLeadsCount ?? prev.vendorsFound ?? 0),
          currentZone: res.zones?.[Math.min((res.zones?.length || 1) - 1, doneCount)]?.name || prev.currentZone || '',
          zones: Array.isArray(res.zones) ? res.zones : prev.zones,
          maxLeads: Number(targetLeads) || 0
        }));
        try { streamRef.current?.reconnect(); } catch (_) {}
        try { window.dispatchEvent(new Event('scraper:folders-refresh')); } catch (_) {}
      }
      return res;
    } catch (err) {
      setScanning(false);
      if (!resumeSessionId && !resumeFolderId) {
        activeSessionIdRef.current = '';
        setActiveStreamSessionId?.('');
      }
      throw err;
    } finally {
      startPendingRef.current = false;
      startRequestRef.current = null;
    }
  }, [isMaster, ensureWorkerBridge, startFallbackSweep, setActiveStreamSessionId]);

  const stopSweep = useCallback(async (folderIdHint = '') => {
    if (stoppingRef.current) return undefined;
    stoppingRef.current = true;
    setStopping(true);
    try {
      if (workerBridgeRef.current?.stopWorker?.()) {
        startPendingRef.current = false;
        return { ok: true, status: 'stopped' };
      }
      const fallbackSid = activeSessionIdRef.current || currentRun?.sessionId || currentRun?.runId || currentRun?.id;
      const fid = String(folderIdHint || sweepProgress?.folderId || currentRun?.folderId || '').trim();
      if (stopSessionWorkerDirect(fallbackSid, apiUrl, getToken, fid)) {
        startPendingRef.current = false;
        return { ok: true, status: 'stopped' };
      }
      const pendingStart = startRequestRef.current;
      if (pendingStart) {
        const started = await pendingStart;
        const startedId = started?.sessionId || started?.runId;
        if (startedId) {
          activeSessionIdRef.current = String(startedId);
          setActiveStreamSessionId?.(startedId);
        }
      }
      const sessionId = activeSessionIdRef.current || currentRun?.sessionId || currentRun?.runId || currentRun?.id;
      if (sessionId) {
        activeSessionIdRef.current = String(sessionId);
        setActiveStreamSessionId?.(sessionId);
      }
      if (!sessionId && !fid) throw new Error('This search has not registered yet. Try pausing again shortly.');
      const result = await stopFallbackSweep(sessionId, fid);
      if (result?.ok === false) throw new Error(result.error || 'The server could not stop this sweep.');
      if (!sessionId || String(sessionId) === activeSessionIdRef.current) {
        const resultStatus = result?.status || 'stopped';
        setSweepProgress((prev) => ({ ...prev, status: resultStatus }));
        finalizeIfTerminal({ sessionId: sessionId || result?.sessionId, folderId: fid, status: resultStatus, serverConfirmed: true });
      }
      return result;
    } finally {
      startPendingRef.current = false;
      stoppingRef.current = false;
      setStopping(false);
    }
  }, [apiUrl, getToken, currentRun, sweepProgress?.folderId, stopFallbackSweep, setActiveStreamSessionId, finalizeIfTerminal]);

  const syncFolderProgress = useCallback((patch = {}) => {
    selectedFolderRef.current = true;
    const sessionId = String(patch.sessionId || '');
    const isRunning = Boolean(sessionId) && ['running', 'enriching'].includes(patch.status);
    setScanning(isRunning);
    setStopping(false);
    setActivePoint(null);
    setCurrentRun(isRunning ? patch : null);
    activeSessionIdRef.current = sessionId;
    activeFolderIdRef.current = String(patch.folderId || '');
    terminalSessionIdRef.current = isRunning ? '' : sessionId;
    lastDoneKeyRef.current = '';
    setActiveStreamSessionId?.(sessionId);
    setSweepProgress(patch);
    if (isRunning) streamRef.current?.reconnect();
  }, [setActiveStreamSessionId]);

  const syncResumeSession = useCallback((res = {}) => {
    const sid = res?.sessionId || res?.runId || '';
    if (!sid) return;
    lastDoneKeyRef.current = '';
    terminalSessionIdRef.current = '';
    selectedFolderRef.current = false;
    setCurrentRun(res);
    setStopping(false);
    setScanning(true);
    setActivePoint(null);
    activeSessionIdRef.current = String(sid);
    if (res?.folderId) activeFolderIdRef.current = String(res.folderId);
    setActiveStreamSessionId?.(sid);
    const doneCount = Number(res.completedZones ?? (Array.isArray(res.completedZoneIndices) ? res.completedZoneIndices.length : 0));
    setSweepProgress((prev) => ({
      ...prev,
      sessionId: sid,
      folderId: res.folderId || prev.folderId || '',
      status: res.status || 'running',
      interrupted: false,
      overallCompletedMandals: doneCount,
      totalMandalsAcrossAll: Number(res.totalZones || prev.totalMandalsAcrossAll || 1),
      completedZoneIndices: Array.isArray(res.completedZoneIndices) ? res.completedZoneIndices : prev.completedZoneIndices,
      vendorsFound: Number(res.existingLeadsCount ?? prev.vendorsFound ?? 0),
      zones: Array.isArray(res.zones) && res.zones.length ? res.zones : prev.zones,
      currentZone: res.zones?.[Math.min((res.zones?.length || 1) - 1, doneCount)]?.name || prev.currentZone || ''
    }));
    try { streamRef.current?.reconnect(); } catch (_) {}
    try { window.dispatchEvent(new Event('scraper:folders-refresh')); } catch (_) {}
  }, [setActiveStreamSessionId]);

  return {
    sseStatus, reconnectAttempts, health, telemetry, scanning, stopping, currentRun, activePoint,
    sweepProgress, startSweep, stopSweep, resumeFolderWithWorker, syncFolderProgress, syncResumeSession,
    refreshHealth: checkServerHealth
  };
}
