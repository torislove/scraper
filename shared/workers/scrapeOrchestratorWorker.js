/**
 * shared/workers/scrapeOrchestratorWorker.js
 * Extension-free User-RAM Web Worker Orchestrator (Deployed + Localhost).
 * Runs zone scheduling, bounded LRU deduplication, micro-batch server ingest,
 * exact set-based resume, and off-thread CSV/vCard generation in the user's RAM.
 */

const SEEN_DEFAULT = 50000;
const INGEST_BATCH_MAX = 100;

let running = false;
let paused = false;
let stopped = false;
let activeSeenMax = SEEN_DEFAULT;
let abortController = null;
const seenKeys = new Set();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function leadKey(l) {
  if (!l) return '';
  const mob = String(l.mobilePhone || l.phone || '').replace(/\D/g, '').slice(-10);
  const slugName = String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (mob.length >= 10) {
    if (l.entityType === 'doctor' || /^dr\b/i.test(String(l.name || '').trim())) {
      return `doc:${mob}:${slugName.slice(0, 24)}`;
    }
    return `m:${mob}`;
  }
  return `n:${slugName}|${String(l.zone || l.city || '').toLowerCase().trim()}`;
}

function rememberKey(key) {
  if (!key || seenKeys.has(key)) return false;
  if (seenKeys.size >= activeSeenMax) {
    let drop = Math.ceil(activeSeenMax / 2);
    for (const k of seenKeys) {
      seenKeys.delete(k);
      if (--drop <= 0) break;
    }
  }
  seenKeys.add(key);
  return true;
}

function cleanCsvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+\d[\d\s\-()]{6,}$/.test(s.trim())) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function buildCsv(leads = []) {
  const cols = ['Business Name', 'Category', 'Mobile', 'Phone', 'Email', 'Website', 'Zone', 'Address', 'City', 'State', 'Country'];
  const rows = [cols.map(cleanCsvCell).join(',')];
  for (const l of leads) {
    if (!l || !l.name) continue;
    rows.push([
      l.name, l.matchedSubcategory || l.category, l.mobilePhone || '', l.phone || '',
      l.email || '', l.website || '', l.zone || '', l.address || '', l.city || '', l.state || '', l.country || ''
    ].map(cleanCsvCell).join(','));
  }
  return rows.join('\r\n');
}

function buildVcf(leads = []) {
  return leads
    .filter((l) => l && l.name && (l.mobilePhone || l.phone))
    .map((l) => [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${String(l.name).replace(/[\r\n]/g, ' ')}`,
      `ORG:${String(l.category || 'Business').replace(/[\r\n]/g, ' ')}`,
      `TEL;TYPE=CELL:${String(l.mobilePhone || l.phone)}`,
      l.email ? `EMAIL:${String(l.email)}` : '',
      l.address ? `ADR:;;${String(l.address).replace(/[\r\n;]/g, ' ')}` : '',
      'END:VCARD'
    ].filter(Boolean).join('\r\n'))
    .join('\r\n');
}

async function probeLocalEngine(localEngineUrl) {
  if (!localEngineUrl) return false;
  try {
    const res = await fetch(`${localEngineUrl.replace(/\/+$/, '')}/health`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(500)
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok);
  } catch (_) {
    return false;
  }
}

async function fetchJsonWithRetry(url, init, signal, maxRetries = 2) {
  let attempt = 0;
  const creds = init?.credentials || 'include';
  while (attempt <= maxRetries) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      const res = await fetch(url, { ...init, credentials: creds, signal });
      if (res.status === 429 || res.status === 503) {
        if (attempt === maxRetries) return res;
        await sleep(800 * (attempt + 1) + Math.round(Math.random() * 500));
        attempt += 1;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt === maxRetries || signal?.aborted) throw err;
      await sleep(700 * (attempt + 1));
      attempt += 1;
    }
  }
  throw new Error('Request failed');
}

async function ingestBatch({ apiBase, authToken, extraHeaders = {}, jobToken, sessionId, folderId, query, city, country, leads, completedZoneIndices, status, batchSize = INGEST_BATCH_MAX, signal }) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const chunkCap = Math.max(10, Math.min(INGEST_BATCH_MAX, Number(batchSize) || INGEST_BATCH_MAX));
  const list = Array.isArray(leads) ? leads : [];
  for (let i = 0; i < Math.max(1, list.length); i += chunkCap) {
    const chunk = list.slice(i, i + chunkCap);
    const isLast = i + chunkCap >= list.length;
    const res = await fetchJsonWithRetry(`${apiBase}/api/scrape/client-ingest`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jobToken,
        sessionId,
        folderId,
        query,
        city,
        country,
        leads: chunk,
        completedZoneIndices: isLast ? completedZoneIndices : [],
        status: isLast ? status : undefined
      })
    }, signal, 2);
    if (!res.ok) throw new Error(`Ingest HTTP ${res.status}`);
  }
}

async function fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload, signal }) {
  const body = JSON.stringify(payload);
  if (localAvailable && localUrl) {
    try {
      const localRes = await fetchJsonWithRetry(`${localUrl}/api/local-engine/zone-fetch`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body
      }, signal, 1);
      if (localRes.ok) return { res: localRes, via: 'local_engine' };
    } catch (_) { /* fall back seamlessly to server gateway */ }
  }
  const srvRes = await fetchJsonWithRetry(`${apiBase}/api/scrape/zone-fetch`, {
    method: 'POST',
    headers,
    body
  }, signal, 2);
  return { res: srvRes, via: 'server_thin_gateway' };
}

async function runOrchestration(cfg) {
  running = true;
  paused = false;
  stopped = false;
  abortController = new AbortController();
  const { signal } = abortController;

  const hw = cfg.hardwareProfile || {};
  activeSeenMax = Math.max(4000, Math.min(250000, Number(hw.seenMax) || SEEN_DEFAULT));
  const batchSize = Math.max(10, Math.min(INGEST_BATCH_MAX, Number(hw.ingestBatchSize) || INGEST_BATCH_MAX));
  seenKeys.clear();
  if (Array.isArray(cfg.preSeedLeads)) {
    for (const prevLead of cfg.preSeedLeads) {
      rememberKey(leadKey(prevLead));
    }
  }

  const apiBase = String(cfg.apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const authToken = String(cfg.authToken || '').trim();
  const extraHeaders = cfg.deviceHeaders && typeof cfg.deviceHeaders === 'object' ? cfg.deviceHeaders : {};
  const headers = { 'Content-Type': 'application/json', ...extraHeaders, ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) };
  const zones = Array.isArray(cfg.zones) ? cfg.zones : [];
  const doneSet = new Set((Array.isArray(cfg.completedZoneIndices) ? cfg.completedZoneIndices : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0));
  const pendingIndices = [];
  for (let i = 0; i < zones.length; i += 1) {
    if (!doneSet.has(i)) pendingIndices.push(i);
  }

  const localUrl = cfg.allowLocalProbe ? String(cfg.localEngineUrl || 'http://127.0.0.1:5055').replace(/\/+$/, '') : '';
  const localAvailable = localUrl ? await probeLocalEngine(localUrl) : false;
  const hwCap = Number(hw.lanes || cfg.maxLanes || 4);
  const policyCap = Number(cfg.policy?.maxLanes) || hwCap;
  const maxLanes = localAvailable ? Math.max(1, Math.min(28, hwCap)) : Math.max(1, Math.min(policyCap, hwCap));
  const laneCount = Math.min(Math.max(1, pendingIndices.length), maxLanes);
  const targetLeads = Math.max(0, Number(cfg.targetLeads || 0));

  self.postMessage({
    type: 'STARTED',
    sessionId: cfg.sessionId,
    folderId: cfg.folderId,
    totalZones: zones.length,
    completedZones: doneSet.size,
    remainingZones: pendingIndices.length,
    lanes: laneCount,
    localEngineDetected: localAvailable,
    hardwareProfile: hw
  });

  let cursor = 0;
  let totalSaved = Math.max(0, Number(cfg.existingLeadsCount || 0));
  let sessionHarvested = 0;
  let targetReached = false;
  let aimdDelayMs = 0;
  const activeWorkersMap = new Map();
  const recentZones = [];

  // Pipelined non-blocking async ingest flusher so zone fetches never wait on DB upload RTT.
  let ingestChain = Promise.resolve();
  const enqueueIngest = (payload) => {
    ingestChain = ingestChain.then(async () => {
      try {
        await ingestBatch({
          apiBase, authToken, extraHeaders, jobToken: cfg.jobToken, sessionId: cfg.sessionId, folderId: cfg.folderId,
          query: cfg.query, city: cfg.city, country: cfg.country, batchSize, signal: AbortSignal.timeout(12000),
          ...payload
        });
        if (Array.isArray(payload.completedZoneIndices) && payload.completedZoneIndices.length > 0) {
          self.postMessage({
            type: 'INGEST_ACK',
            sessionId: cfg.sessionId,
            folderId: cfg.folderId,
            zoneIndices: payload.completedZoneIndices
          });
        }
      } catch (err) {
        self.postMessage({
          type: 'INGEST_WARN',
          sessionId: cfg.sessionId,
          error: String(err?.message || 'Background save delayed')
        });
      }
    });
    return ingestChain;
  };

  const emitWorkerActive = () => {
    self.postMessage({
      type: 'WORKER_ACTIVE',
      sessionId: cfg.sessionId,
      folderId: cfg.folderId,
      activeWorkers: Array.from(activeWorkersMap.values()),
      recentZones: recentZones.slice(-12),
      completedZones: doneSet.size,
      totalZones: zones.length,
      totalSaved,
      sessionHarvested
    });
  };

  const workerLoop = async (workerId) => {
    while (!stopped && !signal.aborted && !targetReached) {
      while (paused && !stopped && !signal.aborted) await sleep(200);
      if (stopped || signal.aborted || targetReached) break;
      const batchCursor = cursor;
      if (batchCursor >= pendingIndices.length) break;
      cursor += 1;
      const zIdx = pendingIndices[batchCursor];
      const zone = zones[zIdx];
      if (!zone) continue;

      if (aimdDelayMs > 0) await sleep(aimdDelayMs);
      activeWorkersMap.set(workerId, { zoneIndex: zIdx, name: zone.name || `Zone ${zIdx + 1}`, stage: localAvailable ? 'Local RAM' : 'Thin Fetch', leadsInZone: 0 });
      emitWorkerActive();

      try {
        const fetchPayload = {
          jobToken: cfg.jobToken,
          sessionId: cfg.sessionId,
          zoneIndex: zIdx,
          isFirstBatchZone: batchCursor === 0,
          hardwareTier: hw.tier || 'desktop_std',
          zone,
          queries: cfg.queries || [cfg.query],
          country: cfg.country,
          city: cfg.city,
          scope: cfg.scope,
          isMaster: Boolean(cfg.isMaster)
        };

        let fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
        if (!fetched.res.ok && (fetched.res.status === 429 || fetched.res.status === 503 || fetched.res.status >= 500)) {
          aimdDelayMs = Math.min(2500, aimdDelayMs + 450);
          await sleep(750 + Math.round(Math.random() * 450));
          fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
        }

        if (!fetched.res.ok) {
          throw new Error(`Zone HTTP ${fetched.res.status}`);
        }
        aimdDelayMs = Math.max(0, aimdDelayMs - 150);

        const data = await fetched.res.json().catch(() => ({}));
        const rawLeads = Array.isArray(data.leads) ? data.leads : [];
        const freshLeads = [];
        for (const lead of rawLeads) {
          if (rememberKey(leadKey(lead))) {
            freshLeads.push(lead);
            if (targetLeads > 0 && (totalSaved + freshLeads.length) >= targetLeads) {
              targetReached = true;
              break;
            }
          }
        }

        doneSet.add(zIdx);
        totalSaved += freshLeads.length;
        sessionHarvested += freshLeads.length;
        const completedArr = Array.from(doneSet).sort((a, b) => a - b);
        recentZones.push({ zoneIndex: zIdx, name: zone.name || `Zone ${zIdx + 1}`, leads: freshLeads.length, via: fetched.via });
        activeWorkersMap.delete(workerId);

        enqueueIngest({
          leads: freshLeads,
          completedZoneIndices: [zIdx],
          status: targetReached ? 'target_reached' : (completedArr.length >= zones.length ? 'complete' : 'running')
        });

        self.postMessage({
          type: 'ZONE_DONE',
          sessionId: cfg.sessionId,
          folderId: cfg.folderId,
          zoneIndex: zIdx,
          zoneName: zone.name,
          leads: freshLeads,
          activeWorkers: Array.from(activeWorkersMap.values()),
          recentZones: recentZones.slice(-12),
          completedZones: completedArr.length,
          completedZoneIndices: completedArr,
          totalZones: zones.length,
          totalSaved,
          sessionHarvested,
          uiFlushMs: Number(hw.uiFlushMs || 100),
          via: fetched.via
        });
      } catch (err) {
        activeWorkersMap.delete(workerId);
        if (!stopped && !signal.aborted) {
          self.postMessage({
            type: 'ZONE_ERROR',
            sessionId: cfg.sessionId,
            zoneIndex: zIdx,
            zoneName: zone.name,
            activeWorkers: Array.from(activeWorkersMap.values()),
            error: String(err?.message || 'zone fetch failed')
          });
        }
      }
    }
    activeWorkersMap.delete(workerId);
  };

  await Promise.allSettled(Array.from({ length: laneCount }, (_, idx) => workerLoop(idx + 1)));
  await ingestChain;

  const finalStatus = targetReached ? 'target_reached' : (stopped || signal.aborted ? 'stopped' : (doneSet.size >= zones.length ? 'complete' : 'stopped'));
  await enqueueIngest({
    leads: [],
    completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
    status: finalStatus
  });

  running = false;
  self.postMessage({
    type: 'COMPLETE',
    sessionId: cfg.sessionId,
    folderId: cfg.folderId,
    status: finalStatus,
    completedZones: doneSet.size,
    completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
    totalZones: zones.length,
    totalSaved,
    sessionHarvested
  });
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'START' && !running) {
    runOrchestration(msg.config || {}).catch((err) => {
      running = false;
      self.postMessage({ type: 'ERROR', error: String(err?.message || err) });
    });
  } else if (msg.type === 'PAUSE') {
    paused = true;
    self.postMessage({ type: 'PAUSED' });
  } else if (msg.type === 'RESUME') {
    paused = false;
    self.postMessage({ type: 'RESUMED' });
  } else if (msg.type === 'STOP') {
    stopped = true;
    paused = false;
    try { abortController?.abort(); } catch (_) {}
  } else if (msg.type === 'BUILD_CSV') {
    self.postMessage({ type: 'CSV_READY', jobId: msg.jobId, csv: buildCsv(msg.leads || []) });
  } else if (msg.type === 'BUILD_VCARD') {
    self.postMessage({ type: 'VCARD_READY', jobId: msg.jobId, vcf: buildVcf(msg.leads || []) });
  }
};
