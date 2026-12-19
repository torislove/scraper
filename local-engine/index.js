'use strict';

/**
 * local-engine/index.js
 * Standalone 6-10 GB System-RAM Local Compute Server (default port 5055).
 * Physically separate from Railway deployment: scrapes locally and streams ONLY leads to live server.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('../server/node_modules/express');
const { getLocalSystemRamProfile } = require('./hardwareProfile');
const { LocalZoneRunner } = require('./zoneRunner');
const { probeAllEngines } = require('./engineProbe');
const { buildPractoStatus, buildSessions } = require('./practoStatus');
const leadStore = require('./leadStore');


function createLocalEngineApp() {
  const bootProfile = getLocalSystemRamProfile();
  const { applyResourceProfile } = require('../server/src/services/concurrency');
  applyResourceProfile({
    ...bootProfile,
    totalGb: String(bootProfile.osTotalGb),
    tier: bootProfile.heapTargetMb >= 8192 ? 'local_10gb_ultraturbo' : 'local_6gb_ultraturbo'
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    // Allowlist only: never reflect arbitrary web origins into a localhost compute service.
    const allowed = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$|^https:\/\/([a-z0-9-]+\.)?scraper\.co\.in$/i;
    if (origin) {
      if (!allowed.test(origin)) return res.status(403).json({ ok: false, error: 'origin_not_allowed' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Master-Key, X-Device-Id, X-System-Sig, X-Phone');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  const runner = new LocalZoneRunner();
  const sseClients = new Set();

  runner.on('event', (ev) => {
    const line = `event: ${ev.type || 'message'}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of sseClients) {
      try { res.write(line); } catch (_) { sseClients.delete(res); }
    }
  });

  app.get('/health', (req, res) => {
    const profile = getLocalSystemRamProfile();
    res.json({ ok: true, status: 'online', engines: app.get('startupEngineProbe') || null, ...profile });
  });

  // No local page. The main app reads this JSON.
  app.get('/', (req, res) => res.redirect('/api/status'));
  app.get('/status', (req, res) => res.redirect('/api/status'));
  app.get('/api/status', (req, res) => {
    let practo = null;
    try { practo = buildPractoStatus(); } catch (err) { practo = { error: String(err.message || err) }; }
    const profile = getLocalSystemRamProfile();
    res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      engine: {
        tier: profile.tier,
        heapTargetMb: profile.heapTargetMb,
        zoneConcurrency: profile.zoneConcurrency,
        rssMb: Math.round(process.memoryUsage().rss / 1048576),
        heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576),
        heapTotalMb: Math.round(process.memoryUsage().heapTotal / 1048576),
        osTotalGb: profile.osTotalGb,
        osFreeGb: Number((os.freemem() / 1073741824).toFixed(1)),
        cpuCores: profile.cpuCores,
        uptimeSec: Math.round(process.uptime()),
        nodeVersion: process.version
      },
      practo,
      sessions: buildSessions(runner)
    });
  });

  // Every lead on disk, searchable and paged (light rows; detail on demand).
  app.get('/api/leads', (req, res) => {
    try {
      const data = leadStore.query({
        q: req.query.q,
        state: req.query.state,
        kind: req.query.kind,
        offset: req.query.offset,
        limit: req.query.limit
      });
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err.message || err) });
    }
  });

  app.get('/api/lead', (req, res) => {
    const lead = leadStore.getLead(req.query.file, req.query.line);
    if (!lead) return res.status(404).json({ ok: false, error: 'Lead not found' });
    res.json({ ok: true, lead });
  });

  // Downloads: clean export (JSONL + CSV) and any single lead file.
  const EXPORT_DIR = path.join(__dirname, 'data', 'practo', 'export');
  const LEADS_DIR = path.join(__dirname, 'data', 'practo', 'leads');
  const safeChild = (base, rel) => {
    const root = path.resolve(base);
    const full = path.resolve(root, String(rel || ''));
    return full.startsWith(root + path.sep) ? full : null;
  };

  app.get('/api/download/export', (req, res) => {
    const file = path.join(EXPORT_DIR, 'practo-all-leads.jsonl');
    if (!fs.existsSync(file)) return res.status(404).json({ ok: false, error: 'No export yet' });
    res.download(file, 'practo-all-leads.jsonl');
  });

  app.get('/api/download/export.csv', (req, res) => {
    const file = path.join(EXPORT_DIR, 'practo-all-leads.jsonl');
    if (!fs.existsSync(file)) return res.status(404).json({ ok: false, error: 'No export yet' });
    const { sanitizePublicLead, sanitizeCsvCell } = require('../server/src/services/leadSanitizer');
    const cols = ['id', 'name', 'phone', 'phones', 'email', 'website', 'address', 'area', 'city', 'state', 'pincode', 'category', 'entityType', 'rating', 'reviewsCount', 'experience', 'consultationFee', 'source'];
    const cell = (v) => {
      let s;
      if (Array.isArray(v)) s = v.join(' | ');
      else if (v && typeof v === 'object') s = String(v.name || v.label || v.title || '');
      else s = (v == null ? '' : String(v));
      s = sanitizeCsvCell(s);
      if (/[",\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="leads-export.csv"');
    res.write(cols.join(',') + '\n');
    const rl = require('readline').createInterface({ input: fs.createReadStream(file) });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      let lead;
      try { lead = sanitizePublicLead(JSON.parse(line)); } catch (_) { return; }
      res.write(cols.map((c) => cell(lead[c])).join(',') + '\n');
    });
    rl.on('close', () => res.end());
    rl.on('error', () => res.end());
  });

  app.get('/api/download/lead', (req, res) => {
    const file = safeChild(LEADS_DIR, req.query.path);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ ok: false, error: 'File not found' });
    res.download(file, path.basename(file));
  });

  app.post('/api/local-engine/start', async (req, res) => {
    try {
      const body = req.body || {};
      const bearerToken = String(body.bearerToken || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')).trim();
      const targetServerUrl = String(body.targetServerUrl || `http://127.0.0.1:${process.env.PORT || 5002}`).replace(/\/+$/, '');
      if (process.env.ENFORCE_LOCAL_QUOTA !== '0' && !body.resumeFolderId) {
        let tokenUid = '';
        try {
          if (bearerToken.includes('.')) {
            tokenUid = String(JSON.parse(Buffer.from(bearerToken.split('.')[1], 'base64url').toString('utf8'))?.uid || '');
          }
        } catch (_) {}
        const ownerCheckId = String(body.ownerUserId || tokenUid || '').trim();
        const activeLocal = ownerCheckId ? runner.findActiveSessionForUser?.(ownerCheckId) : null;
        if (activeLocal) {
          return res.status(409).json({
            ok: false,
            error: `Only one active scrape per account is allowed at a time ("${activeLocal.query} · ${activeLocal.location}" is still running).`,
            reason: 'active_scrape_in_progress',
            activeSessionId: activeLocal.id
          });
        }
        const authResp = await fetch(`${targetServerUrl}/api/local-uplink/authorize-scrape`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
            ...(req.headers['x-device-id'] ? { 'x-device-id': req.headers['x-device-id'] } : {}),
            ...(req.headers['x-system-sig'] ? { 'x-system-sig': req.headers['x-system-sig'] } : {}),
            ...(req.headers['x-phone'] ? { 'x-phone': req.headers['x-phone'] } : {})
          },
          body: JSON.stringify({
            edition: (body.scope === 'district' || body.scope === 'state') ? 'master' : 'client',
            scope: body.scope || 'auto',
            idempotencyKey: body.idempotencyKey || '',
            deviceId: body.deviceId || req.headers['x-device-id'] || '',
            systemSig: body.systemSig || req.headers['x-system-sig'] || '',
            phone: body.phone || body.phoneNumber || ''
          }),
          signal: AbortSignal.timeout(5000)
        });
        const authData = await authResp.json().catch(() => ({}));
        if (!authResp.ok || !authData.ok) {
          return res.status(authResp.status || 403).json({
            ok: false,
            error: authData.error || 'Quota or authentication check failed.',
            reason: authData.reason || 'upgrade_required',
            upgradeRequired: Boolean(authData.upgradeRequired)
          });
        }
      }
      // All-area upgrade (Step 3): mode switch for the checkpointed JustDial
      // all-area sweeper — same auth/quota gate, dedicated runner entry.
      if (String(body.mode || '') === 'justdial_areas') {
        const out = await runner.startJustdialAreaSweep({ ...body, bearerToken });
        return res.json(out);
      }
      const out = await runner.startSweep({ ...body, bearerToken });
      res.json(out);
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/local-engine/zone-fetch', async (req, res) => {
    const reqCtrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) reqCtrl.abort(); });
    const wantStream = req.query?.stream === '1' || String(req.headers?.accept || '').includes('application/x-ndjson');
    const { isSessionStopped, trackZoneController } = require('../server/src/services/stoppedSessionGate');
    let untrackCtrl = () => {};
    try {
      const b = req.body || {};
      const sid = String(b.sessionId || '').trim();
      if (sid && isSessionStopped(sid)) {
        return res.status(409).json({ ok: false, error: 'session_stopped' });
      }
      untrackCtrl = trackZoneController(sid, reqCtrl);
      const zone = b.zone && typeof b.zone === 'object' ? b.zone : null;
      if (!zone) return res.status(400).json({ ok: false, error: 'zone object is required.' });
      const cc = String(b.country || 'IN').toUpperCase();
      const city = String(b.city || zone.city || zone.name || '').trim();
      const targetState = String(b.stateName || zone.stateName || '').trim();
      const targetScope = String(b.scope || zone.stage || 'city').toLowerCase();
      const { passesGeoBoundaryGate, unpackCompactBounds } = require('../server/src/services/geoBoundaryGate');
      const { parseAddress } = require('../server/src/services/addressParser');
      const { runBoundedSecondary, claimUniqueHubForSession } = require('../server/src/services/zoneEngineSpeed');
      const targetBounds = unpackCompactBounds(b.bounds);
      const queries = Array.isArray(b.queries) && b.queries.length ? b.queries.slice(0, 30) : [String(b.query || 'Businesses')];
      const zoneIndex = Number.isInteger(Number(b.zoneIndex)) ? Number(b.zoneIndex) : 0;
      const { rotateZoneQueries } = require('../server/src/services/queryNormalizer');
      const { runGmapBulkZoneBatch } = require('../server/src/engines/gmapBulk');
      const { scrapeDirectGoogleMapsBatch } = require('../server/src/engines/gmapDirect');
      const { scrapeSovereignSingleZone, scrapeSovereignDirectory } = require('../server/src/engines/directories');
      const { scrapeJustdialTurbo } = require('../server/src/engines/justdial');
      const { scrapeSocialDorks } = require('../server/src/engines/socialDork');
      const { scrapeSovereignRegistries } = require('../server/src/engines/registries');
      const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
      const { normalizeLead, computeQualityScore } = require('../server/src/engines/contract');
      const { resolveCanonicalSubcategory } = require('../server/src/services/canonicalSubcategory');
      const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
      const { planZoneEngineDispatch } = require('../server/src/engines/engineRouter');
      const isSingleZoneBurst = Boolean(b.isSingleZoneBurst || (Number(b.totalZones || 0) > 0 && Number(b.totalZones) <= 4));
      const zSignal = AbortSignal.any([reqCtrl.signal, AbortSignal.timeout(isSingleZoneBurst ? 38000 : 28000)]);
      const specificity = classifyQuery(b.query || queries[0], cc);
      const seen = new Set();
      const leads = [];
      const engineStats = { gmapBulk: 0, gmapDirect: 0, directories: 0, justdialTurbo: 0, socialDorks: 0, registries: 0 };
      if (wantStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }
      const accept = (raw, src) => {
        if (!raw || (!raw.name && !raw.title) || reqCtrl.signal.aborted) return;
        const norm = normalizeLead({ ...raw, country: raw.country || cc, city: raw.city || city, zone: raw.zone || zone.name || city, query: b.query || queries[0] }, src);
        if (!passesGeoBoundaryGate(norm, { country: cc, targetCity: city, targetState, scope: targetScope, bounds: targetBounds }).ok) return;
        if (!passesUniversalPurityGate(norm, specificity)) return;
        const zoneLow = String(zone.name || '').toLowerCase();
        const cityLow = String(norm.city || '').toLowerCase();
        if (!norm.city || cityLow === zoneLow || (targetScope === 'state' && cityLow === city.toLowerCase())) {
          const parsedAddr = parseAddress(norm.address || '', cc);
          const zoneHub = String(zone.searchLocation || zone.districtName || '').split(',')[0].replace(/\s+district$/i, '').trim();
          if (parsedAddr.city) norm.city = parsedAddr.city;
          else if (zoneHub) norm.city = zoneHub;
        }
        if (!norm.state && targetState) norm.state = targetState;
        const canonSub = resolveCanonicalSubcategory(
          norm.matchedSubcategory || norm.subcategory || norm.query || b.query || queries[0],
          b.query || queries[0],
          `${norm.name || ''} ${norm.category || ''}`
        );
        if (canonSub) {
          norm.matchedSubcategory = canonSub;
          norm.subcategory = canonSub;
        }
        if (!Number.isFinite(Number(norm.qualityScore)) || Number(norm.qualityScore) <= 0) {
          norm.qualityScore = computeQualityScore(norm);
        }
        const key = norm.placeId || norm.mobilePhone || `${norm.name.toLowerCase()}|${(norm.state || targetState || norm.city || '').toLowerCase()}`;
        if (!key || seen.has(key)) return;
        seen.add(key);
        engineStats[src] = (engineStats[src] || 0) + 1;
        const pub = sanitizePublicLead(norm);
        leads.push(pub);
        if (wantStream && !res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'lead', lead: pub })}\n`);
        }
      };
      const radiusM = Math.max(1200, Math.round((Number(zone.radiusKm) || 2.5) * 1000));
      const dPlan = planZoneEngineDispatch({
        category: b.query || queries[0],
        queries,
        zoneIndex,
        countryCode: cc,
        specificity,
        compactServer: false,
        isUltraHardware: true,
        isInnerCoreZone: zoneIndex < 16
      });
      const { requestH3SubdivisionZones } = require('../server/src/services/localityMapper');
      const zoneHubCity = String(zone.searchLocation || zone.districtName || '').split(',')[0].replace(/\s+district$/i, '').trim() || city;
      const gmapBulkConc = Math.max(isSingleZoneBurst ? 12 : 8, Number(bootProfile.gmapBulkConcurrency) || 12);
      const gmapDirectConc = Math.max(isSingleZoneBurst ? 12 : 8, Number(bootProfile.gmapDirectConcurrency) || 12);
      const activeWaves = Array.isArray(dPlan.waves) && dPlan.waves.length > 0
        ? dPlan.waves
        : [{ waveIndex: 0, bulkQueries: dPlan.bulkQueries, directQueries: dPlan.directQueries }];
      const waveRunner = async () => {
        const stride = isSingleZoneBurst ? activeWaves.length : Math.min(4, activeWaves.length);
        for (let wi = 0; wi < activeWaves.length; wi += stride) {
          if (zSignal.aborted || reqCtrl.signal.aborted) break;
          const burst = activeWaves.slice(wi, wi + stride);
          await Promise.allSettled(burst.map((w) => Promise.allSettled([
            runGmapBulkZoneBatch({ queries: w.bulkQueries, zone, baseCity: city, countryCode: cc, radius: radiusM, depth: isSingleZoneBurst ? 10 : 8, concurrency: gmapBulkConc, fastFirstStrike: w.waveIndex === 0 && (zoneIndex === 0 || isSingleZoneBurst), timeoutMs: 28000, signal: zSignal, onLead: (r) => accept(r, 'gmapBulk') }).catch(() => []),
            scrapeDirectGoogleMapsBatch({ queries: w.directQueries, zone, baseCity: city, countryCode: cc, radius: radiusM, maxPages: isSingleZoneBurst ? 6 : 5, secondaryMaxPages: 3, concurrency: gmapDirectConc, signal: zSignal, onLead: (r) => accept(r, 'gmapDirect') }).catch(() => [])
          ])));
        }
      };
      const tasks = [
        waveRunner(),
        runBoundedSecondary(sid, 'directories', zSignal, 14000, (sig, hit) =>
          scrapeSovereignSingleZone({ country: cc, category: queries[0], city: zoneHubCity, zoneName: zone.name || zoneHubCity, zone, zoneIndex, intentType: specificity.intentType || 'service', subcategories: queries, signal: sig, onLead: (r) => { hit(); accept(r, 'directories'); } })
        ),
        runBoundedSecondary(sid, 'socialDorks', zSignal, 7500, (sig, hit) =>
          scrapeSocialDorks({ category: queries[zoneIndex % queries.length], location: `${zone.name || zoneHubCity}, ${zoneHubCity}`, countryCode: cc, maxPages: 1, signal: sig, onLead: (r) => { hit(); accept(r, 'socialDorks'); } })
        )
      ];
      const isHubTrigger = zoneIndex === 0 || Boolean(b.isFirstBatchZone) || claimUniqueHubForSession(sid, 'jdHubs', zoneHubCity, 4);
      if (isHubTrigger) {
        if (cc === 'IN') {
          tasks.push(
            runBoundedSecondary(sid, 'justdialTurbo', zSignal, 15000, (sig, hit) =>
              scrapeJustdialTurbo({ category: queries[0], subcategories: queries, city: zoneHubCity, district: zone.districtName || '', stateName: targetState, targetBounds, zones: [zone], maxPages: isSingleZoneBurst ? 4 : 3, signal: sig, onLead: (r) => { hit(); accept(r, 'justdialTurbo'); } })
            )
          );
        }
        if (zoneIndex === 0 || Boolean(b.isFirstBatchZone)) {
          tasks.push(
            runBoundedSecondary(sid, 'directoriesFull', zSignal, 14000, (sig, hit) =>
              scrapeSovereignDirectory({ country: cc, category: queries[0], subcategories: queries, city: zoneHubCity, district: zone.districtName || '', bounds: targetBounds, zones: [zone], intentType: specificity.intentType || 'service', signal: sig, onLead: (r) => { hit(); accept(r, 'directories'); } })
            ),
            runBoundedSecondary(sid, 'registries', zSignal, 14000, (sig, hit) =>
              scrapeSovereignRegistries({ category: queries[0], subcategories: queries, city: zoneHubCity, zones: [zone], countryCode: cc, maxResults: 120, deep: false, signal: sig, onLead: (r) => { hit(); accept(r, 'registries'); } })
            )
          );
        }
      }
      await Promise.allSettled(tasks);
      if (!wantStream && leads.length > 0 && !reqCtrl.signal.aborted) {
        const { drainWebsiteBatchForExport } = require('../server/src/services/leadEnricher');
        await Promise.race([
          drainWebsiteBatchForExport(leads, cc, 24, 3000).catch(() => 0),
          new Promise((r) => setTimeout(r, 3200))
        ]);
      }
      const gmapTotal = (Number(engineStats.gmapBulk) || 0) + (Number(engineStats.gmapDirect) || 0);
      const needsSubdivision = Boolean(Number(zone.tileDepth || 0) < 1 && gmapTotal >= 40 && !reqCtrl.signal.aborted);
      let subdivisionZones = [];
      if (needsSubdivision) {
        subdivisionZones = await requestH3SubdivisionZones(zone, {
          cityName: city,
          countryCode: cc,
          uniqueHits: gmapTotal,
          maxChildren: 4
        }).catch(() => []);
      }
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'done', ok: true, zoneIndex, count: leads.length, needsSubdivision, subdivisionZones, engineStats })}\n`);
          res.end();
        }
      } else {
        res.json({ ok: true, zoneIndex, count: leads.length, leads, needsSubdivision, subdivisionZones, engineStats });
      }
    } catch (err) {
      if (wantStream) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: 'error', error: err.message })}\n`);
          res.end();
        }
      } else {
        res.status(400).json({ ok: false, error: err.message });
      }
    } finally {
      untrackCtrl();
    }
  });

  app.post('/api/local-engine/stop', (req, res) => {
    const sid = String(req.body?.sessionId || req.query?.sessionId || '').trim();
    const { markSessionStopped } = require('../server/src/services/stoppedSessionGate');
    const abortedInFlight = sid ? markSessionStopped(sid) : 0;
    const out = runner.stopSweep(sid);
    if (!out.ok && sid) {
      return res.status(200).json({ ok: true, status: 'stopped', sessionId: sid, abortedInFlight });
    }
    res.status(out.ok ? 200 : 404).json({ ...out, abortedInFlight });
  });

  app.post('/api/local-engine/resume-clear', (req, res) => {
    const sid = String(req.body?.sessionId || req.query?.sessionId || '').trim();
    const { clearStoppedSession } = require('../server/src/services/stoppedSessionGate');
    if (sid) clearStoppedSession(sid);
    res.json({ ok: true, sessionId: sid });
  });

  app.get('/api/local-engine/status/:sessionId', (req, res) => {
    const st = runner.getStatus(req.params.sessionId);
    if (!st) return res.status(404).json({ ok: false, error: 'Session not found' });
    res.json({ ok: true, ...st });
  });

  app.get('/api/local-engine/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
  });

  // Step 4 startup self-test: prove each engine's export wiring with an
  // already-aborted-signal probe (zero network I/O, ~0 ms). Result is stored
  // on the app (visible at /health) and returned for the caller to log.
  const runStartupProbe = async () => {
    try {
      const probe = await probeAllEngines();
      app.set('startupEngineProbe', probe);
      return probe;
    } catch (err) {
      return null;
    }
  };

  return { app, runner, runStartupProbe };
}

if (require.main === module) {
  const port = Number(process.env.LOCAL_ENGINE_PORT || 5055);
  const { app, runStartupProbe } = createLocalEngineApp();
  app.listen(port, '127.0.0.1', async () => {
    const p = getLocalSystemRamProfile();
    console.log(`[LocalEngine] Listening on http://127.0.0.1:${port} | ${p.tier} (${(p.heapTargetMb / 1024).toFixed(0)} GB Heap, ${p.zoneConcurrency} zones)`);
    const probe = await runStartupProbe();
    if (probe) {
      const line = Object.entries(probe)
        .map(([name, r]) => `${name}=${r.status}${r.status !== 'ok' ? ` (${r.error})` : ''}`)
        .join(' ');
      console.log(`[LocalEngine] Engine self-test: ${line}`);
    } else {
      console.warn('[LocalEngine] Engine self-test failed to run');
    }
  });
}

module.exports = { createLocalEngineApp };
