import { useState, useEffect, useRef, useCallback } from 'react';
import { createLiveStream } from '../liveStream';
import { API_URL } from '../../apiConfig';
import { getToken } from '../auth';
import { createWorkerStreamBridge, isUserRamWorkerSupported, stopSessionWorkerDirect } from '@shared/utils/userRamStreamBridge';
import { reconcileFolderOrSessionLeads } from '@shared/folders/resumeHelper';
import { createPollBackoff } from '@shared/utils/pollBackoff';
import { syncSweepPermissionsOnStart, notifySweepTerminal } from '@shared/utils/pwaPermissions';
import { streamUrl, fallbackStreamUrl, getHealth, getScrapeJobs, getScrapeJobStatus, getVendors, startAuto, stopAllScrapes, setActiveStreamSessionId, getActiveStreamSessionId } from '../api';

/**
 * useSweepStream.js
 *
 * Lean, production-grade custom hook managing live SSE telemetry,
 * real-time scrape job events, server health checks, and start/stop controls.
 * Uses stable callback refs to prevent SSE reconnection loops and React infinite updates.
 */
export function useSweepStream({ onVendorReceived, onActivePoint, onSweepFinished, isMaster = false } = {}) {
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
  const activeSessionIdRef = useRef(getActiveStreamSessionId());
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

  // Store latest callbacks in a stable ref synchronously each render
  const callbacksRef = useRef({ onVendorReceived, onActivePoint, onSweepFinished });
  callbacksRef.current = { onVendorReceived, onActivePoint, onSweepFinished };

  const reconcileSessionLeads = useCallback(async (sid, folderId = '') => {
    await reconcileFolderOrSessionLeads({
      sid,
      folderId: folderId || activeFolderIdRef.current,
      apiUrl: API_URL,
      getToken,
      getVendors,
      isActive: () => mountedRef.current && String(sid) === activeSessionIdRef.current,
      onVendorReceived: (lead, s) => callbacksRef.current.onVendorReceived?.(lead, s)
    });
  }, []);

  const finalizeIfTerminal = useCallback((payload) => {
    const st = String(payload?.status || '').toLowerCase();
    if (st !== 'stopped' && st !== 'complete' && st !== 'completed' && st !== 'target_reached' && st !== 'error') return;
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
  }, [reconcileSessionLeads]);

  // Poll server health gently with exponential backoff on 502/network failures
  const healthBackoffRef = useRef(null);
  if (!healthBackoffRef.current) healthBackoffRef.current = createPollBackoff({ baseMs: 15000, maxMs: 90000 });
  const checkServerHealth = useCallback(async ({ fromTimer = false } = {}) => {
    if (healthBackoffRef.current.shouldSkip(fromTimer)) return;
    try {
      const data = await getHealth();
      healthBackoffRef.current.reset();
      if (mountedRef.current && data) {
        setHealth(prev => (prev?.status === data?.status ? prev : data));
      }
      if (mountedRef.current && !startPendingRef.current && !workerBridgeRef.current?.hasActiveWorker?.()) {
        try {
          const jobsRes = await getScrapeJobs();
          if (!mountedRef.current || startPendingRef.current) return;
          const running = (jobsRes?.jobs || []).filter((j) => ['running', 'enriching'].includes(String(j.status || '').toLowerCase()) && Boolean(j.isMaster) === Boolean(isMaster));
          const live = running.find((job) => String(job.sessionId) === activeSessionIdRef.current)
            || (!activeSessionIdRef.current && !selectedFolderRef.current ? running[0] : null);
          if (live && mountedRef.current) {
            const attached = activeSessionIdRef.current !== String(live.sessionId);
            activeSessionIdRef.current = String(live.sessionId);
            terminalSessionIdRef.current = '';
            setActiveStreamSessionId(live.sessionId);
            setCurrentRun((prev) => String(prev?.sessionId || prev?.runId || '') === String(live.sessionId) ? prev : live);
            setScanning(true);
            setSweepProgress((prev) => ({ ...prev, ...live }));
            if (attached) streamRef.current?.reconnect();
          } else if (activeSessionIdRef.current && mountedRef.current) {
            const selectedId = activeSessionIdRef.current;
            const saved = await getScrapeJobStatus(selectedId);
            const savedStatus = String(saved?.status || '').toLowerCase();
            const isOrphanedUram = selectedId.startsWith('uram_') && (savedStatus === 'running' || savedStatus === 'enriching');
            if (saved?.ok && selectedId === activeSessionIdRef.current && selectedId !== terminalSessionIdRef.current && !startPendingRef.current && (isOrphanedUram || ['complete', 'completed', 'target_reached', 'stopped', 'error'].includes(savedStatus))) {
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
  }, [isMaster, finalizeIfTerminal]);

  useEffect(() => syncSweepPermissionsOnStart(scanning), [scanning]);

  // Mount SSE stream strictly once on hook initialization
  useEffect(() => {
    mountedRef.current = true;
    checkServerHealth();

    const bindSource = (es) => {
      es.addEventListener('vendor', (e) => {
        try {
          const v = JSON.parse(e.data);
          const actual = v.vendor || v.place || v;
          const sid = String(v.sessionId || actual?.sessionId || '');
          if (sid && sid === activeSessionIdRef.current) callbacksRef.current.onVendorReceived?.(actual, sid);
        } catch {}
      });

      es.addEventListener('activePoint', (e) => {
        try {
          const pt = JSON.parse(e.data);
          if (mountedRef.current && pt.sessionId && String(pt.sessionId) === activeSessionIdRef.current && terminalSessionIdRef.current !== activeSessionIdRef.current) {
            setActivePoint(pt);
            callbacksRef.current.onActivePoint?.(pt);
          }
        } catch {}
      });

      es.addEventListener('session_expired', (e) => {
        try {
          const info = JSON.parse(e.data || '{}');
          if (startPendingRef.current) return;
          if (!info.sessionId || activeSessionIdRef.current === String(info.sessionId)) {
            activeSessionIdRef.current = '';
            setActiveStreamSessionId('');
            checkServerHealth();
          }
        } catch (_) {}
      });

      es.addEventListener('telemetry', (e) => {
        try {
          const t = JSON.parse(e.data);
          if (mountedRef.current && t) setTelemetry(t);
        } catch {}
      });

      const acceptSessionEvent = (payload) => {
        const incomingId = String(payload?.sessionId || '').trim();
        if (!incomingId) return false;
        const activeId = activeSessionIdRef.current;
        if (activeId && activeId !== incomingId) return false;
        const incomingStatus = String(payload?.status || '').toLowerCase();
        const isTerminal = ['complete', 'completed', 'target_reached', 'stopped', 'error'].includes(incomingStatus);
        if (!startPendingRef.current && terminalSessionIdRef.current === incomingId && !isTerminal) return false;
        if (!activeId && !startPendingRef.current) return false;
        activeSessionIdRef.current = incomingId;
        setActiveStreamSessionId(incomingId);
        return true;
      };

      es.addEventListener('progress', (e) => {
        try {
          const prog = JSON.parse(e.data);
          if (!mountedRef.current || !acceptSessionEvent(prog)) return;
          setSweepProgress(prev => ({ ...prev, ...prog }));
          if (prog.status === 'running' || prog.status === 'enriching') setScanning(true);
          else finalizeIfTerminal(prog);
        } catch {}
      });

      es.addEventListener('status', (e) => {
        try {
          const st = JSON.parse(e.data);
          if (!mountedRef.current || !acceptSessionEvent(st)) return;
          if (st.status === 'running' || st.status === 'enriching') {
            lastDoneKeyRef.current = '';
            setScanning(true);
          } else {
            finalizeIfTerminal(st);
          }
        } catch {}
      });
    };

    const stream = createLiveStream({
      url: streamUrl,
      fallbackUrl: fallbackStreamUrl,
      onSource: bindSource,
      onStatus: (st) => {
        if (!mountedRef.current) return;
        setSseStatus(st);
        if (st === 'open') {
          checkServerHealth();
          if (wasConnectedRef.current && activeSessionIdRef.current) {
            void reconcileSessionLeads(activeSessionIdRef.current);
          }
          wasConnectedRef.current = true;
        }
      },
      onAttempt: (count) => {
        if (mountedRef.current) setReconnectAttempts(count);
      }
    });

    streamRef.current = stream;
    stream.start();

    // Gentle health ping watchdog every 20s
    const healthTimer = setInterval(() => { void checkServerHealth({ fromTimer: true }); }, 20000);

    return () => {
      mountedRef.current = false;
      clearInterval(healthTimer);
      stream.stop();
    };
  }, [checkServerHealth, finalizeIfTerminal, reconcileSessionLeads]);

  useEffect(() => () => {
    const bridge = workerBridgeRef.current;
    setTimeout(() => {
      if (!mountedRef.current) {
        bridge?.destroy?.();
        if (workerBridgeRef.current === bridge) workerBridgeRef.current = null;
      }
    }, 0);
  }, []);

  // Authoritative 2s status reconciliation poll while scanning so zone progress & auto-stop never stall on missed SSE
  useEffect(() => {
    if (!scanning) return undefined;
    let cancelled = false;
    const syncJob = async () => {
      const sid = activeSessionIdRef.current;
      if (!sid || startPendingRef.current || workerBridgeRef.current?.hasActiveWorker?.()) return;
      try {
        const job = await getScrapeJobStatus(sid);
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
        if (['complete', 'completed', 'target_reached', 'stopped', 'error'].includes(String(job.status || '').toLowerCase())) {
          finalizeIfTerminal(job);
        }
      } catch (_) { /* transient network error */ }
    };
    const timer = setInterval(syncJob, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [scanning, finalizeIfTerminal]);

  const ensureWorkerBridge = useCallback(() => {
    if (!workerBridgeRef.current) {
      workerBridgeRef.current = createWorkerStreamBridge({
        apiUrl: API_URL,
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
        onSessionBound: (sid) => { if (sid) { setActiveStreamSessionId(sid); try { streamRef.current?.reconnect(); } catch (_) {} } }
      });
    }
    return workerBridgeRef.current;
  }, [finalizeIfTerminal]);

  const resumeFolderWithWorker = useCallback(async (folderId, opts = {}) => {
    lastDoneKeyRef.current = '';
    terminalSessionIdRef.current = '';
    selectedFolderRef.current = false;
    setScanning(true);
    setStopping(false);
    setActivePoint(null);
    return ensureWorkerBridge().resumeFolderWithWorker(folderId, opts);
  }, [ensureWorkerBridge]);

  // Start new sweep (passes optional subcategories, zoneMode, targetLeads, and custom selectedZones)
  const startSweep = useCallback(async ({ query, city, country = 'IN', strategy = 'smart', zoneMode = 'all', selectedZones, subcategories, targetLeads = 0, fastSweep = true, sessionName = '', startZoneIndex = 0, locationMeta, sessionId, resumeSessionId, resumeFolderId }) => {
    try {
      lastDoneKeyRef.current = '';
      terminalSessionIdRef.current = '';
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
      const idempotencyKey = resumeSourceId
        ? `client-resume:${resumeSourceId}:${Number(startZoneIndex || 0)}`
        : `client:${generatedRequestId}`;
      if (isUserRamWorkerSupported()) {
        const bridge = ensureWorkerBridge();
        const res = await bridge[resumeFolderId ? 'resumeFolderWithWorker' : 'startSweepWithWorker'](
          resumeFolderId ? resumeFolderId : { query, city, country, scope: isMaster ? 'district' : 'city', isMaster, zoneMode, selectedZones, subcategories, targetLeads, locationMeta, idempotencyKey },
          resumeFolderId ? { targetLeads } : undefined
        );
        return res;
      }
      const requestedSessionId = sessionId || resumeSessionId;
      activeSessionIdRef.current = requestedSessionId ? String(requestedSessionId) : '';
      setActiveStreamSessionId(requestedSessionId || '');
      const startRequest = startAuto({
        query, city, country, strategy, zoneMode,
        selectedZones: Array.isArray(selectedZones) && selectedZones.length > 0 ? selectedZones : undefined,
        subcategories: Array.isArray(subcategories) && subcategories.length > 0 ? subcategories : undefined,
        targetLeads: Number(targetLeads) > 0 ? Number(targetLeads) : 0, fastSweep,
        startZoneIndex: Number(startZoneIndex || 0), name: sessionName || `${query} in ${city}`,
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
        setActiveStreamSessionId(sid);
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
        try { streamRef.current?.reconnect(); } catch (_) { /* ignore */ }
      }
      return res;
    } catch (err) {
      setScanning(false);
      if (!resumeSessionId && !resumeFolderId) {
        activeSessionIdRef.current = '';
        setActiveStreamSessionId('');
      }
      throw err;
    } finally {
      startPendingRef.current = false;
      startRequestRef.current = null;
    }
  }, []);

  // Wait for startup to register the server-side session before requesting stop.
  const stopSweep = useCallback(async (folderIdHint = '') => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setStopping(true);
    try {
      if (workerBridgeRef.current?.stopWorker?.()) {
        startPendingRef.current = false;
        return { ok: true, status: 'stopped' };
      }
      const fallbackSid = activeSessionIdRef.current || currentRun?.sessionId || currentRun?.runId || currentRun?.id;
      const fid = String(folderIdHint || sweepProgress?.folderId || currentRun?.folderId || '').trim();
      if (stopSessionWorkerDirect(fallbackSid, API_URL, getToken, fid)) {
        startPendingRef.current = false;
        return { ok: true, status: 'stopped' };
      }
      const pendingStart = startRequestRef.current;
      if (pendingStart) {
        const started = await pendingStart;
        const startedId = started?.sessionId || started?.runId;
        if (startedId) {
          activeSessionIdRef.current = String(startedId);
          setActiveStreamSessionId(startedId);
        }
      }
      const sessionId = activeSessionIdRef.current || currentRun?.sessionId || currentRun?.runId || currentRun?.id;
      if (sessionId) {
        activeSessionIdRef.current = String(sessionId);
        setActiveStreamSessionId(sessionId);
      }
      if (!sessionId && !fid) throw new Error('This search has not registered yet. Try pausing again shortly.');
      const result = await stopAllScrapes(sessionId, fid);
      if (result?.ok === false) throw new Error(result.error || 'The server could not stop this sweep.');
      if (!sessionId || String(sessionId) === activeSessionIdRef.current) {
        const resultStatus = result?.status || 'stopped';
        setSweepProgress((prev) => ({ ...prev, status: resultStatus }));
        finalizeIfTerminal({ sessionId, folderId: fid, status: resultStatus, serverConfirmed: true });
      }
      return result;
    } finally {
      startPendingRef.current = false;
      stoppingRef.current = false;
      setStopping(false);
    }
  }, [currentRun, sweepProgress?.folderId, finalizeIfTerminal]);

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
    setActiveStreamSessionId(sessionId);
    setSweepProgress(patch);
    if (isRunning) streamRef.current?.reconnect();
  }, []);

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
    setActiveStreamSessionId(sid);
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
    try { streamRef.current?.reconnect(); } catch (_) { /* ignore */ }
  }, []);

  return {
    sseStatus, reconnectAttempts, health, telemetry, scanning, stopping, currentRun, activePoint,
    sweepProgress, startSweep, stopSweep, resumeFolderWithWorker, syncFolderProgress, syncResumeSession,
    refreshHealth: checkServerHealth
  };
}
