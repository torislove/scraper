'use strict';

/**
 * local-engine/engineProbe.js
 * Step 4 — engine health + fallback (PLAN_ZONE_PRECISION.md Step 4):
 *  1. probeEngine(): one tiny wiring probe per engine with an ALREADY-ABORTED
 *     signal. Every engine short-circuits before any network I/O when the
 *     signal is aborted, so this proves the export wiring end-to-end with
 *     zero network requests and ~0 ms cost.
 *  2. EngineBreaker: N consecutive failures -> engine 'degraded' (skipped for
 *     the rest of the sweep so a dead engine never burns every zone); the
 *     breaker re-enables after M successful engine invocations (Step 4.2).
 *  3. zeroLeadRecheck(): zone finished by gmap with 0 leads but another engine
 *     found leads -> flagged 'recheck' (catches geo-pin mismatches).
 */

const ENGINE_NAMES = Object.freeze(['gmapDirect', 'directories', 'socialDorks']);

// Tiny probe payloads: one query / one zone. Engines must return fast on the
// aborted signal; anything else (throw / hang past timeout) marks the engine.
function probeTargets() {
  const ac = new AbortController();
  ac.abort(); // already aborted -> engines short-circuit before any I/O
  const { scrapeDirectGoogleMapsBatch } = require('../server/src/engines/gmapDirect');
  const { scrapeSovereignSingleZone } = require('../server/src/engines/directories');
  const { scrapeSocialDorks } = require('../server/src/engines/socialDork');
  return [
    {
      engine: 'gmapDirect',
      run: () => scrapeDirectGoogleMapsBatch({
        queries: ['plumbers'],
        zone: { name: 'ProbeZone', lat: 0, lng: 0, radiusKm: 1 },
        baseCity: 'Probeville',
        countryCode: 'IN',
        maxPages: 1,
        secondaryMaxPages: 0,
        concurrency: 1,
        signal: ac.signal
      })
    },
    {
      engine: 'directories',
      run: () => scrapeSovereignSingleZone({
        country: 'IN',
        category: 'plumbers',
        city: 'Probeville',
        zoneName: 'ProbeZone',
        zone: { name: 'ProbeZone', lat: 0, lng: 0, radiusKm: 1 },
        zoneIndex: 99, // past the 6/8 gates: only the OSM task path is exercised
        intentType: 'service',
        subcategories: [],
        signal: ac.signal
      })
    },
    {
      engine: 'socialDorks',
      run: () => scrapeSocialDorks({
        category: 'plumbers',
        location: 'Probeville',
        countryCode: 'IN',
        maxPages: 1,
        signal: ac.signal
      })
    }
  ];
}

/**
 * Probe every engine (or a filtered subset). Returns
 * { engine: { status: 'ok'|'down', ms, error } }. Never throws.
 */
async function probeAllEngines({ engines = ENGINE_NAMES, timeoutMs = 5000 } = {}) {
  const targets = probeTargets().filter((t) => engines.includes(t.engine));
  const out = {};
  await Promise.all(targets.map(async (t) => {
    const t0 = Date.now();
    let status = 'ok';
    let error = '';
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve(t.run()).catch((err) => { throw err; }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('probe timeout')), timeoutMs); })
      ]);
    } catch (err) {
      status = 'down';
      error = String(err?.message || err || 'unknown').slice(0, 200);
    } finally {
      if (timer) clearTimeout(timer);
    }
    out[t.engine] = { status, ms: Date.now() - t0, error };
  }));
  return out;
}

/**
 * Per-engine circuit breaker (Step 1.4 + Step 4.2):
 *  - recordFailure(engine): after `threshold` consecutive failures the engine
 *    becomes 'degraded' and zoneRunner skips it for the rest of the sweep.
 *  - noteZone(): called per completed zone; after `reEnableAfter` zones elapse
 *    a degraded engine goes 'half-open' — one trial zone is allowed through.
 *  - recordSuccess(engine): a half-open engine that survives its trial zone
 *    is re-enabled ('ok'); an ok engine just resets its failure streak.
 *  - A half-open engine that fails again re-degrades immediately.
 */
class EngineBreaker {
  constructor({ threshold = 5, reEnableAfter = 10, onStateChange = null } = {}) {
    this.threshold = Math.max(1, Number(threshold) || 5);
    this.reEnableAfter = Math.max(1, Number(reEnableAfter) || 10);
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    this.state = {}; // engine -> { status, consecutive, zonesSinceOpen }
  }

  _get(engine) {
    if (!this.state[engine]) this.state[engine] = { status: 'ok', consecutive: 0, zonesSinceOpen: 0 };
    return this.state[engine];
  }

  _set(engine, status) {
    const s = this._get(engine);
    if (s.status === status) return s;
    s.status = status;
    if (this.onStateChange) this.onStateChange(engine, status, s);
    return s;
  }

  isSkipped(engine) {
    return this._get(engine).status === 'degraded';
  }

  isHalfOpen(engine) {
    return this._get(engine).status === 'half-open';
  }

  getStatuses() {
    const out = {};
    for (const engine of ENGINE_NAMES) out[engine] = this._get(engine).status;
    return out;
  }

  recordFailure(engine) {
    const s = this._get(engine);
    if (s.status === 'half-open') {
      // Trial failed — re-degrade immediately and restart the zone wait.
      s.zonesSinceOpen = 0;
      return this._set(engine, 'degraded');
    }
    s.consecutive += 1;
    if (s.consecutive >= this.threshold) {
      s.zonesSinceOpen = 0;
      return this._set(engine, 'degraded');
    }
    return s.status;
  }

  recordSuccess(engine) {
    const s = this._get(engine);
    s.consecutive = 0;
    if (s.status === 'half-open') return this._set(engine, 'ok');
    return s.status;
  }

  /** Advance half-open timers for degraded engines (call once per zone). */
  noteZone() {
    for (const engine of ENGINE_NAMES) {
      const s = this._get(engine);
      if (s.status !== 'degraded') continue;
      s.zonesSinceOpen += 1;
      if (s.zonesSinceOpen >= this.reEnableAfter) {
        s.zonesSinceOpen = 0;
        this._set(engine, 'half-open');
      }
    }
  }
}

/**
 * Step 4.3 zero-lead cross-check: per-zone engine lead counts.
 * Counts = { engine: n }. Returns true when gmapDirect found 0 leads but at
 * least one other engine found leads -> the zone gets a 'recheck' flag
 * (likely geo-pin mismatch: gmap geocoded elsewhere, directory sources found
 * the businesses).
 */
function zeroLeadRecheck(counts = {}) {
  const gmap = Number(counts.gmapDirect) || 0;
  const others = ENGINE_NAMES
    .filter((e) => e !== 'gmapDirect')
    .reduce((sum, e) => sum + (Number(counts[e]) || 0), 0);
  return gmap === 0 && others > 0;
}

module.exports = { ENGINE_NAMES, probeAllEngines, EngineBreaker, zeroLeadRecheck };