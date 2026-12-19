'use strict';

try {
  require('dotenv').config();
  require('dotenv').config({ path: require('path').join(__dirname, '.env'), override: false });
} catch (_) { /* dotenv optional */ }

/**
 * server/index.js
 * Clean-slate entrypoint. Delegates directly to server/server.js.
 *
 * Process-level safety net: a single misbehaving engine callback, a rejected
 * promise in a third-party library, or a transient socket error must never take
 * down a live sweep (and with it every connected SSE client).
 */

const app = require('./server');
const ROLE = String(process.env.ROLE || 'all').trim().toLowerCase();
const PORT = process.env.PORT || (ROLE === 'worker' ? 5004 : 5002);

// Apply hardware-adaptive concurrency profile immediately on boot so scraper-worker
// and localhost dev NEVER stay stuck on 512 MB defaults (gmapBulk=2, gmapRpc=3, tls=8)!
try {
  const hwProfile = require('./src/services/hardwareSafety').getProfile();
  const conc = require('./src/services/concurrency');
  conc.applyResourceProfile(hwProfile);
  console.log(`[Boot:${ROLE}] Applied concurrency profile: tier=${hwProfile.tier} gb=${hwProfile.totalGb} gmapBulk=${conc.gmapBulkSemaphore.stats().limit} gmapRpc=${conc.gmapRpcSemaphore.stats().limit} tls=${conc.tlsSemaphore.stats().limit}`);
} catch (_) {}

let fatalCount = 0;

process.on('unhandledRejection', (reason) => {
  fatalCount += 1;
  const msg = process.env.DEBUG_SCRAPER === '1' && reason?.stack ? reason.stack : (reason?.message || String(reason || 'async_error'));
  console.error(`[Guard:${ROLE}] unhandledRejection #${fatalCount}:`, msg);
});

process.on('uncaughtException', (err) => {
  fatalCount += 1;
  const msg = process.env.DEBUG_SCRAPER === '1' && err?.stack ? err.stack : (err?.message || String(err || 'runtime_error'));
  console.error(`[Guard:${ROLE}] uncaughtException #${fatalCount}:`, msg);
  // Hard-exit only on genuinely unrecoverable states; everything else keeps serving.
  if (err && (err.code === 'EADDRINUSE' || err.code === 'ERR_OUT_OF_MEMORY')) {
    process.exit(1);
  }
});

// Initialize Redis Cache + Queue + Pub/Sub eagerly so scraper-api never drops the first
// enrichment batch into local memQueues before the lazy TCP connection becomes ready.
try {
  const rc = require('./src/services/redisClient');
  if (rc.isConfigured()) {
    rc.getCacheClient?.();
    rc.getQueueClient?.();
  }
  require('./src/sse').initPubSubFanout?.();
} catch (_) {}

function startTurboReclaimer() {
  try {
    const leaseCoordinator = require('./src/services/turboLeaseCoordinator');
    const { extractDeepBusinessContacts } = require('./src/engines/contactExtractor');
    const { huntOnlineDossier } = require('./src/services/leadEnricher');
    const domainCache = require('./src/services/domainContactCache');
    leaseCoordinator.startLeaseReclaimerLoop(async (task) => {
      if (!task?.leadId || (!task.website && !task.name)) return;
      const cc = String(task.country || 'IN').toUpperCase();
      try {
        const leadObj = {
          id: task.leadId,
          name: task.name || '',
          locality: task.locality || '',
          city: task.city || '',
          country: cc,
          website: task.website || '',
          placeId: task.placeId || '',
          phone: task.phone || '',
          mobilePhone: task.isMobile ? (task.phone || '') : '',
          landlinePhone: task.landlinePhone || '',
          isMobile: Boolean(task.isMobile),
          emails: []
        };
        // Lane A: Deep multi-page website crawl (extractDeepBusinessContacts mutates leadObj in place!)
        if (leadObj.website) {
          await extractDeepBusinessContacts(leadObj, cc, { needSocials: true }).catch(() => false);
        }
        // Lane B+C: Phone Rescue + Online Social/LinkedIn/Email Dossier fallback
        const needsMobileRescue = !leadObj.mobilePhone && !leadObj.isMobile;
        const needsOnlineHunt = needsMobileRescue || !leadObj.email || (!leadObj.instagram && !leadObj.facebook && !leadObj.linkedin);
        if (needsOnlineHunt && leadObj.name && leadObj.city) {
          const hunted = await huntOnlineDossier(
            leadObj.name,
            leadObj.locality || '',
            leadObj.city,
            cc,
            leadObj.website || '',
            leadObj.placeId || '',
            leadObj
          ).catch(() => null);
          if (hunted) {
            if (hunted.email && !leadObj.email) leadObj.email = hunted.email;
            if (Array.isArray(hunted.emails) && hunted.emails.length) {
              leadObj.emails = Array.from(new Set([...(leadObj.emails || []), ...hunted.emails]));
            }
            if (hunted.website && !leadObj.website) leadObj.website = hunted.website;
            if (hunted.mobilePhone && !leadObj.mobilePhone) {
              leadObj.mobilePhone = hunted.mobilePhone;
              leadObj.isMobile = true;
            }
            if (hunted.landlinePhone && !leadObj.landlinePhone) leadObj.landlinePhone = hunted.landlinePhone;
            if (hunted.whatsappLink && !leadObj.whatsappLink) leadObj.whatsappLink = hunted.whatsappLink;
            for (const sk of ['instagram', 'facebook', 'linkedin', 'youtube', 'twitter', 'tiktok', 'threads']) {
              if (hunted[sk] && !leadObj[sk]) leadObj[sk] = hunted[sk];
            }
            if (hunted.decisionMaker && !leadObj.decisionMaker) leadObj.decisionMaker = hunted.decisionMaker;
            for (const mk of ['description', 'openingHours', 'registrationId', 'postalCode']) {
              if (hunted[mk] && !leadObj[mk]) leadObj[mk] = hunted[mk];
            }
          }
        }
        const clean = leaseCoordinator.sanitizeExtractedContacts(leadObj);
        const hasUseful = clean.emails.length > 0 || clean.website || clean.mobilePhone || clean.landlinePhone || clean.whatsappLink || clean.instagram || clean.facebook || clean.linkedin || clean.youtube || clean.twitter || clean.tiktok || clean.threads || clean.decisionMaker || clean.openingHours || clean.registrationId || clean.description;
        if (hasUseful) {
          const dom = task.domain || leaseCoordinator.cleanDomainFromUrl(clean.website || '');
          if (dom) domainCache.setCachedDomainContacts(dom, clean);
          leaseCoordinator.applyEnrichedContactsToLead(task.leadId, task.sessionId, task.ownerUserId, clean, leadObj);
        }
      } catch (_) {}
    }, 250, 48);
  } catch (_) {}
}

if (ROLE === 'worker') {
  const { startWorkerControlServer } = require('./src/services/workerBridge');
  const { handleZoneFetchInternal } = require('./src/routes/userRamRoutes');
  const leaseCoordinator = require('./src/services/turboLeaseCoordinator');
  const orchestrator = require('./src/orchestrator');
  const { startMasterSweep } = require('./src/master/masterOrchestrator');
  const folderStore = require('./src/folderStore');
  const store = require('./src/store');
  const { getEnricherStats } = require('./src/services/leadEnricher');
  const workerServer = startWorkerControlServer({
    orchestrator,
    startMasterSweep,
    folderStore,
    store,
    getEnricherStats,
    handleZoneFetchInternal,
    leaseCoordinator
  });
  startTurboReclaimer();
  setTimeout(() => {
    require('./src/services/dispatchPlanner').prewarmTopZonePlans()
      .then((r) => console.log(`[Prewarm:${ROLE}] Warmed ${r.warmed}/${r.total} top global zone plans into Redis`))
      .catch(() => {});
  }, 4000).unref();
  console.log(`[CleanWorker] Dedicated 12GB Scrape/Enrich Worker running on :${PORT} (${Math.round(process.memoryUsage().rss / (1024 * 1024))} MB RSS)`);
  if (typeof app.ensureSidecarRunning === 'function') {
    app.ensureSidecarRunning();
  }
  module.exports = workerServer;
} else {
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[CleanServer] Polyglot Ultra-Low RAM Server (${ROLE}) running on http://localhost:${PORT}`);
    console.log(`[CleanServer] Memory footprint: ${Math.round(process.memoryUsage().rss / (1024 * 1024))} MB RAM`);
    if (ROLE !== 'api' && typeof app.ensureSidecarRunning === 'function') {
      app.ensureSidecarRunning();
    }
  });
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`[CleanServer] Port ${PORT} is already in use. Stop the existing server or run "npm start" inside server/ to replace it cleanly.`);
    } else {
      console.error('[CleanServer] HTTP server error:', err?.message || err);
    }
    process.exit(1);
  });
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  try {
    const { attachTurboWsServer } = require('./src/services/turboWsServer');
    attachTurboWsServer(server);
    console.log(`[CleanServer] WebSocket Turbo Gateway attached at /ws/turbo (role=${ROLE})`);
  } catch (err) {
    console.warn('[CleanServer] Turbo WS skipped:', err?.message || err);
  }

  if (ROLE !== 'api') {
    startTurboReclaimer();
  }

  server.on('clientError', (err, socket) => {
    if (socket.writable && !socket.destroyed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } else {
      socket.destroy();
    }
  });

  module.exports = server;
}
