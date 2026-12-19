/**
 * shared/hooks/sweepStreamEvents.js
 * Shared EventSource listener registration for Client & Master live SSE feeds.
 */

export const TERMINAL_SWEEP_STATES = new Set(['complete', 'completed', 'target_reached', 'stopped', 'error']);

export function bindUnifiedStreamSource(es, {
  mountedRef,
  startPendingRef,
  activeSessionIdRef,
  terminalSessionIdRef,
  lastDoneKeyRef,
  callbacksRef,
  setActivePoint,
  setTelemetry,
  setSweepProgress,
  setScanning,
  setActiveStreamSessionId,
  checkServerHealth,
  finalizeIfTerminal
}) {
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
        setActiveStreamSessionId?.('');
        void checkServerHealth();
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
    if (!activeId && !startPendingRef.current) return false;
    const status = String(payload?.status || '').toLowerCase();
    const isTerminal = TERMINAL_SWEEP_STATES.has(status);
    if (!startPendingRef.current && terminalSessionIdRef.current === incomingId && !isTerminal) return false;
    activeSessionIdRef.current = incomingId;
    setActiveStreamSessionId?.(incomingId);
    return true;
  };

  es.addEventListener('progress', (e) => {
    try {
      const prog = JSON.parse(e.data);
      if (!mountedRef.current || !acceptSessionEvent(prog)) return;
      setSweepProgress((prev) => ({ ...prev, ...prog }));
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
        setSweepProgress((prev) => ({ ...prev, ...st }));
        finalizeIfTerminal(st);
      }
    } catch {}
  });
}
