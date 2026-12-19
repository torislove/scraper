/**
 * shared/api/localEngineBridge.js
 * Clean optional bridge for Client/Master UI to execute heavy sweeps directly on
 * the user's isolated localhost System-RAM worker (6-10 GB, port 5055) while
 * streaming only final leads up to the deployed server.
 */

const LOCAL_ENGINE_URL = 'http://127.0.0.1:5055';
let cachedLocalAvailable = null;
let cachedLocalCheckedAt = 0;

export function isLocalEngineOptedIn() {
  if (typeof window === 'undefined') return false;
  try {
    const h = String(window.location?.hostname || '').toLowerCase();
    if (!['localhost', '127.0.0.1', '[::1]'].includes(h)) return false;
    if (new URLSearchParams(window.location.search || '').get('localEngine') === '1') return true;
    return window.localStorage?.getItem('scraper.localEngine.optIn') === '1';
  } catch (_) {
    return false;
  }
}

export async function detectLocalEngineStatus(apiBase = '') {
  if (typeof window === 'undefined') return false;
  const h = String(window.location?.hostname || '').toLowerCase();
  if (!['localhost', '127.0.0.1', '[::1]'].includes(h)) return false;
  const now = Date.now();
  if (cachedLocalAvailable !== null && (now - cachedLocalCheckedAt) < 15000) {
    return cachedLocalAvailable;
  }
  if (isLocalEngineOptedIn()) {
    const probed = await probeLocalEngine(350);
    cachedLocalAvailable = Boolean(probed?.available);
    cachedLocalCheckedAt = Date.now();
    return cachedLocalAvailable;
  }
  const cleanBase = String(apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const healthUrl = `${cleanBase}/api/deep-profile/health?local=1`;
  try {
    const res = await fetch(healthUrl, { credentials: 'include', signal: AbortSignal.timeout(1800) });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      cachedLocalAvailable = Boolean(data?.localEngine?.available);
      cachedLocalCheckedAt = Date.now();
      return cachedLocalAvailable;
    }
  } catch (_) {}
  cachedLocalAvailable = false;
  cachedLocalCheckedAt = Date.now();
  return false;
}

export async function notifyLocalEngineStop(sessionId) {
  if (!sessionId || (cachedLocalAvailable !== true && !isLocalEngineOptedIn())) return false;
  try {
    await fetch(`${LOCAL_ENGINE_URL}/api/local-engine/stop`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
      signal: AbortSignal.timeout(1200)
    });
    return true;
  } catch (_) {
    return false;
  }
}

export async function notifyLocalEngineResumeClear(sessionId) {
  if (!sessionId || (cachedLocalAvailable !== true && !isLocalEngineOptedIn())) return false;
  try {
    await fetch(`${LOCAL_ENGINE_URL}/api/local-engine/resume-clear`, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
      signal: AbortSignal.timeout(1200)
    });
    return true;
  } catch (_) {
    return false;
  }
}

export async function probeLocalEngine(timeoutMs = 650) {
  try {
    const res = await fetch(`${LOCAL_ENGINE_URL}/health`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return { available: false };
    const data = await res.json();
    return { available: Boolean(data?.ok), ...data };
  } catch (_) {
    return { available: false };
  }
}

export async function startLocalEngineSweep({
  query,
  location,
  country = 'IN',
  scope = 'auto',
  zoneMode = 'all',
  subcategories = [],
  maxZones = 0,
  targetServerUrl = '',
  bearerToken = ''
} = {}) {
  const res = await fetch(`${LOCAL_ENGINE_URL}/api/local-engine/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      location,
      country,
      scope,
      zoneMode,
      subcategories,
      maxZones,
      targetServerUrl,
      bearerToken
    })
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) throw new Error(data?.error || 'Local System-RAM worker failed to start.');
  return data;
}

export async function stopLocalEngineSweep(sessionId) {
  const res = await fetch(`${LOCAL_ENGINE_URL}/api/local-engine/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId })
  });
  return res.json();
}

export function getLocalEngineStreamUrl() {
  return `${LOCAL_ENGINE_URL}/api/local-engine/stream`;
}
