/**
 * shared/workers/scrapeOrchestratorWorker.js
 * Extension-free User-RAM Web Worker Orchestrator (Deployed + Localhost).
 * Runs zone scheduling, bounded LRU deduplication, micro-batch server ingest,
 * exact set-based resume, and off-thread CSV/vCard generation in the user's RAM.
 */

import { buildCsv, buildVcf } from './exportFormats.js';

const SEEN_DEFAULT = 50000;
const INGEST_BATCH_MAX = 100;

let running = false;
let paused = false;
let stopped = false;
let activeSeenMax = SEEN_DEFAULT;
let abortController = null;
const seenKeys = new Set();
const activeReaders = new Set();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function leadKey(l) {
  if (!l) return '';
  if (l.placeId) return `pid:${l.placeId}`;
  const mob = String(l.mobilePhone || l.phone || '').replace(/\D/g, '').slice(-10);
  const slugName = String(l.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (mob.length >= 10) {
    if (l.entityType === 'doctor' || /^dr\b/i.test(String(l.name || '').trim())) {
      return `doc:${mob}:${slugName.slice(0, 24)}`;
    }
    return `m:${mob}`;
  }
  const lat = Number(l.lat), lng = Number(l.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && slugName) {
    return `geo:${slugName}|${Math.round(lat * 20)}_${Math.round(lng * 20)}`;
  }
  return `n:${slugName}|${String(l.state || l.city || '').toLowerCase().trim()}`;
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

async function probeLocalEngine(localEngineUrl) {
  if (!localEngineUrl) return false;
  const cleanUrl = `${localEngineUrl.replace(/\/+$/, '')}/health`;
  for (let i = 0; i < 2; i += 1) {
    try {
      const res = await fetch(cleanUrl, { credentials: 'omit', signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.ok) return true;
      }
    } catch (_) {}
    if (i === 0) await sleep(150);
  }
  return false;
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
        await sleep(150 * (attempt + 1) + Math.round(Math.random() * 100));
        attempt += 1;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt === maxRetries || signal?.aborted) throw err;
      await sleep(150 * (attempt + 1));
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
      const localRes = await fetchJsonWithRetry(`${localUrl}/api/local-engine/zone-fetch?stream=1`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body
      }, signal, 1);
      if (localRes.ok || (localRes.status >= 400 && localRes.status < 500)) {
        return { res: localRes, via: 'local_engine' };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  const srvRes = await fetchJsonWithRetry(`${apiBase}/api/scrape/zone-fetch?stream=1`, {
    method: 'POST',
    headers: { ...headers, Accept: 'application/x-ndjson' },
    body
  }, signal, 2);
  return { res: srvRes, via: 'server_thin_gateway' };
}

async function consumeZoneStream({ res, signal, onChunk }) {
  const ctype = String(res.headers?.get?.('content-type') || '').toLowerCase();
  if (!ctype.includes('ndjson') || !res.body?.getReader) {
    const data = await res.json().catch(() => ({}));
    const leads = Array.isArray(data.leads) ? data.leads : [];
    if (leads.length) onChunk(leads);
    return;
  }
  const reader = res.body.getReader();
  activeReaders.add(reader);
  const decoder = new TextDecoder();
  let buf = '';
  let batch = [];
  let lastFlush = Date.now();
  const flush = (force = false) => {
    if (!batch.length) return;
    if (force || stopped || signal?.aborted || batch.length >= 20 || Date.now() - lastFlush >= 150) {
      onChunk(batch.splice(0, batch.length));
      lastFlush = Date.now();
    }
  };
  const onAbort = () => { try { reader.cancel().catch(() => {}); } catch (_) {} };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    while (!stopped && !signal?.aborted) {
      const { value, done } = await reader.read();
      if (done || stopped || signal?.aborted) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        if (stopped || signal?.aborted) break;
        const line = rawLine.trim();
        if (!line) continue;
        try { const obj = JSON.parse(line); if (obj?.type === 'lead' && obj.lead) { batch.push(obj.lead); flush(false); } } catch (_) {}
      }
    }
    if (!stopped && !signal?.aborted && buf.trim()) {
      try { const obj = JSON.parse(buf.trim()); if (obj?.type === 'lead' && obj.lead) batch.push(obj.lead); } catch (_) {}
    }
    flush(true);
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    activeReaders.delete(reader);
    try { reader.cancel().catch(() => {}); } catch (_) {}
  }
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
  const localTarget = hw.isMobile ? 4 : Math.max(6, Math.min(12, Number(hw.cpuCores || 8)));
  const maxLanes = localAvailable ? localTarget : Math.max(2, Math.min(8, Math.min(policyCap, hwCap)));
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
          query: cfg.query, city: cfg.city, country: cfg.country, batchSize, signal: AbortSignal.timeout(8000),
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
          query: cfg.query,
          queries: cfg.queries || [cfg.query],
          country: cfg.country,
          city: cfg.city,
          stateName: cfg.stateName || zone.stateName || '',
          bounds: cfg.bounds || null,
          scope: cfg.scope,
          isMaster: Boolean(cfg.isMaster)
        };

        let fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
        if (!fetched.res.ok && (fetched.res.status === 429 || fetched.res.status === 503 || fetched.res.status >= 500)) {
          await sleep(120 + Math.round(Math.random() * 120));
          fetched = await fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload: fetchPayload, signal });
        }

        if (fetched.res.status === 409) {
          stopped = true;
          try { abortController?.abort(); } catch (_) {}
          activeWorkersMap.delete(workerId);
          break;
        }
        if (!fetched.res.ok) {
          throw new Error(`Zone HTTP ${fetched.res.status}`);
        }

        const zoneFresh = [];
        await consumeZoneStream({
          res: fetched.res,
          signal,
          onChunk: (chunkLeads) => {
            const accepted = [];
            for (const lead of chunkLeads) {
              if (targetReached) break;
              if (rememberKey(leadKey(lead))) {
                accepted.push(lead);
                zoneFresh.push(lead);
                if (targetLeads > 0 && (totalSaved + zoneFresh.length) >= targetLeads) {
                  targetReached = true;
                  break;
                }
              }
            }
            if (accepted.length > 0) {
              totalSaved += accepted.length;
              sessionHarvested += accepted.length;
              const wEntry = activeWorkersMap.get(workerId);
              if (wEntry) wEntry.leadsInZone = zoneFresh.length;
              enqueueIngest({ leads: accepted, completedZoneIndices: [], status: 'running' });
              self.postMessage({
                type: 'ZONE_PARTIAL',
                sessionId: cfg.sessionId,
                folderId: cfg.folderId,
                zoneIndex: zIdx,
                zoneName: zone.name,
                leads: accepted,
                activeWorkers: Array.from(activeWorkersMap.values()),
                completedZones: doneSet.size,
                totalZones: zones.length,
                totalSaved,
                sessionHarvested,
                uiFlushMs: Number(hw.uiFlushMs || 100),
                via: fetched.via
              });
            }
          }
        });

        if (stopped || signal.aborted) {
          activeWorkersMap.delete(workerId);
          break;
        }
        doneSet.add(zIdx);
        const completedArr = Array.from(doneSet).sort((a, b) => a - b);
        recentZones.push({ zoneIndex: zIdx, name: zone.name || `Zone ${zIdx + 1}`, leads: zoneFresh.length, via: fetched.via });
        activeWorkersMap.delete(workerId);

        enqueueIngest({
          leads: [],
          completedZoneIndices: [zIdx],
          status: targetReached ? 'target_reached' : (completedArr.length >= zones.length ? 'complete' : 'running')
        });

        self.postMessage({
          type: 'ZONE_DONE',
          sessionId: cfg.sessionId,
          folderId: cfg.folderId,
          zoneIndex: zIdx,
          zoneName: zone.name,
          leads: zoneFresh,
          alreadyEmittedLeads: true,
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
  await ingestChain.catch(() => {});

  const finalStatus = targetReached ? 'target_reached' : (stopped || signal.aborted ? 'stopped' : (doneSet.size >= zones.length ? 'complete' : 'stopped'));
  try {
    await ingestBatch({
      apiBase, authToken, extraHeaders, jobToken: cfg.jobToken, sessionId: cfg.sessionId, folderId: cfg.folderId,
      query: cfg.query, city: cfg.city, country: cfg.country, batchSize, signal: AbortSignal.timeout(3000),
      leads: [],
      completedZoneIndices: Array.from(doneSet).sort((a, b) => a - b),
      status: finalStatus
    });
  } catch (_) {}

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
    for (const reader of activeReaders) {
      try { reader.cancel().catch(() => {}); } catch (_) {}
    }
    activeReaders.clear();
  } else if (msg.type === 'BUILD_CSV') {
    self.postMessage({ type: 'CSV_READY', jobId: msg.jobId, csv: buildCsv(msg.leads || []) });
  } else if (msg.type === 'BUILD_VCARD') {
    self.postMessage({ type: 'VCARD_READY', jobId: msg.jobId, vcf: buildVcf(msg.leads || []) });
  }
};
