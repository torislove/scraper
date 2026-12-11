'use strict';

/**
 * local-engine/justdialSweep.js
 * All-area upgrade (Step 3): checkpointed JustDial all-area sweeper.
 *
 * Sweeps EVERY area/locality/zone of a city (atlas zones + seed areas merged
 * via areaResolver), full keyword variants, full pagination (the engine's own
 * SSR + mobile-JSON paths), randomized 150-600ms pacing, 1s/2s/4s backoff on
 * 429/5xx, and streaming in-memory dedup keys (mob:/dom:/nm:) so RAM stays
 * flat. Progress is checkpointed to <DB_DIR>/justdial_sweep_checkpoint.json
 * after every area, so an interrupted sweep resumes from the EXACT uncompleted
 * area index ('server_restarted' semantics, mirroring folderStore).
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const SANDBOX_SLUG = String(process.env.SANDBOX_USER_ID || '').replace(/[^a-zA-Z0-9_-]/g, '');
const DB_DIR = process.env.STORAGE_ROOT
  ? path.resolve(process.env.STORAGE_ROOT, SANDBOX_SLUG || 'default', 'db')
  : path.resolve(__dirname, '../server/db');
const CHECKPOINT_FILE = path.join(DB_DIR, 'justdial_sweep_checkpoint.json');

const { resolveCityAreas } = require('../server/src/geo/areaResolver');
const { buildCategoryPlan } = require('../server/src/services/dispatchPlanner');
const jdEngine = require('../server/src/engines/justdial');
const { isDummyPhoneDigits, isTollFreeNumber } = require('../server/src/engines/phoneUtils');
const { getRegistrableDomain, isSharedDirectoryHost } = require('../server/src/taxonomy/safetyFilter');

const PACING_MIN_MS = 150;
const PACING_MAX_MS = 600;
const BACKOFF_MS = [1000, 2000, 4000]; // exponential, max 3 retries per area
const SEEN_KEYS_MAX = 200000;

function randomJitterMs() {
  return PACING_MIN_MS + Math.floor(Math.random() * (PACING_MAX_MS - PACING_MIN_MS + 1));
}

function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function onAbort() { clearTimeout(t); resolve(); }
    function done() {
      clearTimeout(t);
      if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (_) {} }
      resolve();
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function digits10(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-10);
}

/** Streaming dedup keys — same families as store.getAllDedupeKeys. */
function leadDedupeKeys(lead) {
  const keys = [];
  const d10 = digits10(lead.mobilePhone || lead.phone);
  if (d10.length === 10 && !isDummyPhoneDigits(d10) && !isTollFreeNumber(d10)) keys.push(`mob:${d10}`);
  const dom = getRegistrableDomain(lead.website || lead.email || '');
  if (dom && !isSharedDirectoryHost(dom)) keys.push(`dom:${dom}`);
  const stem = String(lead.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (stem.length >= 6) {
    const area = String(lead.pincode || lead.area || lead.zone || lead.city || '').toLowerCase().trim();
    keys.push(`nm:${stem}::${area}`);
  }
  return keys;
}

class BoundedKeySet {
  constructor(max = SEEN_KEYS_MAX) {
    this.max = max;
    this.set = new Set();
  }
  hasAny(keys) {
    return keys.some((k) => this.set.has(k));
  }
  addAll(keys) {
    for (const k of keys) this.set.add(k);
    // Bounded memory: evict the OLDEST half when the cap is hit (insertion
    // order guaranteed) — same strategy as leadUplink's seenKeys.
    if (this.set.size > this.max) {
      const drop = Math.ceil(this.set.size / 2);
      let i = 0;
      for (const k of this.set) {
        this.set.delete(k);
        if (++i >= drop) break;
      }
    }
  }
  get size() { return this.set.size; }
}

function sweepSignature({ query, city, country }) {
  return JSON.stringify({
    q: String(query || '').trim().toLowerCase(),
    c: String(city || '').trim().toLowerCase(),
    cc: String(country || 'IN').toUpperCase()
  });
}

function loadCheckpoint(checkpointFile = CHECKPOINT_FILE) {
  try {
    const raw = fs.readFileSync(checkpointFile, 'utf8');
    const cp = JSON.parse(raw);
    return cp && typeof cp === 'object' ? cp : null;
  } catch (_) {
    return null;
  }
}

function saveCheckpoint(cp, checkpointFile = CHECKPOINT_FILE) {
  try {
    fs.mkdirSync(path.dirname(checkpointFile), { recursive: true });
    const tmp = `${checkpointFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cp));
    fs.renameSync(tmp, checkpointFile);
  } catch (err) {
    console.warn(`[JustdialSweep] checkpoint save failed: ${err.message}`);
  }
}

function clearCheckpoint(checkpointFile = CHECKPOINT_FILE) {
  try { fs.unlinkSync(checkpointFile); } catch (_) {}
}

class JustdialAreaSweeper extends EventEmitter {
  constructor({
    query,
    city,
    country = 'IN',
    subcategories = [],
    ownerUserId = '',
    maxAreasPerCity = 0,
    areaNames = null,
    sessionSeenDocIds = null,
    checkpointFile = CHECKPOINT_FILE,
    onLead = null
  } = {}) {
    super();
    if (!query || !city) throw new Error('query and city are required.');
    this.areaNames = Array.isArray(areaNames) ? areaNames.map((s) => String(s || '').trim()).filter(Boolean) : null;
    this.query = String(query).trim();
    this.city = String(city).trim();
    this.country = String(country || 'IN').toUpperCase();
    this.subcategories = Array.isArray(subcategories) ? subcategories : [];
    this.ownerUserId = String(ownerUserId || '').trim();
    this.maxAreasPerCity = Math.max(0, Number(maxAreasPerCity) || 0);
    this.checkpointFile = checkpointFile;
    this.onLead = typeof onLead === 'function' ? onLead : null;
    this.sessionSeenDocIds = sessionSeenDocIds instanceof Set ? sessionSeenDocIds : new Set();
    this.abortController = new AbortController();
    this.signal = this.abortController.signal;
    this.signature = sweepSignature(this);
    this.seenKeys = new BoundedKeySet();
    this.areaErrors = [];
    this.leadsEmitted = 0;
    this.completedAreas = 0;
    this.totalAreas = 0;
    this.status = 'idle';
    this.stopReason = '';
    this.cursor = { areaIdx: 0 };
  }

  _emitProgress(extra = {}) {
    this.emit('progress', {
      type: 'progress',
      status: this.status,
      query: this.query,
      city: this.city,
      country: this.country,
      completedAreas: this.completedAreas,
      totalAreas: this.totalAreas,
      leadsEmitted: this.leadsEmitted,
      areaErrors: this.areaErrors.length,
      ...extra
    });
  }

  _persist(extra = {}) {
    saveCheckpoint({
      version: 1,
      signature: this.signature,
      query: this.query,
      city: this.city,
      country: this.country,
      status: this.status,
      stopReason: this.stopReason,
      cursor: this.cursor,
      completedAreas: this.completedAreas,
      totalAreas: this.totalAreas,
      leadsEmitted: this.leadsEmitted,
      areaErrors: this.areaErrors.slice(0, 20),
      pid: process.pid,
      startedAt: this.startedAt || Date.now(),
      updatedAt: Date.now(),
      ...extra
    }, this.checkpointFile);
  }

  /** Resolve the keyword variant list (dispatchPlanner first, engine fallback). */
  _resolveQueries() {
    try {
      const plan = buildCategoryPlan(this.query, this.country, this.subcategories);
      const list = (plan?.queriesToRun || []).map((s) => String(s || '').trim()).filter(Boolean);
      if (list.length) return Array.from(new Set(list));
    } catch (_) { /* fall through to engine expansion */ }
    try {
      const kw = jdEngine.expandJdKeywords(this.query, this.subcategories);
      return Array.from(new Set([this.query, ...kw].map((s) => String(s || '').trim()).filter(Boolean)));
    } catch (_) {
      return [this.query];
    }
  }

  _resumeOrFresh() {
    const cp = loadCheckpoint(this.checkpointFile);
    this.startedAt = Date.now();
    if (cp && cp.signature === this.signature && cp.status !== 'completed') {
      // Interrupted sweep (process restart, crash, or explicit stop): resume
      // from the exact uncompleted area index.
      this.cursor = { areaIdx: Math.max(0, Number(cp?.cursor?.areaIdx) || 0) };
      this.completedAreas = Math.max(0, Number(cp.completedAreas) || 0);
      this.leadsEmitted = Math.max(0, Number(cp.leadsEmitted) || 0);
      this.stopReason = cp.status === 'running' ? 'server_restarted' : 'checkpoint_resumed';
      this.areaErrors = Array.isArray(cp.areaErrors) ? cp.areaErrors : [];
      return true;
    }
    this.cursor = { areaIdx: 0 };
    return false;
  }

  stop(reason = 'stopped') {
    if (this.status === 'completed') return { ok: true, status: this.status };
    this.stopReason = reason;
    this.status = 'stopped';
    try { this.abortController.abort(); } catch (_) {}
    this._persist();
    return { ok: true, status: 'stopped', stopReason: reason };
  }

  async run() {
    const resumed = this._resumeOrFresh();
    this.status = 'running';
    this.stopReason = resumed ? this.stopReason : '';

    const queries = this._resolveQueries();
    const primaryCategory = queries[0] || this.query;
    const subcats = queries.slice(1);

    let resolved;
    try {
      resolved = resolveCityAreas({ country: this.country, city: this.city, maxAreas: this.maxAreasPerCity });
    } catch (err) {
      this.status = 'failed';
      this.stopReason = String(err.message || err);
      this._persist();
      this.emit('status', { type: 'status', status: 'failed', error: this.stopReason });
      return { ok: false, error: this.stopReason };
    }
    let areas = resolved.areas || [];
    if (this.areaNames?.length) {
      // Dry-run override: sweep exactly these areas (atlas coords when known,
      // zero-coord synthetic zones otherwise).
      const byName = new Map(areas.map((a) => [String(a.name).toLowerCase(), a]));
      areas = this.areaNames.map((n) => byName.get(n.toLowerCase())
        || { name: n, lat: 0, lng: 0, radiusKm: 3, priority: 2, isSmart: false });
    }
    this.totalAreas = areas.length;
    this._emitProgress({ currentArea: '', resumed });

    for (let areaIdx = this.cursor.areaIdx; areaIdx < areas.length; areaIdx++) {
      if (this.signal.aborted) break;
      const area = areas[areaIdx];
      this.cursor.areaIdx = areaIdx; // next uncompleted area
      const zoneObj = { name: area.name, lat: area.lat, lng: area.lng, radiusKm: area.radiusKm };

      // Randomized jitter pacing between areas (150-600ms).
      await abortableSleep(randomJitterMs(), this.signal);
      if (this.signal.aborted) break;

      let leads = [];
      let attempt = 0;
      // Retry-once with 1s backoff if the whole area call throws.
      for (; ; attempt++) {
        try {
          leads = await jdEngine.scrapeJustdialSingleZone({
            category: primaryCategory,
            city: resolved.locationName || this.city,
            district: resolved.stateName || '',
            zoneName: area.name,
            zone: zoneObj,
            zoneIndex: areaIdx,
            subcategories: subcats,
            ownerUserId: this.ownerUserId,
            sessionSeenDocIds: this.sessionSeenDocIds,
            signal: this.signal,
            onLead: (lead) => this._acceptLead(lead, area)
          });
          break;
        } catch (err) {
          if (attempt >= BACKOFF_MS.length || this.signal.aborted) {
            const entry = { zone: area.name, engine: 'justdial', message: String(err?.message || err).slice(0, 300), at: Date.now() };
            this.areaErrors.push(entry);
            this.emit('areaError', { type: 'areaError', ...entry });
            break;
          }
          await abortableSleep(BACKOFF_MS[attempt], this.signal);
        }
      }

      this.completedAreas += 1;
      this.cursor.areaIdx = areaIdx + 1;
      this._persist({ currentArea: area.name });
      this._emitProgress({ currentArea: area.name, leadsFromArea: Array.isArray(leads) ? leads.length : 0 });
    }

    const aborted = this.signal.aborted && this.status === 'running';
    this.status = aborted ? 'stopped' : 'completed';
    if (!this.stopReason) this.stopReason = aborted ? 'stopped' : 'completed';
    this._persist();
    const out = {
      ok: true,
      status: this.status,
      stopReason: this.stopReason,
      resumed,
      completedAreas: this.completedAreas,
      totalAreas: this.totalAreas,
      leadsEmitted: this.leadsEmitted,
      areaErrors: this.areaErrors.slice(0, 20)
    };
    this.emit('status', { type: 'status', ...out });
    return out;
  }

  /** Streaming dedup gate + forward to the uplink callback. */
  _acceptLead(lead, area) {
    if (!lead || !lead.name || this.signal.aborted) return false;
    const keys = leadDedupeKeys(lead);
    if (keys.length && this.seenKeys.hasAny(keys)) return false;
    if (keys.length) this.seenKeys.addAll(keys);
    const enriched = {
      ...lead,
      area: lead.area || area.name,
      pincode: lead.pincode || area.pincode || '',
      country: lead.country || this.country
    };
    this.leadsEmitted += 1;
    if (this.onLead) {
      try { this.onLead(enriched); } catch (_) {}
    }
    return true;
  }
}

function createJustdialSweeper(opts) {
  return new JustdialAreaSweeper(opts);
}

module.exports = {
  JustdialAreaSweeper,
  createJustdialSweeper,
  loadCheckpoint,
  saveCheckpoint,
  clearCheckpoint,
  sweepSignature,
  leadDedupeKeys,
  randomJitterMs,
  abortableSleep,
  CHECKPOINT_FILE,
  PACING_MIN_MS,
  PACING_MAX_MS,
  BACKOFF_MS
};