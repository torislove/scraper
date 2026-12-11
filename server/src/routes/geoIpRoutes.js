'use strict';

/**
 * server/src/routes/geoIpRoutes.js
 * Instant zero-key location detection: reads the edge-injected country header
 * (Cloudflare `cf-ipcountry`, present on CF-fronted Railway deploys) and maps
 * it to one of the enabled sovereign markets. No external API calls, no keys,
 * sub-millisecond — safe for 100s–1000s of concurrent first-load requests.
 */

const { normalizeCode, isCountryEnabled, getCountrySpec } = require('../countryRegistry');

const EDGE_COUNTRY_HEADERS = [
  'cf-ipcountry',        // Cloudflare (Railway behind CF proxy)
  'x-vercel-ip-country', // Vercel edge
  'x-geo-country'        // Generic reverse-proxy injection
];

function readEdgeCountry(req) {
  const headers = req.headers || {};
  for (const name of EDGE_COUNTRY_HEADERS) {
    const raw = String(headers[name] || '').trim().toUpperCase();
    if (raw) return raw;
  }
  return '';
}

function registerGeoIpRoutes(app) {
  app.get('/api/geo/ip', (req, res) => {
    const code = normalizeCode(readEdgeCountry(req));
    if (!code || !isCountryEnabled(code)) {
      // Not behind an edge geo header, or market not enabled: client keeps
      // its default (IN). Never an error — detection is best-effort.
      return res.json({ ok: true, detected: false, country: null, city: '', source: 'none' });
    }
    const spec = getCountrySpec(code);
    res.json({
      ok: true,
      detected: true,
      country: code,
      countryName: spec?.name || code,
      city: spec?.defaultCity || '',
      source: 'edge-header'
    });
  });
}

module.exports = { registerGeoIpRoutes };
