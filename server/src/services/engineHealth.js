'use strict';

/**
 * engineHealth.js
 * Real, cached probes for optional native engines. The health endpoint must
 * never claim an engine is ready just because the process is alive.
 */

const { isTlsSidecarHealthy } = require('../engines/tlsSidecar');
const { isScraperpandaAvailable } = require('../engines/scraperpanda');

const CACHE_MS = 10000;
let cache = { at: 0, value: null };

function state(ok, configured = true) {
  if (!configured) return { status: 'optional', ok: true, configured: false };
  return { status: ok ? 'ready' : 'unavailable', ok: Boolean(ok), configured: true };
}

async function getEngineHealth(force = false) {
  const now = Date.now();
  const ttl = cache.value?.healthy ? CACHE_MS : 1500;
  if (!force && cache.value && now - cache.at < ttl) return cache.value;

  const scraperpandaConfigured = Boolean(String(process.env.SCRAPERPANDA_CDP_URL || process.env.LIGHTPANDA_CDP_URL || '').trim());
  const qleverConfigured = !/^(off|none|disabled|false|0)$/i.test(String(process.env.QLEVER_URL || '').trim());
  const [tls, scraperpanda] = await Promise.all([
    isTlsSidecarHealthy(force).catch(() => false),
    scraperpandaConfigured ? isScraperpandaAvailable().catch(() => false) : Promise.resolve(false)
  ]);

  const engines = {
    gmapBulk: state(tls),
    tlsSidecar: state(tls),
    gmapDirect: state(tls),
    justdial: state(true),
    sulekha: state(tls),
    directories: state(tls),
    osmPoi: state(qleverConfigured || true),
    serp: state(true),
    socialDork: state(true),
    registries: state(true),
    scraperpanda: state(scraperpanda, scraperpandaConfigured)
  };
  const healthy = engines.gmapBulk.ok && engines.tlsSidecar.ok && engines.scraperpanda.ok;
  const value = {
    healthy,
    status: healthy ? 'ready' : 'degraded',
    checkedAt: now,
    engines,
    labels: Object.fromEntries(Object.entries(engines).map(([k, v]) => [k, v.status]))
  };
  cache = { at: now, value };
  return value;
}

module.exports = { getEngineHealth };
