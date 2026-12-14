/**
 * shared/utils/liveEventsHub.js
 * Singleton EventSource fan-out per stream URL so multiple hooks/components
 * (useAuthSession, useSiteConfig, ApiPricingCards) share one /public/live-events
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

  const attachEvent = (eventName) => {
    if (!hub.es) return;
    hub.es.addEventListener(eventName, (ev) => {
      hub.retryDelayMs = 2500;
      const set = hub.listeners.get(eventName);
      if (!set) return;
      for (const fn of Array.from(set)) {
        try { fn(ev); } catch (_) {}
      }
    });
  };

  const connect = () => {
    if (hub.es || hub.refCount <= 0 || typeof EventSource === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const es = new EventSource(url);
      hub.es = es;
      for (const eventName of hub.listeners.keys()) attachEvent(eventName);
      es.onopen = () => { hub.retryDelayMs = 2500; };
      es.onerror = () => {
        // Close dead stream so HTTP/2 errors don't fast-spin; backoff cleanly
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

  hub.connect = connect;
  hub.attachEvent = attachEvent;
  hubs.set(url, hub);
  return hub;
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
      hubs.delete(cleanUrl);
    }
  };
}
