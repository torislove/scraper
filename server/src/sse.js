'use strict';

/**
 * src/sse.js
 * Clean, lightweight Server-Sent Events (SSE) live event broadcaster.
 * Pipes real-time leads, progress pulses, and map coordinates directly to the frontend.
 *
 * Hardening notes:
 *  - Session-scoped delivery is fail-closed: a client that did not identify its
 *    session never receives another session's leads.
 *  - Master and City workspaces are isolated by the `isMaster` audience flag.
 *  - Slow/backpressured clients are dropped instead of growing the heap forever.
 *  - Proxies are told not to buffer (`X-Accel-Buffering: no`) and clients get a
 *    reconnect hint (`retry:`).
 */

const store = require('./store');
const folderStore = require('./folderStore');
const redisClient = require('./services/redisClient');
const { isOriginAllowed, isRealLoopback } = require('./middleware/security');
const { sanitizePublicLead } = require('./services/leadSanitizer');

const SSE_PUBSUB_CHANNEL = 'scraper:sse:fanout:v1';
const INSTANCE_ID = `${process.env.ROLE || 'all'}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;
let pubSubInitialized = false;

const clients = new Set();
const remoteActiveSessions = new Map(); // sid -> { ownerUserId, isMaster, updatedAt }
let telemetryTimer = null;
let telemetryProvider = null;
let activeSessionResolver = null;
let lastHeartbeatAt = 0;
let lastKeepaliveAt = 0;

const MAX_BUFFERED_BYTES = 8 * 1024 * 1024; // 8 MB per client
const CLIENT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const KEEPALIVE_INTERVAL_MS = 5000;

function sendKeepalives(now = Date.now()) {
  if (clients.size === 0) return 0;
  let sent = 0;
  for (const client of clients) {
    if (writeToClient(client, ':keepalive\n\n', now)) sent++;
  }
  return sent;
}

function ensureTelemetryLoop() {
  if (telemetryTimer || clients.size === 0) return;
  telemetryTimer = setInterval(() => {
    if (clients.size === 0) {
      clearInterval(telemetryTimer);
      telemetryTimer = null;
      return;
    }
    try {
      const now = Date.now();
      if (typeof telemetryProvider === 'function') {
        broadcast('telemetry', telemetryProvider());
      }
      if (now - lastKeepaliveAt >= KEEPALIVE_INTERVAL_MS) {
        lastKeepaliveAt = now;
        sendKeepalives(now);
      }
      if (now - lastHeartbeatAt >= 5000) {
        lastHeartbeatAt = now;
        broadcast('heartbeat', { ts: now });
      }
      reapIdleClients(now);
    } catch (_) {}
  }, 2000);
  if (typeof telemetryTimer.unref === 'function') telemetryTimer.unref();
}

function reapIdleClients(now = Date.now()) {
  for (const client of clients) {
    if (now - (client.lastWriteAt || 0) > CLIENT_IDLE_TIMEOUT_MS) {
      try { client.res.end(); } catch (_) {}
      clients.delete(client);
    }
  }
}

function registerTelemetryProvider(fn) {
  telemetryProvider = fn;
  ensureTelemetryLoop();
}

function registerActiveSessionResolver(fn) {
  activeSessionResolver = typeof fn === 'function' ? fn : null;
}

function writeToClient(client, payload, now) {
  const res = client.res;
  if (!res || res.writableEnded || res.destroyed) {
    clients.delete(client);
    return false;
  }
  if (res.writableLength > MAX_BUFFERED_BYTES) {
    // Slow consumer: drop it rather than buffering unbounded lead data.
    try { res.end(); } catch (_) {}
    clients.delete(client);
    return false;
  }
  try {
    res.write(payload);
    client.lastWriteAt = now;
    return true;
  } catch (_) {
    clients.delete(client);
    return false;
  }
}

function addClient(req, res, opts = {}) {
  const user = req.user;
  const devLoopback = process.env.NODE_ENV !== 'production' && isRealLoopback(req);
  if (!user?.id && !devLoopback) {
    res.status(401).json({ ok: false, error: 'Authentication required' });
    return;
  }

  const viewerId = user?.id || (devLoopback ? 'local_dev_owner' : 'default');
  const devUnlimited = devLoopback && process.env.ENFORCE_LOCAL_QUOTA !== '1';
  // Localhost/dev: open every workspace to any viewer (deployment stays strict).
  // ENFORCE_LOCAL_QUOTA=1 (or ENFORCE_LOCAL_AUTH=1) opts a dev box into the
  // strict path, matching the isProdStrict gate used across server/master.
  const localOpen = process.env.NODE_ENV !== 'production'
    && process.env.ENFORCE_LOCAL_QUOTA !== '1'
    && process.env.ENFORCE_LOCAL_AUTH !== '1';
  const isAdmin = Boolean(devUnlimited || localOpen || user?.role === 'admin' || user?.role === 'superadmin');
  const requestedSessionId = String(req.query.sessionId || req.query.session || '').trim() || null;
  let sessionId = requestedSessionId;
  let expiredSessionId = null;

  // Fail closed for foreign sessions: never leak another workspace's leads.
  // If a browser sends a stale/foreign sessionId from sessionStorage, downgrade cleanly to unscoped
  // with a `session_expired` event instead of trapping EventSource in an infinite 403 loop.
  if (sessionId && !isAdmin) {
    const remoteEntry = remoteActiveSessions.get(sessionId);
    const activeRemote = remoteEntry && (Date.now() - remoteEntry.updatedAt < 120000) ? remoteEntry : null;
    const active = (typeof activeSessionResolver === 'function' ? activeSessionResolver(sessionId) : null) || activeRemote;
    if (active) {
      const activeOwner = String(active.ownerUserId || 'default');
      if (activeOwner !== String(viewerId)) {
        expiredSessionId = sessionId;
        sessionId = null;
      }
    } else {
      let fMeta = folderStore.getFolderMeta(sessionId);
      if (!fMeta && String(process.env.ROLE || 'all').toLowerCase() === 'api') {
        folderStore.reloadFromDisk?.();
        fMeta = folderStore.getFolderMeta(sessionId);
      }
      if (fMeta) {
        if (!folderStore.canAccessFolder(fMeta, viewerId, false)) {
          expiredSessionId = sessionId;
          sessionId = null;
        }
      } else {
        const leads = store.getVendorsBySession(sessionId);
        const sweepTsMatch = /^sweep_(\d+)_/i.exec(sessionId);
        const isUramSession = /^(?:uram|ram)[-_]/i.test(sessionId);
        const isFreshStartupSession = isUramSession || Boolean(sweepTsMatch && (Date.now() - Number(sweepTsMatch[1])) < 30000);
        if (isUramSession) {
          trackActiveSession(sessionId, viewerId, Boolean(opts.isMaster));
        }
        if (leads.length > 0 && leads.some((l) => String(l.ownerUserId || '') !== String(viewerId))) {
          expiredSessionId = sessionId;
          sessionId = null;
        } else if (leads.length === 0 && !isFreshStartupSession) {
          expiredSessionId = sessionId;
          sessionId = null;
        }
      }
    }
  }

  const origin = String(req.headers.origin || '');
  const headers = {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    'Vary': 'Origin'
  };
  if (origin && isOriginAllowed(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }

  res.writeHead(200, headers);
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  if (typeof res.setTimeout === 'function') res.setTimeout(0);
  if (res.socket && typeof res.socket.setNoDelay === 'function') res.socket.setNoDelay(true);
  if (res.socket && typeof res.socket.setKeepAlive === 'function') res.socket.setKeepAlive(true, 30000);

  const clientInfo = {
    res,
    sessionId,
    userId: viewerId,
    ownerUserId: viewerId,
    isAdmin,
    isMaster: req.query.isMaster === 'true' || req.query.master === '1' || req.query.scope === 'master',
    isAdminMonitor: Boolean(isAdmin || opts?.isAdminMonitor),
    lastWriteAt: Date.now()
  };

  clients.add(clientInfo);
  ensureTelemetryLoop();

  // Initial connection + named heartbeat so client liveness watchdog resets immediately
  const now = Date.now();
  res.write('retry: 3000\n\n');
  res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected', sessionId, expiredSessionId, time: now })}\n\n`);
  if (expiredSessionId) {
    res.write(`event: session_expired\ndata: ${JSON.stringify({ sessionId: expiredSessionId, time: now })}\n\n`);
  }
  res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: now })}\n\n`);
  if (typeof telemetryProvider === 'function') {
    try {
      res.write(`event: telemetry\ndata: ${JSON.stringify(telemetryProvider())}\n\n`);
    } catch (_) {}
  }

  // Backlog Replay: flush any already-harvested leads for this session so reconnecting sockets never drop leads
  if (sessionId) {
    try {
      const backlog = store.getVendorsBySession(sessionId);
      if (Array.isArray(backlog) && backlog.length > 0) {
        for (const vendor of backlog) {
          if (!isAdmin && String(vendor.ownerUserId || '') !== String(viewerId)) continue;
          if (!vendor.suppressed) {
            res.write(`event: vendor\ndata: ${JSON.stringify({ sessionId, vendor, status: 'running' })}\n\n`);
          }
        }
      }
    } catch (_) {}
  }

  const cleanup = () => {
    clients.delete(clientInfo);
    if (clients.size === 0 && telemetryTimer) {
      clearInterval(telemetryTimer);
      telemetryTimer = null;
    }
  };
  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

function isAudienceMatch(client, audience) {
  if (client.isAdminMonitor || client.isAdmin) return true;
  if (!audience) return true;
  if (audience.ownerUserId && String(client.ownerUserId || '') !== String(audience.ownerUserId)) {
    return false;
  }
  if (audience.isMaster === true && !client.isMaster) return false;
  if (audience.isMaster === false && client.isMaster) return false;
  if (audience.sessionId && client.sessionId !== audience.sessionId) {
    return false;
  }
  return true;
}

function deliverLocal(eventType, data, audience = null) {
  let payload;
  try {
    payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
  } catch (_) {
    return;
  }
  const now = Date.now();
  for (const client of clients) {
    if (!isAudienceMatch(client, audience)) continue;
    writeToClient(client, payload, now);
  }
}

function initPubSubFanout() {
  if (pubSubInitialized || !redisClient.isConfigured()) return;
  pubSubInitialized = true;
  const sub = redisClient.getSubClient();
  if (!sub) return;
  try {
    sub.subscribe(SSE_PUBSUB_CHANNEL).catch(() => {});
    sub.on('message', (channel, message) => {
      if (channel !== SSE_PUBSUB_CHANNEL || !message) return;
      try {
        const env = JSON.parse(message);
        if (!env || env.origin === INSTANCE_ID) return;
        const envSid = String(env.audience?.sessionId || env.data?.sessionId || '').trim();
        if (envSid && (env.eventType === 'vendor' || env.eventType === 'progress' || env.eventType === 'status')) {
          remoteActiveSessions.set(envSid, {
            ownerUserId: String(env.audience?.ownerUserId || env.data?.vendor?.ownerUserId || 'default'),
            isMaster: Boolean(env.audience?.isMaster),
            updatedAt: Date.now()
          });
          if (remoteActiveSessions.size > 500) {
            const cutoff = Date.now() - 120000;
            for (const [k, v] of remoteActiveSessions.entries()) {
              if (v.updatedAt < cutoff) remoteActiveSessions.delete(k);
            }
          }
        }
        if (env.eventType === 'vendor' && env.data?.vendor?.id) {
          try { store.mergeHotEnrichmentPatch?.(env.data.vendor); } catch (_) {}
          if (env.data.sessionId) {
            try {
              const f = folderStore.resolveFolder?.(env.data.sessionId);
              if (f) f.updatedAt = Date.now();
            } catch (_) {}
          }
        }
        deliverLocal(env.eventType, env.data, env.audience || null);
      } catch (_) {}
    });
  } catch (_) {}
}

function trackActiveSession(sessionId, ownerUserId = 'default', isMaster = false) {
  const sid = String(sessionId || '').trim();
  if (!sid) return;
  remoteActiveSessions.set(sid, { ownerUserId: String(ownerUserId || 'default'), isMaster: Boolean(isMaster), updatedAt: Date.now() });
}

function bindClientSession({ userId = '', sessionId = '', isMaster = null, isAdmin = false } = {}) {
  const sid = String(sessionId || '').trim();
  if (!sid) return 0;
  const uid = String(userId || '').trim();
  trackActiveSession(sid, uid || 'default', Boolean(isMaster));
  let boundCount = 0;
  const now = Date.now();
  for (const client of clients) {
    const sameUser = !uid || uid === 'local_dev_owner' || uid === 'default' || String(client.userId || '') === uid || client.isAdmin;
    if (!sameUser) continue;
    if (isMaster !== null && Boolean(client.isMaster) !== Boolean(isMaster)) continue;
    client.sessionId = sid;
    boundCount += 1;
    writeToClient(client, `event: connected\ndata: ${JSON.stringify({ status: 'connected', sessionId: sid, bound: true, time: now })}\n\n`, now);
  }
  return boundCount;
}

function broadcast(eventType, data, audience = null) {
  deliverLocal(eventType, data, audience);
  if (eventType === 'heartbeat' || eventType === 'telemetry') return;
  if (redisClient.isConfigured()) {
    const q = redisClient.getQueueClient();
    if (q && redisClient.isQueueReady()) {
      try {
        q.publish(SSE_PUBSUB_CHANNEL, JSON.stringify({
          origin: INSTANCE_ID,
          eventType,
          data,
          audience
        })).catch(() => {});
      } catch (_) {}
    }
  }
}

function broadcastVendor(vendor, sessionId = null, audienceExtra = {}) {
  const safeVendor = sanitizePublicLead(vendor);
  broadcast('vendor', {
    sessionId,
    vendor: safeVendor,
    status: 'running'
  }, { sessionId, ownerUserId: vendor?.ownerUserId || null, ...audienceExtra });
}

function broadcastStatus(statusObj = {}, sessionId = null, audienceExtra = {}) {
  const sid = statusObj.sessionId || sessionId || null;
  broadcast('status', {
    ...statusObj,
    sessionId: sid
  }, { sessionId: sid, ...audienceExtra });
}

function broadcastProgress(progress = {}, sessionId = null, audienceExtra = {}) {
  const sid = progress.sessionId || sessionId || null;
  const status = progress.status || 'running';
  const sessionActive = status === 'running';
  const payload = {
    ...progress,
    sessionId: sid,
    status,
    sessionActive
  };
  broadcast('progress', payload, { sessionId: sid, ...audienceExtra });
  if (status === 'complete' || status === 'completed' || status === 'stopped' || status === 'error') {
    broadcastStatus(payload, sid, audienceExtra);
  }
}

function broadcastActivePoint(point, sessionId = null, audienceExtra = {}) {
  broadcast('activePoint', {
    sessionId,
    ...point
  }, { sessionId, ...audienceExtra });
}

function broadcastGridPoints(points, sessionId = null) {
  broadcast('grid_points', {
    sessionId,
    points
  }, { sessionId });
}

function getClientStats() {
  let master = 0;
  let scoped = 0;
  for (const c of clients) {
    if (c.isMaster) master += 1;
    if (c.sessionId) scoped += 1;
  }
  return { total: clients.size, master, scoped, anonymous: clients.size - scoped };
}

module.exports = {
  addClient,
  initPubSubFanout,
  trackActiveSession,
  bindClientSession,
  registerTelemetryProvider,
  registerActiveSessionResolver,
  broadcast,
  broadcastVendor,
  broadcastStatus,
  broadcastProgress,
  broadcastActivePoint,
  broadcastGridPoints,
  getClientStats,
  sendKeepalives,
  // Backward compatibility alias
  broadcastEvent: broadcast
};
