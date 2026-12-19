'use strict';

/**
 * server/src/engines/engineRouter.js
 * Intent-aware Engine Router: separates core vs tail queries across gmapBulk and
 * gmapDirect so engines complement rather than duplicate work, gates doctor vs
 * organization registries, activates AE 2GIS / GB Companies House / AU ABR,
 * and limits social dorks to high-signal niches.
 */

const PURE_HOSPITAL_RE = /\b(hospitals?|nursing\s*homes?|medicity|medical\s*cent(?:er|re)s?)\b/i;
const DOCTOR_CLINIC_RE = /\b(doctors?|clinics?|polyclinics?|physicians?|dentists?|dental|tooth|teeth|oral|orthodont\w*|endodont\w*|periodont\w*|prosthodont\w*|surgeons?|eye|ophthalm\w*|netralaya|lasik|cataract|skin|dermatol\w*|tricholog\w*|hair\s*transplant|cosmet\w*|plastic\s*surg\w*|ortho\w*|spine|joint|pediatr\w*|paediatr\w*|gynecol\w*|maternity|fertility|ivf|infertility|cardiolog\w*|heart|neurolog\w*|oncolog\w*|cancer|urolog\w*|psychiatr\w*|psycholog\w*|gastro\w*|liver|nephrolog\w*|kidney|pulmonolog\w*|chest|endocrinolog\w*|diabet\w*|dietitian\w*|physiotherap\w*|physio|rehab|ayurved\w*|homeopath\w*|homoeopath\w*|\bent\b|vet(?:erinary)?)\b/i;

const UTILITY_SOCIAL_SKIP_RE = /\b(pharmacies|chemists?|diagnostics?|pathology|blood\s*banks?|petrol|gas\s*stations?|supermarkets?|kirana|ration)\b/i;
const BARE_CONTAINER_SOCIAL_SKIP_RE = /^(?:hospitals?|nursing\s*homes?|medical\s*cent(?:er|re)s?|schools?|preschools?|colleges?|universit(?:y|ies))$/i;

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
  const catTrim = String(category || '').trim();
  const text = `${catTrim} ${String(specificity?.label || '')} ${String(specificity?.key || '')}`;
  if (UTILITY_SOCIAL_SKIP_RE.test(text) || BARE_CONTAINER_SOCIAL_SKIP_RE.test(catTrim)) {
    return false;
  }
  const intent = String(specificity?.intentType || '').toLowerCase();
  return intent !== 'venue' || /\b(banquet|event|hotel|resort|fitness|gym|studio|salon|bar|pub|restaurant)\b/i.test(text);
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
 * Decomposes verbose UI display subcategory labels (e.g.
 * "Dental Clinics & Dental Care", "Eye Hospitals, Ophthalmology & Netralayam",
 * "Engineering & Technology Colleges (B.Tech / M.Tech / IIT / NIT)") into crisp
 * 1-4 word high-recall search phrases for Google Maps RPC, while preserving
 * clean single-concept labels untouched.
 */
const HIGH_RECALL_SYNONYMS = [
  { re: /\bdental|dentist/i, extra: ['dental clinic', 'dentist', 'dental hospital', 'dental care', 'orthodontist', 'dental implants', 'root canal', 'dental surgeon'] },
  { re: /\beye\s+hospital|ophthalm/i, extra: ['eye hospital', 'eye clinic', 'ophthalmologist', 'optometrist'] },
  { re: /\bbusiness\s*school|\bmba\b|\bpgdm\b/i, extra: ['business school', 'mba college', 'management institute', 'pgdm college'] },
  { re: /\bcolleges?\b|\buniversit/i, extra: ['college', 'degree college', 'engineering college', 'junior college', 'polytechnic', 'pg college'] },
  { re: /\bhospitals?\b/i, extra: ['hospital', 'multispeciality hospital', 'nursing home', 'medical center'] },
  { re: /\bclinics?\b|\bdoctors?\b|\bphysicians?/i, extra: ['clinic', 'doctor', 'polyclinic', 'medical clinic', 'specialist doctor', 'family physician'] },
  { re: /\bhome\s*(?:health|nursing|care)|elder\w*\s*care|assisted\s*living/i, extra: ['home nursing', 'home health care', 'elderly care', 'assisted living', 'patient care'] },
  { re: /\bdiagnostic|patholog|\bmri\b|\bct\s*scan/i, extra: ['diagnostic center', 'pathology lab', 'blood test lab', 'scan center', 'radiology lab'] },
  { re: /\bpharmac|chemist|medical\s*store/i, extra: ['pharmacy', 'medical store', 'chemist', '24 hour pharmacy', 'surgical store'] },
  { re: /\belectrician/i, extra: ['electrician', 'electrical contractor', 'electrical repair'] },
  { re: /\bplumber|plumbing/i, extra: ['plumber', 'plumbing service', 'plumbing contractor'] },
  { re: /\bhvac|\bac\s*repair|air\s*cond/i, extra: ['ac repair', 'hvac contractor', 'air conditioning service'] },
  { re: /\broofing/i, extra: ['roofing contractor', 'waterproofing contractor', 'roof repair'] },
  { re: /\bsolar|ev\s*charg/i, extra: ['solar panel installer', 'solar epc', 'ev charging station', 'inverter battery dealer'] },
  { re: /\bcoworking|co[\s-]*working|managed\s*office|virtual\s*office/i, extra: ['coworking space', 'serviced office', 'virtual office', 'shared office'] },
  { re: /\binterior\s*design|modular\s*kitchen/i, extra: ['interior designer', 'modular kitchen', 'home interior', 'office fit out'] },
  { re: /\barchitect/i, extra: ['architect', 'architecture firm', 'structural engineer', 'building designer'] },
  { re: /\bcontractor|builder|renovation/i, extra: ['building contractor', 'civil contractor', 'construction company', 'renovation contractor'] },
  { re: /\breal\s*estate|realtor|property/i, extra: ['real estate agent', 'property dealer', 'real estate developer', 'commercial real estate'] },
  { re: /\blawyer|advocate|solicitor|attorney|legal/i, extra: ['lawyer', 'advocate', 'law firm', 'solicitor', 'attorney', 'legal consultant'] },
  { re: /\baccountant|\bca\b|\bcpa\b|financial|tax|insurance|loan/i, extra: ['chartered accountant', 'tax consultant', 'gst consultant', 'insurance agent', 'loan agency', 'mortgage broker'] },
  { re: /\bit\s*software|software\s*compan|digital\s*marketing/i, extra: ['software company', 'it services', 'web design', 'digital marketing agency'] },
  { re: /\blogistics|warehouse|cold\s*stor|3pl|packers|movers/i, extra: ['logistics company', 'warehouse', 'cold storage', 'packers and movers', 'freight forwarder', 'courier service'] },
  { re: /\bpackaging|printing|signage|xerox/i, extra: ['printing press', 'packaging manufacturer', 'signage maker', 'led sign board', 'corrugated box'] },
  { re: /\bcctv|fire\s*safety|security\s*guard|home\s*automation/i, extra: ['cctv camera dealer', 'security agency', 'fire safety equipment', 'home automation'] },
  { re: /\bsalon|spa|medspa|aesthetic|bridal|nail|tattoo/i, extra: ['beauty salon', 'hair salon', 'medspa', 'skin laser clinic', 'bridal makeup', 'nail salon'] },
  { re: /\bfitness|gym|yoga|sports\s*academ|swimming|martial/i, extra: ['gym', 'fitness center', 'yoga studio', 'sports academy', 'swimming pool', 'martial arts'] },
  { re: /\bhotel|resort|lodge/i, extra: ['hotel', 'resort', 'business hotel', 'serviced apartment', 'lodge'] },
  { re: /\bphotographer/i, extra: ['photographer', 'photo studio', 'wedding photographer'] },
  { re: /\bcafe|coffee|bakery|gelato|bubble\s*tea/i, extra: ['cafe', 'coffee shop', 'bakery', 'cake shop', 'tea house', 'ice cream parlour'] },
  { re: /\brestaurant/i, extra: ['restaurant', 'family restaurant', 'bar and restaurant', 'multi cuisine restaurant', 'biryani restaurant', 'cafe', 'bistro'] },
  { re: /\b(?:bars?|pubs?|resto[\s-]*bars?|gastropubs?|nightclubs?|breweries)\b/i, extra: ['bar', 'bar and restaurant', 'resto bar', 'pub', 'cocktail bar', 'sports bar', 'brewery', 'lounge bar'] }
];

const TYPE_NOUN_SUFFIX_RE = /\b(hospitals?|clinics?|doctors?|surgeons?|physicians?|specialists?|colleges?|schools?|academ(?:y|ies)|institutes?|universit(?:y|ies)|restaurants?|bars?|pubs?|hotels?|resorts?|contractors?|builders?|lawyers?|advocates?|attorneys?|accountants?|consultants?|agencies|firms|companies|dealers?|stores?|shops?|suppliers?|manufacturers?|wholesalers?|distributors?|centers?|centres?|studios?|salons?|services?)\s*$/i;

function decomposeDisplaySubcategoriesToSearchTerms(queries = [], baseQuery = '') {
  const input = Array.isArray(queries) ? queries : [queries];
  const out = [];
  const seen = new Set();
  const push = (val) => {
    const t = String(val || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length < 2) return;
    const k = t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };

  const hasVerboseDisplayLabels = input.some((q) => /[&,/()]/.test(String(q || '')));
  if (baseQuery) push(baseQuery);

  for (const raw of input) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const noParen = s
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b24\s*\/\s*7\b/gi, '24x7')
      .replace(/\s+/g, ' ')
      .trim();
    const hasSplittableDelim = /(?:&|,|\band\b|(?<![0-9])\/|\/(?![0-9]))/i.test(noParen);
    if (hasSplittableDelim) {
      const nounMatch = noParen.match(TYPE_NOUN_SUFFIX_RE);
      const headNoun = nounMatch ? nounMatch[1] : '';
      const parts = noParen
        .split(/\s*(?:&|,|\band\b|(?<![0-9])\s*\/\s*|\s*\/\s*(?![0-9]))\s*/i)
        .map((p) => p.trim().replace(/^\d{1,2}\s+(?=(?:emergency|specialit))/i, ''))
        .filter((p) => p.length >= 3 && !/^\d+$/.test(p));
      for (const p of parts) {
        const words = p.split(/\s+/).length;
        if (words <= 5) {
          if (headNoun && !TYPE_NOUN_SUFFIX_RE.test(p) && words <= 3) {
            push(`${p} ${headNoun}`);
          } else {
            push(p);
          }
        }
      }
    } else {
      push(noParen);
    }
  }

  if (hasVerboseDisplayLabels) {
    const anchor = String(baseQuery || input[0] || '');
    for (const rule of HIGH_RECALL_SYNONYMS) {
      if (rule.re.test(anchor)) {
        for (const term of rule.extra) push(term);
        break;
      }
    }
  }

  return out;
}

/**
 * Splits expanded subcategories between gmapBulk (high-depth viewport scraper)
 * and gmapDirect (multi-page paginated scraper), AND builds complete zero-drop
 * subcategory `waves` so EVERY requested subcategory executes in EVERY zone.
 */
function splitGmapZoneQueries(queries = [], zoneIndex = 0, opts = {}) {
  const clean = decomposeDisplaySubcategoriesToSearchTerms(queries, opts.baseQuery || '');
  if (clean.length === 0) return { bulkQueries: [], directQueries: [], allQueries: [], waves: [] };

  const compactServer = Boolean(opts.compactServer);
  const isUltraHardware = Boolean(opts.isUltraHardware);
  const isInnerCoreZone = Boolean(opts.isInnerCoreZone);

  const corePinned = [clean[0]];
  const tail = clean.slice(1);

  if (tail.length === 0) {
    const single = clean.slice(0, 1);
    return {
      bulkQueries: single,
      directQueries: single,
      allQueries: single,
      waves: [{ waveIndex: 0, bulkQueries: single, directQueries: single }]
    };
  }

  const maxBulk = compactServer ? 7 : (isInnerCoreZone ? 22 : (isUltraHardware ? 20 : 18));
  const maxDirect = compactServer ? 6 : (isInnerCoreZone ? 18 : (isUltraHardware ? 16 : 14));
  const halfTail = Math.ceil(tail.length / 2);
  const bulkTailCount = Math.min(Math.max(1, maxBulk - 1), tail.length <= (maxBulk + maxDirect - 2) ? halfTail : (maxBulk - 1));
  const bulkRot = rotateSlice(tail, zoneIndex * 3, bulkTailCount);
  const bulkSet = new Set([...corePinned, ...bulkRot]);
  const unpickedTail = tail.filter((q) => !bulkSet.has(q));
  const directRot = unpickedTail.length > 0
    ? rotateSlice(unpickedTail, zoneIndex * 2, Math.max(0, maxDirect - 1))
    : [];

  const bulkQueries = Array.from(new Set([...corePinned, ...bulkRot])).slice(0, maxBulk);
  const directQueries = Array.from(new Set([corePinned[0], ...directRot])).slice(0, maxDirect);

  // Full zero-drop wave schedule: chunks ALL canonical terms into fast waves (chunkSize=5-6)
  // so no tail subcategory is ever discarded on high-subvector umbrellas like hospitals.
  const waveSize = compactServer ? 4 : (isUltraHardware ? 6 : 5);
  const waves = [];
  for (let i = 0; i < clean.length; i += waveSize) {
    const slice = clean.slice(i, i + waveSize);
    waves.push({
      waveIndex: waves.length,
      bulkQueries: slice,
      directQueries: slice
    });
  }

  return {
    bulkQueries,
    directQueries,
    allQueries: clean,
    waves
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
  const { bulkQueries, directQueries, allQueries, waves } = splitGmapZoneQueries(queries, zoneIndex, {
    compactServer,
    isUltraHardware,
    isInnerCoreZone,
    baseQuery: category
  });
  return {
    countryCode: cc,
    bulkQueries,
    directQueries,
    allQueries,
    waves,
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
  decomposeDisplaySubcategoriesToSearchTerms,
  splitGmapZoneQueries,
  planZoneEngineDispatch
};
