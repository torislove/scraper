/**
 * shared/workers/scrapeOrchestratorWorker.js
 * Extension-free User-RAM Web Worker Orchestrator (Deployed + Localhost).
 * Runs zone scheduling, bounded LRU deduplication, micro-batch server ingest,
 * exact set-based resume, and off-thread CSV/vCard generation in the user's RAM.
 */

const SEEN_MAX = 50000;
const INGEST_BATCH_MAX = 100;

let running = false;
let paused = false;
let stopped = false;
let abortController = null;
const seenKeys = new Set();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function leadKey(l) {
  if (!l) return '';
  const mob = String(l.mobilePhone || l.phone || '').replace(/\D/g, '').slice(-10);
  if (mob.length >= 10) return `m:${mob}`;
  return `n:${String(l.name || '').toLowerCase().trim()}|${String(l.zone || l.city || '').toLowerCase().trim()}`;
}

function rememberKey(key) {
  if (!key || seenKeys.has(key)) return false;
  if (seenKeys.size >= SEEN_MAX) {
    let drop = Math.ceil(SEEN_MAX / 2);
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
  while (attempt <= maxRetries) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      const res = await fetch(url, { ...init, signal });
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

async function ingestBatch({ apiBase, authToken, jobToken, sessionId, folderId, query, city, country, leads, completedZoneIndices, status, signal }) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const list = Array.isArray(leads) ? leads : [];
  for (let i = 0; i < Math.max(1, list.length); i += INGEST_BATCH_MAX) {
    const chunk = list.slice(i, i + INGEST_BATCH_MAX);
    const isLast = i + INGEST_BATCH_MAX >= list.length;
    await fetchJsonWithRetry(`${apiBase}/api/scrape/client-ingest`, {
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
  }
}

async function runOrchestration(cfg) {
  running = true;
  paused = false;
  stopped = false;
  seenKeys.clear();
  abortController = new AbortController();
  const { signal } = abortController;

  const apiBase = String(cfg.apiBase || '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
  const authToken = String(cfg.authToken || '').trim();
  const headers = { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) };
  const zones = Array.isArray(cfg.zones) ? cfg.zones : [];
  const doneSet = new Set((Array.isArray(cfg.completedZoneIndices) ? cfg.completedZoneIndices : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0));
  const pendingIndices = [];
  for (let i = 0; i < zones.length; i += 1) {
    if (!doneSet.has(i)) pendingIndices.push(i);
  }

  const localAvailable = await probeLocalEngine(cfg.localEngineUrl || 'http://127.0.0.1:5055');
  const maxLanes = Math.max(1, Math.min(Number(cfg.policy?.maxLanes) || 4, Number(cfg.maxLanes) || 4));
  const laneCount = Math.min(Math.max(1, pendingIndices.length), maxLanes);

  self.postMessage({
    type: 'STARTED',
    sessionId: cfg.sessionId,
    folderId: cfg.folderId,
    totalZones: zones.length,
    completedZones: doneSet.size,
    remainingZones: pendingIndices.length,
    lanes: laneCount,
    localEngineDetected: localAvailable
  });

  let cursor = 0;
  let totalSaved = 0;

  const workerLoop = async () => {
    while (!stopped && !signal.aborted) {
      while (paused && !stopped && !signal.aborted) await sleep(200);
      if (stopped || signal.aborted) break;
      if (cursor >= pendingIndices.length) break;
      const zIdx = pendingIndices[cursor++];
      const zone = zones[zIdx];
      if (!zone) continue;

      try {
        const res = await fetchJsonWithRetry(`${apiBase}/api/scrape/zone-fetch`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jobToken: cfg.jobToken,
            sessionId: cfg.sessionId,
            zoneIndex: zIdx,
            zone,
            queries: cfg.queries || [cfg.query],
            country: cfg.country,
            city: cfg.city,
            scope: cfg.scope,
            isMaster: Boolean(cfg.isMaster)
          })
        }, signal, 2);

        const data = res.ok ? await res.json().catch(() => ({})) : { leads: [] };
        const rawLeads = Array.isArray(data.leads) ? data.leads : [];
        const freshLeads = [];
        for (const lead of rawLeads) {
          if (rememberKey(leadKey(lead))) freshLeads.push(lead);
        }

        doneSet.add(zIdx);
        totalSaved += freshLeads.length;
        const completedArr = Array.from(doneSet).sort((a, b) => a - b);

        await ingestBatch({
          apiBase,
          authToken,
          jobToken: cfg.jobToken,
          sessionId: cfg.sessionId,
          folderId: cfg.folderId,
          query: cfg.query,
          city: cfg.city,
          country: cfg.country,
          leads: freshLeads,
          completedZoneIndices: [zIdx],
          status: completedArr.length >= zones.length ? 'complete' : 'running',
          signal
        });

        self.postMessage({
          type: 'ZONE_DONE',
          sessionId: cfg.sessionId,
          folderId: cfg.folderId,
          zoneIndex: zIdx,
          zoneName: zone.name,
          leads: freshLeads,
          completedZones: completedArr.length,
          completedZoneIndices: completedArr,
          totalZones: zones.length,
          totalSaved
        });
      } catch (err) {
        if (!stopped && !signal.aborted) {
          self.postMessage({
            type: 'ZONE_ERROR',
            sessionId: cfg.sessionId,
            zoneIndex: zIdx,
            zoneName: zone.name,
            error: String(err?.message || 'zone fetch failed')
          });
        }
      }
    }
  };

  await Promise.allSettled(Array.from({ length: laneCount }, () => workerLoop()));

  const finalStatus = stopped || signal.aborted ? 'stopped' : 'complete';
  if (finalStatus === 'stopped') {
    await ingestBatch({
      apiBase,
      authToken,
      jobToken: cfg.jobToken,
      sessionId: cfg.sessionId,
      folderId: cfg.folderId,
      query: cfg.query,
      city: cfg.city,
      country: cfg.country,
      leads: [],
      completedZoneIndices: [],
      status: 'stopped',
      signal: AbortSignal.timeout(5000)
    }).catch(() => {});
  }

  running = false;
  self.postMessage({
    type: 'COMPLETE',
    sessionId: cfg.sessionId,
    folderId: cfg.folderId,
    status: finalStatus,
    completedZones: doneSet.size,
    totalZones: zones.length,
    totalSaved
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
