/**
 * shared/hooks/useEngineReadiness.js
 * Unified transport readiness hook: keeps Command Center LIVE whenever SSE,
 * REST API, WebSocket, or the User-RAM Web Worker stream is actively healthy,
 * eliminating false red RECONNECTING pills during transient SSE cycles.
 */

import { useEffect, useState } from 'react';

const ACTIVE_GRACE_MS = 20000;

export function useEngineReadiness(sseStatus, scanning = false) {
  const [serverOffline, setServerOffline] = useState(false);
  const [lastActivityAt, setLastActivityAt] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const onOffline = () => setServerOffline(true);
    const onOnline = () => {
      setServerOffline(false);
      setLastActivityAt(Date.now());
    };
    const onActivity = () => {
      setServerOffline(false);
      setLastActivityAt(Date.now());
    };

    window.addEventListener('leadharvest:server_offline', onOffline);
    window.addEventListener('leadharvest:server_online', onOnline);
    window.addEventListener('leadharvest:worker_activity', onActivity);
    window.addEventListener('online', onActivity);

    return () => {
      window.removeEventListener('leadharvest:server_offline', onOffline);
      window.removeEventListener('leadharvest:server_online', onOnline);
      window.removeEventListener('leadharvest:worker_activity', onActivity);
      window.removeEventListener('online', onActivity);
    };
  }, []);

  useEffect(() => {
    if (!scanning || sseStatus === 'open') return undefined;
    const id = setInterval(() => setNowTick(Date.now()), 4000);
    return () => clearInterval(id);
  }, [scanning, sseStatus]);

  if (serverOffline && !scanning) return false;
  if (sseStatus === 'open' && !serverOffline) return true;
  if (scanning && lastActivityAt > 0 && (nowTick - lastActivityAt) < ACTIVE_GRACE_MS) {
    return true;
  }
  return sseStatus === 'open';
}
