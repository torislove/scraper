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

function startWorkerControlServer({ orchestrator, startMasterSweep, folderStore, store, getEnricherStats }) {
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
        if (req.url === '/internal/sweep/start' && req.method === 'POST') {
          const result = body.isMaster
            ? await startMasterSweep(body.payload || {})
            : await orchestrator.startSweep(body.payload || {});
          return send(200, result || { ok: true });
        }
        if (req.url === '/internal/sweep/stop' && req.method === 'POST') {
          const r = orchestrator.stopSweep(String(body.sessionId || ''), body.opts || {});
          return send(200, r || { ok: true });
        }
        if (req.url === '/internal/folders/reload' && req.method === 'POST') {
          folderStore?.reloadFromDisk?.();
          return send(200, { ok: true });
        }
        return send(404, { ok: false, error: 'Not found' });
      } catch (err) {
        return send(Number(err?.statusCode) || 500, { ok: false, error: err?.message || 'Worker error', reason: err?.reason });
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
  startWorkerControlServer
};
