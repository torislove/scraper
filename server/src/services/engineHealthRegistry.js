'use strict';

/**
 * server/src/services/engineHealthRegistry.js
 * Lightweight rolling health monitor & circuit breaker per (engine, country).
 * Prevents silently blocked datacenter engines (e.g., YP/JustDial/Yahoo returning HTTP 200 empty)
 * from wasting per-zone timeouts while exposing real-time telemetry to the Admin Panel.
 */

const CIRCUIT_OPEN_MS = 2 * 60 * 1000;
const ERROR_STREAK_THRESHOLD = 4;
const EMPTY_STREAK_THRESHOLD = 8;
const MAX_ENTRIES = 120;

const stats = new Map();

function keyOf(engine, country = 'GLOBAL') {
  const e = String(engine || 'unknown').trim().toLowerCase();
  const c = String(country || 'GLOBAL').trim().toUpperCase();
  return `${e}::${c}`;
}

function getOrCreate(engine, country) {
  const k = keyOf(engine, country);
  let row = stats.get(k);
  if (!row) {
    if (stats.size >= MAX_ENTRIES) {
      const oldest = stats.keys().next().value;
      if (oldest) stats.delete(oldest);
    }
    row = {
      engine: String(engine || 'unknown').trim().toLowerCase(),
      country: String(country || 'GLOBAL').trim().toUpperCase(),
      attempts: 0,
      successes: 0,
      emptyRuns: 0,
      errors: 0,
      errorStreak: 0,
      emptyStreak: 0,
      totalLeads: 0,
      totalPhones: 0,
      totalWebsites: 0,
      avgLatencyMs: 0,
      lastLatencyMs: 0,
      lastLeadCount: 0,
      lastStatusAt: 0,
      circuitOpenUntil: 0,
      lastError: ''
    };
    stats.set(k, row);
  }
  return row;
}

function recordEngineResult({
  engine,
  country = 'GLOBAL',
  latencyMs = 0,
  leads = 0,
  phones = 0,
  websites = 0,
  error = null,
  tripCircuitOnEmpty = false
} = {}) {
  if (!engine) return null;
  const row = getOrCreate(engine, country);
  const now = Date.now();
  const nLeads = Math.max(0, Number(leads) || 0);
  const ms = Math.max(0, Math.round(Number(latencyMs) || 0));

  row.attempts += 1;
  row.lastLatencyMs = ms;
  row.lastLeadCount = nLeads;
  row.lastStatusAt = now;
  row.avgLatencyMs = row.avgLatencyMs === 0 ? ms : Math.round((row.avgLatencyMs * 0.8) + (ms * 0.2));

  if (error) {
    row.errors += 1;
    row.errorStreak += 1;
    row.emptyStreak += 1;
    row.lastError = String(error?.message || error).slice(0, 120);
  } else if (nLeads === 0) {
    row.emptyRuns += 1;
    row.errorStreak = 0;
    if (tripCircuitOnEmpty) row.emptyStreak += 1;
  } else {
    row.successes += 1;
    row.errorStreak = 0;
    row.emptyStreak = 0;
    row.circuitOpenUntil = 0;
    row.lastError = '';
    row.totalLeads += nLeads;
    row.totalPhones += Math.max(0, Number(phones) || 0);
    row.totalWebsites += Math.max(0, Number(websites) || 0);
  }

  if (row.errorStreak >= ERROR_STREAK_THRESHOLD || (tripCircuitOnEmpty && row.emptyStreak >= EMPTY_STREAK_THRESHOLD)) {
    row.circuitOpenUntil = now + CIRCUIT_OPEN_MS;
  }
  return row;
}

function isEngineCircuitOpen(engine, country = 'GLOBAL') {
  const row = stats.get(keyOf(engine, country));
  if (!row || !row.circuitOpenUntil) return false;
  if (Date.now() >= row.circuitOpenUntil) {
    // Allow 1 canary probe after cooldown
    row.circuitOpenUntil = 0;
    row.errorStreak = Math.max(0, ERROR_STREAK_THRESHOLD - 1);
    row.emptyStreak = Math.max(0, EMPTY_STREAK_THRESHOLD - 1);
    return false;
  }
  return true;
}

function getEngineHealthMatrix() {
  const now = Date.now();
  const out = [];
  for (const row of stats.values()) {
    const open = Boolean(row.circuitOpenUntil && now < row.circuitOpenUntil);
    const status = open
      ? 'circuit_open'
      : (row.attempts === 0 ? 'idle' : ((row.totalLeads > 0 && row.errorStreak === 0) ? 'healthy' : 'degraded'));
    out.push({
      ...row,
      status,
      phoneRatePct: row.totalLeads > 0 ? +((row.totalPhones / row.totalLeads) * 100).toFixed(1) : 0,
      websiteRatePct: row.totalLeads > 0 ? +((row.totalWebsites / row.totalLeads) * 100).toFixed(1) : 0,
      circuitRetryInSec: open ? Math.max(0, Math.round((row.circuitOpenUntil - now) / 1000)) : 0
    });
  }
  return out.sort((a, b) => a.country.localeCompare(b.country) || a.engine.localeCompare(b.engine));
}

function resetEngineHealthForTests() {
  stats.clear();
}

module.exports = {
  recordEngineResult,
  isEngineCircuitOpen,
  getEngineHealthMatrix,
  resetEngineHealthForTests,
  CIRCUIT_OPEN_MS,
  ERROR_STREAK_THRESHOLD,
  EMPTY_STREAK_THRESHOLD
};
