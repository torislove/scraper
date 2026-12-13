'use strict';

/**
 * local-engine/practoStatus.js
 * Builds ONE status object for the single-screen dashboard.
 * Read-only: it only reads checkpoint, stats, lead files and logs.
 */

const fs = require('fs');
const path = require('path');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const STATE_FILE = path.join(DATA_ROOT, 'sweepState.json');
const STATS_FILE = path.join(DATA_ROOT, 'stats.json');
const EXPORT_FILE = path.join(DATA_ROOT, 'export', 'export-stats.json');
const SWEEP_LOG = path.join(DATA_ROOT, 'sweep.log');
const AUTO_LOG = path.join(DATA_ROOT, 'auto.log');
const ACTIVE_WINDOW_MS = 180000;

const lineCache = new Map();

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function sizeMb(bytes) {
  return Math.round((Number(bytes) || 0) / 1048576 * 10) / 10;
}

function fileStat(file) {
  try { const s = fs.statSync(file); return { bytes: s.size, mtime: s.mtimeMs }; } catch (_) { return null; }
}

/** Line count with a cache keyed by size+mtime so a 11 MB file is not re-read each poll. */
function countLines(file) {
  const st = fileStat(file);
  if (!st) return 0;
  const key = `${file}:${st.bytes}:${st.mtime}`;
  if (lineCache.has(key)) return lineCache.get(key);
  let count = 0;
  try {
    const text = fs.readFileSync(file, 'utf8');
    for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) count += 1;
    if (text.length && text.charCodeAt(text.length - 1) !== 10) count += 1;
  } catch (_) { count = 0; }
  if (lineCache.size > 500) lineCache.clear();
  lineCache.set(key, count);
  return count;
}

function tail(file, n = 40) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n').filter(Boolean);
    return lines.slice(-n);
  } catch (_) { return []; }
}

function walkJsonl(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJsonl(p, out);
    else if (/\.jsonl$/i.test(e.name)) out.push(p);
  }
  return out;
}

function cityLabel(slug) {
  return String(slug || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildPractoStatus() {
  const state = readJson(STATE_FILE, { cities: {} });
  const stats = readJson(STATS_FILE, {});
  const exportStats = readJson(EXPORT_FILE, null);

  const stSt = fileStat(STATE_FILE);
  const active = Boolean(stSt && Date.now() - stSt.mtime < ACTIVE_WINDOW_MS);

  const cities = [];
  let doctorsDone = 0;
  let hospitalsDone = 0;
  let clinicsDone = 0;
  for (const [slug, cs] of Object.entries(state.cities || {})) {
    const doc = cs.doctors || {};
    const passes = ['default', 'experience', 'fee'].map((k) => ({
      key: k,
      page: Number(doc[k] && doc[k].page) || 0,
      added: Number(doc[k] && doc[k].added) || 0,
      done: Boolean(doc[k] && doc[k].done)
    }));
    const est = cs.estab || {};
    const hosp = est.hospitals || { page: 0, added: 0, done: false };
    const clin = est.clinics || { page: 0, added: 0, done: false };
    const docsComplete = passes.every((p) => p.done);
    if (docsComplete) doctorsDone += 1;
    if (hosp.done) hospitalsDone += 1;
    if (clin.done) clinicsDone += 1;
    cities.push({
      slug,
      name: cityLabel(slug),
      state: state.cities[slug] && state.cities[slug].state ? '' : '',
      done: Boolean(cs.done),
      docsComplete,
      passes,
      hospitals: { page: Number(hosp.page) || 0, added: Number(hosp.added) || 0, done: Boolean(hosp.done) },
      clinics: { page: Number(clin.page) || 0, added: Number(clin.added) || 0, done: Boolean(clin.done) }
    });
  }
  cities.sort((a, b) => Number(b.docsComplete) - Number(a.docsComplete) || b.passes.reduce((s, p) => s + p.added, 0) - a.passes.reduce((s, p) => s + p.added, 0));

  const files = walkJsonl(LEAD_ROOT).map((file) => {
    const st = fileStat(file);
    return {
      name: path.relative(LEAD_ROOT, file).replace(/\\/g, '/'),
      lines: countLines(file),
      mb: st ? sizeMb(st.bytes) : 0,
      updated: st ? new Date(st.mtime).toISOString() : ''
    };
  }).sort((a, b) => b.lines - a.lines);

  const totalLeads = files.reduce((s, f) => s + f.lines, 0);
  const activeCities = cities.filter((c) => !c.done && (c.passes.some((p) => p.page > 0) || c.hospitals.page > 0));

  return {
    generatedAt: new Date().toISOString(),
    active,
    activeWindowSec: ACTIVE_WINDOW_MS / 1000,
    stateUpdatedAt: stSt ? new Date(stSt.mtime).toISOString() : '',
    startedAt: state.startedAt || '',
    summary: {
      citiesRecorded: cities.length,
      citiesDone: cities.filter((c) => c.done).length,
      doctorsCitiesDone: doctorsDone,
      hospitalsCitiesDone: hospitalsDone,
      clinicsCitiesDone: clinicsDone,
      totalLeadRows: totalLeads,
      files: files.length,
      runDoctors: Number(stats.doctors) || 0,
      runEstablishments: Number(stats.establishments) || 0,
      pages: Number(stats.pages) || 0
    },
    activeCities: activeCities.slice(0, 6),
    cities,
    files,
    export: exportStats,
    logs: {
      sweep: tail(SWEEP_LOG, 50),
      auto: tail(AUTO_LOG, 30)
    }
  };
}

function buildSessions(runner) {
  const out = [];
  try {
    for (const s of runner.sessions.values()) {
      out.push({
        id: s.id,
        status: s.status,
        query: s.query,
        location: s.location,
        completedZones: s.completedZones,
        totalZones: s.totalZones,
        leadsFound: s.leadsFound
      });
    }
  } catch (_) {}
  return out;
}

module.exports = { buildPractoStatus, buildSessions, DATA_ROOT };
