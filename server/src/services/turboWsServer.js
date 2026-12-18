'use strict';

/**
 * server/src/services/turboWsServer.js
 * Authenticated WebSocket gateway (`/ws/turbo`) for:
 *  1) Web App anti-kill heartbeat (20s ping/pong) + live Redis Pub/Sub event mirror
 *  2) Companion MV3 Extension (Chrome & Firefox) Desktop Turbo Mode:
 *     - Keeps MV3 service worker legitimately alive with 20s ping/pong
 *     - Leases parallel enrichment batches (10-16 URLs, 30s TTL)
 *     - Receives extracted contacts & updates 7-day shared domain cache + SQLite WAL
 */

const { WebSocketServer } = require('ws');
const url = require('url');
const auth = require('../auth');
const redisClient = require('./redisClient');
const leaseCoordinator = require('./turboLeaseCoordinator');

const SSE_PUBSUB_CHANNEL = 'scraper:sse:fanout:v1';

function parseCookieToken(cookieHeader = '') {
  for (const part of String(cookieHeader || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === 'scraper_sid') {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch (_) { return part.slice(idx + 1).trim(); }
    }
  }
  return '';
}

function authenticateUpgrade(req, parsedUrl) {
  const token = String(parsedUrl.query?.token || parseCookieToken(req.headers.cookie) || '').trim();
  const localOpen = process.env.NODE_ENV !== 'production'
    && !process.env.RAILWAY_ENVIRONMENT
    && process.env.ENFORCE_LOCAL_AUTH !== '1';

  if (token) {
    try {
      const payload = auth.verifyToken(token);
      if (payload?.uid) {
        const user = auth.getUserById(payload.uid);
        if (user) {
          return {
            uid: String(user.id || user.uid),
            isAdmin: user.role === 'admin' || user.role === 'superadmin'
          };
        }
      }
    } catch (_) {}
  }

  if (localOpen) {
    return { uid: 'default', isAdmin: true };
  }
  return null;
}

function attachTurboWsServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const webClients = new Set();
  const extClients = new Set();

  httpServer.on('upgrade', (req, socket, head) => {
    const parsed = url.parse(req.url || '', true);
    if (parsed.pathname !== '/ws/turbo') return;

    const identity = authenticateUpgrade(req, parsed);
    if (!identity) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, { identity, query: parsed.query || {} });
    });
  });

  // Subscribe to Redis Pub/Sub so live worker events stream over WSS too
  if (redisClient.isConfigured()) {
    const sub = redisClient.getSubClient();
    if (sub) {
      sub.subscribe(SSE_PUBSUB_CHANNEL).catch(() => {});
      sub.on('message', (channel, message) => {
        if (channel !== SSE_PUBSUB_CHANNEL || !message || webClients.size === 0) return;
        try {
          const env = JSON.parse(message);
          const aud = env?.audience || {};
          for (const client of webClients) {
            if (client.ws.readyState !== 1) continue;
            if (!client.isAdmin && aud.ownerUserId && String(aud.ownerUserId) !== client.uid) continue;
            if (client.sessionId && aud.sessionId && client.sessionId !== aud.sessionId) continue;
            client.ws.send(JSON.stringify({ type: 'stream', event: env.eventType, data: env.data }));
          }
        } catch (_) {}
      });
    }
  }

  const sendSafe = (ws, obj) => {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(obj)); } catch (_) {}
    }
  };

  wss.on('connection', async (ws, _req, ctx) => {
    const { identity, query } = ctx;
    const clientKind = String(query.client || 'web').toLowerCase() === 'extension' ? 'extension' : 'web';
    const workerId = String(query.workerId || `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48);
    const meta = {
      ws,
      uid: identity.uid,
      isAdmin: identity.isAdmin,
      clientKind,
      workerId,
      sessionId: String(query.sessionId || ''),
      lastSeenAt: Date.now(),
      concurrency: Math.max(4, Math.min(20, Number(query.concurrency) || 12)),
      browser: String(query.browser || 'chrome'),
      version: String(query.version || '1.0.0'),
      nativeBridge: query.native === '1'
    };

    if (clientKind === 'extension') {
      extClients.add(meta);
      await leaseCoordinator.registerExtensionWorker(meta.uid, meta.workerId, meta);
    } else {
      webClients.add(meta);
    }

    const activeExts = await leaseCoordinator.listActiveExtensions(meta.uid);
    sendSafe(ws, {
      type: 'connected',
      clientKind,
      workerId,
      turboActive: activeExts.length > 0,
      extensionWorkers: activeExts.length,
      ts: Date.now()
    });

    // Notify user's open web tabs when their Desktop Extension connects
    if (clientKind === 'extension') {
      for (const wc of webClients) {
        if (wc.uid === meta.uid) {
          sendSafe(wc.ws, { type: 'turbo_status', turboActive: true, extensionWorkers: activeExts.length, ts: Date.now() });
        }
      }
    }

    ws.on('message', async (rawBuf) => {
      meta.lastSeenAt = Date.now();
      let msg;
      try { msg = JSON.parse(String(rawBuf || '')); } catch (_) { return; }
      const type = String(msg?.type || '');

      if (type === 'ping') {
        if (clientKind === 'extension') {
          void leaseCoordinator.registerExtensionWorker(meta.uid, meta.workerId, {
            ...meta,
            nativeBridge: Boolean(msg.nativeBridge ?? meta.nativeBridge)
          });
        }
        sendSafe(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'subscribe') {
        meta.sessionId = String(msg.sessionId || '');
        const exts = await leaseCoordinator.listActiveExtensions(meta.uid);
        sendSafe(ws, { type: 'subscribed', sessionId: meta.sessionId, turboActive: exts.length > 0, extensionWorkers: exts.length });
        return;
      }

      if (type === 'request_leases' && clientKind === 'extension') {
        const count = Math.max(1, Math.min(16, Number(msg.maxItems) || meta.concurrency || 12));
        const leases = await leaseCoordinator.claimEnrichLeaseBatch(meta.uid, meta.workerId, count, 30);
        sendSafe(ws, { type: 'leases', leases, ts: Date.now() });
        return;
      }

      if (type === 'lease_heartbeat' && clientKind === 'extension') {
        const renewed = await leaseCoordinator.heartbeatLeases(msg.leaseIds || [], meta.workerId, 30);
        sendSafe(ws, { type: 'lease_heartbeat_ack', renewed, ts: Date.now() });
        return;
      }

      if (type === 'lease_result' && clientKind === 'extension') {
        const out = await leaseCoordinator.completeLease(String(msg.leaseId || ''), meta.isAdmin ? 'admin' : meta.uid, msg.contacts || {});
        sendSafe(ws, { type: 'lease_result_ack', ...out, ts: Date.now() });
      }
    });

    const cleanup = async () => {
      webClients.delete(meta);
      extClients.delete(meta);
      if (clientKind === 'extension') {
        await leaseCoordinator.unregisterExtensionWorker(meta.uid, meta.workerId);
        const remaining = await leaseCoordinator.listActiveExtensions(meta.uid);
        for (const wc of webClients) {
          if (wc.uid === meta.uid) {
            sendSafe(wc.ws, { type: 'turbo_status', turboActive: remaining.length > 0, extensionWorkers: remaining.length, ts: Date.now() });
          }
        }
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  // Prune silent dead sockets (>65s without any frame)
  const sweepTimer = setInterval(() => {
    const cutoff = Date.now() - 65000;
    for (const c of [...webClients, ...extClients]) {
      if (c.lastSeenAt < cutoff) {
        try { c.ws.terminate(); } catch (_) {}
      }
    }
  }, 20000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  return {
    wss,
    stats: () => ({ webClients: webClients.size, extensionClients: extClients.size })
  };
}

module.exports = { attachTurboWsServer };
