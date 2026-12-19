'use strict';

/**
 * engines/directories/index.js
 * Sovereign Directory & POI Coordinator across all 11 Nations:
 * - IN: JustDial Mobile JSON API (prewarmed ncatid + early-stop)
 * - US / CA: YellowPages TLS Sidecar + Deep SERP + OSM POI
 * - GB / AU / DE / FR / AE / SG / NZ / IE: OSM Commercial POIs + Deep Web SERP
 */

const { scrapeJustdialTurbo, scrapeJustdialSingleZone } = require('../justdial');
const { scrapeYellowpagesTls, scrapeDirectoryTls, scrapeDirectoryBatchTls } = require('../tlsSidecar');
const { scrapeOsmCommercialPois, scrapePhotonPois } = require('../osmPoi');
const { scrapeDeepWebSerp } = require('../serp');
const { scrapeSulekha } = require('../sulekha');
const { scrapeIndiaMartDirectory } = require('./indiaMart');
const { shouldRunTwoGis, shouldRunCompanyRegistry } = require('../engineRouter');
const { isEngineCircuitOpen, recordEngineResult } = require('../../services/engineHealthRegistry');

async function runTracked(engine, country, fn) {
  if (isEngineCircuitOpen(engine, country)) return null;
  const t0 = Date.now();
  let count = 0;
  try {
    const res = await fn((n = 1) => { count += n; });
    if (Array.isArray(res) && res.length > count) count = res.length;
    else if (Number.isFinite(Number(res?.count)) && Number(res.count) > count) count = Number(res.count);
    recordEngineResult({ engine, country, latencyMs: Date.now() - t0, leads: count });
    return res;
  } catch (err) {
    recordEngineResult({ engine, country, latencyMs: Date.now() - t0, leads: count, error: err });
    return null;
  }
}

async function scrapeSovereignSingleZone({
  country = 'IN',
  category,
  city,
  district = '',
  zoneName,
  zone = null,
  zoneIndex = 0,
  intentType = 'service',
  subcategories = [],
  onLead,
  signal,
  ownerUserId = '',
  sessionSeenDocIds = null,
  log = () => {}
}) {
  const cc = String(country || 'IN').toUpperCase();
  const rawZone = String(zoneName || '').trim();
  const isSector = Boolean(zone?.placeTag === 'sector' || zone?.source === 'polygon_grid' || /·|\bsector\b/i.test(rawZone));
  const cleanZoneName = isSector ? '' : rawZone;
  const fullLoc = cleanZoneName ? `${cleanZoneName}, ${city}` : city;
  const tasks = [];

  if (cc === 'IN') {
    const jdSubcats = Array.from(new Set([category, ...(subcategories || [])].filter(Boolean)));
    tasks.push(runTracked('justdial', cc, (tick) => scrapeJustdialSingleZone({ category, city, district, zoneName, zone, zoneIndex, subcategories: jdSubcats, onLead: (l) => { tick(); onLead?.(l); }, signal, ownerUserId, sessionSeenDocIds })));
    tasks.push(runTracked('sulekha', cc, (tick) => scrapeSulekha({ category, city: fullLoc, maxPages: 2, onLead: (l) => { tick(); onLead?.(l); }, signal })));
    tasks.push(runTracked('serp', cc, (tick) => scrapeDeepWebSerp({ category, city: fullLoc, country: cc, maxPages: 1, onLead: (l) => { tick(); onLead?.(l); }, signal })));
  } else if (cc === 'US' || cc === 'CA') {
    const queries = Array.from(new Set([category, ...(subcategories || [])].filter(Boolean))).slice(0, 10);
    if (!isEngineCircuitOpen('yellowpages', cc)) {
      const ypJobs = queries.map((q) => ({ category: q, city: fullLoc, country: cc, engine: 'yellowpages', maxPages: 2 }));
      tasks.push(runTracked('yellowpages', cc, (tick) => scrapeDirectoryBatchTls({ jobs: ypJobs, signal, onLead: (l) => { tick(); onLead?.(l); } })));
    }
    if (cc === 'US') {
      const usBbbJobs = queries.slice(0, 4).map((q) => ({ category: q, city: fullLoc, country: cc, engine: 'bbb', maxPages: 2 }));
      tasks.push(runTracked('bbb', cc, (tick) => scrapeDirectoryBatchTls({ jobs: usBbbJobs, signal, onLead: (l) => { tick(); onLead?.(l); } })));
    }
    tasks.push(runTracked('serp', cc, (tick) => scrapeDeepWebSerp({ category: queries[0] || category, city: fullLoc, country: cc, maxPages: 1, onLead: (l) => { tick(); onLead?.(l); }, signal })));
  } else {
    // Sovereign Directories across GB, AU, AE + secondary markets: batch into 1 sidecar IPC per zone
    const intlQueries = Array.from(new Set([category, ...(subcategories || [])].filter(Boolean))).slice(0, 10);
    const dirJobs = [];
    const registryEngine = shouldRunCompanyRegistry(cc, category, { intentType });
    const runTwoGis = shouldRunTwoGis(cc);
    for (const q of intlQueries) {
      if (cc === 'GB' || cc === 'AU' || cc === 'AE' || cc === 'DE' || cc === 'FR' || cc === 'IE' || cc === 'NZ' || cc === 'SG') {
        dirJobs.push({ category: q, city: fullLoc, country: cc, maxPages: 2 });
      }
      if (runTwoGis) {
        dirJobs.push({ category: q, city: fullLoc, country: cc, engine: 'twogis', maxPages: 2 });
      }
    }
    for (const q of intlQueries.slice(0, 4)) {
      dirJobs.push({ category: q, city: fullLoc, country: cc, engine: 'bing_local', maxPages: 1 });
    }
    if (registryEngine && intlQueries[0]) {
      dirJobs.push({ category: intlQueries[0], city: fullLoc, country: cc, engine: registryEngine, maxPages: 1 });
    }
    if (dirJobs.length > 0) {
      tasks.push(scrapeDirectoryBatchTls({ jobs: dirJobs, signal, onLead }).catch(() => null));
    }
    tasks.push(scrapeDeepWebSerp({ category: intlQueries[0] || category, city: fullLoc, country: cc, maxPages: 1, onLead, signal }).catch(() => null));
  }

  // QLever OSM + Photon Commercial POIs active in every zone for high-density spatial POI harvest
  if (zone) {
    tasks.push(scrapeOsmCommercialPois({ category, city, country: cc, intentType, zone, onLead, signal }).catch(() => null));
    if (!(process.env.GEO_LOCAL_ONLY === '1' || process.env.GEO_EXTERNAL_DISABLED === '1')) {
      tasks.push(scrapePhotonPois({ category, city, country: cc, zone, signal, onLead }).catch(() => null));
    }
  }

  await Promise.allSettled(tasks);
  return [];
}

async function scrapeSovereignDirectory({
  country = 'IN',
  category,
  subcategories = [],
  city,
  district = '',
  zones = [],
  bounds = null,
  intentType = 'service',
  onLead,
  signal,
  ownerUserId = '',
  log = () => {}
}) {
  const cc = String(country || 'IN').toUpperCase();
  const topQueries = Array.from(new Set([category, ...(subcategories || [])].filter(Boolean)));

  // Always launch QLever OSM Commercial POIs immediately across all 11 nations (~500ms, $0)
  const poiPromise = scrapeOsmCommercialPois({ category, city, country: cc, intentType, bounds, onLead, signal }).catch(() => null);
  const serpBurst = topQueries.slice(0, 3).map((q) =>
    scrapeDeepWebSerp({ category: q, city, country: cc, maxPages: 2, onLead, signal }).catch(() => null)
  );

  if (cc === 'IN') {
    const skipIndiaMartForHomeService = intentType === 'service'
      && /\b(electrician\w*|wirem[ae]n|plumb\w*|paint(?:er|ers|ing)|carpent\w*|joiner\w*|weld\w*|handym[ae]n|ac\s*repair|hvac|appliance|repair|clean\w*|pest\s*control|salon|barber|mechanic\w*|auto\s*repair|photography|tutor|coaching|doctor|clinic|hospital|dentist)\b/i.test(String(category || ''))
      && !/\b(stores?|shops?|dealers?|suppliers?|wholesalers?|manufacturers?)\b/i.test(String(category || ''));
    await Promise.allSettled([
      poiPromise,
      ...serpBurst,
      skipIndiaMartForHomeService
        ? Promise.resolve([])
        : scrapeIndiaMartDirectory({ category, subcategories: topQueries, city, district, onLead, signal }).catch(() => null),
      ...topQueries.slice(0, 3).map((q) =>
        scrapeSulekha({ category: q, city, maxPages: 5, onLead, signal }).catch(() => null)
      ),
      scrapeJustdialTurbo({ category, city, district, subcategories: topQueries, zones: zones.slice(0, 60), onLead, signal, ownerUserId }).catch(() => null)
    ]);
    return { success: true };
  }

  if (cc === 'US' || cc === 'CA') {
    await Promise.allSettled([
      poiPromise,
      ...serpBurst,
      ...topQueries.slice(0, 12).map((q) =>
        scrapeYellowpagesTls({ category: q, city, country: cc, onLead, log }).catch(() => null)
      ),
      ...(cc === 'US' ? topQueries.slice(0, 6).map((q) =>
        scrapeDirectoryTls({ category: q, city, country: cc, engine: 'bbb', maxPages: 2, signal, onLead, log }).catch(() => null)
      ) : [])
    ]);
    return { success: true };
  }

  if (cc === 'GB' || cc === 'AU' || cc === 'AE' || cc === 'DE' || cc === 'FR' || cc === 'IE' || cc === 'NZ' || cc === 'SG') {
    const registryEngine = shouldRunCompanyRegistry(cc, category, { intentType });
    const runTwoGis = shouldRunTwoGis(cc);
    await Promise.allSettled([
      poiPromise,
      ...serpBurst,
      ...topQueries.slice(0, 10).map((q) =>
        scrapeDirectoryTls({ category: q, city, country: cc, maxPages: 2, signal, onLead, log }).catch(() => null)
      ),
      ...(runTwoGis ? topQueries.slice(0, 6).map((q) =>
        scrapeDirectoryTls({ category: q, city, country: cc, engine: 'twogis', maxPages: 2, signal, onLead, log }).catch(() => null)
      ) : []),
      ...(registryEngine ? [
        scrapeDirectoryTls({ category: topQueries[0] || category, city, country: cc, engine: registryEngine, maxPages: 2, signal, onLead, log }).catch(() => null)
      ] : []),
      ...topQueries.slice(0, 4).map((q) =>
        scrapeDirectoryTls({ category: q, city, country: cc, engine: 'bing_local', maxPages: 1, signal, onLead, log }).catch(() => null)
      )
    ]);
    return { success: true };
  }

  await Promise.allSettled([poiPromise, ...serpBurst]);
  return { success: true };
}

module.exports = {
  scrapeSovereignDirectory,
  scrapeSovereignSingleZone
};
