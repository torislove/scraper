'use strict';

/**
 * server/src/services/hubDeepRunner.js
 * Independent Hub-Level Deep Parallel Engine Coordinator.
 *
 * Runs once per unique (sessionId, hubCity) asynchronously on `scraper-worker`
 * (or local `ROLE=all`), liberating JustDial Turbo, Practo Doctors + Establishments,
 * Lybrate, Sovereign Directories, and deep multi-page Social Dorks from the
 * 12s Zone-0 / Zone-6 cutoffs while keeping per-zone `zone-fetch` sub-second.
 *
 * Accepted leads flow through the identical geo-boundary, purity, canonical
 * subcategory, zone-snapping, SQLite WAL, Redis enrichment queue, and live
 * SSE broadcast pipeline used by primary zone extraction.
 */

const store = require('../store');
const folderStore = require('../folderStore');
const sse = require('../sse');
const { assertCountryEnabled } = require('../countryRegistry');
const { classifyQuery, passesUniversalPurityGate } = require('../taxonomy/classifier');
const { normalizeLead } = require('../engines/contract');
const { sanitizePublicLead } = require('./leadSanitizer');
const { passesGeoBoundaryGate, unpackCompactBounds } = require('./geoBoundaryGate');
const { parseAddress } = require('./addressParser');
const { resolveCanonicalSubcategory } = require('./canonicalSubcategory');
const { isSessionStopped } = require('./stoppedSessionGate');
const { foldCampusSubEntities } = require('./subEntityFolder');
const { snapLeadsToCleanZonesBatch } = require('./localityMapper');
const { scrapeSovereignDirectory } = require('../engines/directories');
const { scrapeJustdialTurbo, prewarmNcatIds } = require('../engines/justdial');
const { resolveTwinCityNames } = require('../geo/geoCanonical');
const { scrapeSocialDorks } = require('../engines/socialDork');
const { scrapeSovereignRegistries } = require('../engines/registries');
const { planZoneEngineDispatch } = require('../engines/engineRouter');
const turboLeaseCoordinator = require('./turboLeaseCoordinator');

const MAX_TRACKED_HUB_RUNS = 400;
const launchedHubRuns = new Map(); // `${sid}::${hubLower}` -> { startedAt, done }

function recordHubLaunch(key) {
  if (launchedHubRuns.size >= MAX_TRACKED_HUB_RUNS) {
    const oldest = launchedHubRuns.keys().next().value;
    if (oldest) launchedHubRuns.delete(oldest);
  }
  const entry = { startedAt: Date.now(), done: false };
  launchedHubRuns.set(key, entry);
  return entry;
}

function buildDedupKey(lead = {}) {
  const pid = String(lead.placeId || lead.platformLink || '').trim().toLowerCase();
  if (pid) return `id:${pid}`;
  const mob = String(lead.mobilePhone || lead.phone || '').replace(/\D/g, '').slice(-10);
  const name = String(lead.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 42);
  if (mob.length >= 7 && name) return `mp:${mob}:${name}`;
  return `nc:${name}:${String(lead.city || '').toLowerCase().trim()}`;
}

function needsEnrichment(lead = {}) {
  const hasMobile = Boolean(lead.mobilePhone || (lead.phone && !lead.landlinePhone));
  const hasEmail = Boolean(lead.email || (Array.isArray(lead.emails) && lead.emails.length > 0));
  const hasSocial = Boolean(lead.instagram || lead.facebook || lead.linkedin || lead.youtube || lead.twitter);
  return !hasMobile || !hasEmail || !hasSocial;
}

function launchHubDeepScrape({
  sessionId = '',
  ownerUserId = 'default',
  folderId = '',
  city = '',
  hubCity = '',
  stateName = '',
  districtName = '',
  country = 'IN',
  query = '',
  queries = [],
  zones = [],
  bounds = null,
  scope = 'city',
  isMaster = false,
  timeoutMs = 105000
} = {}) {
  const sid = String(sessionId || '').trim();
  const cleanHub = String(hubCity || city || '').split(',')[0].trim();
  if (!sid || !cleanHub) return { launched: false, reason: 'missing_session_or_hub' };
  if (isSessionStopped(sid)) return { launched: false, reason: 'session_stopped' };

  const dedupeHubKey = `${sid}::${cleanHub.toLowerCase()}`;
  if (launchedHubRuns.has(dedupeHubKey)) {
    return { launched: false, duplicate: true, hubKey: dedupeHubKey };
  }

  const runState = recordHubLaunch(dedupeHubKey);
  sse.trackActiveSession?.(sid, ownerUserId, Boolean(isMaster));

  const cc = assertCountryEnabled(country || 'IN');
  const queryText = String(query || queries[0] || 'Businesses').trim();
  const subQueries = (Array.isArray(queries) && queries.length > 0 ? queries : [queryText])
    .map((q) => String(q || '').trim())
    .filter(Boolean)
    .slice(0, 60);
  const targetState = String(stateName || '').trim();
  const targetCity = String(city || cleanHub).trim();
  const targetScope = String(scope || (isMaster ? 'district' : 'city')).toLowerCase();
  const targetBounds = unpackCompactBounds(bounds);
  const folderRow = folderStore.resolveFolder ? folderStore.resolveFolder(sid || folderId) : null;
  const effectiveZones = (Array.isArray(zones) && zones.length > 0)
    ? zones
    : (Array.isArray(folderRow?.zonesSnapshot) ? folderRow.zonesSnapshot : []);
  const hubZones = effectiveZones.filter((z) => {
    const zCity = String(z?.searchLocation || z?.districtName || z?.city || '').split(',')[0].trim().toLowerCase();
    return !zCity || zCity === cleanHub.toLowerCase();
  }).slice(0, 150);

  const specificity = classifyQuery(queryText, cc);
  const dispatchPlan = planZoneEngineDispatch({
    category: queryText,
    queries: subQueries,
    zoneIndex: 0,
    countryCode: cc,
    specificity,
    compactServer: false
  });

  setImmediate(async () => {
    const runCtrl = new AbortController();
    const budgetTimer = setTimeout(() => {
      try { runCtrl.abort(new Error('hub_deep_timeout')); } catch (_) {}
    }, Math.max(25000, Math.min(300000, Number(timeoutMs) || 180000)));
    const stopPoll = setInterval(() => {
      if (isSessionStopped(sid) || runCtrl.signal.aborted) {
        try { runCtrl.abort(new Error('session_stopped')); } catch (_) {}
      }
    }, 1500);

    const seen = new Set();
    const pendingBatch = [];
    let flushing = false;
    let flushTimer = null;
    let persistedCount = 0;

    const flushPending = async () => {
      if (flushing || pendingBatch.length === 0) return;
      flushing = true;
      const chunk = pendingBatch.splice(0, 25);
      try {
        try {
          await snapLeadsToCleanZonesBatch(chunk, {
            cityName: targetCity,
            countryCode: cc,
            zones: effectiveZones
          });
        } catch (_) {}

        const foldedOut = foldCampusSubEntities(chunk);
        const folded = Array.isArray(foldedOut)
          ? foldedOut
          : (Array.isArray(foldedOut?.kept) ? foldedOut.kept : chunk);
        const savedLeads = [];
        for (const lead of folded) {
          if (isSessionStopped(sid)) break;
          try {
            const res = store.saveVendor(lead, sid, { ownerUserId });
            if (res?.lead && (res.isNew || res.enriched)) {
              savedLeads.push(res.lead);
            }
          } catch (_) {}
        }

        if (savedLeads.length > 0) {
          try { store.flushSqliteWriteBuffer?.(); } catch (_) {}
          persistedCount += savedLeads.length;
          for (const sl of savedLeads) {
            const pub = sanitizePublicLead(sl);
            if (!pub) continue;
            sse.broadcastVendor(pub, sid, { ownerUserId });
            if (needsEnrichment(sl) && !isSessionStopped(sid)) {
              turboLeaseCoordinator.enqueueEnrichTask({
                sessionId: sid,
                ownerUserId,
                leadId: sl.id,
                website: sl.website || '',
                name: sl.name,
                locality: sl.locality || sl.area || '',
                city: sl.city || cleanHub || targetCity,
                country: cc,
                placeId: sl.placeId || '',
                phone: sl.mobilePhone || sl.phone || '',
                isMobile: Boolean(sl.mobilePhone),
                landlinePhone: sl.landlinePhone || ''
              }).catch(() => {});
            }
          }
        }
      } catch (_) {
      } finally {
        flushing = false;
        if (pendingBatch.length > 0 && !isSessionStopped(sid)) {
          setImmediate(() => { flushPending().catch(() => {}); });
        }
      }
    };

    const scheduleFlush = () => {
      if (pendingBatch.length >= 10) {
        if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
        flushPending().catch(() => {});
        return;
      }
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          flushPending().catch(() => {});
        }, 350);
      }
    };

    const accept = (raw, engineKey) => {
      if (!raw || (!raw.name && !raw.title)) return;
      if (runCtrl.signal.aborted || isSessionStopped(sid)) return;
      try {
        const norm = normalizeLead({
          ...raw,
          country: raw.country || cc,
          city: raw.city || cleanHub || targetCity,
          state: raw.state || targetState,
          query: queryText
        }, engineKey);
        if (!passesGeoBoundaryGate(norm, {
          country: cc,
          targetCity: targetCity || cleanHub,
          targetState,
          scope: targetScope,
          bounds: targetBounds
        }).ok) return;
        if (!passesUniversalPurityGate(norm, specificity)) return;

        if (!norm.city || norm.city.toLowerCase() === targetCity.toLowerCase()) {
          const parsedAddr = parseAddress(norm.address || '', cc);
          if (parsedAddr.city) norm.city = parsedAddr.city;
          else if (cleanHub) norm.city = cleanHub;
        }
        if (!norm.state && targetState) norm.state = targetState;
        const resolvedSub = resolveCanonicalSubcategory(
          norm,
          specificity,
          raw.matchedSubcategory || raw.subcategory || queryText,
          norm.matchedSubcategory || norm.subcategory
        );
        if (resolvedSub) {
          norm.matchedSubcategory = resolvedSub;
          if (!norm.subcategory) norm.subcategory = resolvedSub;
        }
        const key = buildDedupKey(norm);
        if (seen.has(key)) return;
        seen.add(key);
        pendingBatch.push(norm);
        scheduleFlush();
      } catch (_) {}
    };

    try {
      const hubTasks = [];
      const twinHubs = resolveTwinCityNames(cleanHub, cc);
      if (cc === 'IN') {
        await prewarmNcatIds(subQueries.slice(0, 24), cleanHub).catch(() => {});
        hubTasks.push(
          scrapeJustdialTurbo({
            category: queryText,
            subcategories: subQueries,
            city: cleanHub,
            district: districtName || '',
            stateName: targetState,
            targetBounds,
            zones: hubZones,
            maxPages: 8,
            signal: runCtrl.signal,
            onLead: (r) => accept(r, 'justdial_hub_deep')
          }).catch(() => [])
        );
        for (const twin of twinHubs.slice(0, 2)) {
          hubTasks.push(
            scrapeJustdialTurbo({
              category: queryText,
              subcategories: subQueries.slice(0, 16),
              city: twin,
              district: districtName || '',
              stateName: targetState,
              targetBounds,
              zones: hubZones,
              maxPages: 6,
              signal: runCtrl.signal,
              onLead: (r) => accept(r, 'justdial_twin_deep')
            }).catch(() => [])
          );
        }
      }

      hubTasks.push(
        scrapeSovereignDirectory({
          country: cc,
          ownerUserId,
          category: queryText,
          city: cleanHub,
          district: districtName || '',
          zones: hubZones,
          bounds: targetBounds,
          intentType: specificity.intentType || 'service',
          subcategories: subQueries,
          signal: runCtrl.signal,
          onLead: (r) => accept(r, 'directory_hub_deep')
        }).catch(() => [])
      );

      hubTasks.push(
        scrapeSovereignRegistries({
          category: queryText,
          subcategories: subQueries,
          city: cleanHub,
          zones: hubZones,
          countryCode: cc,
          maxResults: 900,
          maxPages: 30,
          deep: true,
          signal: runCtrl.signal,
          onLead: (r) => accept(r, 'registry_hub_deep')
        }).catch(() => [])
      );
      for (const twin of twinHubs.slice(0, 2)) {
        hubTasks.push(
          scrapeSovereignRegistries({
            category: queryText,
            subcategories: subQueries.slice(0, 16),
            city: twin,
            zones: hubZones,
            countryCode: cc,
            maxResults: 500,
            maxPages: 20,
            deep: true,
            signal: runCtrl.signal,
            onLead: (r) => accept(r, 'registry_twin_deep')
          }).catch(() => [])
        );
      }

      if (dispatchPlan.runSocialDorks) {
        const socialSlice = subQueries.slice(0, 3);
        for (const sq of socialSlice) {
          hubTasks.push(
            scrapeSocialDorks({
              category: sq,
              location: cleanHub,
              countryCode: cc,
              maxPages: 3,
              signal: runCtrl.signal,
              onLead: (r) => accept(r, 'social_hub_deep')
            }).catch(() => [])
          );
        }
      }

      await Promise.allSettled(hubTasks);
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      while (pendingBatch.length > 0 && !isSessionStopped(sid)) {
        await flushPending();
      }
      if (persistedCount > 0 && typeof store.flushAdminVaultSync === 'function') {
        store.flushAdminVaultSync().catch(() => {});
      }
    } finally {
      clearTimeout(budgetTimer);
      clearInterval(stopPoll);
      if (flushTimer) clearTimeout(flushTimer);
      runState.done = true;
    }
  });

  return { launched: true, hubKey: dedupeHubKey };
}

module.exports = {
  launchHubDeepScrape,
  needsEnrichment
};
