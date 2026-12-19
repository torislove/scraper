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
const { EngineBreaker, zeroLeadRecheck } = require('./engineProbe');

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
    resumeFolderId = '',
    startZoneIndex = 0,
    completedZoneIndices = [],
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
    const { runGmapBulkZoneBatch } = require('../server/src/engines/gmapBulk');
    const { scrapeDirectGoogleMapsBatch } = require('../server/src/engines/gmapDirect');
    const { scrapeSovereignSingleZone } = require('../server/src/engines/directories');
    const { scrapeSocialDorks } = require('../server/src/engines/socialDork');
    const { scrapeSovereignRegistries } = require('../server/src/engines/registries');
    const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
    const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');

    const dispatchPlan = await prepareCategoryZoneDispatch({
      query, subcategories, location, country, scope, zoneMode, maxZones
    });

    const sessionId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const abortController = new AbortController();
    const { signal } = abortController;
    const uplink = createLeadUplink({
      serverUrl: targetServerUrl || 'http://127.0.0.1:5002',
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
    // Step 4.2 circuit breaker: 5 consecutive failures -> engine 'degraded'
    // (skipped for remaining zones so a dead engine never burns every zone);
    // re-enabled after 10 completed zones via a half-open trial zone.
    const breaker = new EngineBreaker({
      threshold: Number(process.env.LOCAL_ENGINE_BREAKER_THRESHOLD) || 5,
      reEnableAfter: 10,
      onStateChange: (engine, status) => this.emit('event', { type: 'engineState', sessionId, engine, status })
    });
    const recheckZones = [];
    const recordRecheck = (zoneName, counts) => {
      recheckZones.push({ zone: zoneName, counts });
      this.emit('event', { type: 'zoneRecheck', sessionId, zone: zoneName, counts });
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
      breaker,
      recheckZones,
      uncoveredZones: new Set(),
      abortController,
      uplink,
      startedAt: Date.now()
    };
    this.sessions.set(sessionId, session);

    uplink.initRemoteSession({
      sessionId,
      folderId: String(resumeFolderId || '').trim(),
      query: session.query,
      city: session.location,
      country: session.country,
      isMaster: dispatchPlan.scope === 'state' || dispatchPlan.scope === 'district',
      totalZones: dispatchPlan.totalZones,
      zonesSnapshot: dispatchPlan.zones || [],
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
      this.emit('event', { type: 'vendor', sessionId, vendor: sanitizePublicLead(lead) });
    };

    // Soft yield tracking: never permanently disable primary Maps engines
    // (outer/rural zones can legitimately have 0 leads before dense urban zones).
    // Only temporarily pause auxiliary engines and re-probe every 15 zones.
    const engineYield = {
      gmapBulk: { zones: 0, leads: 0 },
      gmapDirect: { zones: 0, leads: 0 },
      directories: { zones: 0, leads: 0 },
      socialDorks: { zones: 0, leads: 0 }
    };
    const engineSkippedForYield = (engine) => {
      if (engine === 'gmapBulk' || engine === 'gmapDirect' || engine === 'directories') return false;
      const s = engineYield[engine];
      return Boolean(s) && s.zones >= 12 && s.leads === 0 && (s.zones % 5 !== 0);
    };

    const allPackets = dispatchPlan.dispatchPackets || [];
    const doneSet = new Set(Array.isArray(completedZoneIndices) ? completedZoneIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0) : []);
    const startIdx = Math.max(0, Number(startZoneIndex) || 0);
    const packets = allPackets.filter((p, i) => {
      const zIdx = Number.isFinite(Number(p?.zoneIndex)) ? Number(p.zoneIndex) : i;
      return !doneSet.has(zIdx) && zIdx >= startIdx;
    });
    session.completedZones = Math.max(0, allPackets.length - packets.length);
    const dynamicSubdivCap = Math.max(48, Math.min(240, Math.ceil(allPackets.length * 0.75)));
    let dynamicSubdivAdded = 0;
    const seenSubdivNames = new Set(allPackets.map((p) => String(p?.zoneName || '').toLowerCase().trim()).filter(Boolean));
    let qPos = 0;
    const workersCount = Math.min(packets.length || 1, profile.zoneConcurrency);

    // Per-zone watchdog: generous enough that slow-but-productive zones finish
    // (they were previously truncated at 15s and counted complete, losing leads
    // and forcing redundant re-scrapes). Still bounds hung zones so one dead
    // engine can never stall the whole worker queue.
    const zoneTimeoutMs = Math.max(30000, Number(process.env.LOCAL_ZONE_TIMEOUT_MS) || 180000);
    const retryDelayMs = Math.max(0, Number(process.env.LOCAL_ZONE_RETRY_DELAY_MS ?? 5000));

    const runWorker = async () => {
      while (!signal.aborted && qPos < packets.length) {
        const idx = qPos++;
        const pkt = packets[idx];
        // Step 4.3 zero-lead cross-check: per-engine lead counts for this zone.
        const engineLeads = { gmapBulk: 0, gmapDirect: 0, directories: 0, socialDorks: 0 };
        const mkOnLead = (engine) => (r) => {
          engineLeads[engine] += 1;
          if (engineYield[engine]) engineYield[engine].leads += 1;
          emitLead(r, pkt.zoneName);
        };
        // Step 4 (retry-once): a zone whose engines ALL reject is retried a
        // single time after a short backoff before being marked uncovered.
        const runZoneOnce = async (zSignal) => {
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
            ));
          const taskDefs = [
            {
              engine: 'gmapBulk',
              run: breaker.isSkipped('gmapBulk') ? null : async () => {
                const emitBulk = mkOnLead('gmapBulk');
                return runGmapBulkZoneBatch({
                  queries: zoneQueries,
                  zone: zObj,
                  baseCity: session.location,
                  countryCode: session.country,
                  radius: Math.max(1200, Math.round((pkt.radiusKm || 2.5) * 1000)),
                  depth: 6,
                  concurrency: Math.max(8, Number(profile.gmapBulkConcurrency) || 12),
                  timeoutMs: 24000,
                  signal: zSignal,
                  onLead: emitBulk
                });
              }
            },
            {
              engine: 'gmapDirect',
              // Step 4.2: skip engines whose breaker is open (degraded) so a
              // dead engine never burns every remaining zone.
              run: (breaker.isSkipped('gmapDirect') || engineSkippedForYield('gmapDirect')) ? null : () => scrapeDirectGoogleMapsBatch({
                queries: zoneQueries,
                zone: zObj,
                baseCity: session.location,
                countryCode: session.country,
                maxPages: pkt.gmapPages,
                secondaryMaxPages: pkt.gmapSecondaryPages,
                concurrency: profile.gmapDirectConcurrency,
                signal: zSignal,
                onLead: mkOnLead('gmapDirect')
              })
            },
            {
              engine: 'directories',
              run: (breaker.isSkipped('directories') || engineSkippedForYield('directories')) ? null : () => scrapeSovereignSingleZone({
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
                onLead: mkOnLead('directories')
              })
            },
            {
              engine: 'socialDorks',
              run: (breaker.isSkipped('socialDorks') || engineSkippedForYield('socialDorks')) ? null : () => scrapeSocialDorks({
                category: dispatchPlan.queriesToRun[idx % Math.max(1, dispatchPlan.queriesToRun.length)] || session.query,
                location: `${pkt.zoneName}, ${session.location}`,
                countryCode: session.country,
                maxPages: 1,
                signal: zSignal,
                onLead: mkOnLead('socialDorks')
              })
            }
          ];
          const settled = await Promise.allSettled(taskDefs.map((t) => (t.run ? t.run() : Promise.resolve(null))));
          let ranCount = 0;
          let failedCount = 0;
          let skippedCount = 0;
          settled.forEach((res, i) => {
            const engine = taskDefs[i].engine;
            if (!taskDefs[i].run) { skippedCount += 1; return; } // breaker-skipped: not a failure
            ranCount += 1;
            if (res.status === 'fulfilled') breaker.recordSuccess(engine);
            else {
              failedCount += 1;
              recordZoneError(pkt.zoneName, engine, res.reason);
              breaker.recordFailure(engine);
            }
          });
          return { ranCount, failedCount, skippedCount, engineLeads: { ...engineLeads } };
        };

        let zResult;
        try {
          const zSignal = AbortSignal.any([signal, AbortSignal.timeout(zoneTimeoutMs)]);
          zResult = await runZoneOnce(zSignal);
          if (zResult.ranCount > 0 && zResult.failedCount === zResult.ranCount && !signal.aborted && retryDelayMs > 0) {
            // Retry-once with short backoff (Step 1 deferral, now implemented).
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
            if (!signal.aborted) {
              const zSignal2 = AbortSignal.any([signal, AbortSignal.timeout(zoneTimeoutMs)]);
              zResult = await runZoneOnce(zSignal2);
            }
          }
          // Step 4.3 zero-lead cross-check: gmap 0 leads but another engine
          // found leads -> geo-pin mismatch, flag the zone for recheck.
          // A zone that produced nothing from any engine (all breaker-skipped,
          // or all failed even after the retry-once) is uncovered.
          const producedNothing = zResult.ranCount === 0 ||
            (zResult.ranCount > 0 && zResult.failedCount === zResult.ranCount);
          if (zeroLeadRecheck(zResult.engineLeads)) recordRecheck(pkt.zoneName, zResult.engineLeads);
          else if (producedNothing) session.uncoveredZones.add(pkt.zoneName);
          const gmapHits = (Number(zResult.engineLeads?.gmapBulk) || 0) + (Number(zResult.engineLeads?.gmapDirect) || 0);
          if (gmapHits >= 40 && Number(pkt.tileDepth || 0) < 1 && dynamicSubdivAdded < dynamicSubdivCap && !signal.aborted) {
            const { requestH3SubdivisionZones } = require('../server/src/services/localityMapper');
            const subZones = await requestH3SubdivisionZones(
              { name: pkt.zoneName, lat: pkt.lat, lng: pkt.lng, radiusKm: pkt.radiusKm, h3Cell: pkt.h3Cell, tileDepth: pkt.tileDepth || 0 },
              { cityName: session.location, countryCode: session.country, uniqueHits: gmapHits, maxChildren: 4 }
            ).catch(() => []);
            for (const sub of subZones) {
              if (dynamicSubdivAdded >= dynamicSubdivCap || !sub?.name) break;
              const k = String(sub.name).toLowerCase().trim();
              if (!k || seenSubdivNames.has(k)) continue;
              seenSubdivNames.add(k);
              packets.push({ ...pkt, zoneName: sub.name, lat: sub.lat, lng: sub.lng, radiusKm: sub.radiusKm || 1.2, h3Cell: sub.h3Cell, tileDepth: (pkt.tileDepth || 0) + 1, zoneIndex: packets.length });
              session.totalZones += 1;
              dynamicSubdivAdded += 1;
            }
          }
        } catch (err) {
          recordZoneError(pkt.zoneName, 'zone-dispatch', err);
          session.uncoveredZones.add(pkt.zoneName);
        }
        breaker.noteZone(); // advance half-open timers for degraded engines
        for (const engine of Object.keys(engineYield)) {
          engineYield[engine].zones += 1;
          if (engineYield[engine].zones === 10 && engineYield[engine].leads === 0) {
            console.warn(`[LocalEngine] ${engine} produced 0 leads in 10 zones -> skipped for this sweep`);
            this.emit('event', { type: 'engineState', sessionId, engine, status: 'yield_skipped' });
          }
        }
        session.completedZones += 1;
        // Flush leads + exact completedZoneIndex to server immediately after EVERY zone
        // so leads are saved instantaneously and resuming never repeats finished zones.
        await uplink.flush({
          progress: {
            sessionId,
            status: signal.aborted ? 'stopped' : 'running',
            completedZones: session.completedZones,
            completedZoneIndex: Number.isFinite(Number(pkt.zoneIndex)) ? Number(pkt.zoneIndex) : idx,
            totalZones: session.totalZones
          }
        }).catch(() => {});
        this.emit('event', {
          type: 'progress',
          sessionId,
          status: 'running',
          currentZone: pkt.zoneName,
          completedZones: session.completedZones,
          totalZones: session.totalZones,
          leadsFound: session.leadsFound,
          failedZones: zoneErrors.length,
          engineStates: breaker.getStatuses(),
          uplink: uplink.getStats()
        });
      }
    };

    (async () => {
      // Run city-scoped sovereign registries (Practo all categories/subcategories/zones,
      // Lybrate, NPPES, international registries) alongside zone workers — strictly for
      // this session's city & zones (zero cross-city leaks).
      const registryTask = scrapeSovereignRegistries({
        category: session.query,
        subcategories: dispatchPlan.queriesToRun || [],
        city: session.location,
        zones: dispatchPlan.zones || [],
        countryCode: session.country,
        maxResults: 200,
        deep: true,
        signal,
        onLead: (r) => emitLead(r, r.locality || session.location)
      }).catch((err) => {
        recordZoneError(session.location, 'registries', err);
        return [];
      });

      await Promise.allSettled([
        registryTask,
        ...Array.from({ length: workersCount }, () => runWorker())
      ]);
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
        uncoveredZones: [...session.uncoveredZones],
        recheckZones: session.recheckZones,
        engineStates: breaker.getStatuses(),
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

  /**
   * All-area upgrade (Step 3): checkpointed JustDial all-area sweep. Sweeps
   * every area/locality/zone of one city with full keyword variants, jitter +
   * backoff transport, and streaming dedup; resumes from the exact uncompleted
   * area index after restarts (justdial_sweep_checkpoint.json).
   */
  async startJustdialAreaSweep({
    query,
    city,
    country = 'IN',
    subcategories = [],
    maxAreasPerCity = 0,
    ownerUserId = 'default',
    targetServerUrl = '',
    masterKey = '',
    bearerToken = ''
  } = {}) {
    if (!query || !city) throw new Error('query and city are required.');

    const profile = getLocalSystemRamProfile();
    const { applyResourceProfile } = require('../server/src/services/concurrency');
    applyResourceProfile({
      ...profile,
      totalGb: String(profile.osTotalGb),
      tier: profile.heapTargetMb >= 8192 ? 'local_10gb_ultraturbo' : 'local_6gb_ultraturbo'
    });

    const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
    const { createJustdialSweeper } = require('./justdialSweep');
    const specificity = classifyQuery(String(query), String(country || 'IN').toUpperCase());

    const sessionId = `jd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const uplink = createLeadUplink({
      serverUrl: targetServerUrl || 'http://127.0.0.1:5002',
      masterKey,
      bearerToken,
      batchSize: 100,
      onStats: (st) => this.emit('event', { type: 'uplink', sessionId, ...st })
    });

    const seenKeys = new Set();
    const sweeper = createJustdialSweeper({
      query,
      city,
      country,
      subcategories,
      ownerUserId,
      maxAreasPerCity,
      onLead: (raw) => {
        if (!raw || !raw.name) return;
        const lead = { ...raw, sessionId, city: raw.city || city, country: raw.country || country, ownerUserId };
        if (!passesUniversalPurityGate(lead, specificity)) return;
        const key = lead.placeId || `${String(lead.name).toLowerCase()}::${String(lead.mobilePhone || lead.phone || '')}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        uplink.enqueueLead(lead);
        this.emit('event', { type: 'vendor', sessionId, vendor: lead });
      }
    });

    const session = {
      id: sessionId,
      status: 'running',
      ownerUserId: String(ownerUserId || 'default').trim(),
      profile,
      query,
      location: city,
      country: String(country || 'IN').toUpperCase(),
      scope: 'city_areas',
      totalZones: 0,
      completedZones: 0,
      leadsFound: 0,
      zoneErrors: [],
      breaker: null,
      recheckZones: [],
      uncoveredZones: new Set(),
      abortController: sweeper.abortController,
      sweeper,
      uplink,
      startedAt: Date.now()
    };
    this.sessions.set(sessionId, session);

    uplink.initRemoteSession({
      sessionId,
      query,
      city,
      country: session.country,
      isMaster: false,
      totalZones: 0,
      ownerUserId
    }).catch(() => {});

    sweeper.on('progress', (ev) => {
      session.completedZones = ev.completedAreas || 0;
      session.totalZones = ev.totalAreas || 0;
      session.leadsFound = ev.leadsEmitted || 0;
      this.emit('event', { ...ev, sessionId });
    });
    sweeper.on('areaError', (ev) => {
      session.zoneErrors.push(ev);
      this.emit('event', { ...ev, sessionId });
    });

    (async () => {
      const out = await sweeper.run();
      session.status = out.status === 'completed' ? 'complete' : (out.status === 'failed' ? 'failed' : 'stopped');
      const flushRes = await uplink.flush({
        progress: { sessionId, status: session.status, completedZones: session.completedZones, totalZones: session.totalZones }
      });
      this.emit('event', {
        type: 'status',
        sessionId,
        status: session.status,
        stopReason: out.stopReason || '',
        completedZones: session.completedZones,
        totalZones: session.totalZones,
        leadsFound: session.leadsFound,
        failedZones: session.zoneErrors.length,
        zoneErrors: session.zoneErrors.slice(0, 20),
        uplink: flushRes?.stats || uplink.getStats()
      });
    })().catch((err) => {
      session.status = 'failed';
      this.emit('event', { type: 'status', sessionId, status: 'failed', error: String(err?.message || err) });
    });

    return {
      ok: true,
      sessionId,
      mode: 'local_system_ram_justdial_areas',
      query,
      city,
      country: session.country,
      profile: { tier: profile.tier, heapTargetMb: profile.heapTargetMb },
      uplinkEnabled: uplink.getStats().enabled
    };
  }

  stopSweep(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return { ok: false, error: 'Session not found' };
    // All-area upgrade (Step 3): sweeper sessions checkpoint their progress on
    // stop, so a later start resumes from the exact uncompleted area index.
    if (s.sweeper && typeof s.sweeper.stop === 'function') {
      s.sweeper.stop('stopped');
    } else {
      s.abortController.abort();
    }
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
      uncoveredZones: [...(s.uncoveredZones || [])],
      recheckZones: s.recheckZones || [],
      engineStates: s.breaker ? s.breaker.getStatuses() : {},
      uplink: s.uplink.getStats()
    };
  }
}

module.exports = { LocalZoneRunner };
