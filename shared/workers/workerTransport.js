/**
 * shared/workers/workerTransport.js
 * Resilient HTTP retry, NDJSON zone stream consumer, and 100-lead batch ingest
 * helpers for the User-RAM Web Worker Orchestrator.
 */

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function probeLocalEngine(url) {
  if (!url) return false;
  const cleanUrl = `${String(url).replace(/\/+$/, '')}/health`;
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

export async function fetchJsonWithRetry(url, init, signal, maxRetries = 5) {
  let attempt = 0;
  const creds = init?.credentials || 'include';
  while (attempt <= maxRetries) {
    if (signal?.aborted) throw new Error('Aborted');
    try {
      const res = await fetch(url, { ...init, credentials: creds, signal });
      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
        if (attempt === maxRetries) return res;
        const retryAfterRaw = Number(res.headers?.get?.('retry-after') || 0);
        const expDelay = Math.min(3500, (res.status === 429 ? 350 : 400) * (2 ** Math.min(3, attempt)));
        const waitMs = retryAfterRaw > 0 ? Math.min(5000, retryAfterRaw * 1000) : expDelay;
        await sleep(waitMs + Math.round(Math.random() * 240));
        attempt += 1;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt === maxRetries || signal?.aborted) throw err;
      await sleep(Math.min(3500, 350 * (attempt + 1)) + Math.round(Math.random() * 220));
      attempt += 1;
    }
  }
  throw new Error('Request failed');
}

export async function ingestBatch({
  apiBase, authToken, extraHeaders = {}, jobToken, sessionId, folderId,
  query, city, country, leads, completedZoneIndices, status, batchSize = 100, signal
}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const chunkCap = Math.max(10, Math.min(100, Number(batchSize) || 100));
  const list = Array.isArray(leads) ? leads : [];
  let lastData = { ok: true };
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
    lastData = await res.json().catch(() => ({ ok: true }));
  }
  return lastData;
}

export async function fetchSingleZoneWithFallback({ localAvailable, localUrl, apiBase, headers, payload, signal }) {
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
  }, signal, 3);
  return { res: srvRes, via: 'server_thin_gateway' };
}

export async function consumeZoneStream({ res, signal, isStopped, activeReaders, onChunk, onDone }) {
  const ctype = String(res.headers?.get?.('content-type') || '').toLowerCase();
  if (!ctype.includes('ndjson') || !res.body?.getReader) {
    const data = await res.json().catch(() => ({}));
    const leads = Array.isArray(data.leads) ? data.leads : [];
    if (leads.length) onChunk(leads);
    if (typeof onDone === 'function') onDone(data);
    return;
  }
  const reader = res.body.getReader();
  activeReaders?.add(reader);
  const decoder = new TextDecoder();
  let buf = '';
  let batch = [];
  let lastFlush = Date.now();
  let hasEmittedChunk = false;
  const flush = (force = false) => {
    if (!batch.length) return;
    if (force || !hasEmittedChunk || isStopped?.() || signal?.aborted || batch.length >= 10 || Date.now() - lastFlush >= 65) {
      hasEmittedChunk = true;
      onChunk(batch.splice(0, batch.length));
      lastFlush = Date.now();
    }
  };
  const onAbort = () => { try { reader.cancel().catch(() => {}); } catch (_) {} };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    while (!isStopped?.() && !signal?.aborted) {
      const { value, done } = await reader.read();
      if (done || isStopped?.() || signal?.aborted) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        if (isStopped?.() || signal?.aborted) break;
        const line = rawLine.trim();
        if (!line) continue;
        let obj = null;
        try { obj = JSON.parse(line); } catch (_) { continue; }
        if (!obj) continue;
        if (obj.type === 'lead' && obj.lead) {
          batch.push(obj.lead);
          if (!hasEmittedChunk || batch.length >= 10 || Date.now() - lastFlush >= 65) flush(!hasEmittedChunk);
        } else if (obj.type === 'error') {
          throw new Error(obj.error || 'Zone stream error');
        } else if (obj.type === 'done') {
          if (obj.ok === false && obj.retryable) {
            const err = new Error(obj.error || 'Zone scheduler busy');
            err.retryable = true;
            throw err;
          }
          if (typeof onDone === 'function') onDone(obj);
        }
      }
      if (batch.length > 0 && Date.now() - lastFlush >= 85) flush(false);
    }
    if (buf.trim() && !isStopped?.() && !signal?.aborted) {
      try { const obj = JSON.parse(buf.trim()); if (obj?.type === 'lead' && obj.lead) batch.push(obj.lead); } catch (_) {}
    }
    flush(true);
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    activeReaders?.delete(reader);
    try { reader.cancel().catch(() => {}); } catch (_) {}
  }
}
