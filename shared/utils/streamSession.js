/**
 * shared/utils/streamSession.js
 * Unified SSE stream session persistence & URL builders shared by Client and Master.
 */

const CLIENT_SESSION_KEY = 'scraper.activeStreamSession.v1';
const MASTER_SESSION_KEY = 'scraper.masterActiveStreamSession.v1';

const memoryIds = { client: '', master: '' };

function storageKey(isMaster) {
  return isMaster ? MASTER_SESSION_KEY : CLIENT_SESSION_KEY;
}

function readStoredSessionId(isMaster = false) {
  const mode = isMaster ? 'master' : 'client';
  if (memoryIds[mode]) return memoryIds[mode];
  try {
    if (typeof window === 'undefined') return '';
    const val = window.sessionStorage.getItem(storageKey(isMaster)) || '';
    memoryIds[mode] = val;
    return val;
  } catch (_) {
    return '';
  }
}

export function setActiveStreamSessionId(sessionId, isMaster = false) {
  const mode = isMaster ? 'master' : 'client';
  const next = String(sessionId || '');
  memoryIds[mode] = next;
  try {
    if (typeof window !== 'undefined') {
      const key = storageKey(isMaster);
      if (next) window.sessionStorage.setItem(key, next);
      else window.sessionStorage.removeItem(key);
    }
  } catch (_) {}
  return next;
}

export function getActiveStreamSessionId(isMaster = false) {
  return readStoredSessionId(isMaster);
}

export function buildStreamScopeQuery({ isMaster = false, uid = 'anonymous' } = {}) {
  const scope = isMaster ? 'master' : 'client';
  const parts = [`scope=${scope}`];
  if (isMaster) parts.push('isMaster=true');
  parts.push(`uid=${encodeURIComponent(uid || (isMaster ? 'master' : 'anonymous'))}`);
  const activeSid = readStoredSessionId(isMaster);
  if (activeSid) parts.push(`sessionId=${encodeURIComponent(activeSid)}`);
  return parts.join('&');
}

export function buildStreamUrl({ sseBase, withStreamToken, isMaster = false, uid = 'anonymous' }) {
  const sep = String(sseBase || '').includes('?') ? '&' : '?';
  const raw = `${sseBase}/logs/stream${sep}${buildStreamScopeQuery({ isMaster, uid })}`;
  return typeof withStreamToken === 'function' ? withStreamToken(raw) : raw;
}

export function buildFallbackStreamUrl({ sseBase, apiUrl, directBackendUrl, backendUrl, withStreamToken, isMaster = false, uid = 'anonymous' }) {
  const qs = buildStreamScopeQuery({ isMaster, uid });
  const primary = buildStreamUrl({ sseBase, withStreamToken, isMaster, uid });
  const directBase = `${directBackendUrl || backendUrl}/api/logs/stream?${qs}`;
  const proxiedBase = `${apiUrl}/logs/stream?${qs}`;
  const direct = typeof withStreamToken === 'function' ? withStreamToken(directBase) : directBase;
  const proxied = typeof withStreamToken === 'function' ? withStreamToken(proxiedBase) : proxiedBase;
  return primary === direct ? proxied : direct;
}

export function buildSessionStreamUrl({ sseBase, withStreamToken, sessionId = '', isMaster = false, uid = 'anonymous' }) {
  const sid = encodeURIComponent(sessionId || readStoredSessionId(isMaster) || '');
  const sep = String(sseBase || '').includes('?') ? '&' : '?';
  const scope = isMaster ? 'master' : 'client';
  const masterPart = isMaster ? '&isMaster=true' : '';
  const raw = `${sseBase}/scrape/stream${sep}sessionId=${sid}&scope=${scope}${masterPart}&uid=${encodeURIComponent(uid || (isMaster ? 'master' : 'anonymous'))}`;
  return typeof withStreamToken === 'function' ? withStreamToken(raw) : raw;
}
