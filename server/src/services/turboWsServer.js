'use strict';

/**
 * server/src/services/turboWsServer.js
 * Pure Extension-Free WebSocket Gateway (`/ws/turbo`) for Web App anti-kill
 * keepalive (20s ping/pong paired with `navigator.locks` Web Locks) and live
 * Redis Pub/Sub event mirroring.
 */

const { WebSocketServer } = require('ws');
const url = require('url');
const auth = require('../auth');
const redisClient = require('./redisClient');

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
  const localOpen = process.env.NODE_ENV !== 'production' && process.env.ENFORCE_LOCAL_AUTH !== '1';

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

  if (localOpen) return { uid: 'default', isAdmin: true };
  return null;
}

function attachTurboWsServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const webClients = new Set();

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

  wss.on('connection', (ws, _req, ctx) => {
    const { identity, query } = ctx;
    const workerId = String(query.workerId || `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48);
    const meta = {
      ws,
      uid: identity.uid,
      isAdmin: identity.isAdmin,
      workerId,
      sessionId: String(query.sessionId || ''),
      lastSeenAt: Date.now()
    };

    webClients.add(meta);
    sendSafe(ws, { type: 'connected', clientKind: 'web', workerId, ts: Date.now() });

    ws.on('message', (rawBuf) => {
      meta.lastSeenAt = Date.now();
      let msg;
      try { msg = JSON.parse(String(rawBuf || '')); } catch (_) { return; }
      const type = String(msg?.type || '');
      if (type === 'ping') {
        sendSafe(ws, { type: 'pong', ts: Date.now() });
        return;
      }
      if (type === 'subscribe') {
        meta.sessionId = String(msg.sessionId || '');
        sendSafe(ws, { type: 'subscribed', sessionId: meta.sessionId, ts: Date.now() });
      }
    });

    const cleanup = () => { webClients.delete(meta); };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  const sweepTimer = setInterval(() => {
    const cutoff = Date.now() - 65000;
    for (const c of [...webClients]) {
      if (c.lastSeenAt < cutoff) {
        try { c.ws.terminate(); } catch (_) {}
      }
    }
  }, 20000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  return {
    wss,
    stats: () => ({ webClients: webClients.size })
  };
}

module.exports = { attachTurboWsServer };
