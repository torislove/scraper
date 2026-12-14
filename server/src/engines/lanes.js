'use strict';

/**
 * server/src/engines/lanes.js
 * Zero-cost fetch lanes with adaptive pacing, jitter, cooldowns and a
 * three-tier fallback chain. Nothing in here ever throws: callers get
 * { ok, status, body, lane } and decide how to degrade.
 *
 * Lanes:
 *   direct     - plain fetch with a consistent browser identity
 *   sidecar    - curl_cffi TLS fingerprint (local Python sidecar)
 *   translate  - Google Translate edge, one paced lane per target language
 */

const SIDECAR = () => (process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const LANGUAGES = ['hi', 'ta', 'te', 'bn', 'mr', 'gu', 'kn', 'ml'];

const gates = new Map();
const stats = { direct: { ok: 0, fail: 0 }, sidecar: { ok: 0, fail: 0 }, translate: { ok: 0, fail: 0, throttled: 0 } };

function gate(name, { minInterval = 900, cooldownMs = 120000, floorInterval = 0 } = {}) {
  let g = gates.get(name);
  if (!g) {
    g = {
      name, minInterval, cooldownMs,
      floorInterval: Math.max(40, floorInterval || Math.round(minInterval * 0.35)),
      nextAt: 0, cooldownUntil: 0, chain: Promise.resolve(), ok: 0, fail: 0
    };
    gates.set(name, g);
  }
  return g;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** Serialise per lane and keep a jittered minimum spacing. */
async function pace(name, opts) {
  const g = gate(name, opts);
  const wait = g.chain.then(async () => {
    const now = Date.now();
    if (g.cooldownUntil > now) throw Object.assign(new Error('lane cooling down'), { cooling: true });
    const at = Math.max(now, g.nextAt);
    const jitter = Math.round(g.minInterval * (0.85 + Math.random() * 0.3));
    g.nextAt = at + jitter;
    await sleep(at - now);
  });
  g.chain = wait.catch(() => {});
  await wait;
  return g;
}

function note(name, status) {
  const g = gates.get(name);
  if (!g) return;
  if (status === 200 || (status >= 200 && status < 300)) {
    g.ok += 1;
    g.fail = 0;
    g.cooldownUntil = 0;
    // Adaptive speed-up: after a clean run, shave 3% off the gap down to the
    // lane's floor. Converges on the real ceiling without ever probing it with
    // a burst.
    if (g.ok > 2) g.minInterval = Math.max(g.floorInterval, g.minInterval * 0.97);
  } else if (status === 429 || status === 403 || status === 503) {
    g.fail += 1;
    // Cap interval/cooldown so transient upstream limits recover quickly without stalling zones.
    g.minInterval = Math.min(350, g.minInterval * 1.5);
    g.cooldownUntil = Date.now() + Math.min(g.cooldownMs * g.fail, 8 * 1000);
  }
}

function laneUp(name) {
  const g = gates.get(name);
  return !g || g.cooldownUntil <= Date.now();
}

/** Milliseconds until the earliest translate lane exits cooldown (0 if any is ready). */
function minTranslateCooldownMs() {
  const now = Date.now();
  let minWait = Infinity;
  for (const lang of LANGUAGES) {
    const g = gates.get(`translate:${lang}`);
    if (!g || g.cooldownUntil <= now) return 0;
    const rem = g.cooldownUntil - now;
    if (rem < minWait) minWait = rem;
  }
  return Number.isFinite(minWait) ? minWait : 0;
}

function pickLanguage(offset = 0) {
  const start = (pickLanguage.cursor + offset) % LANGUAGES.length;
  for (let i = 0; i < LANGUAGES.length; i += 1) {
    const lang = LANGUAGES[(start + i) % LANGUAGES.length];
    if (laneUp(`translate:${lang}`)) return lang;
  }
  return '';
}

function toTranslateUrl(url, lang) {
  const u = new URL(url);
  const host = u.host.replace(/\./g, '-');
  const params = u.searchParams;
  params.set('_x_tr_sl', 'en');
  params.set('_x_tr_tl', lang);
  params.set('_x_tr_hl', 'en');
  return `https://${host}.translate.goog${u.pathname}?${params.toString()}`;
}

const BROWSER_HEADERS = {
  'User-Agent': UA,
  Accept: '*/*',
  'Accept-Language': 'en-IN,en-GB;q=0.9,en;q=0.8',
  'sec-ch-ua': '"Not A(Brand";v="99", "Google Chrome";v="124", "Chromium";v="124"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"'
};

async function once(url, { headers = {}, timeout = 15000, method = 'GET', body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...BROWSER_HEADERS, ...headers },
    ...(body ? { body } : {}),
    signal: AbortSignal.timeout(timeout)
  });
  const text = await res.text();
  return { status: res.status, body: text, ok: res.status >= 200 && res.status < 300 };
}

/** Direct fetch with fast jittered retries. */
async function direct(url, { headers = {}, timeout = 15000, laneName = 'direct', interval = 35 } = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await pace(laneName, { minInterval: interval, cooldownMs: 8000, floorInterval: 20 });
      const r = await once(url, { headers, timeout });
      note(laneName, r.status);
      if (r.ok) { stats.direct.ok += 1; return { ok: true, ...r, lane: 'direct' }; }
      if (r.status === 403 || r.status === 429) { stats.direct.fail += 1; return { ok: false, ...r, lane: 'direct' }; }
      if (attempt === 2) { stats.direct.fail += 1; return { ok: false, ...r, lane: 'direct' }; }
    } catch (_) {
      if (attempt === 2) { stats.direct.fail += 1; return { ok: false, status: 0, body: '', lane: 'direct' }; }
    }
    await sleep(80 + Math.random() * 120);
  }
  return { ok: false, status: 0, body: '', lane: 'direct' };
}

/** Sidecar POST /fetch (curl_cffi impersonation). */
async function sidecar(url, { headers = {}, timeout = 25, impersonate = 'chrome124', laneName = 'sidecar', interval = 35 } = {}) {
  try {
    await pace(laneName, { minInterval: interval, cooldownMs: 8000, floorInterval: 20 });
    const res = await fetch(`${SIDECAR()}/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, headers, timeout, impersonate }),
      signal: AbortSignal.timeout((timeout + 10) * 1000)
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      let retry = false;
      try { retry = JSON.parse(body)?.retry === true; } catch (_) {}
      if (!retry) { stats.sidecar.fail += 1; return { ok: false, status: res.status, body: '', lane: 'sidecar' }; }
      return sidecar(url, { headers, timeout, impersonate, laneName, interval: interval * 2 });
    }
    const data = await res.json();
    const status = Number(data.status_code || data.status || 0);
    note(laneName, status);
    if (status >= 200 && status < 300) stats.sidecar.ok += 1; else stats.sidecar.fail += 1;
    return { ok: status >= 200 && status < 300, status, body: data.text || data.html || '', lane: 'sidecar' };
  } catch (_) {
    stats.sidecar.fail += 1;
    return { ok: false, status: 0, body: '', lane: 'sidecar' };
  }
}

/** Paced translation-edge fetch, rotating languages, never throwing. */
async function translate(url, { timeout = 45000, tries = 4, kind = 'html', maxCooldownWaitMs = 6000, signal } = {}) {
  for (let i = 0; i < tries; i += 1) {
    if (signal?.aborted) return { ok: false, status: 0, body: '', lane: 'translate' };
    let lang = pickLanguage(i);
    if (!lang) {
      const waitMs = minTranslateCooldownMs();
      if (waitMs > 0 && waitMs <= maxCooldownWaitMs && !signal?.aborted) {
        await sleep(waitMs + 100);
        lang = pickLanguage(i);
      }
      if (!lang) return { ok: false, status: 429, body: '', lane: 'translate', cooldownMs: waitMs };
    }
    const target = toTranslateUrl(url, lang);
    try {
      // Fast parallel-safe translation lane rotation.
      await pace('translate', { minInterval: 60, cooldownMs: 8000, floorInterval: 30 });
      await pace(`translate:${lang}`, { minInterval: kind === 'html' ? 220 : 180, cooldownMs: 10000, floorInterval: 80 });
      const r = await once(target, { headers: { Accept: kind === 'json' ? 'application/json' : 'text/html' }, timeout });
      note(`translate:${lang}`, r.status);
      pickLanguage.cursor = (LANGUAGES.indexOf(lang) + 1) % LANGUAGES.length;
      if (r.ok && r.body) { stats.translate.ok += 1; return { ok: true, ...r, lane: `translate:${lang}` }; }
      if (r.status === 429) stats.translate.throttled += 1;
      stats.translate.fail += 1;
    } catch (_) {
      note(`translate:${lang}`, 429);
      stats.translate.throttled += 1;
    }
  }
  return { ok: false, status: 429, body: '', lane: 'translate' };
}
pickLanguage.cursor = 0;

/**
 * Best-effort chain. Direct first, then sidecar, then translation edge.
 * Returns the first non-empty answer; never throws.
 */
async function fetchChain(url, { kind = 'html', headers = {}, timeout = 15000, skipDirect = false, skipSidecar = false, signal } = {}) {
  if (signal?.aborted) return { ok: false, status: 0, body: '', lane: 'aborted' };
  if (!skipDirect) {
    const d = await direct(url, { headers, timeout: Math.min(timeout, 15000) });
    if (d.ok && d.body) return d;
    if (d.status === 200) return d;
  }
  if (!skipSidecar && !signal?.aborted) {
    const s = await sidecar(url, { headers, timeout: 25 });
    if (s.ok && s.body) return s;
  }
  if (signal?.aborted) return { ok: false, status: 0, body: '', lane: 'aborted' };
  const t = await translate(url, { kind, signal });
  return t;
}

function statsSnapshot() {
  return {
    direct: { ...stats.direct },
    sidecar: { ...stats.sidecar },
    translate: { ...stats.translate },
    lanes: [...gates.values()].map((g) => ({
      name: g.name,
      ok: g.ok,
      fail: g.fail,
      cooling: g.cooldownUntil > Date.now()
    }))
  };
}

const internationalEngineAdapters = new Map();

function registerInternationalEngine(key, spec) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey || typeof spec !== 'object' || !spec) return false;
  internationalEngineAdapters.set(cleanKey, {
    key: cleanKey,
    countries: Array.isArray(spec.countries) ? spec.countries.map((c) => String(c).toUpperCase()) : [],
    layer: spec.layer || 'zone',
    fetchZone: typeof spec.fetchZone === 'function' ? spec.fetchZone : null
  });
  return true;
}

function listInternationalEngines(countryCode = '') {
  const cc = String(countryCode || '').trim().toUpperCase();
  const out = [];
  for (const adapter of internationalEngineAdapters.values()) {
    if (!cc || adapter.countries.includes(cc)) out.push(adapter);
  }
  return out;
}

for (const preset of [
  { key: '2gis', countries: ['AE'], layer: 'zone' },
  { key: 'bbb', countries: ['US'], layer: 'zone' },
  { key: 'chamberOfCommerce', countries: ['US'], layer: 'zone' },
  { key: 'companiesHouse', countries: ['GB'], layer: 'zone' },
  { key: 'freeIndex', countries: ['GB'], layer: 'zone' },
  { key: 'trueLocal', countries: ['AU'], layer: 'zone' },
  { key: 'localsearch', countries: ['AU'], layer: 'zone' }
]) {
  registerInternationalEngine(preset.key, preset);
}

module.exports = {
  LANGUAGES,
  BROWSER_HEADERS,
  gate,
  pace,
  note,
  laneUp,
  minTranslateCooldownMs,
  direct,
  sidecar,
  translate,
  fetchChain,
  toTranslateUrl,
  statsSnapshot,
  registerInternationalEngine,
  listInternationalEngines
};
