'use strict';

/**
 * server/src/services/stoppedSessionGate.js
 * Lightweight in-memory stop gate + active AbortController tracker for User-RAM sessions.
 * Immediately aborts in-flight stateless zone-fetch requests when Stop is clicked
 * and rejects late retries until Resume explicitly clears the stop mark.
 */

const STOP_TTL_MS = 15 * 60 * 1000;
const stoppedSessions = new Map(); // sessionId -> expiresAtMs
const activeControllers = new Map(); // sessionId -> Set<AbortController>

function cleanupExpired(now = Date.now()) {
  if (stoppedSessions.size === 0) return;
  for (const [sid, exp] of stoppedSessions.entries()) {
    if (exp <= now) stoppedSessions.delete(sid);
  }
}

function markSessionStopped(sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return 0;
  cleanupExpired();
  stoppedSessions.set(sid, Date.now() + STOP_TTL_MS);
  const set = activeControllers.get(sid);
  let aborted = 0;
  if (set && set.size > 0) {
    for (const ctrl of set) {
      try {
        if (!ctrl.signal.aborted) {
          ctrl.abort(new Error('session_stopped'));
          aborted += 1;
        }
      } catch (_) {}
    }
    set.clear();
    activeControllers.delete(sid);
  }
  return aborted;
}

function clearStoppedSession(sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return;
  stoppedSessions.delete(sid);
}

function isSessionStopped(sessionId) {
  const sid = String(sessionId || '').trim();
  if (!sid) return false;
  const exp = stoppedSessions.get(sid);
  if (!exp) return false;
  if (exp <= Date.now()) {
    stoppedSessions.delete(sid);
    return false;
  }
  return true;
}

function trackZoneController(sessionId, ctrl) {
  const sid = String(sessionId || '').trim();
  if (!sid || !ctrl) return () => {};
  let set = activeControllers.get(sid);
  if (!set) {
    set = new Set();
    activeControllers.set(sid, set);
  }
  set.add(ctrl);
  return () => {
    const cur = activeControllers.get(sid);
    if (!cur) return;
    cur.delete(ctrl);
    if (cur.size === 0) activeControllers.delete(sid);
  };
}

module.exports = {
  markSessionStopped,
  clearStoppedSession,
  isSessionStopped,
  trackZoneController
};
