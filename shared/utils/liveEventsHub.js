/**
 * shared/utils/liveEventsHub.js
 * Singleton EventSource fan-out per stream URL so multiple hooks/components
 * (useAuthSession, useSiteConfig) share one /public/live-events
 * connection instead of opening 3+ parallel HTTP/2 streams per browser tab.
 */

const hubs = new Map();

function ensureHub(url) {
  let hub = hubs.get(url);
  if (hub) return hub;

  hub = {
    url,
    es: null,
    listeners: new Map(), // eventName -> Set<fn>
    refCount: 0,
    retryTimer: null,
    retryDelayMs: 2500
  };

  const dispatchEventData = (eventName, dataStr) => {
    const set = hub.listeners.get(eventName);
    if (!set) return;
    const ev = { type: eventName, data: dataStr };
    for (const fn of Array.from(set)) {
      try { fn(ev); } catch (_) {}
    }
  };

  let bc = null;
  const channelName = `scraper_live_hub_${cleanUrlKey(url)}`;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(channelName);
      bc.onmessage = (msg) => {
        if (msg?.data?.type === 'sse_frame' && msg.data.eventName) {
          dispatchEventData(msg.data.eventName, msg.data.data || '{}');
        }
      };
    } catch (_) {}
  }

  const attachEvent = (eventName) => {
    if (!hub.es) return;
    hub.es.addEventListener(eventName, (ev) => {
      hub.retryDelayMs = 2500;
      const dataStr = ev?.data || '{}';
      dispatchEventData(eventName, dataStr);
      try { bc?.postMessage({ type: 'sse_frame', eventName, data: dataStr }); } catch (_) {}
    });
  };

  const openStream = () => {
    if (hub.es || hub.refCount <= 0 || typeof EventSource === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const es = new EventSource(url);
      hub.es = es;
      for (const eventName of hub.listeners.keys()) attachEvent(eventName);
      es.onopen = () => { hub.retryDelayMs = 2500; };
      es.onerror = () => {
        try { es.close(); } catch (_) {}
        if (hub.es === es) hub.es = null;
        if (hub.refCount <= 0 || hub.retryTimer) return;
        const wait = hub.retryDelayMs;
        hub.retryDelayMs = Math.min(30000, Math.round(hub.retryDelayMs * 1.7));
        hub.retryTimer = setTimeout(() => {
          hub.retryTimer = null;
          connect();
        }, wait);
      };
    } catch (_) {}
  };

  const connect = () => {
    if (hub.es || hub.refCount <= 0 || typeof EventSource === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function' && bc && !hub.lockRequested) {
      hub.lockRequested = true;
      navigator.locks.request(channelName, { mode: 'exclusive' }, () => {
        if (hub.refCount <= 0) {
          hub.lockRequested = false;
          return Promise.resolve();
        }
        hub.isLeader = true;
        openStream();
        return new Promise((resolve) => {
          hub.releaseLeader = () => {
            hub.isLeader = false;
            hub.lockRequested = false;
            resolve();
          };
        });
      }).catch(() => {
        hub.lockRequested = false;
        openStream();
      });
      return;
    }
    if (!hub.lockRequested) openStream();
  };

  const onPageHide = () => {
    if (hub.retryTimer) { clearTimeout(hub.retryTimer); hub.retryTimer = null; }
    try { hub.es?.close(); } catch (_) {}
    hub.es = null;
    try { hub.releaseLeader?.(); } catch (_) {}
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide, { passive: true });
    window.addEventListener('beforeunload', onPageHide, { passive: true });
  }

  hub.connect = connect;
  hub.attachEvent = attachEvent;
  hub.onPageHide = onPageHide;
  hub.bc = bc;
  hubs.set(url, hub);
  return hub;
}

function cleanUrlKey(url) {
  return String(url || '').replace(/[^a-z0-9]+/gi, '_').slice(0, 64);
}

export function subscribeLiveEvents(url, handlers = {}) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl || typeof EventSource === 'undefined') return () => {};
  const hub = ensureHub(cleanUrl);
  hub.refCount += 1;

  const entries = Object.entries(handlers).filter(([, fn]) => typeof fn === 'function');
  for (const [eventName, fn] of entries) {
    let set = hub.listeners.get(eventName);
    const isNewEvent = !set;
    if (!set) {
      set = new Set();
      hub.listeners.set(eventName, set);
    }
    set.add(fn);
    if (isNewEvent && hub.es) hub.attachEvent(eventName);
  }
  hub.connect();

  return () => {
    for (const [eventName, fn] of entries) {
      const set = hub.listeners.get(eventName);
      if (set) {
        set.delete(fn);
        if (set.size === 0) hub.listeners.delete(eventName);
      }
    }
    hub.refCount = Math.max(0, hub.refCount - 1);
    if (hub.refCount === 0) {
      if (hub.retryTimer) {
        clearTimeout(hub.retryTimer);
        hub.retryTimer = null;
      }
      try { hub.es?.close(); } catch (_) {}
      hub.es = null;
      try { hub.releaseLeader?.(); } catch (_) {}
      try { hub.bc?.close(); } catch (_) {}
      if (typeof window !== 'undefined' && hub.onPageHide) {
        window.removeEventListener('pagehide', hub.onPageHide);
        window.removeEventListener('beforeunload', hub.onPageHide);
      }
      hubs.delete(cleanUrl);
    }
  };
}
