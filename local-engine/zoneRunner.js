'use strict';

/**
 * local-engine/zoneRunner.js
 * Isolated 6-10 GB System-RAM scraping runner. Executes heavy crawls strictly
 * on the local machine using pre-warmed 11-country zone atlases & keep-alive sockets,
 * streaming ONLY clean leads via leadUplink to the remote server.
 */

const EventEmitter = require('events');
const { getLocalSystemRamProfile } = require('./hardwareProfile');
const { createLeadUplink } = require('./leadUplink');

class LocalZoneRunner extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map();
  }

  async startSweep({
    query,
    location,
    country = 'IN',
    scope = 'auto',
    zoneMode = 'all',
    subcategories = [],
    maxZones = 0,
    targetServerUrl = '',
    masterKey = '',
    bearerToken = '',
    ownerUserId = 'default'
  } = {}) {
    if (!query || !location) throw new Error('query and location are required.');

    const profile = getLocalSystemRamProfile();
    const { applyResourceProfile } = require('../server/src/services/concurrency');
    applyResourceProfile({
      ...profile,
      totalGb: String(profile.osTotalGb),
      tier: profile.heapTargetMb >= 8192 ? 'local_10gb_ultraturbo' : 'local_6gb_ultraturbo'
    });

    const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');
    const { scrapeDirectGoogleMapsBatch } = require('../server/src/engines/gmapDirect');
    const { scrapeSovereignSingleZone } = require('../server/src/engines/directories');
    const { scrapeSocialDorks } = require('../server/src/engines/socialDork');
    const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');

    const dispatchPlan = await prepareCategoryZoneDispatch({
      query, subcategories, location, country, scope, zoneMode, maxZones
    });

    const sessionId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const abortController = new AbortController();
    const { signal } = abortController;
    const uplink = createLeadUplink({
      serverUrl: targetServerUrl,
      masterKey,
      bearerToken,
      batchSize: 100,
      onStats: (st) => this.emit('event', { type: 'uplink', sessionId, ...st })
    });

    const specificity = classifyQuery(dispatchPlan.query || query, dispatchPlan.country);
    const zoneErrors = [];
    const recordZoneError = (zoneName, engine, err) => {
      if (signal.aborted) return; // user-initiated stop — not an engine failure
      const entry = {
        zone: zoneName,
        engine,
        message: String(err?.message || err || 'unknown error').slice(0, 300),
        at: Date.now()
      };
      zoneErrors.push(entry);
      console.warn(`[LocalEngine] zone error (${entry.engine}) @ ${entry.zone}: ${entry.message}`);
      this.emit('event', { type: 'zoneError', sessionId, ...entry });
    };
    const session = {
      id: sessionId,
      status: 'running',
      ownerUserId: String(ownerUserId || 'default').trim(),
      profile,
      query: dispatchPlan.query,
      location: dispatchPlan.locationName,
      country: dispatchPlan.country,
      scope: dispatchPlan.scope,
      totalZones: dispatchPlan.totalZones,
      completedZones: 0,
      leadsFound: 0,
      zoneErrors,
      abortController,
      uplink,
      startedAt: Date.now()
    };
    this.sessions.set(sessionId, session);

    uplink.initRemoteSession({
      sessionId,
      query: session.query,
      city: session.location,
      country: session.country,
      isMaster: dispatchPlan.scope === 'state' || dispatchPlan.scope === 'district',
      totalZones: dispatchPlan.totalZones,
      ownerUserId
    }).catch(() => {});

    const seenKeys = new Set();
    const emitLead = (raw, zoneName) => {
      if (!raw || !raw.name) return;
      const lead = { ...raw, sessionId, zone: raw.zone || zoneName, city: raw.city || session.location, country: session.country, ownerUserId };
      if (!passesUniversalPurityGate(lead, specificity)) return;
      const key = lead.placeId || `${String(lead.name).toLowerCase()}::${String(lead.mobilePhone || lead.phone || '')}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      session.leadsFound += 1;
      uplink.enqueueLead(lead);
      this.emit('event', { type: 'vendor', sessionId, vendor: lead });
    };

    const packets = dispatchPlan.dispatchPackets || [];
    let qPos = 0;
    const workersCount = Math.min(packets.length || 1, profile.zoneConcurrency);

    // Per-zone watchdog: generous enough that slow-but-productive zones finish
    // (they were previously truncated at 15s and counted complete, losing leads
    // and forcing redundant re-scrapes). Still bounds hung zones so one dead
    // engine can never stall the whole worker queue.
    const zoneTimeoutMs = Math.max(30000, Number(process.env.LOCAL_ZONE_TIMEOUT_MS) || 180000);
    const ENGINE_NAMES = ['gmapDirect', 'directories', 'socialDorks'];

    const runWorker = async () => {
      while (!signal.aborted && qPos < packets.length) {
        const idx = qPos++;
        const pkt = packets[idx];
        const zSignal = AbortSignal.any([signal, AbortSignal.timeout(zoneTimeoutMs)]);
        try {
          const zObj = { name: pkt.zoneName, lat: pkt.lat, lng: pkt.lng, radiusKm: pkt.radiusKm };
          // Step 3 fan-out: previously ONLY categoryChunks[0] reached gmap, so every
          // later chunk (expanded queries ~4..12) was silently dropped, losing leads.
          // The gmap batch engine parallelizes the full query list internally under
          // the tier semaphore, so hand it the complete deduplicated list in ONE
          // consolidated call per zone (no per-chunk calls, no cap changes).
          const flatChunkQueries = (Array.isArray(pkt.categoryChunks) ? pkt.categoryChunks : [])
            .flatMap((chunk) => (Array.isArray(chunk) ? chunk : [chunk]))
            .map((q) => String(q || '').trim())
            .filter(Boolean);
          const gmapQueries = Array.from(new Set(flatChunkQueries));
          const zoneQueries = gmapQueries.length > 0
            ? gmapQueries
            : Array.from(new Set(
              (dispatchPlan.queriesToRun || []).map((q) => String(q || '').trim()).filter(Boolean)
            )).slice(0, 12);
          const tasks = [
            scrapeDirectGoogleMapsBatch({
              queries: zoneQueries,
              zone: zObj,
              baseCity: session.location,
              countryCode: session.country,
              maxPages: pkt.gmapPages,
              secondaryMaxPages: pkt.gmapSecondaryPages,
              concurrency: profile.gmapDirectConcurrency,
              signal: zSignal,
              onLead: (r) => emitLead(r, pkt.zoneName)
            }),
            scrapeSovereignSingleZone({
              country: session.country,
              ownerUserId,
              category: dispatchPlan.queriesToRun[0] || session.query,
              city: session.location,
              zoneName: pkt.zoneName,
              zone: zObj,
              zoneIndex: idx,
              intentType: dispatchPlan.specificity?.intentType || 'service',
              // Step 3: full expanded query list (was slice(0, 8), silently truncating
              // subcategories 9+). scrapeSovereignSingleZone parallelizes internally
              // via Promise.allSettled and applies its own per-country query caps
              // (JD 6 / US+intl 4); real socket parallelism stays tier-semaphore-bound.
              subcategories: Array.isArray(dispatchPlan.queriesToRun) ? dispatchPlan.queriesToRun : [],
              signal: zSignal,
              onLead: (r) => emitLead(r, pkt.zoneName)
            }),
            scrapeSocialDorks({
              category: dispatchPlan.queriesToRun[idx % Math.max(1, dispatchPlan.queriesToRun.length)] || session.query,
              location: `${pkt.zoneName}, ${session.location}`,
              countryCode: session.country,
              maxPages: 1,
              signal: zSignal,
              onLead: (r) => emitLead(r, pkt.zoneName)
            })
          ];
          const results = await Promise.allSettled(tasks);
          results.forEach((res, i) => {
            if (res.status === 'rejected') recordZoneError(pkt.zoneName, ENGINE_NAMES[i] || `task${i}`, res.reason);
          });
        } catch (err) {
          recordZoneError(pkt.zoneName, 'zone-dispatch', err);
        }
        session.completedZones += 1;
        this.emit('event', {
          type: 'progress',
          sessionId,
          status: 'running',
          currentZone: pkt.zoneName,
          completedZones: session.completedZones,
          totalZones: session.totalZones,
          leadsFound: session.leadsFound,
          failedZones: zoneErrors.length,
          uplink: uplink.getStats()
        });
      }
    };

    (async () => {
      await Promise.allSettled(Array.from({ length: workersCount }, () => runWorker()));
      session.status = signal.aborted ? 'stopped' : 'complete';
      const flushRes = await uplink.flush({
        progress: { sessionId, status: session.status, completedZones: session.completedZones, totalZones: session.totalZones }
      });
      this.emit('event', {
        type: 'status',
        sessionId,
        status: session.status,
        completedZones: session.completedZones,
        totalZones: session.totalZones,
        leadsFound: session.leadsFound,
        failedZones: zoneErrors.length,
        zoneErrors: zoneErrors.slice(0, 20),
        uplink: flushRes?.stats || uplink.getStats()
      });
    })();

    return {
      ok: true,
      sessionId,
      mode: 'local_system_ram',
      profile: { tier: profile.tier, heapTargetMb: profile.heapTargetMb, zoneConcurrency: workersCount },
      totalZones: session.totalZones,
      categoriesCount: dispatchPlan.categoriesCount,
      uplinkEnabled: uplink.getStats().enabled
    };
  }

  stopSweep(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return { ok: false, error: 'Session not found' };
    s.abortController.abort();
    s.status = 'stopped';
    return { ok: true, sessionId, status: 'stopped', completedZones: s.completedZones, leadsFound: s.leadsFound };
  }

  findActiveSessionForUser(ownerUserId) {
    const cleanId = String(ownerUserId || '').trim();
    if (!cleanId) return null;
    for (const s of this.sessions.values()) {
      if (s && s.status === 'running' && String(s.ownerUserId || '') === cleanId) return s;
    }
    return null;
  }

  getStatus(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    return {
      sessionId: s.id,
      status: s.status,
      query: s.query,
      location: s.location,
      country: s.country,
      completedZones: s.completedZones,
      totalZones: s.totalZones,
      leadsFound: s.leadsFound,
      failedZones: (s.zoneErrors || []).length,
      zoneErrors: (s.zoneErrors || []).slice(0, 20),
      uplink: s.uplink.getStats()
    };
  }
}

module.exports = { LocalZoneRunner };
