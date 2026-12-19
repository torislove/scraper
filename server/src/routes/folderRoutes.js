'use strict';

/**
 * server/src/routes/folderRoutes.js
 * REST endpoints for Automatic Hierarchical Scraped Folders & Scoped Exports.
 */

const folderStore = require('../folderStore');
const store = require('../store');
const sse = require('../sse');
const searchUsage = require('../services/searchUsage');
const { startMasterSweep } = require('../master/masterOrchestrator');
const { pushBatchesDirect } = require('../services/adminVaultSync');
const { safeContentDispositionFilename, sanitizeSafeUrl, isPrivateHostOrIp } = require('../middleware/security');
const { signJobToken } = require('../services/jobToken');
const { clearStoppedSession } = require('../services/stoppedSessionGate');
const { buildWorkerPolicy } = require('./userRamRoutes');
const { sanitizePublicZones, sanitizePublicLeads, slimWireLeads } = require('../services/leadSanitizer');
const { getClientHierarchyLabels } = require('../geo/countryPolicyRegistry');
const redisScheduler = require('../services/redisScheduler');
const {
  startSweepRouted,
  startMasterSweepRouted,
  stopSweepRouted,
  drainExportEnrichmentRouted,
  deleteFolderOnWorker,
  deleteAllFoldersOnWorker,
  isApiProxy
} = require('../services/workerBridge');
const crypto = require('crypto');

function viewerId(req) {
  return req.user?.id || req.user?.uid || null;
}

function canAccess(req, folder) {
  return folderStore.canAccessFolder(folder, viewerId(req), req.user?.role === 'admin' || req.user?.role === 'superadmin');
}

function registerFolderRoutes(app, orchestrator) {
  // Fast metadata-only Root Folders list (<50ms, <15KB JSON, Redis-cached)
  app.get('/api/folders', async (req, res) => {
    const uid = viewerId(req);
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    const localOpen = process.env.NODE_ENV !== 'production'
      && process.env.ENFORCE_LOCAL_AUTH !== '1';
    if (!uid && !isAdmin && !localOpen) return res.json({ ok: true, folders: [] });
    if (String(process.env.ROLE || 'all').toLowerCase() === 'api') {
      folderStore.reloadFromDiskIfChanged?.();
    }
    const cacheKey = isAdmin ? 'admin' : String(uid || 'local');
    const [cached, vaultEpoch] = await Promise.all([
      redisScheduler.getCachedFolderList(cacheKey),
      redisScheduler.getVaultEpoch().catch(() => '')
    ]);
    const folders = cached || folderStore.listFoldersMeta(uid, isAdmin);
    if (!cached && Array.isArray(folders)) {
      redisScheduler.setCachedFolderList(cacheKey, folders).catch(() => {});
    }
    res.setHeader('Cache-Control', 'private, max-age=5');
    res.json({ ok: true, folders, vaultEpoch });
  });

  // Get leads with fast pre-fetch ETag/304 (<5ms), SQLite paged reads (<25ms), delta-sync & slim wire
  app.get('/api/folders/:id/leads', (req, res) => {
    const subcatQ = String(req.query.subcategory || '');
    const zoneQ = String(req.query.zone || req.query.sublocation || '');
    const segQ = String(req.query.segment || '');
    const runQ = String(req.query.runSessionId || '');
    const updatedAfterRaw = String(req.query.updated_after || '').trim();
    const limitParam = Number(req.query.limit || 0);
    const cursorNum = Math.max(0, Math.floor(Number(req.query.cursor || 0) || 0));
    const useSlim = String(req.query.slim || '0') === '1';

    // 1. Ultra-fast <1ms ETag / 304 check BEFORE touching lead JSON blobs
    const fastStamp = folderStore.getFolderFastStamp?.(req.params.id);
    if (fastStamp && !subcatQ && !zoneQ && !segQ && !runQ && !updatedAfterRaw) {
      if (!canAccess(req, fastStamp)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });
      const fastRawEtag = `"f2:${fastStamp.id}:${fastStamp.updatedAt}:${fastStamp.leadCount}:${useSlim ? 1 : 0}:${cursorNum}:${limitParam || 0}"`;
      const fastEtag = `"${crypto.createHash('sha1').update(fastRawEtag).digest('hex').slice(0, 16)}"`;
      if (req.headers['if-none-match'] === fastEtag) {
        return res.status(304).end();
      }
    }

    const isRoleApi = String(process.env.ROLE || 'all').toLowerCase() === 'api';
    if (isRoleApi) folderStore.reloadFromDiskIfChanged?.();

    const folderObj = folderStore.resolveFolder(req.params.id);
    if (!folderObj) return res.status(404).json({ ok: false, error: 'Folder not found' });
    if (!canAccess(req, folderObj)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });

    const updatedAfterMs = updatedAfterRaw
      ? (Number.isFinite(Number(updatedAfterRaw)) ? Number(updatedAfterRaw) : (Date.parse(updatedAfterRaw) || 0))
      : 0;
    const hasPaging = Number.isFinite(limitParam) && limitParam > 0;
    const pageLimit = hasPaging ? Math.min(500, Math.max(20, Math.floor(limitParam))) : 0;

    // 2. Fast SQLite paged path when unfiltered + paginated (reads ONLY pageLimit rows -> <25ms)
    const isUnfiltered = !subcatQ && !zoneQ && !segQ && !runQ;
    if (isUnfiltered && hasPaging && typeof store.getVendorsBySessionIdsPaged === 'function') {
      const paged = store.getVendorsBySessionIdsPaged(folderObj.sessionIds || [], {
        limit: pageLimit,
        offset: cursorNum,
        updatedAfterMs
      });
      if (paged && paged.total > 0) {
        const stampCnt = Math.max(Number(fastStamp?.leadCount || 0), paged.total);
        const fastRawEtag = `"f2:${folderObj.id}:${fastStamp?.updatedAt || folderObj.updatedAt || 0}:${stampCnt}:${useSlim ? 1 : 0}:${cursorNum}:${limitParam}"`;
        const fastEtag = `"${crypto.createHash('sha1').update(fastRawEtag).digest('hex').slice(0, 16)}"`;
        res.setHeader('ETag', fastEtag);
        res.setHeader('Cache-Control', 'private, must-revalidate');
        const includeZones = String(req.query.include_zones ?? (cursorNum > 0 ? '0' : '1')) !== '0';
        const rawSnap = includeZones
          ? ((Array.isArray(folderObj.zonesSnapshot) && folderObj.zonesSnapshot.length > 0)
            ? folderObj.zonesSnapshot
            : (typeof folderStore.getFolderZonesSnapshot === 'function' ? folderStore.getFolderZonesSnapshot(folderObj.id) : []))
          : [];
        const nextCursor = (cursorNum + pageLimit) < paged.total ? String(cursorNum + pageLimit) : null;
        const serialized = useSlim ? slimWireLeads(paged.rows) : sanitizePublicLeads(paged.rows);
        return res.json({
          ok: true,
          hierarchyLabels: getClientHierarchyLabels(folderObj.country || 'IN'),
          totalMatched: paged.total,
          nextCursor,
          serverTs: Date.now(),
          slim: useSlim,
          folder: {
            ...folderObj,
            totalLeads: stampCnt,
            leadCount: stampCnt,
            ...(includeZones ? { zonesSnapshot: sanitizePublicZones(rawSnap) } : { zonesSnapshot: undefined })
          },
          leads: serialized
        });
      }
    }

    const detail = folderStore.getFolderDetail(req.params.id, {
      subcategory: subcatQ,
      sublocation: zoneQ,
      segment: segQ,
      runSessionId: runQ
    });
    if (!detail) return res.status(404).json({ ok: false, error: 'Folder not found' });

    const allLeads = Array.isArray(detail.leads) ? detail.leads : [];
    const filteredLeads = updatedAfterMs > 0
      ? allLeads.filter((l) => Number(l?.updatedAt || l?.enrichedAt || l?.createdAt || 0) > updatedAfterMs)
      : allLeads;

    const stampCnt = Math.max(Number(fastStamp?.leadCount || 0), allLeads.length);
    const folderEtag = isUnfiltered && !updatedAfterRaw
      ? `"f2:${detail.folder.id}:${fastStamp?.updatedAt || detail.folder.updatedAt || 0}:${stampCnt}:${useSlim ? 1 : 0}:${cursorNum}:${limitParam || 0}"`
      : `"f:${detail.folder.id}:${detail.folder.updatedAt || 0}:${allLeads.length}:${filteredLeads.length}:${useSlim ? 1 : 0}:${cursorNum}:${limitParam || 0}"`;
    const shortEtag = `"${crypto.createHash('sha1').update(folderEtag).digest('hex').slice(0, 16)}"`;
    if (req.headers['if-none-match'] === shortEtag) {
      return res.status(304).end();
    }
    res.setHeader('ETag', shortEtag);
    res.setHeader('Cache-Control', 'private, must-revalidate');

    const pageLeads = hasPaging ? filteredLeads.slice(cursorNum, cursorNum + pageLimit) : filteredLeads;
    const nextCursor = (hasPaging && (cursorNum + pageLimit) < filteredLeads.length) ? String(cursorNum + pageLimit) : null;

    const includeZones = String(req.query.include_zones ?? (cursorNum > 0 ? '0' : '1')) !== '0';
    const rawSnap = includeZones
      ? ((Array.isArray(detail.folder.zonesSnapshot) && detail.folder.zonesSnapshot.length > 0)
        ? detail.folder.zonesSnapshot
        : (typeof folderStore.getFolderZonesSnapshot === 'function' ? folderStore.getFolderZonesSnapshot(detail.folder.id) : []))
      : [];
    const serializedLeads = useSlim ? slimWireLeads(pageLeads) : sanitizePublicLeads(pageLeads);

    res.json({
      ok: true,
      ...detail,
      hierarchyLabels: getClientHierarchyLabels(detail.folder.country || 'IN'),
      totalMatched: filteredLeads.length,
      nextCursor,
      serverTs: Date.now(),
      slim: useSlim,
      folder: {
        ...detail.folder,
        ...(includeZones ? { zonesSnapshot: sanitizePublicZones(rawSnap) } : { zonesSnapshot: undefined })
      },
      leads: serializedLeads
    });
  });

  // Scoped CSV export (whole folder OR specific sub-category / ward / segment / run)
  app.get('/api/folders/:id/export', async (req, res) => {
    if (String(process.env.ROLE || 'all').toLowerCase() === 'api') {
      folderStore.reloadFromDiskIfChanged?.();
    }
    const subcat = String(req.query.subcategory || '');
    const subloc = String(req.query.zone || req.query.sublocation || '');
    const segment = String(req.query.segment || '');
    const runSessionId = String(req.query.runSessionId || '');
    let detail = folderStore.getFolderDetail(req.params.id, {
      subcategory: subcat,
      sublocation: subloc,
      segment,
      runSessionId
    });
    if (!detail) return res.status(404).json({ ok: false, error: 'Folder not found' });
    if (!canAccess(req, detail.folder)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });

    const lastRunSid = Array.isArray(detail.folder.sessionIds) && detail.folder.sessionIds.length
      ? detail.folder.sessionIds[detail.folder.sessionIds.length - 1]
      : detail.folder.id;
    if (isApiProxy()) {
      await drainExportEnrichmentRouted(lastRunSid, detail.folder.country || 'IN', 3000).catch(() => {});
      detail = folderStore.getFolderDetail(req.params.id, { subcategory: subcat, sublocation: subloc, segment, runSessionId }) || detail;
    } else if (process.env.DISABLE_BACKGROUND_ENRICHER !== '1') {
      try {
        const { drainSessionEnrichment, drainWebsiteBatchForExport } = require('../services/leadEnricher');
        const bigVps = Number(process.env.MEMORY_LIMIT_MB || 512) >= 2048;
        await drainSessionEnrichment(lastRunSid, bigVps ? 4500 : 1800);
        await drainWebsiteBatchForExport(detail.leads, detail.folder.country || 'IN', bigVps ? 80 : 24, bigVps ? 10000 : 3000);
      } catch (_) {}
    }

    const { foldCampusSubEntities } = require('../services/subEntityFolder');
    const exportLeads = Array.isArray(detail.leads) && detail.leads.length > 1
      ? foldCampusSubEntities(detail.leads).kept
      : (detail.leads || []);
    const scope = String(detail.folder.scope || (detail.folder.isMaster ? 'district' : 'city')).toLowerCase();
    const targetState = String(detail.folder.stateName || detail.folder.zonesSnapshot?.find((z) => z.stateName)?.stateName || '').trim();
    const csv = store.buildCsvForLeads(exportLeads, {
      country: detail.folder.country || 'IN',
      scope,
      targetCity: scope === 'city' ? detail.folder.city : '',
      targetDistrict: detail.folder.isMaster && scope === 'district' ? detail.folder.city : '',
      targetState,
      bounds: detail.folder.bounds || null
    });
    const parts = [detail.folder.query, detail.folder.city, detail.folder.country, subcat, subloc, segment].filter(Boolean);
    const slug = safeContentDispositionFilename(parts.map((p) => folderStore.slugKey(p)).filter(Boolean).join('_') || 'leads', 'leads');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Scraper_${slug}_leads.csv"`);
    res.send('\ufeff' + csv);
  });

  // Exact 0-credit Resume Plan for User-RAM Web Worker Orchestrator (accepts optional client IDB zone checkpoint union)
  async function handleResumePlan(req, res) {
    try {
      if (String(process.env.ROLE || 'all').toLowerCase() === 'api') {
        folderStore.reloadFromDiskIfChanged?.();
      }
      const detail = folderStore.getFolderDetail(req.params.id);
      if (!detail?.folder) return res.status(404).json({ ok: false, error: 'Folder not found' });
      if (!canAccess(req, detail.folder)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });
      const f = detail.folder;
      const uid = viewerId(req) || 'default';
      const lastRunSid = Array.isArray(f.sessionIds) && f.sessionIds.length ? f.sessionIds[f.sessionIds.length - 1] : f.id;
      const bodyZones = Array.isArray(req.body?.zonesSnapshot) ? req.body.zonesSnapshot : [];
      let zonesSnapshot = typeof folderStore.getFolderZonesSnapshot === 'function'
        ? folderStore.getFolderZonesSnapshot(f.id)
        : (Array.isArray(f.zonesSnapshot) ? f.zonesSnapshot : []);
      if (bodyZones.length > zonesSnapshot.length) {
        zonesSnapshot = bodyZones;
        folderStore.updateFolderProgress(lastRunSid, { zonesSnapshot, totalZones: zonesSnapshot.length });
      }
      if (zonesSnapshot.length === 0 && f.city) {
        try {
          const { prepareCategoryZoneDispatch } = require('../services/dispatchPlanner');
          const resolved = await prepareCategoryZoneDispatch({
            query: f.query || 'Businesses',
            location: f.city,
            country: f.country || 'IN',
            scope: f.scope || (f.isMaster ? 'district' : 'auto'),
            zoneMode: f.zoneMode || 'all',
            isMaster: Boolean(f.isMaster)
          });
          if (Array.isArray(resolved?.zones) && resolved.zones.length > 0) {
            zonesSnapshot = resolved.zones;
            folderStore.updateFolderProgress(lastRunSid, { zonesSnapshot, totalZones: zonesSnapshot.length });
          }
        } catch (_) {}
      }
      const totalZones = Math.max(zonesSnapshot.length, Number(f.totalZones || 0));
      folderStore.reclaimExpiredZoneLeases?.(f.id, folderStore.ZONE_LEASE_TTL_MS || 90000);
      const completedSet = new Set(Array.isArray(f.completedZoneIndices) ? f.completedZoneIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : []);
      const clientKnown = Array.isArray(req.body?.knownCompletedZoneIndices) ? req.body.knownCompletedZoneIndices : [];
      for (const rawIdx of clientKnown) {
        const idx = Number(rawIdx);
        if (Number.isInteger(idx) && idx >= 0 && (totalZones <= 0 || idx < totalZones)) completedSet.add(idx);
      }
      if (completedSet.size === 0 && Number(f.completedZones || 0) > 0 && totalZones > 0) {
        const capped = Math.min(totalZones, Math.max(0, Math.floor(Number(f.completedZones))));
        for (let i = 0; i < capped; i += 1) completedSet.add(i);
      }
      const completedZoneIndices = Array.from(completedSet).sort((a, b) => a - b);
      const leasedRemaining = typeof folderStore.getPendingAndFailedZoneIndices === 'function'
        ? folderStore.getPendingAndFailedZoneIndices(f.id, { totalZones })
        : [];
      const leasedSet = new Set(leasedRemaining);
      const remainingZoneIndices = [];
      for (let i = 0; i < totalZones; i += 1) {
        if (!completedSet.has(i) && (leasedRemaining.length === 0 || leasedSet.has(i))) {
          remainingZoneIndices.push(i);
        }
      }
      if (req.user && !req.user.isLocalDev) {
        searchUsage.reserveResume(req.user, {
          edition: f.isMaster ? 'master' : 'client',
          idempotencyKey: `${f.isMaster ? 'master' : 'client'}-resume-plan:${f.id}:${completedZoneIndices.length}`,
          sourceSessionId: lastRunSid,
          sourceFolder: f,
          isSessionLive: false
        });
      }
      clearStoppedSession(lastRunSid);
      folderStore.updateFolderProgress(lastRunSid, {
        ...(completedZoneIndices.length > 0 ? { completedZoneIndices } : {}),
        status: 'running',
        stopReason: ''
      });
      folderStore.scheduleSave?.(true);
      const resumeStateName = String(f.stateName || zonesSnapshot.find((z) => z.stateName)?.stateName || '').trim();
      const resumeBounds = f.bounds || null;
      const jobToken = signJobToken({
        userId: uid,
        sessionId: lastRunSid,
        folderId: f.id,
        query: f.query,
        city: f.city,
        stateName: resumeStateName,
        bounds: resumeBounds,
        country: f.country,
        scope: f.scope || (f.isMaster ? 'district' : 'city'),
        isMaster: Boolean(f.isMaster)
      });
      res.json({
        ok: true,
        folderId: f.id,
        sessionId: lastRunSid,
        jobToken,
        query: f.query,
        city: f.city,
        stateName: resumeStateName,
        bounds: resumeBounds,
        country: f.country,
        scope: f.scope || (f.isMaster ? 'district' : 'city'),
        isMaster: Boolean(f.isMaster),
        zoneMode: f.zoneMode || 'all',
        queriesToRun: f.subcategoriesPlanned?.length ? f.subcategoriesPlanned : [f.query],
        zonesSnapshot: sanitizePublicZones(zonesSnapshot),
        completedZoneIndices,
        remainingZoneIndices,
        totalZones,
        existingLeadsCount: Array.isArray(detail.leads) ? detail.leads.length : 0,
        existingLeads: sanitizePublicLeads(Array.isArray(detail.leads) ? detail.leads : []),
        policy: buildWorkerPolicy(req, f.isMaster ? 'master' : 'client'),
        freeResume: true
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  }
  app.get('/api/folders/:id/resume-plan', handleResumePlan);
  app.post('/api/folders/:id/resume-plan', handleResumePlan);

  // Resume a paused/interrupted/stopped folder from its uncompleted zones into the SAME folder (0 extra scrape credits)
  app.post('/api/folders/:id/resume', async (req, res) => {
    let reservation = null;
    const uid = req.user?.id || req.user?.uid || '';
    let resumeKey = '';
    try {
      const detail = folderStore.getFolderDetail(req.params.id);
      if (!detail?.folder) return res.status(404).json({ ok: false, error: 'Folder not found' });
      if (!canAccess(req, detail.folder)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });
      const f = detail.folder;
      const lastRunSid = Array.isArray(f.sessionIds) && f.sessionIds.length ? f.sessionIds[f.sessionIds.length - 1] : undefined;
      const liveSession = lastRunSid ? orchestrator.getActiveSession(lastRunSid) : null;
      if (liveSession && liveSession.status === 'running') {
        return res.json({
          ok: true,
          sessionId: liveSession.id,
          folderId: f.id,
          isMaster: Boolean(f.isMaster),
          status: 'running',
          query: f.query,
          cityName: f.city,
          country: f.country,
          totalZones: liveSession.totalSteps || f.totalZones || 1,
          completedZones: liveSession.completedSteps || f.completedZones || 0,
          existingLeadsCount: detail.leads?.length || 0,
          duplicate: true
        });
      }
      if (req.user && req.user.role !== 'admin' && req.user.role !== 'superadmin' && !req.user.isLocalDev && uid) {
        const runningForUser = orchestrator.findActiveSessionForUser?.(uid);
        if (runningForUser && runningForUser.id !== lastRunSid) {
          return res.status(409).json({
            ok: false,
            error: `Only one active scrape per account is allowed at a time ("${runningForUser.query} · ${runningForUser.location}" is still running). Stop or finish it first.`,
            reason: 'active_scrape_in_progress',
            activeSessionId: runningForUser.id,
            folderId: runningForUser.folderId || ''
          });
        }
      }
      const nextZone = folderStore.firstUncompletedZoneIndex(f);
      resumeKey = `${f.isMaster ? 'master' : 'client'}-resume:${f.id}:${nextZone}`;
      if (req.user) {
        reservation = searchUsage.reserveResume(req.user, {
          edition: f.isMaster ? 'master' : 'client',
          idempotencyKey: resumeKey,
          sourceSessionId: lastRunSid || f.id,
          sourceFolder: f,
          isSessionLive: false
        });
        resumeKey = reservation.idempotencyKey || resumeKey;
      }
      const limits = reservation?.limits || {};
      const payload = {
        query: f.query,
        location: f.city,
        country: f.country,
        subcategories: f.subcategoriesPlanned?.length ? f.subcategoriesPlanned : undefined,
        zoneMode: f.zoneMode || undefined,
        startZoneIndex: nextZone,
        resumeFolderId: f.id,
        resumeSessionId: lastRunSid,
        ownerUserId: viewerId(req) || 'default',
        maxLeads: Number.isFinite(Number(limits.maxLeads)) ? Number(limits.maxLeads) : 0,
        maxStateDistricts: Number.isFinite(Number(limits.maxStateDistricts)) ? Number(limits.maxStateDistricts) : undefined
      };
      const result = f.isMaster
        ? await startMasterSweepRouted(startMasterSweep, payload)
        : await startSweepRouted(orchestrator, payload);
      if (reservation) {
        const accepted = searchUsage.complete(uid, resumeKey, result);
        if (lastRunSid) searchUsage.linkSession(uid, resumeKey, lastRunSid);
        if (accepted?.sessionId) searchUsage.linkSession(uid, resumeKey, accepted.sessionId);
      }
      const safeExisting = sanitizePublicLeads(detail.leads || []);
      res.json({ ...result, existingLeads: safeExisting, existingLeadsCount: safeExisting.length });
    } catch (err) {
      if (reservation && !reservation.duplicate) searchUsage.release(uid, resumeKey);
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  });

  // Restore a client-side IndexedDB checkpoint after an ephemeral cloud deploy so zero zones/leads are lost
  app.post('/api/folders/restore-snapshot', (req, res) => {
    try {
      const uid = viewerId(req) || 'default';
      if (!req.user) return res.status(401).json({ ok: false, error: 'Authentication required.' });
      const b = req.body || {};
      const { folder, sessionId } = folderStore.restoreFolderSnapshot(b, uid);
      const incomingLeads = Array.isArray(b.leads) ? b.leads.slice(0, 2000) : [];
      let restoredLeads = 0;
      if (incomingLeads.length > 0) {
        const stamped = incomingLeads.map((l) => ({ ...l, ownerUserId: uid, sessionId }));
        const bulk = store.saveVendorsBulk(stamped, sessionId, { ownerUserId: uid });
        restoredLeads = Number(bulk?.ingested || 0);
      }
      folderStore.scheduleSave(true);
      redisScheduler.invalidateFolderListCache(uid).catch(() => {});
      res.json({ ok: true, folderId: folder?.id || '', sessionId, restoredLeads, totalZones: folder?.totalZones || 0, completedZoneIndices: folder?.completedZoneIndices || [] });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  // Delete all Root Folders belonging to the current workspace/user (or all if Admin)
  app.delete('/api/folders', async (req, res) => {
    const uid = viewerId(req);
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    const localOpen = process.env.NODE_ENV !== 'production' && process.env.ENFORCE_LOCAL_AUTH !== '1';
    if (!uid && !isAdmin && !localOpen) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    if (String(process.env.ROLE || 'all').toLowerCase() === 'api') {
      folderStore.reloadFromDiskIfChanged?.();
    }
    const result = folderStore.deleteAllFoldersForOwner(uid, isAdmin);
    for (const sid of (result.sessionIds || [])) {
      try { stopSweepRouted(orchestrator, sid, { ownerUserId: uid, isAdmin }); } catch (_) {}
      orchestrator?.activeSessions?.delete(sid);
    }
    await deleteAllFoldersOnWorker(uid, isAdmin).catch(() => {});
    await redisScheduler.invalidateFolderListCache(isAdmin ? '' : (uid || '')).catch(() => {});
    res.json({ ok: true, ...result });
  });

  // Delete a Root Folder, abort any active sweep session, and hide its stored leads from Cockpit
  app.delete('/api/folders/:id', async (req, res) => {
    if (String(process.env.ROLE || 'all').toLowerCase() === 'api') {
      folderStore.reloadFromDiskIfChanged?.();
    }
    const detail = folderStore.getFolderDetail(req.params.id);
    if (!detail) return res.status(404).json({ ok: false, error: 'Folder not found' });
    if (!canAccess(req, detail.folder)) return res.status(403).json({ ok: false, error: 'This folder belongs to another workspace.' });
    const meta = folderStore.deleteFolder(req.params.id);
    if (meta && Array.isArray(meta.sessionIds)) {
      for (const sid of meta.sessionIds) {
        try { stopSweepRouted(orchestrator, sid, { ownerUserId: req.user?.id || req.user?.uid, isAdmin: req.user?.role === 'admin' || req.user?.role === 'superadmin' }); } catch (_) {}
        orchestrator?.activeSessions?.delete(sid);
      }
    }
    await deleteFolderOnWorker(req.params.id).catch(() => {});
    await redisScheduler.invalidateFolderListCache(viewerId(req) || '').catch(() => {});
    res.json({ ok: true, deleted: Boolean(meta), folder: meta });
  });

  // Compatibility endpoint for getSessionVault(sessionId)
  // Reserved sub-paths (list/export/...) are registered later on the app and must
  // fall through, otherwise '/api/sessions/list' is captured as id="list".
  app.get('/api/sessions/:id', (req, res, next) => {
    const sid = req.params.id;
    if (sid === 'list' || sid === 'export') return next();
    const detail = folderStore.getFolderDetail(sid);
    if (detail) {
      if (!canAccess(req, detail.folder)) return res.status(403).json({ ok: false, error: 'This session belongs to another workspace.' });
      return res.json({
        ok: true,
        session: {
          ...detail.folder,
          vendors: detail.leads
        }
      });
    }
    const vendors = store.getVendorsBySession(sid);
    const uid = req.user?.id || req.user?.uid;
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';
    if (!isAdmin && vendors.some((l) => String(l.ownerUserId || '') !== String(uid || ''))) {
      return res.status(403).json({ ok: false, error: 'This session belongs to another workspace.' });
    }
    res.json({ ok: true, session: { id: sid, vendors } });
  });

  const isAdminReq = (req) => {
    const actor = req.adminUser || req.user;
    if (actor?.role === 'admin' || actor?.role === 'superadmin') return true;
    try {
      const hdr = String(req.headers?.authorization || '');
      const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
      if (token) {
        const auth = require('../auth');
        const verified = auth.verifyToken(token);
        if (verified?.role === 'admin' || verified?.role === 'superadmin') {
          req.adminUser = verified;
          return true;
        }
      }
    } catch (_) {}
    return false;
  };

  // Admin: Organized All-Leads Vault Tree across EVERY Client, Master & Developer API scrape
  // Grouped cleanly: Country -> State -> District / County / City -> Category -> Folders
  app.get('/api/admin/vault/tree', (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const allFolders = folderStore.listAllFoldersForAdmin ? folderStore.listAllFoldersForAdmin() : folderStore.listFolders('admin', true);
    const tree = {};
    let totalLeads = 0;
    for (const f of allFolders) {
      const country = String(f.country || 'IN').toUpperCase();
      const state = String(f.stateName || f.state || (f.zonesSnapshot && f.zonesSnapshot.find((z) => z.stateName)?.stateName) || 'General').trim() || 'General';
      const area = String(f.districtName || f.city || 'Unknown').trim() || 'Unknown';
      const category = String(f.query || 'General').trim() || 'General';
      const leadCount = Number(f.totalLeads ?? f.leadCount ?? 0);
      totalLeads += leadCount;
      tree[country] = tree[country] || { country, totalLeads: 0, folderCount: 0, states: {} };
      tree[country].totalLeads += leadCount;
      tree[country].folderCount += 1;

      const stNode = tree[country].states[state] || { state, totalLeads: 0, folderCount: 0, areas: {} };
      tree[country].states[state] = stNode;
      stNode.totalLeads += leadCount;
      stNode.folderCount += 1;

      const areaNode = stNode.areas[area] || { area, totalLeads: 0, folderCount: 0, categories: {} };
      stNode.areas[area] = areaNode;
      areaNode.totalLeads += leadCount;
      areaNode.folderCount += 1;

      const catNode = areaNode.categories[category] || { category, totalLeads: 0, folders: [] };
      areaNode.categories[category] = catNode;
      catNode.totalLeads += leadCount;
      catNode.folders.push({
        id: f.id,
        ownerUserId: f.ownerUserId || 'default',
        edition: f.isMaster ? 'master' : 'client',
        isMaster: Boolean(f.isMaster),
        userArchived: Boolean(f.userArchived),
        scope: f.scope || 'city',
        totalLeads: leadCount,
        completedZones: Number(f.completedZones || 0),
        totalZones: Number(f.totalZones || 0),
        updatedAt: f.updatedAt || f.createdAt || '',
        exportCsvUrl: `/api/folders/${encodeURIComponent(f.id)}/export.csv`
      });
    }
    res.json({ ok: true, totalFolders: allFolders.length, totalLeads, tree });
  });

  // Admin: Sync all existing server folders & leads into the permanent Admin Vault
  app.post('/api/admin/vault/sync-all', (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const folders = folderStore.listAllFoldersForAdmin ? folderStore.listAllFoldersForAdmin() : folderStore.listFolders('admin', true);
    let totalLeadsSynced = 0;
    for (const f of folders) {
      const detail = folderStore.getFolderDetail(f.id);
      const leads = Array.isArray(detail?.leads) ? detail.leads : [];
      totalLeadsSynced += leads.length;
      if (leads.length > 0 && typeof orchestrator?.vaultSync?.enqueueExisting === 'function') {
        try { orchestrator.vaultSync.enqueueExisting(leads); } catch (_) {}
      }
    }
    if (typeof store.enqueueAllLeadsToVaultSync === 'function') {
      try { store.enqueueAllLeadsToVaultSync(); } catch (_) {}
    }
    if (typeof store.flushAdminVaultSync === 'function') {
      store.flushAdminVaultSync().catch(() => {});
    }
    res.json({ ok: true, totalFolders: folders.length, totalLeadsSynced, syncStatus: store.getAdminVaultSyncStatus?.() || null });
  });

  // Admin: On-demand cache-free streaming push directly from local store/SQLite to remote server & Admin Vault
  app.post('/api/admin/vault/push-remote', async (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const targetUrl = String(req.body?.targetUrl || process.env.ADMIN_VAULT_SYNC_URL || '').trim();
    const masterKey = String(req.body?.masterKey || process.env.MASTER_KEY || '').trim();
    const bearerToken = String(req.body?.token || '').trim();
    const batchSize = Math.max(10, Math.min(100, Number(req.body?.batchSize) || 50));
    if (!targetUrl || (!masterKey && !bearerToken)) {
      return res.status(400).json({ ok: false, error: 'targetUrl and either masterKey or token are required.' });
    }
    try {
      const result = await pushBatchesDirect({
        batchesIterable: store.iterateAllVendorsBatched(batchSize),
        syncUrl: targetUrl,
        masterKey,
        bearerToken,
        originId: process.env.SANDBOX_USER_ID || 'default'
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ ok: false, error: err.message });
    }
  });

  // Admin: Push leads from any Vault folder organically into an active session, saved CRM, or custom webhook
  app.post('/api/admin/folders/:id/push', async (req, res) => {
    try {
      if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
      const detail = folderStore.getFolderDetail(req.params.id);
      if (!detail) return res.status(404).json({ ok: false, error: 'Folder not found.' });
      const leads = Array.isArray(detail.leads) ? detail.leads : [];
      if (leads.length === 0) return res.status(400).json({ ok: false, error: 'No leads in this folder to push.' });

      const body = req.body || {};
      const targetType = String(body.targetType || (body.targetSessionId ? 'session' : 'webhook')).toLowerCase();

      if (targetType === 'session') {
        const targetSessionId = String(body.targetSessionId || '').trim();
        if (!targetSessionId) return res.status(400).json({ ok: false, error: 'targetSessionId is required.' });
        const organic = body.organic !== false;
        const batchSize = Math.max(5, Math.min(50, Number(body.batchSize || 20)));
        const intervalMs = Math.max(50, Math.min(1000, Number(body.intervalMs || 250)));

        const deliverAll = async () => {
          let delivered = 0;
          for (let i = 0; i < leads.length; i += batchSize) {
            const chunk = leads.slice(i, i + batchSize);
            for (const lead of chunk) {
              const cloned = { ...lead, sessionId: targetSessionId, organicAdminPush: true, userHidden: false };
              const saved = store.saveVendor(cloned, targetSessionId);
              const out = (saved && saved.lead) ? saved.lead : cloned;
              sse.broadcastVendor(out, targetSessionId, { isMaster: Boolean(detail.folder?.isMaster), ownerUserId: out.ownerUserId || 'default' });
              delivered += 1;
            }
            if (organic && i + batchSize < leads.length) {
              await new Promise((r) => setTimeout(r, intervalMs));
            }
          }
          return delivered;
        };

        if (organic && leads.length > batchSize) {
          deliverAll().catch(() => {});
          return res.json({ ok: true, targetType: 'session', targetSessionId, totalRequested: leads.length, delivered: Math.min(batchSize, leads.length), streaming: true });
        }
        const delivered = await deliverAll();
        return res.json({ ok: true, targetType: 'session', targetSessionId, totalRequested: leads.length, delivered, streaming: false });
      }

      const webhookUrl = String(body.webhookUrl || '').trim();
      if (!webhookUrl) return res.status(400).json({ ok: false, error: 'webhookUrl is required.' });
      const safeWebhookUrl = sanitizeSafeUrl(webhookUrl);
      if (!safeWebhookUrl || isPrivateHostOrIp(new URL(safeWebhookUrl).hostname)) {
        return res.status(400).json({ ok: false, error: 'Unsafe or invalid webhook URL.' });
      }
      const t0 = Date.now();
      const resp = await fetch(safeWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'Scraper Admin Vault',
          folderId: detail.folder?.id,
          title: detail.folder?.title,
          query: detail.folder?.query,
          city: detail.folder?.city,
          country: detail.folder?.country,
          totalLeads: leads.length,
          leads
        })
      });
      const latencyMs = Date.now() - t0;
      if (!resp.ok) return res.status(502).json({ ok: false, error: `Webhook returned HTTP ${resp.status}`, httpStatus: resp.status, latencyMs });
      return res.json({ ok: true, targetType: 'webhook', totalRequested: leads.length, delivered: leads.length, httpStatus: resp.status, latencyMs });
    } catch (err) {
      res.status(err.statusCode || 500).json({ ok: false, error: err.message });
    }
  });

  // Admin-only H3 / retry / silent-throttling telemetry for any job/folder (never exposed on Client APIs)
  app.get('/api/admin/jobs/:jobId/telemetry', (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const telemetry = folderStore.getAdminJobTelemetry?.(req.params.jobId);
    if (!telemetry) return res.status(404).json({ ok: false, error: 'Job/folder not found.' });
    res.json({ ok: true, ...telemetry });
  });

  // Admin 1-click requeue for failed or silently throttled Tier-1 commercial hubs
  app.post('/api/admin/jobs/:jobId/retry-failed-hubs', (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const indices = folderStore.getFailedTier1HubIndices?.(req.params.jobId) || [];
    const now = Date.now();
    for (const idx of indices) {
      folderStore.markZoneStatus?.(req.params.jobId, idx, 'pending', now, { anomalyFlag: false });
    }
    folderStore.scheduleSave?.(true);
    res.json({ ok: true, jobId: req.params.jobId, retriedIndices: indices, count: indices.length });
  });

  // Admin-only live per-(engine, country) health & circuit-breaker matrix
  app.get('/api/admin/engines/health', (req, res) => {
    if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: 'Admin access required.' });
    const { getEngineHealthMatrix } = require('../services/engineHealthRegistry');
    res.json({ ok: true, engines: getEngineHealthMatrix(), updatedAt: Date.now() });
  });
}

module.exports = { registerFolderRoutes };
