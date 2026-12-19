'use strict';

/**
 * server/src/services/workerBridge.js
 * Clean internal RPC bridge separating HTTP/SSE (`ROLE=api`) from heavy scraping
 * and enrichment (`ROLE=worker`) inside the private Docker network.
 *
 * When ROLE=all (default localhost dev), all calls execute directly in-process.
 */

const http = require('http');

const ROLE = String(process.env.ROLE || 'all').trim().toLowerCase();
const WORKER_URL = String(process.env.WORKER_INTERNAL_URL || '').trim().replace(/\/+$/, '');
const INTERNAL_SECRET = String(process.env.WORKER_INTERNAL_SECRET || process.env.JWT_SECRET || 'internal-vps-bridge').slice(0, 64);

const workerKeepAliveAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 96,
  maxFreeSockets: 24
});

const isApiProxy = () => ROLE === 'api' && Boolean(WORKER_URL);
const isWorkerRole = () => ROLE === 'worker';

async function callWorker(path, method = 'POST', body = null, timeoutMs = 15000) {
  const url = `${WORKER_URL}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-worker-secret': INTERNAL_SECRET
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await res.json().catch(() => ({ ok: false, error: `Worker HTTP ${res.status}` }));
  if (!res.ok) {
    const err = new Error(data?.error || `Worker HTTP ${res.status}`);
    err.statusCode = res.status;
    err.reason = data?.reason;
    throw err;
  }
  return data;
}

async function startSweepRouted(orchestrator, payload) {
  if (isApiProxy()) {
    return callWorker('/internal/sweep/start', 'POST', { isMaster: false, payload }, 30000);
  }
  return orchestrator.startSweep(payload);
}

async function startMasterSweepRouted(startMasterSweepFn, payload) {
  if (isApiProxy()) {
    return callWorker('/internal/sweep/start', 'POST', { isMaster: true, payload }, 30000);
  }
  return startMasterSweepFn(payload);
}

function stopSweepRouted(orchestrator, sessionId, opts = {}) {
  if (isApiProxy()) {
    callWorker('/internal/sweep/stop', 'POST', { sessionId, opts }, 6000).catch(() => {});
    return { ok: true, proxied: true, sessionId };
  }
  return orchestrator.stopSweep(sessionId, opts);
}

async function deleteFolderOnWorker(folderId) {
  if (!isApiProxy()) return { ok: true, local: true };
  try { return await callWorker('/internal/folders/delete', 'POST', { folderId }, 8000); } catch (_) { return { ok: false }; }
}

async function deleteAllFoldersOnWorker(ownerUserId, isAdmin = false) {
  if (!isApiProxy()) return { ok: true, local: true };
  try { return await callWorker('/internal/folders/delete-all', 'POST', { ownerUserId, isAdmin }, 10000); } catch (_) { return { ok: false }; }
}

async function resetAllOnWorker() {
  if (!isApiProxy()) return { ok: true, local: true };
  try { return await callWorker('/internal/admin/reset-all', 'POST', { confirmReset: 'CONFIRM_RESET' }, 12000); } catch (_) { return { ok: false }; }
}

async function startHubDeepRouted(launchHubDeepFn, payload) {
  if (isApiProxy()) {
    try {
      return await callWorker('/internal/hub-deep/start', 'POST', payload, 8000);
    } catch (_) {
      return { launched: false, skipped: true };
    }
  }
  return typeof launchHubDeepFn === 'function' ? launchHubDeepFn(payload) : { launched: false };
}

async function dispatchPlanRouted(prepareDispatchFn, payload) {
  if (isApiProxy()) {
    return await callWorker('/internal/scrape/dispatch-plan', 'POST', payload, 35000);
  }
  return prepareDispatchFn(payload);
}

async function drainExportEnrichmentRouted(sessionId, countryCode = 'IN', timeoutMs = 3500) {
  if (isApiProxy()) {
    try {
      return await callWorker('/internal/enrich/drain-export', 'POST', { sessionId, countryCode, timeoutMs }, timeoutMs + 2500);
    } catch (_) {
      return { ok: false, skipped: true };
    }
  }
  return { ok: true, local: true };
}

/**
 * Zero-buffer streaming NDJSON / JSON proxy for POST /api/scrape/zone-fetch
 * from scraper-api (ROLE=api) -> scraper-worker (ROLE=worker, 12 GiB / 4 vCPU).
 */
function proxyZoneFetchToWorker(req, res, { authUid = '', wantStream = false } = {}) {
  return new Promise((resolve) => {
    if (!isApiProxy()) return resolve(false);
    let target;
    try {
      target = new URL('/internal/scrape/zone-fetch', WORKER_URL);
    } catch (_) {
      return resolve(false);
    }
    const payload = Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const upstream = http.request({
      hostname: target.hostname,
      port: Number(target.port) || 5004,
      path: `${target.pathname}${wantStream ? '?stream=1' : ''}`,
      method: 'POST',
      agent: workerKeepAliveAgent,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        'Accept': wantStream ? 'application/x-ndjson' : 'application/json',
        'x-worker-secret': INTERNAL_SECRET,
        'x-auth-uid': String(authUid || '')
      },
      timeout: 150000
    }, (upRes) => {
      if (!res.headersSent) {
        const ct = upRes.headers['content-type'] || (wantStream ? 'application/x-ndjson; charset=utf-8' : 'application/json; charset=utf-8');
        res.statusCode = upRes.statusCode || 200;
        res.setHeader('Content-Type', ct);
        if (wantStream) {
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();
        }
      }
      upRes.on('data', (chunk) => {
        if (!res.writableEnded) res.write(chunk);
      });
      upRes.on('end', () => {
        if (!res.writableEnded) res.end();
        resolve(true);
      });
      upRes.on('error', () => {
        if (!res.writableEnded) res.end();
        resolve(true);
      });
    });

    const onClientClose = () => {
      if (!res.writableEnded) {
        try { upstream.destroy(); } catch (_) {}
      }
    };
    res.once('close', onClientClose);

    upstream.on('timeout', () => {
      try { upstream.destroy(new Error('worker_zone_fetch_timeout')); } catch (_) {}
    });
    upstream.on('error', () => {
      res.removeListener('close', onClientClose);
      resolve(Boolean(res.headersSent));
    });
    upstream.write(payload);
    upstream.end();
  });
}

function startWorkerControlServer({ orchestrator, startMasterSweep, folderStore, store, getEnricherStats, handleZoneFetchInternal, leaseCoordinator }) {
  const port = Number(process.env.WORKER_INTERNAL_PORT || 5004);
  const server = http.createServer((req, res) => {
    const send = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    if (req.url === '/health' && req.method === 'GET') {
      return send(200, {
        ok: true,
        role: ROLE,
        rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
        activeSessions: orchestrator?.activeSessions?.size || 0,
        enricher: typeof getEnricherStats === 'function' ? getEnricherStats() : null,
        ts: Date.now()
      });
    }

    if (req.headers['x-worker-secret'] !== INTERNAL_SECRET) {
      return send(403, { ok: false, error: 'Forbidden internal route' });
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 8 * 1024 * 1024) req.destroy();
    });
    req.on('end', async () => {
      try {
        const body = raw ? JSON.parse(raw) : {};
        const cleanPath = String(req.url || '').split('?')[0];
        if (cleanPath === '/internal/scrape/zone-fetch' && req.method === 'POST' && typeof handleZoneFetchInternal === 'function') {
          const wantStream = String(req.url || '').includes('stream=1') || String(req.headers.accept || '').includes('application/x-ndjson');
          const authUid = String(req.headers['x-auth-uid'] || '').trim();
          const fakeReq = {
            body,
            headers: req.headers,
            query: { stream: wantStream ? '1' : '0' },
            user: { id: authUid, uid: authUid, role: 'user' }
          };
          const wrappedRes = Object.assign(res, {
            status(code) { res.statusCode = code; return wrappedRes; },
            json(obj) {
              if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
              if (!res.writableEnded) res.end(JSON.stringify(obj));
              return wrappedRes;
            }
          });
          await handleZoneFetchInternal(fakeReq, wrappedRes, { overrideUid: authUid, skipWorkerProxy: true });
          return;
        }
        if (cleanPath === '/internal/hub-deep/start' && req.method === 'POST') {
          const { launchHubDeepScrape } = require('./hubDeepRunner');
          const r = launchHubDeepScrape(body || {});
          return send(200, r || { ok: true });
        }
        if (cleanPath === '/internal/scrape/dispatch-plan' && req.method === 'POST') {
          const { prepareCategoryZoneDispatch } = require('./dispatchPlanner');
          const plan = await prepareCategoryZoneDispatch(body || {});
          return send(200, plan);
        }
        if (cleanPath === '/internal/enrich/drain-export' && req.method === 'POST') {
          try {
            const { drainSessionEnrichment, drainWebsiteBatchForExport } = require('./leadEnricher');
            const sid = String(body.sessionId || '');
            const cc = String(body.countryCode || 'IN').toUpperCase();
            const budget = Math.min(6000, Number(body.timeoutMs || 4500));
            await drainSessionEnrichment(sid, Math.max(1500, Math.floor(budget * 0.55)));
            if (sid && store?.getVendorsBySessionIds) {
              const sessLeads = store.getVendorsBySessionIds([sid]) || [];
              if (sessLeads.length > 0) {
                await drainWebsiteBatchForExport(sessLeads, cc, 48, Math.max(1500, Math.floor(budget * 0.45)));
              }
            }
          } catch (_) {}
          return send(200, { ok: true, drained: true });
        }
        if (cleanPath === '/internal/sweep/start' && req.method === 'POST') {
          const result = body.isMaster
            ? await startMasterSweep(body.payload || {})
            : await orchestrator.startSweep(body.payload || {});
          return send(200, result || { ok: true });
        }
        if (cleanPath === '/internal/sweep/stop' && req.method === 'POST') {
          const r = orchestrator.stopSweep(String(body.sessionId || ''), body.opts || {});
          return send(200, r || { ok: true });
        }
        if (cleanPath === '/internal/folders/reload' && req.method === 'POST') {
          folderStore?.reloadFromDisk?.();
          return send(200, { ok: true });
        }
        if (cleanPath === '/internal/folders/delete' && req.method === 'POST') {
          const meta = folderStore?.deleteFolder?.(String(body.folderId || ''));
          if (meta && Array.isArray(meta.sessionIds)) {
            for (const sid of meta.sessionIds) {
              try { orchestrator?.stopSweep?.(sid, { isAdmin: true }); } catch (_) {}
              orchestrator?.activeSessions?.delete(sid);
            }
          }
          return send(200, { ok: true, deleted: Boolean(meta) });
        }
        if (cleanPath === '/internal/folders/delete-all' && req.method === 'POST') {
          const r = folderStore?.deleteAllFoldersForOwner?.(body.ownerUserId || null, Boolean(body.isAdmin));
          for (const sid of (r?.sessionIds || [])) {
            try { orchestrator?.stopSweep?.(sid, { isAdmin: true }); } catch (_) {}
            orchestrator?.activeSessions?.delete(sid);
          }
          return send(200, { ok: true, ...(r || {}) });
        }
        if (cleanPath === '/internal/admin/reset-all' && req.method === 'POST') {
          try {
            for (const sid of Array.from(orchestrator?.activeSessions?.keys?.() || [])) {
              try { orchestrator.stopSweep(sid, { isAdmin: true }); } catch (_) {}
              orchestrator.activeSessions.delete(sid);
            }
          } catch (_) {}
          store?.resetLeads?.({ forcePermanentDelete: true });
          folderStore?.resetAllFolders?.({ forcePermanentDelete: true });
          return send(200, { ok: true, reset: true });
        }
        return send(404, { ok: false, error: 'Not found' });
      } catch (err) {
        if (!res.writableEnded) {
          return send(Number(err?.statusCode) || 500, { ok: false, error: err?.message || 'Worker error', reason: err?.reason });
        }
      }
    });
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`[WorkerBridge] Internal worker control listening on :${port} (role=${ROLE})`);
  });
  return server;
}

module.exports = {
  ROLE,
  WORKER_URL,
  isApiProxy,
  isWorkerRole,
  startSweepRouted,
  startMasterSweepRouted,
  stopSweepRouted,
  drainExportEnrichmentRouted,
  startHubDeepRouted,
  dispatchPlanRouted,
  deleteFolderOnWorker,
  deleteAllFoldersOnWorker,
  resetAllOnWorker,
  proxyZoneFetchToWorker,
  startWorkerControlServer
};
