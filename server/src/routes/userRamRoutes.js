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
const { passesGeoBoundaryGate, unpackCompactBounds, packCompactBounds } = require('../services/geoBoundaryGate');
const { parseAddress } = require('../services/addressParser');
const { resolveCanonicalSubcategory } = require('../services/canonicalSubcategory');
const { runBoundedSecondary, claimUniqueHubForSession } = require('../services/zoneEngineSpeed');
const { recordEngineResult } = require('../services/engineHealthRegistry');
const { planZoneEngineDispatch } = require('../engines/engineRouter');
const scrapeSandbox = require('../services/scrapeSandbox');
const redisScheduler = require('../services/redisScheduler');
const turboLeaseCoordinator = require('../services/turboLeaseCoordinator');
const workerBridge = require('../services/workerBridge');
const { foldCampusSubEntities } = require('../services/subEntityFolder');
const { snapLeadsToCleanZonesBatch, requestH3SubdivisionZones } = require('../services/localityMapper');

const { runGmapBulkZoneBatch } = require('../engines/gmapBulk');
const { scrapeDirectGoogleMapsBatch } = require('../engines/gmapDirect');
const { scrapeSovereignSingleZone, scrapeSovereignDirectory } = require('../engines/directories');
const { scrapeJustdialTurbo } = require('../engines/justdial');
const { scrapeSocialDorks } = require('../engines/socialDork');
const { scrapeSovereignRegistries } = require('../engines/registries');
const { queueLeadEnrichment } = require('../services/leadEnricher');

const PLAN_RAM_LANES = { starter: 12, pro: 16, enterprise: 24, premium_server: 32 };
const DEFAULT_RAM_LANES = 12;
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

function isCompactServerRuntime() {
  const memMb = Number(process.env.MEMORY_LIMIT_MB || 512);
  const hasSeparateSidecar = Boolean(process.env.TLS_SIDECAR_URL && !/127\.0\.0\.1|localhost/.test(process.env.TLS_SIDECAR_URL));
  return Boolean(process.env.NODE_ENV === 'production') && memMb <= 768 && !hasSeparateSidecar;
}

function buildWorkerPolicy(req, edition) {
  const maxLanes = resolvePlanLanes(req.user);
  const compactServer = isCompactServerRuntime();
  const memMb = Number(process.env.MEMORY_LIMIT_MB || 512);
  const targetCloudLanes = compactServer ? 3 : (memMb >= 3800 ? 14 : (memMb >= 2048 ? 10 : 6));
  const serverFetchLanes = Math.min(targetCloudLanes, maxLanes);
  return {
    version: POLICY_VERSION,
    edition,
    source: 'plan-ram-lanes',
    maxLanes,
    lanes: maxLanes,
    serverFetchLanes,
    paused: false
  };
}

function requireUserAccount(req) {
  const uid = String(req.user?.id || req.user?.uid || '').trim();
  const isProdRuntime = Boolean(process.env.NODE_ENV === 'production');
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
      const executionMode = String(b.executionMode || 'user_ram').toLowerCase() === 'sandbox_server' ? 'sandbox_server' : 'user_ram';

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

      if (executionMode === 'sandbox_server') {
        const srvRun = await scrapeSandbox.launchServerSandboxSweep({
          ownerUserId: uid,
          query: rawQuery,
          location: rawLoc,
          country: reqCc,
          scope,
          zoneMode,
          subcategories: Array.isArray(b.subcategories) ? b.subcategories : undefined,
          isMaster
        });
        const sid = srvRun?.sessionId || srvRun?.runId || `sbx_${Date.now().toString(36)}`;
        const sandbox = scrapeSandbox.createScrapeSandbox({
          ownerUserId: uid,
          sessionId: sid,
          folderId: srvRun?.folderId || '',
          query: rawQuery,
          location: rawLoc,
          country: reqCc,
          isMaster,
          totalZones: Number(srvRun?.totalZones || srvRun?.zones?.length || 0),
          executionMode: 'sandbox_server'
        });
        if (reservation) searchUsage.complete(uid, idempotencyKey, { sessionId: sid, folderId: srvRun?.folderId || '' });
        return res.status(201).json({
          ok: true,
          executionMode: 'sandbox_server',
          sandboxId: sandbox.sandboxId,
          sessionId: sid,
          runId: sid,
          folderId: srvRun?.folderId || '',
          query: srvRun?.query || rawQuery,
          cityName: srvRun?.cityName || rawLoc,
          country: reqCc,
          scope,
          isMaster,
          totalZones: Number(srvRun?.totalZones || srvRun?.zones?.length || 0),
          zones: sanitizePublicZones(srvRun?.zones || []),
          policy: buildWorkerPolicy(req, edition)
        });
      }

      const locationMeta = b.locationMeta && typeof b.locationMeta === 'object' ? b.locationMeta : null;
      const plan = await prepareCategoryZoneDispatch({
        query: rawQuery,
        subcategories: Array.isArray(b.subcategories) ? b.subcategories : [],
        location: rawLoc,
        country: reqCc,
        scope,
        zoneMode,
        selectedZones: Array.isArray(b.selectedZones) ? b.selectedZones : undefined,
        isMaster,
        locationMeta,
        maxZones: Math.max(0, Number(b.maxZones) || 0)
      });

      const sessionId = `uram_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const folder = folderStore.startFolder({
        sessionId,
        query: plan.query || rawQuery,
        city: plan.locationName || rawLoc,
        stateName: plan.stateName || '',
        districtName: plan.districtName || '',
        hqCity: plan.hqCity || '',
        bounds: plan.bounds || null,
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
        stateName: plan.stateName || '',
        bounds: plan.bounds || null,
        country: plan.country || reqCc,
        scope: plan.scope || (isMaster ? 'district' : 'city'),
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state')
      });

      const sandbox = scrapeSandbox.createScrapeSandbox({
        ownerUserId: uid,
        sessionId,
        folderId: folder?.id || '',
        query: plan.query || rawQuery,
        location: plan.locationName || rawLoc,
        country: plan.country || reqCc,
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state'),
        totalZones: plan.totalZones,
        executionMode: 'user_ram'
      });

      res.status(201).json({
        ok: true,
        executionMode: 'user_ram',
        sandboxId: sandbox.sandboxId,
        sessionId,
        folderId: folder?.id || '',
        jobToken,
        query: plan.query || rawQuery,
        cityName: plan.locationName || rawLoc,
        stateName: plan.stateName || '',
        hqCity: plan.hqCity || '',
        bounds: packCompactBounds(plan.bounds),
        country: plan.country || reqCc,
        scope: plan.scope || (isMaster ? 'district' : 'city'),
        isMaster: Boolean(isMaster || plan.scope === 'district' || plan.scope === 'state'),
        progressiveHydrating: Boolean(plan.progressiveHydrating),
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

  // 2. Stateless Single-Zone Fetch Gateway (proxies heavy misses to scraper-worker on ROLE=api).
  app.post('/api/scrape/zone-fetch', (req, res) => handleZoneFetchInternal(req, res, { skipWorkerProxy: false }));
  registerUserRamTailRoutes(app);
}

async function handleZoneFetchInternal(req, res, { overrideUid = '', skipWorkerProxy = false } = {}) {
    const reqCtrl = new AbortController();
    const hardTimeoutMs = Math.min(42000, Math.max(250, Number(process.env.ZONE_FETCH_TIMEOUT_MS || 38000)));
    let timedOut = false;
    let leaseSid = '';
    let leaseIdx = -1;
    let settledStatus = 'pending';
    let zoneMeta = {};
    let zoneEmittedCount = 0;
    let zoneRetryCount = 0;
    let fairSlot = null;
    const hardTimer = setTimeout(() => {
      timedOut = true;
      try { reqCtrl.abort(new Error('zone_fetch_timeout')); } catch (_) {}
    }, hardTimeoutMs);
    res.on('close', () => { if (!res.writableEnded) reqCtrl.abort(new Error('client_closed')); });
    const wantStream = req.query?.stream === '1' || String(req.headers?.accept || '').includes('application/x-ndjson');
    let untrackCtrl = () => {};
    try {
      const authCheck = overrideUid ? { ok: true, uid: overrideUid } : requireUserAccount(req);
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
      const zoneIndex = Math.max(0, Number(b.zoneIndex) || 0);
      leaseSid = zoneSid;
      leaseIdx = zoneIndex;
      const folderRow = zoneSid && folderStore.resolveFolder ? folderStore.resolveFolder(zoneSid) : null;
      const snapZone = (folderRow && Array.isArray(folderRow.zonesSnapshot)) ? folderRow.zonesSnapshot[zoneIndex] : null;
      const rawZone = b.zone && typeof b.zone === 'object' ? b.zone : { name: claims.city };
      const zone = snapZone ? { ...snapZone, ...rawZone } : rawZone;
      zoneMeta = zone;
      const cc = assertCountryEnabled(b.country || claims.cc || 'IN');
      const city = String(b.city || claims.city || '').trim();
      const targetState = String(claims.st || zone.stateName || b.stateName || '').trim();
      const targetScope = String(claims.scope || zone.stage || (claims.m ? 'district' : 'city')).toLowerCase();
      const targetBounds = unpackCompactBounds(claims.b || b.bounds);
      const queries = Array.isArray(b.queries) && b.queries.length > 0
        ? b.queries.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 30)
        : [claims.q || 'Businesses'];

      // 1ms Cross-User Shared Redis Zone Cache hit (runs right on scraper-api before touching worker!)
      const zoneCacheKey = redisScheduler.buildZoneCacheKey({
        country: cc,
        city: zone.searchLocation || city,
        category: claims.q || queries[0],
        zone: zone.name || city
      });
      const cachedZone = await redisScheduler.getCachedZoneLeads(zoneCacheKey);
      if (Array.isArray(cachedZone) && cachedZone.length > 0) {
        const cleanCached = cachedZone.map((item) => sanitizePublicLead(item?.raw || item)).filter(Boolean);
        if (wantStream) {
          res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();
          for (const lead of cleanCached) {
            if (res.writableEnded) break;
            res.write(`${JSON.stringify({ type: 'lead', lead })}\n`);
          }
          if (!res.writableEnded) {
            res.write(`${JSON.stringify({ type: 'done', ok: true, zoneIndex, count: cleanCached.length, timedOut: false, cached: true, needsSubdivision: false, engineStats: { cacheHit: cleanCached.length } })}\n`);
            res.end();
          }
        } else {
          res.json({ ok: true, zoneIndex, count: cleanCached.length, leads: cleanCached, timedOut: false, cached: true, needsSubdivision: false, engineStats: { cacheHit: cleanCached.length } });
        }
        settledStatus = 'completed';
        zoneEmittedCount = cleanCached.length;
        return;
      }

      // On ROLE=api, offload heavy zone execution to dedicated 12 GiB scraper-worker over private Docker network!
      if (!skipWorkerProxy && workerBridge.isApiProxy()) {
        const proxied = await workerBridge.proxyZoneFetchToWorker(req, res, { authUid: authCheck.uid, wantStream });
        if (proxied) {
          settledStatus = 'completed';
          return;
        }
      }

      if (zoneSid) {
        folderStore.leaseZone?.(zoneSid, zoneIndex);
        redisScheduler.touchJobLease(zoneSid, { ownerUserId: authCheck.uid, isMaster: Boolean(claims.m) }).catch(() => {});
      }
      untrackCtrl = trackZoneController(zoneSid, reqCtrl);

      // Acquire weighted fair multi-user zone slot (28 global, 8/user under load, 16 burst when idle)
      fairSlot = await redisScheduler.acquireFairSlot('zone', authCheck.uid, { signal: reqCtrl.signal, maxWaitMs: 14000 });
      if (!fairSlot?.acquired) {
        return res.status(429).json({ ok: false, error: 'scheduler_busy', retryable: true });
      }

      const specificity = classifyQuery(claims.q || queries[0], cc);
      const collected = [];
      const cacheCollected = [];
      const deferredPhoneless = [];
      let emittedCount = 0;
      const seen = new Set();
      const engineStats = { gmapBulk: 0, gmapDirect: 0, directories: 0, justdialTurbo: 0, socialDorks: 0, registries: 0 };

      if (wantStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }

      const emitAccepted = (norm, engineKey) => {
        const key = norm.id || `${String(norm.name).toLowerCase()}::${norm.mobilePhone || norm.phone || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        engineStats[engineKey] = (engineStats[engineKey] || 0) + 1;
        const pub = sanitizePublicLead(norm);
        emittedCount += 1;
        zoneEmittedCount = emittedCount;
        if (cacheCollected.length < 500) cacheCollected.push(pub);
        if (wantStream && !res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'lead', lead: pub })}\n`);
        } else {
          collected.push(pub);
        }
      };

      const accept = (raw, engineKey) => {
        if (!raw || (!raw.name && !raw.title) || reqCtrl.signal.aborted) return;
        const norm = normalizeLead({
          ...raw,
          country: raw.country || cc,
          city: raw.city || city,
          zone: raw.zone || zone.name || city,
          query: claims.q || queries[0]
        }, engineKey);
        if (!passesGeoBoundaryGate(norm, { country: cc, targetCity: city, targetState, scope: targetScope, bounds: targetBounds }).ok) return;
        if (!passesUniversalPurityGate(norm, specificity)) return;
        const zoneLow = String(zone.name || '').toLowerCase();
        const cityLow = String(norm.city || '').toLowerCase();
        if (!norm.city || cityLow === zoneLow || (targetScope === 'state' && cityLow === city.toLowerCase())) {
          const parsedAddr = parseAddress(norm.address || '', cc);
          const zoneHub = String(zone.searchLocation || zone.districtName || '').split(',')[0].replace(/\s+district$/i, '').trim();
          if (parsedAddr.city) norm.city = parsedAddr.city;
          else if (zoneHub) norm.city = zoneHub;
        }
        if (!norm.state && targetState) norm.state = targetState;
        const resolvedSub = resolveCanonicalSubcategory(norm, specificity, claims.q || queries[0], norm.matchedSubcategory || norm.subcategory);
        if (resolvedSub) {
          norm.matchedSubcategory = resolvedSub;
          norm.subcategory = resolvedSub;
        }
        const maxPhonelessQueue = isCompactServerRuntime() ? 4 : 12;
        if (!norm.phone && !norm.mobilePhone && !norm.landlinePhone && deferredPhoneless.length < maxPhonelessQueue && (engineKey === 'directories' || engineKey === 'socialDorks' || engineKey === 'registries')) {
          deferredPhoneless.push({ norm, engineKey });
          return;
        }
        emitAccepted(norm, engineKey);
      };

      const zSignal = AbortSignal.any([reqCtrl.signal, AbortSignal.timeout(Math.min(26000, hardTimeoutMs))]);
      const stageLow = String(zone.stage || targetScope || '').toLowerCase();
      const stageMinRadius = stageLow === 'mandals' || stageLow === 'villages' ? 5500 : (stageLow === 'towns' ? 4200 : 2200);
      const radiusM = Math.max(stageMinRadius, Math.min(12000, Math.round((Number(zone.radiusKm) || 2.5) * 1000)));
      const hardwareTier = String(b.hardwareTier || '');
      const compactServer = isCompactServerRuntime();
      const isUltraHardware = !compactServer && hardwareTier === 'desktop_ultra';
      const isInnerCoreZone = zoneIndex < 16 || stageLow === 'hq_wards' || (Number.isFinite(Number(zone.radiusKm)) && Number(zone.radiusKm) <= 1.8);
      const dispatchPlan = planZoneEngineDispatch({
        category: claims.q || queries[0],
        queries,
        zoneIndex,
        countryCode: cc,
        specificity,
        compactServer,
        isUltraHardware,
        isInnerCoreZone
      });
      const zoneHubCity = String(zone.searchLocation || zone.districtName || '').split(',')[0].replace(/\s+district$/i, '').trim() || city;
      const tasks = [
        runGmapBulkZoneBatch({
          queries: dispatchPlan.bulkQueries,
          zone,
          baseCity: city,
          countryCode: cc,
          radius: radiusM,
          depth: compactServer ? 5 : (isUltraHardware ? 7 : 6),
          concurrency: compactServer ? 3 : (isUltraHardware ? 8 : 6),
          timeoutMs: 22000,
          signal: zSignal,
          onLead: (r) => accept(r, 'gmapBulk')
        }).catch(() => []),
        scrapeDirectGoogleMapsBatch({
          queries: dispatchPlan.directQueries,
          zone,
          baseCity: city,
          countryCode: cc,
          radius: radiusM,
          maxPages: compactServer ? 3 : 5,
          secondaryMaxPages: compactServer ? 2 : 3,
          concurrency: compactServer ? 3 : (isUltraHardware ? 6 : 5),
          signal: zSignal,
          onLead: (r) => accept(r, 'gmapDirect')
        }).catch(() => []),
        runBoundedSecondary(zoneSid, 'directories', zSignal, 8500, (sig, hit) =>
          scrapeSovereignSingleZone({
            country: cc,
            ownerUserId: authCheck.uid,
            category: queries[0],
            city: zoneHubCity,
            zoneName: zone.name || zoneHubCity,
            zone,
            zoneIndex,
            intentType: specificity.intentType || 'service',
            subcategories: queries,
            signal: sig,
            onLead: (r) => { hit(); accept(r, 'directories'); }
          })
        ),
        ...(dispatchPlan.runSocialDorks ? [
          runBoundedSecondary(zoneSid, 'socialDorks', zSignal, 5500, (sig, hit) =>
            scrapeSocialDorks({
              category: queries[zoneIndex % queries.length],
              location: (!zone.name || zone.placeTag === 'sector' || zone.source === 'polygon_grid' || /·|\bsector\b/i.test(zone.name))
                ? zoneHubCity
                : `${zone.name}, ${zoneHubCity}`,
              countryCode: cc,
              maxPages: 1,
              signal: sig,
              onLead: (r) => { hit(); accept(r, 'socialDorks'); }
            })
          )
        ] : [])
      ];

      const jdZoneKey = `${zoneHubCity}|${String(zone.name || zoneIndex).trim().toLowerCase()}`;
      const isJdZoneTrigger = zoneIndex === 0 || Boolean(b.isFirstBatchZone) || claimUniqueHubForSession(zoneSid, 'jdZones', jdZoneKey, 6);
      const isRegHubTrigger = zoneIndex === 0 || Boolean(b.isFirstBatchZone) || claimUniqueHubForSession(zoneSid, 'regHubs', zoneHubCity, 25);
      if (isJdZoneTrigger && cc === 'IN') {
        tasks.push(
          runBoundedSecondary(zoneSid, 'justdialTurbo', zSignal, 12000, (sig, hit) =>
            scrapeJustdialTurbo({
              category: claims.q || queries[0],
              subcategories: queries,
              city: zoneHubCity,
              district: zone.districtName || '',
              stateName: targetState,
              targetBounds,
              zones: [zone],
              maxPages: 3,
              signal: sig,
              onLead: (r) => { hit(); accept(r, 'justdialTurbo'); }
            })
          )
        );
      }
      if (isRegHubTrigger) {
        tasks.push(
          runBoundedSecondary(zoneSid, 'directoriesFull', zSignal, 9000, (sig, hit) =>
            scrapeSovereignDirectory({
              country: cc,
              ownerUserId: authCheck.uid,
              category: claims.q || queries[0],
              subcategories: queries,
              city: zoneHubCity,
              district: zone.districtName || '',
              bounds: targetBounds,
              zones: [zone],
              intentType: specificity.intentType || 'service',
              signal: sig,
              onLead: (r) => { hit(); accept(r, 'directories'); }
            })
          ),
          runBoundedSecondary(zoneSid, 'registries', zSignal, 12000, (sig, hit) =>
            scrapeSovereignRegistries({
              category: claims.q || queries[0],
              subcategories: queries,
              city: zoneHubCity,
              zones: [zone],
              countryCode: cc,
              maxResults: 200,
              maxPages: 12,
              deep: false,
              signal: sig,
              onLead: (r) => { hit(); accept(r, 'registries'); }
            })
          )
        );
      }

      let tier1RetryCount = 0;
      const isTier1Hub = Boolean(Number(zone.hubTier) === 1 || zone.source === 'curated');
      const runEnginesAndRescue = async () => {
        await Promise.allSettled(tasks);
        // Silent Throttling / Zero-Hit Anomaly Guard: retry suspiciously quiet Tier-1 commercial hubs once
        if (isTier1Hub && emittedCount < 5 && !reqCtrl.signal.aborted && !timedOut) {
          tier1RetryCount = 1;
          zoneRetryCount = 1;
          if (leaseSid && leaseIdx >= 0) {
            folderStore.markZoneStatus?.(leaseSid, leaseIdx, 'retry_backoff', Date.now(), {
              retryCount: 1,
              hitCount: emittedCount,
              isTier1Hub: true,
              anomalyFlag: true,
              h3Cell: zone.h3Cell || zone.internalTileId || undefined,
              tileDepth: zone.tileDepth || 0
            });
          }
          const jitterMs = 650 + Math.floor(Math.random() * 650);
          await new Promise((r) => setTimeout(r, jitterMs));
          if (!reqCtrl.signal.aborted) {
            await scrapeDirectGoogleMapsBatch({
              queries: dispatchPlan.directQueries.slice(0, 2),
              zone,
              baseCity: city,
              countryCode: cc,
              radius: Math.max(radiusM, 2400),
              maxPages: 4,
              secondaryMaxPages: 2,
              concurrency: 2,
              signal: AbortSignal.any([reqCtrl.signal, AbortSignal.timeout(7000)]),
              onLead: (r) => accept(r, 'gmapDirect')
            }).catch(() => []);
          }
        }
        if (deferredPhoneless.length > 0) {
          if (!reqCtrl.signal.aborted) {
            try {
              const { lookupPlaceInGoogleMaps } = require('../engines/gmapDirect');
              await Promise.race([
                Promise.allSettled(deferredPhoneless.map(async (item) => {
                  if (reqCtrl.signal.aborted) return;
                  const found = await lookupPlaceInGoogleMaps({
                    name: item.norm.name,
                    locality: item.norm.locality || item.norm.area || zone.name,
                    city: item.norm.city || zoneHubCity,
                    lat: item.norm.lat ?? zone.lat ?? null,
                    lng: item.norm.lng ?? zone.lng ?? null,
                    country: cc
                  }).catch(() => null);
                  if (found && (found.phone || found.mobilePhone || found.landlinePhone)) {
                    item.norm.phone = found.phone || item.norm.phone;
                    item.norm.mobilePhone = found.mobilePhone || item.norm.mobilePhone;
                    item.norm.landlinePhone = found.landlinePhone || item.norm.landlinePhone;
                    item.norm.mobileVerified = found.mobileVerified || item.norm.mobileVerified;
                    item.norm.isMobile = Boolean(found.isMobile || item.norm.isMobile);
                    item.norm.whatsappLink = found.whatsappLink || item.norm.whatsappLink;
                    item.norm.whatsappAvailable = Boolean(found.whatsappLink || found.mobilePhone || item.norm.whatsappAvailable);
                    item.norm.phones = Array.from(new Set([...(item.norm.phones || []), ...(found.phones || []), found.phone].filter(Boolean)));
                    item.norm.placeId = found.placeId || item.norm.placeId;
                    item.norm.mapsLink = found.mapsLink || item.norm.mapsLink;
                    item.norm.website = item.norm.website || found.website || '';
                  }
                })),
                new Promise((resolve) => setTimeout(resolve, isCompactServerRuntime() ? 2600 : 3800))
              ]);
            } catch (_) {}
          }
          for (const item of deferredPhoneless) emitAccepted(item.norm, item.engineKey);
        }
      };

      const abortPromise = new Promise((resolve) => {
        if (reqCtrl.signal.aborted) return resolve();
        reqCtrl.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      await Promise.race([runEnginesAndRescue(), abortPromise]);

      const isAnomaly = Boolean(isTier1Hub && emittedCount === 0 && !timedOut);
      if (reqCtrl.signal.aborted && !timedOut) {
        settledStatus = 'pending';
      } else if (isAnomaly) {
        settledStatus = 'retry_backoff';
      } else {
        settledStatus = timedOut ? 'pending' : 'completed';
      }

      const gmapTotal = (Number(engineStats.gmapBulk) || 0) + (Number(engineStats.gmapDirect) || 0);
      const needsSubdivision = Boolean(isInnerCoreZone && Number(zone.tileDepth || 0) < 1 && gmapTotal >= 45);
      let subdivisionZones = [];
      if (needsSubdivision && !timedOut && !reqCtrl.signal.aborted) {
        subdivisionZones = await requestH3SubdivisionZones(zone, {
          cityName: city,
          countryCode: cc,
          uniqueHits: gmapTotal,
          maxChildren: 4
        }).catch(() => []);
      }
      for (const [ek, cnt] of Object.entries(engineStats || {})) {
        recordEngineResult({ engine: ek, country: cc, leads: Number(cnt) || 0, tripCircuitOnEmpty: ek === 'justdialTurbo' || ek === 'socialDorks' });
      }
      if (!timedOut && cacheCollected.length > 0) {
        redisScheduler.setCachedZoneLeads(zoneCacheKey, cacheCollected).catch(() => {});
      }
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'done', ok: true, zoneIndex, count: emittedCount, timedOut, needsSubdivision, subdivisionZones, engineStats })}\n`);
          res.end();
        }
      } else if (!res.headersSent) {
        res.json({ ok: true, zoneIndex, count: collected.length, leads: collected, timedOut, needsSubdivision, subdivisionZones, engineStats });
      }
    } catch (err) {
      settledStatus = 'failed';
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'error', error: err.message, timedOut })}\n`);
          res.end();
        }
      } else if (!res.headersSent) {
        res.status(err.statusCode || 400).json({ ok: false, error: err.message, timedOut });
      }
    } finally {
      clearTimeout(hardTimer);
      untrackCtrl();
      if (fairSlot && typeof fairSlot.release === 'function') {
        try { await fairSlot.release(); } catch (_) {}
      }
      if (leaseSid && leaseIdx >= 0) {
        folderStore.markZoneStatus?.(leaseSid, leaseIdx, settledStatus, Date.now(), {
          retryCount: zoneRetryCount,
          hitCount: zoneEmittedCount,
          isTier1Hub: Boolean(Number(zoneMeta?.hubTier) === 1 || zoneMeta?.source === 'curated'),
          anomalyFlag: Boolean(Number(zoneMeta?.hubTier) === 1 && zoneEmittedCount === 0),
          h3Cell: zoneMeta?.h3Cell || zoneMeta?.internalTileId || undefined,
          tileDepth: zoneMeta?.tileDepth || 0
        });
      }
    }
}

function registerUserRamTailRoutes(app) {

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

  // 3b. Progressive Master State Hydration Poll (appends newly hydrated districts/towns/mandals)
  app.get('/api/scrape/master-hydrated', (req, res) => {
    try {
      const authCheck = requireUserAccount(req);
      if (!authCheck.ok) return res.status(authCheck.statusCode).json({ ok: false, error: authCheck.error });
      const sid = String(req.query.sessionId || '').trim();
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const cc = assertCountryEnabled(req.query.country || 'IN');
      const stateName = String(req.query.stateName || '').trim();
      const zoneTopologyStore = require('../geo/zoneTopologyStore');
      const stored = stateName ? zoneTopologyStore.getTerritory({ scope: 'state', country: cc, name: stateName }) : null;
      const fullZones = Array.isArray(stored?.allZones) ? stored.allZones : [];
      const stillHydrating = stored ? stored.source === 'wave0_instant' : true;
      if (sid && fullZones.length > 0 && folderStore.resolveFolder) {
        const folder = folderStore.resolveFolder(sid);
        if (folder && (!Array.isArray(folder.zonesSnapshot) || fullZones.length > folder.zonesSnapshot.length)) {
          folder.zonesSnapshot = fullZones;
          folder.totalZones = fullZones.length;
        }
      }
      res.json({
        ok: true,
        progressiveHydrating: stillHydrating,
        totalZones: fullZones.length,
        zones: sanitizePublicZones(fullZones.slice(offset, offset + 1200))
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // 4. User-RAM Client Ingest: strictly <=100 leads/batch (413 on overflow), instant SQLite + FolderStore + SSE.
  app.post('/api/scrape/client-ingest', async (req, res) => {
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
      let targetState = String(b.stateName || b.targetState || '').trim();
      let targetScope = String(b.scope || 'city').toLowerCase();
      let targetBounds = unpackCompactBounds(b.bounds);

      if (b.jobToken) {
        const tokenCheck = verifyJobToken(b.jobToken, { expectedUserId: ownerUserId });
        if (!tokenCheck.ok) return res.status(403).json({ ok: false, error: tokenCheck.error });
        sid = tokenCheck.claims.sid || sid;
        query = tokenCheck.claims.q || query;
        city = tokenCheck.claims.city || city;
        cc = assertCountryEnabled(tokenCheck.claims.cc || cc);
        targetState = tokenCheck.claims.st || targetState;
        targetScope = tokenCheck.claims.scope || targetScope;
        targetBounds = unpackCompactBounds(tokenCheck.claims.b) || targetBounds;
      }

      // IDOR guard: never write into a session/folder owned by another user.
      const existingFolder = folderStore.resolveFolder ? folderStore.resolveFolder(sid) : null;
      if (existingFolder && !folderStore.canAccessFolder(existingFolder, ownerUserId, false)) {
        return res.status(403).json({ ok: false, error: 'forbidden_session' });
      }
      if (!targetState && existingFolder) {
        targetState = String(existingFolder.stateName || existingFolder.zonesSnapshot?.find((z) => z.stateName)?.stateName || '').trim();
      }
      if (!targetBounds && existingFolder?.bounds) {
        targetBounds = unpackCompactBounds(existingFolder.bounds);
      }

      const specificity = classifyQuery(query, cc);
      const ready = [];
      let dropped = 0;
      for (const raw of rawItems) {
        if (!raw || (!raw.name && !raw.title)) continue;
        const norm = normalizeLead({ ...raw, country: raw.country || cc, city: raw.city || city, query }, 'user_ram_worker');
        if (!passesGeoBoundaryGate(norm, { country: cc, targetCity: city, targetState, scope: targetScope, bounds: targetBounds }).ok) {
          dropped++;
          continue;
        }
        if (!passesUniversalPurityGate(norm, specificity)) { dropped++; continue; }
        if (!norm.state && targetState) norm.state = targetState;
        const resolvedSub = resolveCanonicalSubcategory(norm, specificity, query, norm.matchedSubcategory || norm.subcategory);
        if (resolvedSub) {
          norm.matchedSubcategory = resolvedSub;
          norm.subcategory = resolvedSub;
        }
        norm.ownerUserId = ownerUserId;
        norm.businessModel = specificity.businessModelLabel || norm.businessModel || 'Service';
        norm.intentType = specificity.intentType || 'service';
        ready.push(norm);
      }

      const foldedReady = ready.length > 1 ? foldCampusSubEntities(ready).kept : ready;
      if (foldedReady.length > 0 && city) {
        const snapZones = Array.isArray(existingFolder?.zonesSnapshot) ? existingFolder.zonesSnapshot : [];
        await snapLeadsToCleanZonesBatch(foldedReady, { cityName: city, countryCode: cc, zones: snapZones }).catch(() => {});
      }
      let ingested = 0;
      if (foldedReady.length > 0) {
        const bulk = store.saveVendorsBulk(foldedReady, sid, { ownerUserId });
        ingested = Number(bulk?.ingested) || 0;
        // Flush SQLite WAL synchronously BEFORE pushing Redis enrich tasks so scraper-worker
        // never hits a 150ms write-buffer race and silently discards enriched contacts!
        try { store.flushSqliteWriteBuffer?.(); } catch (_) {}
        for (const lead of foldedReady) {
          sse.broadcastVendor(lead, sid, { ownerUserId });
        }
        if (process.env.DISABLE_BACKGROUND_ENRICHER !== '1') {
          setImmediate(() => {
            const ordered = [...foldedReady].sort((a, b) => ((a.website ? 0 : (a.phone || a.mobilePhone ? 2 : 1)) - (b.website ? 0 : (b.phone || b.mobilePhone ? 2 : 1))));
            for (const lead of ordered) {
              const storedLead = lead.id ? (store.getVendorById?.(lead.id) || store.vendors?.get?.(lead.id)) : null;
              queueLeadEnrichment(storedLead || lead, sid, cc);
            }
          });
        } else {
          // ROLE=api: enqueue ALL leads missing mobile, email, or ANY social to scraper-worker via Redis
          // Prioritize: (1) has website, (2) missing phone/mobile, (3) missing email/socials
          setImmediate(() => {
            const ordered = [...foldedReady].sort((a, b) => {
              const pa = (a.website ? 0 : (a.phone || a.mobilePhone ? 2 : 1));
              const pb = (b.website ? 0 : (b.phone || b.mobilePhone ? 2 : 1));
              return pa - pb;
            });
            for (const lead of ordered) {
              const hasMobile = Boolean(lead.mobilePhone || (lead.isMobile && lead.phone));
              const hasFullSocials = Boolean(lead.email && lead.instagram && lead.facebook && lead.linkedin && lead.youtube);
              if (hasMobile && hasFullSocials) continue;
              turboLeaseCoordinator.enqueueEnrichTask({
                sessionId: sid,
                ownerUserId,
                leadId: lead.id,
                website: lead.website || '',
                name: lead.name,
                locality: lead.locality || lead.area || '',
                city: lead.city || city,
                country: cc,
                placeId: lead.placeId || '',
                phone: lead.mobilePhone || lead.phone || '',
                isMobile: hasMobile,
                landlinePhone: lead.landlinePhone || ''
              }).catch(() => {});
            }
          });
        }
      }

      const completedIndices = Array.isArray(b.completedZoneIndices)
        ? b.completedZoneIndices.slice(0, 5000).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 100000)
        : [];
      const failedIndices = Array.isArray(b.failedZoneIndices)
        ? b.failedZoneIndices.slice(0, 5000).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 100000)
        : [];
      const terminalSet = new Set(['complete', 'completed', 'stopped', 'target_reached', 'error']);
      const isTerminal = terminalSet.has(String(b.status || '').toLowerCase());
      let updatedFolder = null;
      if (completedIndices.length > 0 || failedIndices.length > 0 || b.status) {
        updatedFolder = folderStore.updateFolderProgress(sid, {
          completedZoneIndices: completedIndices.length > 0 ? completedIndices : undefined,
          failedZoneIndices: failedIndices.length > 0 ? failedIndices : undefined,
          status: b.status || undefined
        });
        if (isTerminal) {
          scrapeSandbox.finalizeScrapeSandbox(sid, b.status);
        }
      }
      folderStore.scheduleSave?.(isTerminal);
      if (typeof store.flushAdminVaultSync === 'function') {
        setImmediate(() => { store.flushAdminVaultSync().catch(() => {}); });
      }

      const syncedFolder = updatedFolder || existingFolder || (folderStore.resolveFolder ? folderStore.resolveFolder(sid) : null);
      const sidsForCount = Array.isArray(syncedFolder?.sessionIds) && syncedFolder.sessionIds.length ? syncedFolder.sessionIds : [sid];
      const folderTotalLeads = typeof store.getSessionLeadCount === 'function'
        ? store.getSessionLeadCount(sidsForCount)
        : (typeof store.getVendorsBySessionIds === 'function' ? store.getVendorsBySessionIds(sidsForCount).length : ingested);

      res.json({
        ok: true,
        ingested,
        received: rawItems.length,
        dropped,
        sessionId: sid,
        folderTotalLeads,
        completedZoneIndices: Array.isArray(updatedFolder?.completedZoneIndices)
          ? updatedFolder.completedZoneIndices
          : completedIndices
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
}

module.exports = { registerUserRamRoutes, handleZoneFetchInternal, resolvePlanLanes, buildWorkerPolicy };
