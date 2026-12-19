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
const { scrapePractoJsonDoctors, scrapePractoEstablishments } = require('./practoJsonEngine');
const { resolvePractoSlugsForQuery } = require('./practoTaxonomy');
const { scrapeLybrateDoctors, sweepLybrateCity } = require('./lybrateEngine');
const { scrapeUsNppesDoctors, scrapeUsNppesOrganizations } = require('./nppesEngine');
const { scrapeSovereignAngelInvestors } = require('./angelEngine');
const { scrapeIntlPractitioners } = require('./intlPractitionerEngine');
const { isPureHospitalsQuery } = require('../engineRouter');

const MEDICAL_RE = /(?:doctor|dentist|dental|physician|pediatr|paediatr|gynecol|obstetric|maternity|fertility|ivf|infertility|cardiolog|heart|dermatol|skin|ortho|surgeon|surgery|neurol|ophthalm|eye\s*(?:hospital|clinic|care)|netralaya|urolog|nephrol|kidney|dialysis|gastro|liver|psychiatr|psycholog|mental\s*health|pulmonol|chest|endocrinol|diabetol|oncolog|cancer|rheumatol|physiotherap|physio|rehab|ayurved|homeopath|dietitian|nutrition|sexolog|radiolog|patholog|diagnost|blood\s*bank|trauma|\bent\b|hospital|clinic|polyclinic|nursing\s*home|medical|healthcare|health\s*care)/i;
const EDUCATION_COLLEGE_ONLY_RE = /(?:educational?\s*(?:institutions?|institutes?)|(?:medical|dental|nursing|pharmacy|ayush|physiotherapy|paramedical|engineering|degree|law|mba)\s*(?:colleges?|schools?|institutes?|universit)|universit(?:y|ies)|pu\s*colleges?|junior\s*colleges?)/i;
const ANGEL_RE = /(?:angel|investor|invester|venture|capital|seed\s*fund|private\s*equity)/i;
const ORG_RE = /(?:hospital|clinic|medical\s*cent(?:er|re)|nursing\s*home|polyclinic|diagnostic|pathology|blood\s*bank|dialysis|maternity|ivf|eye\s*care|dental|rehab|healthcare|health\s*care)/i;

async function scrapeSovereignRegistries({
  category = 'doctors',
  subcategories = [],
  city = 'Hyderabad',
  zones = [],
  countryCode = 'IN',
  maxResults = 25,
  maxPages = 0,
  deep = false,
  onLead,
  signal
}) {
  const cc = String(countryCode || 'IN').toUpperCase();
  const lowCat = [category, ...(Array.isArray(subcategories) ? subcategories : [])].join(' ').toLowerCase();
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

  const isPureEducationSweep = EDUCATION_COLLEGE_ONLY_RE.test(category) && !/\b(?:hospitals?|clinics?|doctors?|dentists?)\b/i.test(category);
  const isPureHospitalsOnly = isPureHospitalsQuery(category);
  if (MEDICAL_RE.test(lowCat) && !isPureEducationSweep) {
    if (cc === 'IN') {
      // Resolve every matching Practo hospital, clinic & doctor slug strictly for this city.
      const resolved = resolvePractoSlugsForQuery(category, subcategories);
      const doctorSlugs = deep ? resolved.doctorSlugs : resolved.doctorSlugs.slice(0, 12);
      const establishmentSlugs = deep ? resolved.establishmentSlugs : resolved.establishmentSlugs.slice(0, 10);

      // Practo Doctors & Specialists + Lybrate: ONLY when not a pure Hospitals search
      // (Pure 'hospitals' sweeps strictly set includeDoctors=false and harvest inpatient establishments only).
      if (!isPureHospitalsOnly) {
        tasks.push(runSafe('practo', (async () => {
          const jsonLeads = await scrapePractoJsonDoctors({
            city,
            category,
            doctorSlugs,
            isBroad: Boolean(resolved.isBroad),
            maxPages: deep ? 0 : Math.max(maxPages, 12),
            deep,
            onLead,
            signal
          });
          if (jsonLeads.length > 0) return jsonLeads;
          return scrapePractoDoctors({ city, category, maxPages: maxPages || (deep ? 80 : 12), deep, onLead, signal });
        })()));
      }

      // Hospitals & clinics across EVERY matching category/subcategory + city localities/zones.
      if (ORG_RE.test(lowCat) || isPureHospitalsOnly || deep || establishmentSlugs.length > 0) {
        tasks.push(runSafe('practo_estab', scrapePractoEstablishments({
          city,
          category,
          slugs: establishmentSlugs.length > 0 ? establishmentSlugs : ['hospitals', 'clinics'],
          zones,
          includeLocalities: Boolean(deep || (Array.isArray(zones) && zones.length > 0)),
          maxPages: deep ? 0 : Math.max(maxPages, 12),
          includeDoctors: !isPureHospitalsOnly,
          enrichProfiles: false,
          onLead,
          signal
        })));
      }

      if (!isPureHospitalsOnly) {
        // Lybrate targets individual doctors & clinics across areas (live 200 JSON-LD).
        tasks.push(runSafe('lybrate', scrapeLybrateDoctors({ city, category, maxAreas: deep ? 120 : 16, onLead, signal })));
      }
    } else if (cc === 'US') {
      if (!isPureHospitalsOnly) {
        tasks.push(runSafe('nppes', scrapeUsNppesDoctors({
          city, category, limit: Math.max(maxResults, 250), deep, onLead, signal
        })));
      }
      if (ORG_RE.test(lowCat) || isPureHospitalsOnly || deep) {
        tasks.push(runSafe('nppes_org', scrapeUsNppesOrganizations({
          city, category, deep, onLead, signal
        })));
      }
    } else if (['GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG'].includes(cc)) {
      tasks.push(runSafe(`intl_${cc}`, scrapeIntlPractitioners({ city, category, countryCode: cc, maxResults: Math.max(maxResults, 120), onLead, signal })));
    }
  }

  const results = await Promise.allSettled(tasks);
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

module.exports = {
  scrapeSovereignRegistries,
  scrapePractoDoctors,
  scrapePractoJsonDoctors,
  scrapePractoEstablishments,
  sweepPractoCity,
  practoStatus,
  scrapeLybrateDoctors,
  sweepLybrateCity,
  scrapeUsNppesDoctors,
  scrapeUsNppesOrganizations,
  scrapeSovereignAngelInvestors,
  scrapeIntlPractitioners
};