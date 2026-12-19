'use strict';

/**
 * server/src/services/zoneEngineSpeed.js
 * Fast per-engine soft deadlines & session circuit breakers so slow secondary
 * feeds (osmPoi/sulekha/serp) never stall fast Maps/JustDial zone workers.
 */

const sessionBreakers = new Map(); // sid -> { engines: Map<key, { emptyStreak, skipRemaining }>, jdHubs: Set<string>, touched: number }
const MAX_TRACKED_SESSIONS = 150;

function getSessionState(sid) {
  const key = String(sid || '').trim();
  if (!key) return null;
  let entry = sessionBreakers.get(key);
  if (!entry) {
    if (sessionBreakers.size >= MAX_TRACKED_SESSIONS) {
      const oldest = sessionBreakers.keys().next().value;
      if (oldest) sessionBreakers.delete(oldest);
    }
    entry = { engines: new Map(), jdHubs: new Set(), regCities: new Set(), touched: Date.now() };
    sessionBreakers.set(key, entry);
  }
  entry.touched = Date.now();
  return entry;
}

function shouldRunEngine(sid, engineKey) {
  const state = getSessionState(sid);
  if (!state) return true;
  const eng = state.engines.get(engineKey);
  if (!eng || eng.skipRemaining <= 0) return true;
  eng.skipRemaining -= 1;
  return false;
}

function recordEngineYield(sid, engineKey, count = 0) {
  const state = getSessionState(sid);
  if (!state) return;
  let eng = state.engines.get(engineKey);
  if (!eng) {
    eng = { emptyStreak: 0, skipRemaining: 0 };
    state.engines.set(engineKey, eng);
  }
  if (count > 0) {
    eng.emptyStreak = 0;
    eng.skipRemaining = 0;
  } else {
    eng.emptyStreak += 1;
    // Require 4 truly completed zero-lead responses before briefly resting 3 zones
    // (never permanently mute secondary engines/subcategories during transient timeouts).
    if (eng.emptyStreak >= 4) {
      eng.skipRemaining = 3;
      eng.emptyStreak = 0;
    }
  }
}

function claimUniqueHubForSession(sid, hubSetKey, hubName, maxHubs = 4) {
  const state = getSessionState(sid);
  const cleanHub = String(hubName || '').split(',')[0].trim().toLowerCase();
  if (!cleanHub) return false;
  if (!state) return true;
  const set = state[hubSetKey] || (state[hubSetKey] = new Set());
  if (set.has(cleanHub) || set.size >= maxHubs) return false;
  set.add(cleanHub);
  return true;
}

function clearSessionBreaker(sid) {
  if (sid) sessionBreakers.delete(String(sid).trim());
}

/**
 * Run a fast secondary engine promise bounded by a tight AbortSignal timeout.
 * Returns yielded lead count so circuit breakers trip automatically on dead sources.
 */
async function runBoundedSecondary(sid, engineKey, parentSignal, timeoutMs, fn) {
  if (parentSignal?.aborted || !shouldRunEngine(sid, engineKey)) return 0;
  const localSig = AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)]);
  let yielded = 0;
  let timedOutOrAborted = false;
  try {
    const res = await fn(localSig, () => { yielded += 1; });
    if (Array.isArray(res) && yielded === 0) yielded = res.length;
    else if (res && Number.isFinite(res.count) && yielded === 0) yielded = res.count;
  } catch (err) {
    if (localSig.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') timedOutOrAborted = true;
  }
  if (localSig.aborted) timedOutOrAborted = true;
  if (!parentSignal?.aborted && !timedOutOrAborted) recordEngineYield(sid, engineKey, yielded);
  return yielded;
}

module.exports = {
  shouldRunEngine,
  recordEngineYield,
  claimUniqueHubForSession,
  clearSessionBreaker,
  runBoundedSecondary
};
