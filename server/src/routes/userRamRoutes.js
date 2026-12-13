'use strict';

/**
 * server/src/routes/userRamRoutes.js
 * User-RAM worker endpoints: server-bounded zone telemetry plans and
 * live lead ingest from the user's own device RAM (no browser extension,
 * no third-party engine — every request is served by first-party code).
 *
 * Lane ceilings are derived per-plan from id-keyed RAM-lane defaults with
 * optional Admin overrides (`plan.ramLanes`), never from hardcoded quotas.
 */

const geo = require('../geo');
const store = require('../store');
const sse = require('../sse');
const { assertCountryEnabled } = require('../countryRegistry');
const { normalizeScrapeIntent } = require('../services/queryNormalizer');
const { classifyQuery, passesUniversalPurityGate } = require('../taxonomy/classifier');
const { normalizeLead } = require('../engines/contract');
const { sanitizePublicZones } = require('../services/leadSanitizer');
const siteConfigStore = require('../services/siteConfigStore');

// Id-keyed built-in RAM-lane defaults (kept in sync with shared PricingPage).
const PLAN_RAM_LANES = { starter: 4, pro: 10, enterprise: 16, premium_server: 24 };
const DEFAULT_RAM_LANES = 4;
const POLICY_VERSION = '2026.12-user-ram';

function resolvePlanLanes(user) {
  const planId = String(user?.plan || '').trim().toLowerCase();
  let lanes = PLAN_RAM_LANES[planId] || DEFAULT_RAM_LANES;
  try {
    const plans = siteConfigStore.getSiteConfig()?.pricing?.plans || [];
    const adminPlan = plans.find((p) => p && String(p.id || '').trim().toLowerCase() === planId);
    const override = Number(adminPlan?.ramLanes);
    if (Number.isFinite(override) && override > 0) {
      lanes = Math.max(1, Math.min(32, Math.round(override)));
    }
  } catch (_) {
    // Store unavailable: built-in id-keyed default stands.
  }
  return lanes;
}

function buildWorkerPolicy(req, edition) {
  const maxLanes = resolvePlanLanes(req.user);
  return {
    version: POLICY_VERSION,
    edition,
    source: 'plan-ram-lanes',
    maxLanes,
    lanes: maxLanes,
    paused: false
  };
}

function registerUserRamRoutes(app) {
  // User-RAM Zone Plan: bounded zone telemetry for the device RAM worker.
  app.get('/api/scrape/zone-plan', async (req, res) => {
    try {
      const edition = String(req.query.edition || req.headers['x-scraper-edition'] || 'client').toLowerCase() === 'master'
        ? 'master'
        : 'client';
      const rawCat = String(req.query.category || req.query.q || 'Businesses').trim();
      const rawLoc = String(req.query.location || req.query.city || '').trim();
      const reqCc = assertCountryEnabled(req.query.country || 'IN');
      const norm = normalizeScrapeIntent({ query: rawCat, location: rawLoc, country: reqCc });
      const cleanQuery = norm.query || rawCat;
      const cleanLoc = norm.location || rawLoc;
      const cc = assertCountryEnabled(norm.country || reqCc);
      const zoneMode = String(req.query.zoneMode || 'all').toLowerCase() === 'smart' ? 'smart' : 'all';
      const geoData = cleanLoc ? await geo.resolveZonesAsync(cleanLoc, cc, { zoneMode }) : { cityName: cc, country: cc, zones: [] };
      const specificity = classifyQuery(cleanQuery, cc);
      res.json({
        ok: true,
        query: cleanQuery,
        cityName: geoData.cityName || cleanLoc,
        country: cc,
        zoneMode,
        totalZones: Array.isArray(geoData.zones) ? geoData.zones.length : 0,
        specificity: { intentType: specificity.intentType, label: specificity.label, businessModelLabel: specificity.businessModelLabel },
        policy: buildWorkerPolicy(req, edition),
        zones: sanitizePublicZones((geoData.zones || []).slice(0, 2500))
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // User-RAM Client Ingest: deduplicates & saves device-RAM extracted leads live.
  app.post('/api/scrape/client-ingest', (req, res) => {
    try {
      const items = Array.isArray(req.body?.leads) ? req.body.leads.slice(0, 400) : [];
      const query = String(req.body?.query || 'Businesses').trim();
      const city = String(req.body?.city || '').trim();
      const cc = assertCountryEnabled(req.body?.country || 'IN');
      const sid = String(req.body?.sessionId || `ram_${Date.now().toString(36)}`).trim();
      const ownerUserId = String(req.user?.id || req.user?.uid || '').trim();
      const allowDev = Boolean(req.user?.isLocalDev && process.env.ENFORCE_LOCAL_QUOTA === '0');
      if ((!ownerUserId || ownerUserId === 'default' || req.user?.isLocalDev) && !allowDev) {
        return res.status(401).json({ ok: false, error: 'Authentication required for lead ingest.' });
      }
      const specificity = classifyQuery(query, cc);
      let ingested = 0;
      for (const raw of items) {
        if (!raw || (!raw.name && !raw.title)) continue;
        const norm = normalizeLead({ ...raw, country: raw.country || cc, city: raw.city || city, query }, raw.source || 'user_ram_worker');
        if (!passesUniversalPurityGate(norm, specificity)) continue;
        norm.ownerUserId = ownerUserId;
        norm.businessModel = specificity.businessModelLabel || norm.businessModel || 'Service';
        norm.intentType = specificity.intentType || 'service';
        const saved = store.saveVendor(norm, sid);
        if (saved?.lead && (saved.isNewForSession || saved.enriched)) {
          sse.broadcastVendor(saved.lead, sid, { ownerUserId });
          ingested += 1;
        }
      }
      res.json({ ok: true, ingested, sessionId: sid });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
}

module.exports = { registerUserRamRoutes, resolvePlanLanes };