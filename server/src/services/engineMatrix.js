'use strict';

/**
 * services/engineMatrix.js
 * Single source of truth for which harvest engines serve which sovereign market.
 *
 * The sweep coordinator still orchestrates each engine directly; this module
 * records the contract (market coverage, layer, transport, whether the Python
 * TLS sidecar is required) so that:
 *   - tests can prove every one of the 5 markets has a real engine stack,
 *   - diagnostics can explain an empty run ("sidecar down" vs "no leads"),
 *   - adding/removing a market cannot silently leave a country orphaned.
 *
 * Future-proof markets (Phase 5): the market set is DERIVED from
 * countryRegistry.js (the single source of truth) — the 5 primary markets plus
 * any secondary market an Admin enables via AdminCountries. Tweak markets in
 * the registry and the engine wiring follows automatically.
 */

const { getEnabledCountryCodes, isCountryEnabled, PRIMARY_CODES, COUNTRY_CATALOG } = require('../countryRegistry');

const MARKETS = Object.freeze(getEnabledCountryCodes());

const LAYERS = Object.freeze(['zone', 'city', 'enrichment']);

const ENGINES = Object.freeze({
  gmap_bulk: {
    label: 'Google Maps bulk RPC (TLS sidecar)',
    allMarkets: true,
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  gmap_direct: {
    label: 'Google Maps RPC (TLS sidecar)',
    allMarkets: true,
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  justdial: {
    label: 'JustDial',
    markets: Object.freeze(['IN']),
    layer: 'zone',
    transport: 'https',
    needsSidecar: false,
    leads: true
  },
  sulekha: {
    label: 'Sulekha',
    markets: Object.freeze(['IN']),
    layer: 'city',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true,
    degraded: 'Sulekha now hides most numbers behind WhatsApp/lead buttons; expect few phone-bearing cards'
  },
  yellowpages: {
    label: 'YellowPages (US & CA)',
    markets: Object.freeze(['US', 'CA']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  directory: {
    label: 'Country directory (UK, AU, AE, DE, FR, IE, NZ, SG)',
    markets: Object.freeze(['GB', 'AU', 'AE', 'DE', 'FR', 'IE', 'NZ', 'SG']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true,
    marketNotes: Object.freeze({
      GB: 'Yell.com returns HTTP 403 to datacenter IPs; UK routes fallback via Companies House + Google Maps + SERP',
      AU: 'YellowPages.com.au returns HTTP 403 to datacenter IPs; AU routes fallback via ABR + Google Maps + SERP'
    })
  },
  photon_geo: {
    label: 'Photon OSM commercial POI engine',
    allMarkets: true,
    layer: 'zone',
    transport: 'https',
    needsSidecar: false,
    leads: true
  },
  bbb_us: {
    label: 'BBB.org & Chamber US directory (JSON-LD + tel)',
    markets: Object.freeze(['US']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  companies_house_uk: {
    label: 'UK Companies House registry (Find-and-Update / REST API)',
    markets: Object.freeze(['GB']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  au_abr: {
    label: 'Australian Business Register (ABR) active entity search',
    markets: Object.freeze(['AU']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  uae_twogis: {
    label: 'YellowPages-UAE Tailwind extractor & 2GIS Catalog API v3',
    markets: Object.freeze(['AE']),
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true
  },
  bing_local: {
    label: 'Bing Local pack',
    allMarkets: true,
    layer: 'zone',
    transport: 'sidecar',
    needsSidecar: true,
    leads: true,
    degraded: 'Bing Maps is a JS shell with no embedded result JSON; local-pack cards are not present in server HTML'
  },
  serp: {
    label: 'Deep web SERP',
    allMarkets: true,
    layer: 'zone',
    transport: 'https',
    needsSidecar: false,
    leads: true
  },
  osm_poi: {
    label: 'OSM commercial POIs (QLever / Overpass)',
    allMarkets: true,
    layer: 'zone',
    transport: 'https',
    needsSidecar: false,
    leads: true
  },
  social_dork: {
    label: 'Social dorks (IG / FB / LinkedIn)',
    allMarkets: true,
    layer: 'zone',
    transport: 'https',
    needsSidecar: false,
    leads: true,
    degraded: 'Bing returns decoy cards for site: queries from this IP and DuckDuckGo rate-limits its HTML endpoint; profile discovery falls back to lead enrichment'
  },
  registries: {
    label: 'Public practitioner / investor registries',
    allMarkets: true,
    layer: 'city',
    transport: 'https',
    needsSidecar: false,
    leads: true,
    marketNotes: Object.freeze({
      GB: 'Intl council registries are discovered through Bing site: queries, which this IP cannot use reliably',
      AU: 'Intl council registries are discovered through Bing site: queries, which this IP cannot use reliably',
      AE: 'Intl council registries are discovered through Bing site: queries, which this IP cannot use reliably'
    })
  },
  contact_extractor: {
    label: 'Website contact extractor',
    allMarkets: true,
    layer: 'enrichment',
    transport: 'sidecar',
    needsSidecar: true,
    leads: false
  }
});

const REQUIRED_BY_MARKET = Object.freeze({
  IN: Object.freeze(['gmap_bulk', 'gmap_direct', 'justdial', 'serp', 'osm_poi', 'social_dork', 'registries']),
  US: Object.freeze(['gmap_bulk', 'gmap_direct', 'yellowpages', 'serp', 'osm_poi', 'social_dork', 'registries']),
  GB: Object.freeze(['gmap_bulk', 'gmap_direct', 'directory', 'serp', 'osm_poi', 'social_dork', 'registries']),
  AU: Object.freeze(['gmap_bulk', 'gmap_direct', 'directory', 'serp', 'osm_poi', 'social_dork', 'registries']),
  AE: Object.freeze(['gmap_bulk', 'gmap_direct', 'directory', 'serp', 'osm_poi', 'social_dork', 'registries'])
});

// Future-proof markets: any admin-enabled market outside the five primaries is
// covered by the universal engine stack (everything flagged allMarkets).
const DEFAULT_REQUIRED_ENGINES = Object.freeze(['gmap_bulk', 'gmap_direct', 'serp', 'osm_poi', 'social_dork', 'registries']);

function requiredForMarket(countryCode) {
  const cc = normalizeMarket(countryCode);
  return REQUIRED_BY_MARKET[cc] || DEFAULT_REQUIRED_ENGINES;
}

/** Live market list — derived from countryRegistry, reflects AdminCountries toggles. */
function getMarkets() {
  return getEnabledCountryCodes();
}

// Engines kept wired for recall but temporarily unable to return data from every
// source. Reported as DEGRADED by the live probe instead of silently "empty".
const DEGRADED_REASONS = Object.freeze(
  Object.fromEntries(Object.entries(ENGINES).filter(([, s]) => s.degraded).map(([k, s]) => [k, s.degraded]))
);

function normalizeMarket(countryCode) {
  return String(countryCode || '').trim().toUpperCase();
}

function enginesForCountry(countryCode, { layer = '', leadsOnly = false } = {}) {
  const cc = normalizeMarket(countryCode);
  if (!isCountryEnabled(cc)) return [];
  return Object.entries(ENGINES)
    .filter(([, spec]) => spec.allMarkets || spec.markets.includes(cc))
    .filter(([, spec]) => (layer ? spec.layer === layer : true))
    .filter(([, spec]) => (leadsOnly ? spec.leads : true))
    .map(([key, spec]) => ({ key, ...spec }));
}

function marketsForEngine(engineKey) {
  const spec = ENGINES[engineKey];
  if (!spec) return [];
  return spec.allMarkets ? getMarkets() : [...spec.markets];
}

function coverageReport() {
  const markets = {};
  for (const cc of getMarkets()) {
    const zoneLayer = enginesForCountry(cc, { layer: 'zone', leadsOnly: true }).map((e) => e.key);
    const cityLayer = enginesForCountry(cc, { layer: 'city', leadsOnly: true }).map((e) => e.key);
    const required = [...requiredForMarket(cc)];
    const present = new Set([...zoneLayer, ...cityLayer]);
    const missing = required.filter((k) => !present.has(k));
    markets[cc] = {
      zoneLayer,
      cityLayer,
      zoneEngineCount: zoneLayer.length,
      cityEngineCount: cityLayer.length,
      missing,
      covered: missing.length === 0
    };
  }
  const broken = getMarkets().filter((cc) => !markets[cc].covered);
  return { markets, ok: broken.length === 0, brokenMarkets: broken };
}

/** Throws when the matrix itself is malformed (unknown market, empty engine set). */
function validateMatrix() {
  for (const [key, spec] of Object.entries(ENGINES)) {
    if (!spec.allMarkets && !spec.markets.length) throw new Error(`Engine ${key} serves no market`);
    if (!spec.allMarkets) {
      for (const cc of spec.markets) {
        if (!isCountryEnabled(cc)) throw new Error(`Engine ${key} lists unknown market ${cc}`);
      }
    }
    if (!LAYERS.includes(spec.layer)) throw new Error(`Engine ${key} has invalid layer ${spec.layer}`);
    if (!spec.label) throw new Error(`Engine ${key} is missing a label`);
  }
  for (const cc of getMarkets()) {
    if (enginesForCountry(cc, { leadsOnly: true }).length < 5) {
      throw new Error(`Market ${cc} has fewer than 5 lead engines`);
    }
  }
  const report = coverageReport();
  if (!report.ok) {
    throw new Error(`Markets without full engine coverage: ${report.brokenMarkets.join(', ')}`);
  }
  return report;
}

// Secondary markets are derived from the country registry catalog (anything an
// Admin can toggle on in AdminCountries beyond the five primaries).
const SECONDARY_MARKETS = Object.freeze(
  COUNTRY_CATALOG.filter((c) => !PRIMARY_CODES.includes(c.code)).map((c) => c.code)
);
const ALL_11_MARKETS = Object.freeze([...getMarkets(), ...SECONDARY_MARKETS.filter((cc) => !getMarkets().includes(cc))]);

module.exports = {
  MARKETS,
  getMarkets,
  PRIMARY_MARKETS: Object.freeze([...PRIMARY_CODES]),
  SECONDARY_MARKETS,
  ALL_11_MARKETS,
  LAYERS,
  ENGINES,
  REQUIRED_BY_MARKET,
  DEFAULT_REQUIRED_ENGINES,
  requiredForMarket,
  DEGRADED_REASONS,
  normalizeMarket,
  enginesForCountry,
  marketsForEngine,
  coverageReport,
  validateMatrix
};
