/**
 * cockpit/useFleetHealth.js
 *
 * Polls every service the cockpit talks to and exposes a single
 * { server, engine, sidecar } snapshot. Each probe is independent so one
 * dead service never blanks the others. All probes are localhost-first:
 * the cloud server URL comes from the shared api config, while the
 * local-engine (:5055) and TLS sidecar (:5003) only exist on the owner's
 * machine, so a failed probe there simply means "not running here".
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { BACKEND_URL } from '../../apiConfig';

const ENGINE_HEALTH_URL = 'http://127.0.0.1:5055/health';
const SIDECAR_HEALTH_URL = 'http://127.0.0.1:5003/health';
const SERVER_HEALTH_URL = `${String(BACKEND_URL || '').replace(/\/+$/, '')}/api/health`;

const OFFLINE = { status: 'offline', detail: '', latencyMs: null, checkedAt: 0 };

async function probe(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    const latencyMs = Math.round(performance.now() - started);
    let body = {};
    try { body = await res.json(); } catch (_) { /* non-JSON body */ }
    if (!res.ok) return { status: 'degraded', detail: `HTTP ${res.status}`, latencyMs, checkedAt: Date.now(), raw: body };
    return {
      status: body?.healthy === false || body?.ok === false ? 'degraded' : 'online',
      detail: String(body?.status || body?.ok || 'online'),
      latencyMs,
      checkedAt: Date.now(),
      raw: body
    };
  } catch (err) {
    return {
      ...OFFLINE,
      detail: err?.name === 'AbortError' ? 'timeout' : 'unreachable',
      checkedAt: Date.now()
    };
  } finally {
    clearTimeout(timer);
  }
}

export function useFleetHealth(intervalMs = 5000) {
  const [fleet, setFleet] = useState({ server: OFFLINE, engine: OFFLINE, sidecar: OFFLINE });
  const [anyOnline, setAnyOnline] = useState(false);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const checkAll = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [server, engine, sidecar] = await Promise.all([
        probe(SERVER_HEALTH_URL),
        probe(ENGINE_HEALTH_URL),
        probe(SIDECAR_HEALTH_URL)
      ]);
      if (!mountedRef.current) return;
      setFleet({ server, engine, sidecar });
      setAnyOnline(server.status === 'online' || engine.status === 'online');
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    checkAll();
    const timer = setInterval(checkAll, intervalMs);
    const onVisible = () => { if (document.visibilityState === 'visible') checkAll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [checkAll, intervalMs]);

  return { fleet, anyOnline, refresh: checkAll };
}
