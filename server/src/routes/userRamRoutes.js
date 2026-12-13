'use strict';

/**
 * server/src/routes/userRamRoutes.js
 * Thin, stateless User-RAM API gateway (<250 MB cloud RAM):
 *   - POST /api/scrape/job-init      (auth + paid quota -> HMAC jobToken + zonesSnapshot)
 *   - POST /api/scrape/zone-fetch    (stateless single-zone engine gateway, zero server job RAM)
 *   - POST /api/scrape/client-ingest (<=100 leads/batch, 413 on overflow, instant SQLite + FolderStore + SSE)
 *   - GET  /api/scrape/zone-plan     (bounded zone telemetry plan)
 */

const geo = require('../geo');
const store = require('../store');
const folderStore = require('../folderStore');
const sse = require('../sse');
const searchUsage = require('../services/searchUsage');
const { assertCountryEnabled } = require('../countryRegistry');
const { normalizeScrapeIntent, rotateZoneQueries } = require('../services/queryNormalizer');
const { prepareCategoryZoneDispatch } = require('../services/dispatchPlanner');
const { classifyQuery, passesUniversalPurityGate } = require('../taxonomy/classifier');
const { normalizeLead } = require('../engines/contract');
const { sanitizePublicLead, sanitizePublicZones } = require('../services/leadSanitizer');
const { signJobToken, verifyJobToken } = require('../services/jobToken');
const { isSessionStopped, trackZoneController, clearStoppedSession } = require('../services/stoppedSessionGate');
const siteConfigStore = require('../services/siteConfigStore');

const { runGmapBulkZoneBatch } = require('../engines/gmapBulk');
const { scrapeDirectGoogleMapsBatch } = require('../engines/gmapDirect');
const { scrapeSovereignSingleZone, scrapeSovereignDirectory } = require('../engines/directories');
const { scrapeJustdialTurbo } = require('../engines/justdial');
const { scrapeSocialDorks } = require('../engines/socialDork');
const { scrapeSovereignRegistries } = require('../engines/registries');
const { queueLeadEnrichment } = require('../services/leadEnricher');

const PLAN_RAM_LANES = { starter: 4, pro: 10, enterprise: 16, premium_server: 24 };
const DEFAULT_RAM_LANES = 4;
const POLICY_VERSION = '2026.12-user-ram';
const MAX_INGEST_BATCH = 100;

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
  } catch (_) {}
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

function requireUserAccount(req) {
  const uid = String(req.user?.id || req.user?.uid || '').trim();
  const isProdRuntime = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.VERCEL || process.env.NODE_ENV === 'production');
  const allowDev = Boolean(req.user?.isLocalDev && !isProdRuntime && process.env.ENFORCE_LOCAL_QUOTA !== '1');
  if ((!uid || uid === 'default' || req.user?.isLocalDev) && !allowDev) {
    return { ok: false, statusCode: 401, error: 'Authentication required.' };
  }
  return { ok: true, uid: uid || 'local-dev' };
}

function registerUserRamRoutes(app) {
  // 1. Job Init: reserves 1 paid scrape credit, resolves all zones, creates folder, returns signed jobToken.
  app.post('/api/scrape/job-init', async (req, res) => {
    let reservation = null;
    let idempotencyKey = '';
    let uid = '';
    try {
      const authCheck = requireUserAccount(req);
      if (!authCheck.ok) return res.status(authCheck.statusCode).json({ ok: false, error: authCheck.error });
      uid = authCheck.uid;

      const b = req.body || {};
      const rawQuery = String(b.query || b.category || '').trim();
      const rawLoc = String(b.location || b.city || '').trim();
      if (!rawQuery || !rawLoc) {
        return res.status(400).json({ ok: false, error: 'Both "query" and "location" (or "city") are required.' });
      }

      const reqCc = assertCountryEnabled(b.country || 'IN');
      const scope = String(b.scope || (b.isMaster ? 'district' : 'auto')).toLowerCase();
      const isMaster = Boolean(b.isMaster || scope === 'district' || scope === 'state');
      const edition = isMaster ? 'master' : 'client';
      const zoneMode = String(b.zoneMode || 'all').toLowerCase() === 'smart' ? 'smart' : 'all';

      idempotencyKey = String(req.headers['idempotency-key'] || b.idempotencyKey || `uram_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).trim();
      if (req.user && !req.user.isLocalDev) {
        reservation = searchUsage.reserve(req.user, {
          edition,
          idempotencyKey,
          deviceMeta: {
            deviceId: req.headers['x-device-id'] || b.deviceId,
            systemSig: req.headers['x-system-sig'] || b.systemSig,
            phone: req.user.phone || req.headers['x-phone'] || b.phone,
            ip: req.ip,
            userAgent: req.headers['user-agent']
          }
        });
        idempotencyKey = reservation.idempotencyKey || idempotencyKey;
      }

      const plan = await prepareCategoryZoneDispatch({
        query: rawQuery,
        subcategories: Array.isArray(b.subcategories) ? b.subcategories : [],
        location: rawLoc,
        country: reqCc,
        scope,
        zoneMode,
        selectedZones: Array.isArray(b.selectedZones) ? b.selectedZones : undefined,
        isMaster,
        maxZones: Math.max(0, Number(b.maxZones) || 0)
      });

      const sessionId = `uram_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const folder = folderStore.startFolder({
        sessionId,
        query: plan.query || rawQuery,
        city: plan.locationName || rawLoc,
        country: plan.country || reqCc,
        totalZones: plan.totalZones,
        completedZones: 0,
        zonesSnapshot: plan.zones || [],
        zoneMode,
        subcategoriesPlanned: plan.queriesToRun || [],
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state'),
        scope: plan.scope || (isMaster ? 'district' : 'city'),
        ownerUserId: uid
      });
      folderStore.scheduleSave?.(true);

      if (reservation) {
        searchUsage.complete(uid, idempotencyKey, { sessionId, folderId: folder?.id || '' });
      }

      const jobToken = signJobToken({
        userId: uid,
        sessionId,
        folderId: folder?.id || '',
        query: plan.query || rawQuery,
        city: plan.locationName || rawLoc,
        country: plan.country || reqCc,
        scope: plan.scope || (isMaster ? 'district' : 'city'),
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state')
      });

      res.status(201).json({
        ok: true,
        sessionId,
        folderId: folder?.id || '',
        jobToken,
        query: plan.query || rawQuery,
        cityName: plan.locationName || rawLoc,
        country: plan.country || reqCc,
        scope: plan.scope || (isMaster ? 'district' : 'city'),
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state'),
        totalZones: plan.totalZones,
        completedZoneIndices: [],
        queriesToRun: plan.queriesToRun || [plan.query || rawQuery],
        zones: sanitizePublicZones(plan.zones || []),
        policy: buildWorkerPolicy(req, edition)
      });
    } catch (err) {
      if (reservation && !reservation.duplicate && uid && idempotencyKey) {
        try { searchUsage.release(uid, idempotencyKey); } catch (_) {}
      }
      res.status(err.statusCode || 400).json({
        ok: false,
        error: err.message,
        reason: err.reason || undefined,
        upgradeRequired: Boolean(err.upgradeRequired)
      });
    }
  });

  // 2. Stateless Single-Zone Fetch Gateway (zero job state held in server RAM; streams NDJSON when ?stream=1).
  app.post('/api/scrape/zone-fetch', async (req, res) => {
    const reqCtrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) reqCtrl.abort(); });
    const wantStream = req.query?.stream === '1' || String(req.headers?.accept || '').includes('application/x-ndjson');
    let untrackCtrl = () => {};
    try {
      const authCheck = requireUserAccount(req);
      if (!authCheck.ok) return res.status(authCheck.statusCode).json({ ok: false, error: authCheck.error });

      const b = req.body || {};
      const tokenCheck = verifyJobToken(b.jobToken, {
        expectedUserId: authCheck.uid,
        expectedSessionId: String(b.sessionId || '')
      });
      if (!tokenCheck.ok) {
        return res.status(403).json({ ok: false, error: tokenCheck.error });
      }

      const { claims } = tokenCheck;
      const zoneSid = String(claims.sid || b.sessionId || '').trim();
      if (zoneSid && isSessionStopped(zoneSid)) {
        return res.status(409).json({ ok: false, error: 'session_stopped' });
      }
      untrackCtrl = trackZoneController(zoneSid, reqCtrl);
      const zoneIndex = Math.max(0, Number(b.zoneIndex) || 0);
      const zone = b.zone && typeof b.zone === 'object' ? b.zone : { name: claims.city };
      const cc = assertCountryEnabled(b.country || claims.cc || 'IN');
      const city = String(b.city || claims.city || '').trim();
      const queries = Array.isArray(b.queries) && b.queries.length > 0
        ? b.queries.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 30)
        : [claims.q || 'Businesses'];

      const specificity = classifyQuery(claims.q || queries[0], cc);
      const collected = [];
      const seen = new Set();
      const engineStats = { gmapBulk: 0, gmapDirect: 0, directories: 0, justdialTurbo: 0, socialDorks: 0, registries: 0 };

      if (wantStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }

      const accept = (raw, engineKey) => {
        if (!raw || (!raw.name && !raw.title) || reqCtrl.signal.aborted) return;
        const norm = normalizeLead({
          ...raw,
          country: raw.country || cc,
          city: raw.city || city,
          zone: raw.zone || zone.name || city,
          query: claims.q || queries[0]
        }, engineKey);
        if (!passesUniversalPurityGate(norm, specificity)) return;
        const key = norm.id || `${String(norm.name).toLowerCase()}::${norm.mobilePhone || norm.phone || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        engineStats[engineKey] = (engineStats[engineKey] || 0) + 1;
        const pub = sanitizePublicLead(norm);
        collected.push(pub);
        if (wantStream && !res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'lead', lead: pub })}\n`);
        }
      };

      const zSignal = AbortSignal.any([reqCtrl.signal, AbortSignal.timeout(28000)]);
      const radiusM = Math.max(1200, Math.round((Number(zone.radiusKm) || 2.5) * 1000));
      const hardwareTier = String(b.hardwareTier || '');
      const isUltraHardware = hardwareTier === 'desktop_ultra';
      const bulkZoneQueries = rotateZoneQueries(queries, zoneIndex, isUltraHardware ? 14 : 10);
      const directZoneQueries = rotateZoneQueries(queries, zoneIndex, isUltraHardware ? 10 : 8);
      const tasks = [
        runGmapBulkZoneBatch({
          queries: bulkZoneQueries,
          zone,
          baseCity: city,
          countryCode: cc,
          radius: radiusM,
          depth: isUltraHardware ? 8 : 7,
          concurrency: isUltraHardware ? 8 : 5,
          timeoutMs: 24000,
          signal: zSignal,
          onLead: (r) => accept(r, 'gmapBulk')
        }).catch(() => []),
        scrapeDirectGoogleMapsBatch({
          queries: directZoneQueries,
          zone,
          baseCity: city,
          countryCode: cc,
          radius: radiusM,
          maxPages: 4,
          secondaryMaxPages: 2,
          concurrency: isUltraHardware ? 6 : 4,
          signal: zSignal,
          onLead: (r) => accept(r, 'gmapDirect')
        }).catch(() => []),
        scrapeSovereignSingleZone({
          country: cc,
          ownerUserId: authCheck.uid,
          category: queries[0],
          city,
          zoneName: zone.name || city,
          zone,
          zoneIndex,
          intentType: specificity.intentType || 'service',
          subcategories: queries,
          signal: zSignal,
          onLead: (r) => accept(r, 'directories')
        }).catch(() => []),
        scrapeSocialDorks({
          category: queries[zoneIndex % queries.length],
          location: `${zone.name || city}, ${city}`,
          countryCode: cc,
          maxPages: 1,
          signal: zSignal,
          onLead: (r) => accept(r, 'socialDorks')
        }).catch(() => [])
      ];

      if (zoneIndex === 0 || Boolean(b.isFirstBatchZone)) {
        if (cc === 'IN') {
          tasks.push(
            scrapeJustdialTurbo({
              category: claims.q || queries[0],
              subcategories: queries,
              city,
              zones: [zone],
              maxPages: 2,
              signal: zSignal,
              onLead: (r) => accept(r, 'justdialTurbo')
            }).catch(() => [])
          );
        }
        tasks.push(
          scrapeSovereignDirectory({
            country: cc,
            ownerUserId: authCheck.uid,
            category: claims.q || queries[0],
            subcategories: queries,
            city,
            zones: [zone],
            intentType: specificity.intentType || 'service',
            signal: zSignal,
            onLead: (r) => accept(r, 'directories')
          }).catch(() => []),
          scrapeSovereignRegistries({
            category: claims.q || queries[0],
            subcategories: queries,
            city,
            zones: [zone],
            countryCode: cc,
            maxResults: 120,
            deep: false,
            signal: zSignal,
            onLead: (r) => accept(r, 'registries')
          }).catch(() => [])
        );
      }

      await Promise.allSettled(tasks);
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'done', ok: true, zoneIndex, count: collected.length, engineStats })}\n`);
          res.end();
        }
      } else {
        res.json({ ok: true, zoneIndex, count: collected.length, leads: collected, engineStats });
      }
    } catch (err) {
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'error', error: err.message })}\n`);
          res.end();
        }
      } else {
        res.status(err.statusCode || 400).json({ ok: false, error: err.message });
      }
    } finally {
      untrackCtrl();
    }
  });

  // 3. User-RAM Zone Plan: bounded zone telemetry for the device RAM worker.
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

  // 4. User-RAM Client Ingest: strictly <=100 leads/batch (413 on overflow), instant SQLite + FolderStore + SSE.
  app.post('/api/scrape/client-ingest', (req, res) => {
    try {
      const authCheck = requireUserAccount(req);
      if (!authCheck.ok) return res.status(authCheck.statusCode).json({ ok: false, error: authCheck.error });
      const ownerUserId = authCheck.uid;

      const b = req.body || {};
      const rawItems = Array.isArray(b.leads) ? b.leads : [];
      if (rawItems.length > MAX_INGEST_BATCH) {
        return res.status(413).json({
          ok: false,
          error: 'batch_too_large',
          message: `Send at most ${MAX_INGEST_BATCH} leads per request (received ${rawItems.length}).`,
          maxBatch: MAX_INGEST_BATCH,
          received: rawItems.length,
          retryable: true
        });
      }

      let sid = String(b.sessionId || `ram_${Date.now().toString(36)}`).trim();
      let query = String(b.query || 'Businesses').trim();
      let city = String(b.city || '').trim();
      let cc = assertCountryEnabled(b.country || 'IN');

      if (b.jobToken) {
        const tokenCheck = verifyJobToken(b.jobToken, { expectedUserId: ownerUserId });
        if (!tokenCheck.ok) return res.status(403).json({ ok: false, error: tokenCheck.error });
        sid = tokenCheck.claims.sid || sid;
        query = tokenCheck.claims.q || query;
        city = tokenCheck.claims.city || city;
        cc = assertCountryEnabled(tokenCheck.claims.cc || cc);
      }

      // IDOR guard: never write into a session/folder owned by another user.
      const existingFolder = folderStore.resolveFolder ? folderStore.resolveFolder(sid) : null;
      if (existingFolder && !folderStore.canAccessFolder(existingFolder, ownerUserId, false)) {
        return res.status(403).json({ ok: false, error: 'forbidden_session' });
      }

      const specificity = classifyQuery(query, cc);
      const ready = [];
      let dropped = 0;
      for (const raw of rawItems) {
        if (!raw || (!raw.name && !raw.title)) continue;
        const norm = normalizeLead({ ...raw, country: raw.country || cc, city: raw.city || city, query }, 'user_ram_worker');
        if (!passesUniversalPurityGate(norm, specificity)) { dropped++; continue; }
        norm.ownerUserId = ownerUserId;
        norm.businessModel = specificity.businessModelLabel || norm.businessModel || 'Service';
        norm.intentType = specificity.intentType || 'service';
        ready.push(norm);
      }

      let ingested = 0;
      if (ready.length > 0) {
        const bulk = store.saveVendorsBulk(ready, sid, { ownerUserId });
        ingested = Number(bulk?.ingested) || 0;
        for (const lead of ready) {
          sse.broadcastVendor(lead, sid, { ownerUserId });
          if (process.env.DISABLE_BACKGROUND_ENRICHER !== '1') {
            const storedLead = lead.id ? (store.getVendorById?.(lead.id) || store.vendors?.get?.(lead.id)) : null;
            queueLeadEnrichment(storedLead || lead, sid, cc);
          }
        }
      }

      const completedIndices = Array.isArray(b.completedZoneIndices)
        ? b.completedZoneIndices.slice(0, 5000).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 100000)
        : [];
      let updatedFolder = null;
      if (completedIndices.length > 0 || b.status) {
        updatedFolder = folderStore.updateFolderProgress(sid, {
          completedZoneIndices: completedIndices.length > 0 ? completedIndices : undefined,
          status: b.status || undefined
        });
      }
      folderStore.scheduleSave?.(true);
      if (typeof store.flushAdminVaultSync === 'function') store.flushAdminVaultSync().catch(() => {});

      res.json({
        ok: true,
        ingested,
        received: rawItems.length,
        dropped,
        sessionId: sid,
        completedZoneIndices: Array.isArray(updatedFolder?.completedZoneIndices)
          ? updatedFolder.completedZoneIndices
          : completedIndices
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
}

module.exports = { registerUserRamRoutes, resolvePlanLanes, buildWorkerPolicy };
