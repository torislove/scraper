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

let fatalCount = 0;

process.on('unhandledRejection', (reason) => {
  fatalCount += 1;
  const msg = reason && reason.stack ? reason.stack : String(reason);
  console.error(`[Guard:${ROLE}] unhandledRejection #${fatalCount}:`, msg);
});

process.on('uncaughtException', (err) => {
  fatalCount += 1;
  const msg = err && err.stack ? err.stack : String(err);
  console.error(`[Guard:${ROLE}] uncaughtException #${fatalCount}:`, msg);
  // Hard-exit only on genuinely unrecoverable states; everything else keeps serving.
  if (err && (err.code === 'EADDRINUSE' || err.code === 'ERR_OUT_OF_MEMORY')) {
    process.exit(1);
  }
});

// Initialize Redis Pub/Sub SSE fanout so worker -> api live lead streaming works immediately
try {
  require('./src/sse').initPubSubFanout?.();
} catch (_) {}

function startTurboReclaimer() {
  try {
    const leaseCoordinator = require('./src/services/turboLeaseCoordinator');
    const { extractDeepBusinessContacts } = require('./src/engines/contactExtractor');
    const domainCache = require('./src/services/domainContactCache');
    leaseCoordinator.startLeaseReclaimerLoop(async (task) => {
      if (!task?.website) return;
      try {
        const deep = await extractDeepBusinessContacts(task.website, task.country || 'IN', {
          name: task.name,
          city: task.city
        });
        const clean = leaseCoordinator.sanitizeExtractedContacts(deep || {});
        const hasUseful = clean.emails.length > 0 || clean.mobilePhone || clean.instagram || clean.facebook || clean.linkedin || clean.youtube || clean.twitter || clean.tiktok;
        if (hasUseful) {
          if (task.domain) domainCache.setCachedDomainContacts(task.domain, clean);
          leaseCoordinator.applyEnrichedContactsToLead(task.leadId, task.sessionId, task.ownerUserId, clean);
        }
      } catch (_) {}
    }, 5000);
  } catch (_) {}
}

if (ROLE === 'worker') {
  const { startWorkerControlServer } = require('./src/services/workerBridge');
  const orchestrator = require('./src/orchestrator');
  const { startMasterSweep } = require('./src/master/masterOrchestrator');
  const folderStore = require('./src/folderStore');
  const store = require('./src/store');
  const { getEnricherStats } = require('./src/services/leadEnricher');
  const workerServer = startWorkerControlServer({ orchestrator, startMasterSweep, folderStore, store, getEnricherStats });
  startTurboReclaimer();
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
