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
import { API_URL } from '../../apiConfig';

const CLEAN_API = String(API_URL || '/api').replace(/\/+$/, '');
const SERVER_HEALTH_URL = `${CLEAN_API}/health`;
const DETAIL_HEALTH_URL = `${CLEAN_API}/deep-profile/health?detail=1&local=1`;

const OFFLINE = { status: 'offline', detail: '', latencyMs: null, checkedAt: 0 };

async function probe(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'include' });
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
      const [server, detail] = await Promise.all([
        probe(SERVER_HEALTH_URL),
        probe(DETAIL_HEALTH_URL)
      ]);
      if (!mountedRef.current) return;
      const now = Date.now();
      const raw = detail?.raw || {};
      const sidecarInfo = raw?.engines?.tlsSidecar;
      const sidecar = detail.status === 'offline'
        ? { ...OFFLINE, detail: detail.detail, checkedAt: now }
        : {
            status: sidecarInfo?.ok ? 'online' : 'degraded',
            detail: String(sidecarInfo?.status || (sidecarInfo?.ok ? 'ready' : 'unavailable')),
            latencyMs: detail.latencyMs,
            checkedAt: now
          };
      const localInfo = raw?.localEngine;
      const engine = localInfo?.available
        ? { status: localInfo.healthy ? 'online' : 'degraded', detail: localInfo.healthy ? 'online' : 'degraded', latencyMs: detail.latencyMs, checkedAt: now }
        : { ...OFFLINE, detail: 'standalone off', checkedAt: now };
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
