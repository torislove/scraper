import { useEffect, useState } from 'react';
import { SSE_STREAM_BASE, getAuthToken } from '../apiConfig';

const MAX_LIVE_LEADS = 40;

function shapeStreamLead(raw) {
  if (!raw || (!raw.name && !raw.title)) return null;
  return {
    id: raw.id || `sse_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: raw.name || raw.title || 'Business',
    category: raw.matchedSubcategory || raw.category || 'General',
    city: raw.city || raw.locality || 'Global',
    country: raw.country || 'IN',
    phone: raw.mobilePhone || raw.phone || raw.landlinePhone || '',
    whatsapp: raw.whatsappLink || raw.whatsappAvailable || false,
    entityType: raw.entityType || 'establishment',
    source: raw.source || 'sweep',
    ownerUserId: raw.ownerUserId || 'default',
    verified: Boolean(raw.verified),
    scrapedAt: raw.scrapedAt || Date.now()
  };
}

/**
 * Low-RAM live Admin stream observer:
 * Keeps only a 40-lead sliding window & per-session live zone telemetry
 * without building client-side vaults or heavy Web Workers in browser RAM.
 */
export default function useAdminStream(enabled = true, onReconnect = null) {
  const [stream, setStream] = useState({
    connected: false,
    lastEvent: 0,
    hardware: null,
    liveLeads: [],
    livePoints: {},
    error: false
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof window.EventSource !== 'function') {
      return undefined;
    }
    let source = null;
    let disposed = false;
    let retryTimer = null;
    let watchdogTimer = null;
    let attempts = 0;
    let lastActivityAt = Date.now();
    let hadConnectedBefore = false;

    const markConnected = (data) => {
      if (disposed) return;
      const reconnected = hadConnectedBefore && attempts > 0;
      hadConnectedBefore = true;
      attempts = 0;
      lastActivityAt = Date.now();
      setStream((prev) => ({
        ...prev,
        connected: true,
        error: false,
        lastEvent: lastActivityAt,
        hardware: data && typeof data === 'object' ? { ...(prev.hardware || {}), ...data } : prev.hardware
      }));
      if (reconnected && typeof onReconnect === 'function') {
        try { onReconnect(); } catch (_) {}
      }
    };

    const closeSource = () => {
      if (source) {
        try { source.close(); } catch (_) {}
        source = null;
      }
    };

    const scheduleReconnect = (immediate = false) => {
      if (disposed) return;
      closeSource();
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (immediate) {
        connect();
        return;
      }
      attempts += 1;
      setStream((prev) => ({ ...prev, connected: false, error: attempts >= 3 }));
      const delayMs = Math.min(15000, 1200 * (2 ** Math.min(4, attempts - 1))) + Math.floor(Math.random() * 400);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed) connect();
      }, delayMs);
    };

    const connect = () => {
      if (disposed) return;
      if (source && source.readyState === 0) return;
      closeSource();
      try {
        const token = typeof getAuthToken === 'function' ? getAuthToken() : '';
        const base = String(SSE_STREAM_BASE || '/api').replace(/\/+$/, '');
        const url = token ? `${base}/admin/stream?token=${encodeURIComponent(token)}` : `${base}/admin/stream`;
        const next = new EventSource(url, { withCredentials: true });
        source = next;

        next.addEventListener('open', () => {
          if (!disposed && source === next) markConnected(null);
        });
        next.addEventListener('connected', (event) => {
          try { markConnected(JSON.parse(event.data || '{}')); } catch (_) { markConnected(null); }
        });
        next.addEventListener('telemetry', (event) => {
          try { markConnected(JSON.parse(event.data || '{}')); } catch (_) { markConnected(null); }
        });
        next.addEventListener('heartbeat', () => {
          if (disposed) return;
          lastActivityAt = Date.now();
          markConnected(null);
        });
        next.addEventListener('activePoint', (event) => {
          if (disposed) return;
          lastActivityAt = Date.now();
          try {
            const pt = JSON.parse(event.data || '{}');
            if (!pt?.name) return;
            setStream((prev) => ({
              ...prev,
              lastEvent: Date.now(),
              livePoints: {
                ...(prev.livePoints || {}),
                [pt.sessionId || 'active']: {
                  zoneName: pt.name,
                  completedZones: pt.completedZones,
                  totalZones: pt.totalZones,
                  cityEtaSec: pt.cityEtaSec,
                  stage: pt.stage,
                  updatedAt: Date.now()
                }
              }
            }));
          } catch (_) {}
        });
        next.addEventListener('vendor', (event) => {
          if (disposed) return;
          lastActivityAt = Date.now();
          try {
            const payload = JSON.parse(event.data || '{}');
            const lead = shapeStreamLead(payload.vendor || payload);
            if (!lead) return;
            setStream((prev) => {
              const deduped = [lead, ...(prev.liveLeads || []).filter((x) => x.id !== lead.id)].slice(0, MAX_LIVE_LEADS);
              return { ...prev, lastEvent: Date.now(), liveLeads: deduped };
            });
          } catch (_) {}
        });
        next.onerror = () => {
          if (!disposed && source === next) scheduleReconnect(false);
        };
      } catch (_) {
        scheduleReconnect(false);
      }
    };

    const wake = () => {
      if (disposed) return;
      if (!source || source.readyState === 2 || (Date.now() - lastActivityAt) > 25000) {
        scheduleReconnect(true);
      }
    };

    watchdogTimer = window.setInterval(() => {
      if (!disposed && source && (Date.now() - lastActivityAt) > 45000) {
        scheduleReconnect(true);
      }
    }, 8000);
    const onVisible = () => { if (document.visibilityState === 'visible') wake(); };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', onVisible);
    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (watchdogTimer) clearInterval(watchdogTimer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', onVisible);
      closeSource();
    };
  }, [enabled]);

  return stream;
}
