'use strict';

/**
 * server/src/engines/engineRouter.js
 * Intent-aware Engine Router: separates core vs tail queries across gmapBulk and
 * gmapDirect so engines complement rather than duplicate work, gates doctor vs
 * organization registries, activates AE 2GIS / GB Companies House / AU ABR,
 * and limits social dorks to high-signal niches.
 */

const PURE_HOSPITAL_RE = /\b(hospitals?|nursing\s*homes?|medicity|medical\s*cent(?:er|re)s?)\b/i;
const DOCTOR_CLINIC_RE = /\b(doctors?|clinics?|polyclinics?|physicians?|dentists?|surgeons?|pediatr\w*|gynecol\w*|cardiolog\w*|dermatol\w*|orthoped\w*|ophthalm\w*|neurolog\w*|oncolog\w*|urolog\w*|psychiatr\w*|gastroenter\w*|nephrolog\w*|pulmonolog\w*|endocrinolog\w*|dietitian\w*|physiotherap\w*)\b/i;

const NOISY_SOCIAL_DORK_SECTOR_RE = /\b(hospitals?|schools?|preschools?|colleges?|universit(?:y|ies)|pharmacies|chemists?|diagnostics?|pathology|blood\s*banks?|petrol|gas\s*stations?|supermarkets?|kirana|ration)\b/i;

const UK_B2B_REGISTRY_RE = /\b(software|it\s*compan\w*|digital\s*marketing|seo|agenc(?:y|ies)|accountants?|chartered|solicitors?|lawyers?|law\s*firms?|consult\w*|architects?|manufactur\w*|wholesal\w*|distributors?|logistics|freight|real\s*estate|estate\s*agents?|developers?|builders?|contractors?|engineering|finance)\b/i;
const AU_ABR_REGISTRY_RE = /\b(contractors?|tradies?|builders?|plumb\w*|electr\w*|solar|roofing|software|it\s*compan\w*|accountants?|lawyers?|real\s*estate|manufactur\w*|wholesal\w*|logistics|engineering|commercial)\b/i;

function normalizeCountryCode(countryCode) {
  const cc = String(countryCode || 'IN').toUpperCase();
  return cc === 'UK' ? 'GB' : cc;
}

function isPureHospitalsQuery(category = '') {
  const text = String(category || '').trim();
  return PURE_HOSPITAL_RE.test(text) && !DOCTOR_CLINIC_RE.test(text);
}

function shouldRunSocialDorks(category = '', specificity = {}) {
  const text = `${String(category || '')} ${String(specificity?.label || '')} ${String(specificity?.key || '')}`;
  if (NOISY_SOCIAL_DORK_SECTOR_RE.test(text) && !DOCTOR_CLINIC_RE.test(category)) {
    return false;
  }
  const intent = String(specificity?.intentType || '').toLowerCase();
  return intent !== 'venue' || /\b(banquet|event|hotel|resort|fitness|gym|studio|salon)\b/i.test(text);
}

function shouldRunTwoGis(countryCode) {
  return normalizeCountryCode(countryCode) === 'AE';
}

function shouldRunCompanyRegistry(countryCode, category = '', specificity = {}) {
  const cc = normalizeCountryCode(countryCode);
  const text = `${String(category || '')} ${String(specificity?.label || '')} ${String(specificity?.sector || '')}`;
  const isB2BIntent = specificity?.intentType === 'b2b' || specificity?.sector === 'professional' || specificity?.sector === 'agri_b2b';
  if (cc === 'GB' && (isB2BIntent || UK_B2B_REGISTRY_RE.test(text))) {
    return 'companies_house';
  }
  if (cc === 'AU' && (isB2BIntent || AU_ABR_REGISTRY_RE.test(text))) {
    return 'au_abr';
  }
  return null;
}

function rotateSlice(list, offset, count) {
  if (!Array.isArray(list) || list.length === 0 || count <= 0) return [];
  const out = [];
  const total = list.length;
  const start = ((offset % total) + total) % total;
  for (let i = 0; i < Math.min(count, total); i++) {
    out.push(list[(start + i) % total]);
  }
  return out;
}

/**
 * Splits expanded subcategories between gmapBulk (high-depth viewport scraper)
 * and gmapDirect (multi-page paginated scraper) so both pin the core queries in
 * inner urban zones while covering complementary long-tail subcategories.
 */
function splitGmapZoneQueries(queries = [], zoneIndex = 0, opts = {}) {
  const clean = Array.from(new Set((Array.isArray(queries) ? queries : [queries]).map((q) => String(q || '').trim()).filter(Boolean)));
  if (clean.length === 0) return { bulkQueries: [], directQueries: [] };

  const compactServer = Boolean(opts.compactServer);
  const isUltraHardware = Boolean(opts.isUltraHardware);
  const isInnerCoreZone = Boolean(opts.isInnerCoreZone);

  const bulkCap = compactServer ? 7 : (isUltraHardware ? 14 : 10);
  const directCap = compactServer ? 6 : (isUltraHardware ? 10 : 8);
  // Minimize wasted duplicate RPCs: pin core head(s) to gmapBulk and let gmapDirect sweep complementary tail subcategories!
  const pinnedCount = isInnerCoreZone ? (compactServer ? 1 : 2) : 1;
  const corePinned = clean.slice(0, pinnedCount);
  const tail = clean.slice(pinnedCount);

  if (tail.length === 0) {
    return {
      bulkQueries: clean.slice(0, bulkCap),
      directQueries: clean.slice(0, directCap)
    };
  }

  const bulkRot = rotateSlice(tail, zoneIndex * 3, Math.max(0, bulkCap - corePinned.length));
  const bulkSet = new Set([...corePinned, ...bulkRot]);
  const unpickedTail = tail.filter((q) => !bulkSet.has(q));
  const directRot = unpickedTail.length > 0
    ? rotateSlice(unpickedTail, zoneIndex * 2, Math.max(0, directCap - 1))
    : rotateSlice(tail, (zoneIndex * 3) + Math.max(1, Math.floor(tail.length / 2)), Math.max(0, directCap - 1));

  return {
    bulkQueries: Array.from(new Set([...corePinned, ...bulkRot])).slice(0, bulkCap),
    directQueries: Array.from(new Set([corePinned[0], ...directRot])).slice(0, directCap)
  };
}

function planZoneEngineDispatch({
  category = '',
  queries = [],
  zoneIndex = 0,
  countryCode = 'IN',
  specificity = {},
  compactServer = false,
  isUltraHardware = false,
  isInnerCoreZone = false
} = {}) {
  const cc = normalizeCountryCode(countryCode);
  const { bulkQueries, directQueries } = splitGmapZoneQueries(queries, zoneIndex, {
    compactServer,
    isUltraHardware,
    isInnerCoreZone
  });
  return {
    countryCode: cc,
    bulkQueries,
    directQueries,
    includeDoctors: !isPureHospitalsQuery(category),
    runSocialDorks: shouldRunSocialDorks(category, specificity),
    runTwoGis: shouldRunTwoGis(cc),
    companyRegistryEngine: shouldRunCompanyRegistry(cc, category, specificity),
    runIndiaDirectories: cc === 'IN',
    runUsDirectories: cc === 'US' || cc === 'CA'
  };
}

module.exports = {
  isPureHospitalsQuery,
  shouldRunSocialDorks,
  shouldRunTwoGis,
  shouldRunCompanyRegistry,
  splitGmapZoneQueries,
  planZoneEngineDispatch
};
