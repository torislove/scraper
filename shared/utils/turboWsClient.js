/**
 * shared/utils/turboWsClient.js
 * Unkillable WebSocket + Web Locks (`navigator.locks`) coordinator for desktop & mobile web tabs.
 *
 * - Maintains an active WebSocket to `/ws/turbo` with a 20-second ping/pong heartbeat.
 * - Acquires a Web Lock (`navigator.locks`) while a scrape is active so Chrome/Edge
 *   Efficiency Mode & Memory Saver never throttle or discard the tab.
 * - Exposes live `turboActive` (Desktop Extension connected) and reconnects cleanly.
 */

import { API_URL, getAuthToken } from './apiConfig.js';

function buildTurboWsUrl(sessionId = '') {
  const base = String(API_URL || '').replace(/\/api\/?$/i, '').replace(/\/+$/, '');
  const wsOrigin = base.startsWith('https://')
    ? base.replace(/^https:\/\//i, 'wss://')
    : base.startsWith('http://')
      ? base.replace(/^http:\/\//i, 'ws://')
      : (typeof window !== 'undefined'
        ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`
        : 'ws://localhost:5002');
  const qs = new URLSearchParams({ client: 'web' });
  const token = getAuthToken();
  if (token) qs.set('token', token);
  if (sessionId) qs.set('sessionId', sessionId);
  return `${wsOrigin}/ws/turbo?${qs.toString()}`;
}

export function acquireActiveJobWebLock(jobId = 'default') {
  let releaseFn = null;
  let released = false;
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    try {
      navigator.locks.request(`scraper_active_job_${String(jobId || 'default')}`, { mode: 'exclusive' }, () => new Promise((resolve) => {
        if (released) resolve();
        else releaseFn = resolve;
      })).catch(() => {});
    } catch (_) {}
  }
  return () => {
    released = true;
    if (typeof releaseFn === 'function') {
      try { releaseFn(); } catch (_) {}
      releaseFn = null;
    }
  };
}

export function createTurboWsController({ onStatus = () => {}, onStreamEvent = () => {} } = {}) {
  let ws = null;
  let closed = false;
  let reconnectAttempt = 0;
  let connectTimer = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let activeSessionId = '';
  let releaseLock = null;

  const stopHeartbeat = () => {
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  };

  const emitState = (partial) => {
    try { onStatus(partial); } catch (_) {}
  };

  const connect = () => {
    if (closed || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (!getAuthToken() && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    try {
      const sock = new WebSocket(buildTurboWsUrl(activeSessionId));
      ws = sock;
      sock.onopen = () => {
        if (closed || ws !== sock) {
          try { sock.close(); } catch (_) {}
          return;
        }
        reconnectAttempt = 0;
        emitState({ wsConnected: true });
        stopHeartbeat();
        heartbeatTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try { ws.send(JSON.stringify({ type: 'ping', ts: Date.now() })); } catch (_) {}
          }
        }, 20000);
        if (activeSessionId) {
          try { sock.send(JSON.stringify({ type: 'subscribe', sessionId: activeSessionId })); } catch (_) {}
        }
      };

      sock.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || '{}'));
          if (msg.type === 'connected' || msg.type === 'turbo_status' || msg.type === 'subscribed') {
            emitState({
              wsConnected: true,
              turboActive: Boolean(msg.turboActive),
              extensionWorkers: Number(msg.extensionWorkers || 0)
            });
          } else if (msg.type === 'stream') {
            onStreamEvent(msg.event, msg.data);
          }
        } catch (_) {}
      };

      sock.onclose = () => {
        if (ws === sock) ws = null;
        stopHeartbeat();
        emitState({ wsConnected: false });
        scheduleReconnect();
      };

      sock.onerror = () => {
        if (sock.readyState === WebSocket.OPEN) {
          try { sock.close(); } catch (_) {}
        }
      };
    } catch (_) {
      scheduleReconnect();
      return;
    }
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(reconnectAttempt, 4)));
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const setActiveSession = (sessionId = '') => {
    activeSessionId = String(sessionId || '');
    if (releaseLock) { releaseLock(); releaseLock = null; }
    if (activeSessionId) {
      releaseLock = acquireActiveJobWebLock(activeSessionId);
      if (ws && ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: 'subscribe', sessionId: activeSessionId })); } catch (_) {}
      }
    }
  };

  const close = () => {
    closed = true;
    stopHeartbeat();
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (releaseLock) { releaseLock(); releaseLock = null; }
    const current = ws;
    ws = null;
    if (current && current.readyState === WebSocket.OPEN) {
      try { current.close(); } catch (_) {}
    }
  };

  connectTimer = setTimeout(() => {
    connectTimer = null;
    connect();
  }, 40);

  return { setActiveSession, close };
}
