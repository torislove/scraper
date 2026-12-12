'use strict';

/**
 * server/src/engines/registries/index.js
 * Sovereign Professional & Practitioner Registry Coordinator (5 Nations).
 * Direct native HTTP pipelines for licensed individual practitioners,
 * clinics and hospitals.
 *
 * Deep mode (default) removes per-engine result caps and pages every
 * source to exhaustion: Practo HTML listings, Lybrate JSON-LD area walk,
 * NPPES skip paging (individuals + NPI-2 organizations).
 */

const { scrapePractoDoctors, sweepPractoCity, practoStatus } = require('./practoEngine');
const { scrapeLybrateDoctors, sweepLybrateCity } = require('./lybrateEngine');
const { scrapeUsNppesDoctors, scrapeUsNppesOrganizations } = require('./nppesEngine');
const { scrapeSovereignAngelInvestors } = require('./angelEngine');
const { scrapeIntlPractitioners } = require('./intlPractitionerEngine');

const MEDICAL_RE = /(?:doctor|dentist|physician|pediatr|gynecol|cardiolog|dermatol|ortho|surgeon|neurol|ophthalm|urolog|gastro|psychiatr|pulmonol|endocrinol|diabetol|oncolog|physiotherap|\bent\b|hospital|clinic|medical)/i;
const ANGEL_RE = /(?:angel|investor|invester|venture|capital|seed\s*fund|private\s*equity)/i;
const ORG_RE = /(?:hospital|clinic|medical\s*cent(?:er|re)|nursing\s*home|polyclinic)/i;

async function scrapeSovereignRegistries({
  category = 'doctors',
  city = 'Hyderabad',
  countryCode = 'IN',
  maxResults = 25,
  maxPages = 0,
  deep = false,
  onLead,
  signal
}) {
  const cc = String(countryCode || 'IN').toUpperCase();
  const lowCat = String(category || '').toLowerCase();
  const tasks = [];

  const runSafe = (name, promise) => promise.catch((err) => {
    if (err?.name !== 'AbortError') {
      console.warn(`[Registries:${name}] Non-fatal failure:`, err?.message || err);
    }
    return [];
  });

  if (ANGEL_RE.test(lowCat)) {
    tasks.push(runSafe('angel', scrapeSovereignAngelInvestors({ category, city, countryCode: cc, onLead, signal })));
  }

  if (MEDICAL_RE.test(lowCat)) {
    if (cc === 'IN') {
      // Practo (HTML listing sweep, paginated to exhaustion) + Lybrate
      // (schema.org JSON-LD city/area walk) run together so India never
      // depends on a single source.
      tasks.push(runSafe('practo', scrapePractoDoctors({
        city, category, maxPages: maxPages || (deep ? 80 : 6), deep, onLead, signal
      })));
      tasks.push(runSafe('lybrate', scrapeLybrateDoctors({ city, category, maxAreas: deep ? 90 : 12, onLead, signal })));
    } else if (cc === 'US') {
      tasks.push(runSafe('nppes', scrapeUsNppesDoctors({
        city, category, limit: Math.max(maxResults, 200), deep, onLead, signal
      })));
      if (ORG_RE.test(lowCat)) {
        tasks.push(runSafe('nppes_org', scrapeUsNppesOrganizations({
          city, category, deep, onLead, signal
        })));
      }
    } else if (['GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'].includes(cc)) {
      tasks.push(runSafe(`intl_${cc}`, scrapeIntlPractitioners({ city, category, countryCode: cc, maxResults, onLead, signal })));
    }
  }

  const results = await Promise.allSettled(tasks);
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

module.exports = {
  scrapeSovereignRegistries,
  scrapePractoDoctors,
  sweepPractoCity,
  practoStatus,
  scrapeLybrateDoctors,
  sweepLybrateCity,
  scrapeUsNppesDoctors,
  scrapeUsNppesOrganizations,
  scrapeSovereignAngelInvestors,
  scrapeIntlPractitioners
};