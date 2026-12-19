'use strict';

/**
 * server/src/routes/siteConfigRoutes.js
 * Admin-controlled Popups, Immediate SSE Live Push Broadcasts,
 * and 5-Market Pricing & Offers.
 */

const siteConfigStore = require('../services/siteConfigStore');
const searchUsage = require('../services/searchUsage');

const liveEventClients = new Set();

function broadcastLiveEvent(eventName, payload = {}) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  let delivered = 0;
  for (const client of Array.from(liveEventClients)) {
    try {
      client.write(frame);
      delivered += 1;
    } catch (_) {
      liveEventClients.delete(client);
    }
  }
  return delivered;
}

function registerSiteConfigRoutes(app, { requireAdmin } = {}) {
  const adminGuard = typeof requireAdmin === 'function'
    ? requireAdmin
    : (_req, _res, next) => next();

  // ---- Public Endpoints (Firebase -> Railway CORS-safe) ----

  app.get('/api/public/site-config', (_req, res) => {
    res.json({ ok: true, ...siteConfigStore.getPublicSiteConfig() });
  });

  app.get('/api/public/promos', (req, res) => {
    const country = String(req.query?.country || 'IN').trim().toUpperCase();
    const pub = siteConfigStore.getPublicSiteConfig();
    res.json({
      ok: true,
      country,
      promos: siteConfigStore.getPromosForCountry(country),
      offerBanner: pub.pricing?.offerBanner || null,
      freeQuota: pub.pricing?.freeQuota || { clientScrapes: 5, masterScrapes: 1 }
    });
  });

  app.post('/api/promo/redeem', (req, res) => {
    const userId = String(req.user?.id || req.user?.uid || '').trim();
    const code = String(req.body?.code || '').trim();
    const country = String(req.body?.country || 'IN').trim().toUpperCase();
    const out = siteConfigStore.redeemPromoCode({ code, country, userId });
    if (!out.ok) return res.status(out.statusCode || 400).json(out);
    if (userId && (out.bonusClientScrapes > 0 || out.bonusMasterScrapes > 0)) {
      try {
        searchUsage.grantBonusScrapes(userId, {
          clientScrapes: out.bonusClientScrapes,
          masterScrapes: out.bonusMasterScrapes
        });
      } catch (_) {}
    }
    res.json(out);
  });

  // Compatibility endpoint replacing legacy empty stub
  app.get('/api/popups', (_req, res) => {
    const pub = siteConfigStore.getPublicSiteConfig();
    res.json({ ok: true, customPopups: pub.popups, offerBanner: pub.pricing?.offerBanner || null });
  });

  // Lightweight public SSE stream for immediate Admin push popups & config refreshes
  app.get('/api/public/live-events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    if (typeof res.setTimeout === 'function') res.setTimeout(0);
    if (res.socket && typeof res.socket.setNoDelay === 'function') res.socket.setNoDelay(true);
    if (res.socket && typeof res.socket.setKeepAlive === 'function') res.socket.setKeepAlive(true, 30000);

    res.write('retry: 4000\n\n');
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    liveEventClients.add(res);

    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch (_) {
        clearInterval(keepalive);
        liveEventClients.delete(res);
      }
    }, 10_000);

    req.on?.('close', () => {
      clearInterval(keepalive);
      liveEventClients.delete(res);
    });
  });

  // ---- Admin-Only Control Routes ----

  app.get('/api/admin/site-config', adminGuard, (_req, res) => {
    res.json({ ok: true, success: true, config: siteConfigStore.getSiteConfig(), liveVisitors: liveEventClients.size });
  });

  app.get('/api/admin/popups', adminGuard, (_req, res) => {
    const cfg = siteConfigStore.getSiteConfig();
    res.json({ ok: true, success: true, popups: cfg.popups, liveVisitors: liveEventClients.size });
  });

  app.post('/api/admin/popups', adminGuard, (req, res) => {
    if (Array.isArray(req.body?.popups)) {
      siteConfigStore.resetPopups();
      for (const p of req.body.popups) siteConfigStore.upsertPopup(p);
      broadcastLiveEvent('site_config_updated', { reason: 'popups_saved', ts: Date.now() });
    }
    res.json({ ok: true, success: true, popups: siteConfigStore.getSiteConfig().popups });
  });

  app.post('/api/admin/popups/custom', adminGuard, (req, res) => {
    const popup = siteConfigStore.upsertPopup(req.body || {});
    broadcastLiveEvent('site_config_updated', { reason: 'popup_upserted', id: popup.id, ts: Date.now() });
    res.json({ ok: true, success: true, popup });
  });

  app.put('/api/admin/popups/custom/:id', adminGuard, (req, res) => {
    const popup = siteConfigStore.upsertPopup({ ...(req.body || {}), id: req.params.id });
    broadcastLiveEvent('site_config_updated', { reason: 'popup_updated', id: popup.id, ts: Date.now() });
    res.json({ ok: true, success: true, popup });
  });

  app.delete('/api/admin/popups/custom/:id', adminGuard, (req, res) => {
    const deleted = siteConfigStore.deletePopup(req.params.id);
    broadcastLiveEvent('site_config_updated', { reason: 'popup_deleted', id: req.params.id, ts: Date.now() });
    res.json({ ok: true, success: true, deleted });
  });

  app.post('/api/admin/popups/reset', adminGuard, (_req, res) => {
    siteConfigStore.resetPopups();
    broadcastLiveEvent('site_config_updated', { reason: 'popups_reset', ts: Date.now() });
    res.json({ ok: true, success: true });
  });

  app.post('/api/admin/popups/push-now', adminGuard, (req, res) => {
    const b = req.body || {};
    if (!String(b.title || '').trim()) {
      return res.status(400).json({ ok: false, error: 'Popup title is required for immediate push.' });
    }
    const popup = {
      ...siteConfigStore.sanitizePopup({ ...b, enabled: true, trigger: 'immediate', frequency: 'always' }),
      id: `push_${Date.now().toString(36)}`,
      immediate: true
    };
    const deliveredTo = broadcastLiveEvent('immediate_popup', popup);
    res.json({ ok: true, success: true, deliveredTo, popup });
  });

  app.put('/api/admin/pricing', adminGuard, (req, res) => {
    const pricing = siteConfigStore.updatePricing(req.body || {});
    broadcastLiveEvent('site_config_updated', { reason: 'pricing_updated', ts: Date.now() });
    res.json({ ok: true, success: true, pricing });
  });

  app.post('/api/admin/promos', adminGuard, (req, res) => {
    const promo = siteConfigStore.upsertPromoCode(req.body || {});
    broadcastLiveEvent('site_config_updated', { reason: 'promo_updated', ts: Date.now() });
    res.status(201).json({ ok: true, success: true, promo, promoCodes: siteConfigStore.getSiteConfig().pricing?.promoCodes || [] });
  });

  app.delete('/api/admin/promos/:id', adminGuard, (req, res) => {
    const deleted = siteConfigStore.deletePromoCode(req.params.id);
    broadcastLiveEvent('site_config_updated', { reason: 'promo_deleted', ts: Date.now() });
    res.json({ ok: true, success: true, deleted, promoCodes: siteConfigStore.getSiteConfig().pricing?.promoCodes || [] });
  });
}

module.exports = { registerSiteConfigRoutes, broadcastLiveEvent, liveEventClients };
