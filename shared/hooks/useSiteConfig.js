import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL, SSE_STREAM_BASE } from '../utils/apiConfig';

const FALLBACK_SITE_CONFIG = {
  popups: [],
  pricing: {
    offerBanner: { enabled: false, headline: '', discountPct: 0, couponCode: '', expiresAt: '', ctaLabel: 'View Pricing', ctaUrl: '/pricing' },
    plans: []
  },
  apiProgram: { enabled: true, publicDocsEnabled: true }
};

export function useSiteConfig({ onImmediatePopup } = {}) {
  const [config, setConfig] = useState(FALLBACK_SITE_CONFIG);
  const [loading, setLoading] = useState(true);
  const cbRef = useRef(onImmediatePopup);
  cbRef.current = onImmediatePopup;

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/public/site-config`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        setConfig((prev) => ({
          popups: Array.isArray(data.popups) ? data.popups : prev.popups,
          pricing: data.pricing || prev.pricing,
          apiProgram: data.apiProgram || prev.apiProgram,
          updatedAt: data.updatedAt || ''
        }));
      }
    } catch (_) {
      // Keep fallback cleanly when offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    if (typeof window === 'undefined') return undefined;

    let es = null;
    let bc = null;
    const onFocus = () => { refresh(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('scraper_site_config');
        bc.onmessage = () => { refresh(); };
      } catch (_) {}
    }

    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource(`${SSE_STREAM_BASE}/public/live-events`);
        es.addEventListener('site_config_updated', () => { refresh(); });
        es.addEventListener('pricing_updated', () => { refresh(); });
        es.addEventListener('immediate_popup', (ev) => {
          try {
            const payload = JSON.parse(ev.data || '{}');
            if (payload?.title && typeof cbRef.current === 'function') {
              cbRef.current(payload);
            }
          } catch (_) {}
        });
      } catch (_) {}
    }

    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      try { bc?.close(); } catch (_) {}
      try { es?.close(); } catch (_) {}
    };
  }, [refresh]);

  return { config, loading, refresh };
}
