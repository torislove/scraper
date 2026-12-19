'use strict';

/**
 * server/src/taxonomy/classifier.js
 * Universal Semantic Domain Gating Engine & Query Classifier.
 * 1. Generic Umbrellas (e.g. 'hospitals', 'clinics', 'dental', 'schools', 'contractors', 'lawyers', etc.)
 *    resolve via umbrellas.js into ALL specialty sub-categories with umbrella-safe purity filters.
 * 2. Particular Niches (e.g. 'orthopedic hospital', 'dental implants', 'eye hospital', 'plumber')
 *    enforce strict single-specialty domain purity.
 */

const { resolveUmbrella, UMBRELLA_REGISTRY } = require('./umbrellas');
const eduSubs = require('./educationSubcategories');
const { resolveQuerySync } = require('./universalBrain');
const { SPECIALIST_NICHES } = require('./specialists');
const { TRENDING_5_COUNTRY_NICHES } = require('./trendingNiches');
const { resolveCommodity } = require('./commodities');
const { detectIntentAndProduct, isServiceStoreMismatch, isStoreServiceMismatch, resolveIntentForUmbrellaKey, shouldRejectByCrossDomain } = require('./intentDifferentiator');
const { isUnsafeLeadOrUrl } = require('./safetyFilter');

const UNIVERSAL_NOISE_CATEGORY_RE = /\b(furniture\s*(?:maker|manufacturer|store|shop)|supermarket|grocery\s*store|kirana|atm\b|petrol\s*pump|gas\s*station|temple|church|mosque|bus\s*stop|auto\s*stand|metro\s*station|railway\s*station|jewelry\s*store|jeweller|clothing\s*store|apparel|shoe\s*store|hardware\s*(?:store|shop)|toy\s*store|canteen|cafeteria|apartment\s*building|housing\s*society|residential\s*society|training\s*cent(?:er|re)|corporate\s*office|publisher|warehouse|paint\s*store|tile\s*store|mirror\s*shop|electronics\s*store|home\s*goods\s*store|building\s*materials?\s*store|electric\s*motor\s*store|electrical\s*(?:supply\s*)?(?:store|shop)|public\s*bathroom|public\s*toilet|restroom|book\s*(?:store|shop)|stationery|sporting\s*goods|seed\s*(?:store|shop)|agricultural|auto\s*parts|car\s*wash|saw\s*mill|timber|computer\s*(?:store|shop)|mobile\s*phone\s*shop|appliance\s*store|bakery|salon|beauty\s*parlou?r)\b/i;
const PRIMARY_STRUCTURED_SOURCES = new Set(['gmap_bulk_rpc', 'gmap_direct_rpc', 'justdial_turbo', 'justdial_tls', 'yellowpages_tls', 'openstreetmap_poi']);
const isStructuredSourceLead = (lead) => Boolean(
  lead && (PRIMARY_STRUCTURED_SOURCES.has(lead.source) || (lead.source === 'user_ram_worker' && (lead.placeId || lead.mapsLink)))
);
const CONTAINER_CATEGORY_RE = /^(?:hospital|private\s*hospital|medical\s*cent(?:er|re)|medical\s*clinic|clinic|clinics|doctor|doctors|polyclinic|healthcare|health\s*cent(?:er|re))$/i;
const HOSPITAL_CONTAINER_CAT_RE = /^(?:hospitals?|private\s*hospital|general\s*hospital|government\s*hospital|children'?s?\s*hospital|nursing\s*home|medicity|medical\s*cent(?:er|re)|eye\s*care\s*center|cancer\s*hospital|orthopedic\s*hospital|maternity\s*cent(?:er|re))$/i;
const HEALTHCARE_FAMILY_SET = new Set([
  'healthcare', 'dental', 'eye', 'ortho', 'ent', 'cardiology', 'cardiac', 'oncology', 'dermatology',
  'pediatrics', 'pediatric', 'gynecology', 'maternity', 'neurology', 'gastroenterology', 'gastro',
  'urology', 'psychiatry', 'physiotherapy', 'physio', 'ayurveda', 'homeopathy', 'hospitals',
  'hospital_specific', 'clinics', 'diagnostics', 'doctors', 'pharmacies', 'medical', 'nursing',
  'ivf', 'radiology', 'pathology', 'veterinary', 'diabetes', 'pulmonology'
]);
const NON_MEDICAL_HEALTHCARE_NAME_RE = /\b(?:hospitals?|private\s*hospitals?|eye\s*(?:hospital|clinic|care|cent(?:er|re))|dental\s*(?:clinic|hospital|care|surgery)|dentist|orthodont\w*|diagnostics?|diagnostic\s*(?:cent(?:er|re)|lab|clinic)?|pathology|polyclinic|nursing\s*home|maternity\s*(?:home|hospital|clinic)|superspecialit?y|multi\s*specialit?y|ophthalmolog\w*|netralaya|medicity|cardiolog\w*|dermatolog\w*|gynecolog\w*|pediatric\w*|orthopedic\w*|ent\s*clinic|dialysis|blood\s*bank|clinics?)\b/i;
const HEALTHCARE_CONTACT_DOMAIN_RE = /(?:hospital|clinic|dental|diagnostic|netralaya|eyecare|pathology|medicity|polyclinic|healthcare)/i;

/**
 * Universal Domain Purity Gate applied uniformly to ALL categories.
 * - Never blocks real container-labeled Google Maps/JustDial/OSM businesses returned directly for active queries
 *   (e.g., Srikara Hospitals or Germanten Hospitals under Orthopedic Hospitals).
 * - Rejects landmark-only empty pins, explicit incompatible specialties (rejectRe), and unrelated public/retail POIs.
 */
function passesUniversalPurityGate(leadOrName, specificityOrCategory, ...rest) {
  let lead = leadOrName;
  let specificity = specificityOrCategory;

  if (typeof leadOrName === 'string') {
    lead = { name: leadOrName, category: specificityOrCategory };
    specificity = {
      strictFilterRe: rest[0],
      rejectRe: rest[1],
      intentType: rest[2],
      isProductQuery: rest[3],
      label: rest[4]
    };
  }

  if (!lead || !lead.name || isUnsafeLeadOrUrl(lead)) return false;
  if (String(lead.businessStatus || lead.business_status || '').toUpperCase() === 'CLOSED_PERMANENTLY') return false;
  const rawName = String(lead.name).trim();
  const rawCat = String(lead.category || '').trim();

  // Drop landmark/direction-only pins (e.g. "Opp: Urdu School", "Near Bus Stand", "Beside SBI ATM")
  if (/^\b(?:opp\.?|opposite|near|beside|behind|next\s+to|adjacent\s+to|in\s+front\s+of)\b/i.test(rawName)) {
    return false;
  }

  const nameWithoutLandmark = rawName
    .replace(/\b(?:opp\.?|opposite|near|beside|behind|next\s+to|adjacent\s+to|in\s+front\s+of)\b[\s\S]*$/i, '')
    .trim() || rawName;

  // Online-store noise ("Watches and goggles order online") is never a local business,
  // regardless of the searched vertical.
  if (/\b(?:order|buy|shop|book)\s+online\b/i.test(nameWithoutLandmark)) {
    return false;
  }

  // Scraped web-page titles ("magicpinhttps://... SUN COMPUTERS") are not businesses.
  if (/https?:|www\.|\bmagicpin\b|\bjustdial\b|\bsulekha\b|›|&mdash;/i.test(rawName)) {
    return false;
  }

  if (shouldRejectByCrossDomain(lead, nameWithoutLandmark, specificity)) return false;
  if (isServiceStoreMismatch(lead, specificity)) return false;
  if (isStoreServiceMismatch(lead, specificity)) return false;

  const purityText = `${nameWithoutLandmark} ${rawCat}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  // Generic retail nouns (store/shop/dealer...) must never be the only reason a
  // cross-sector business passes a category filter: "Department store" and
  // "Hardware store" are not computer stores.
  const GENERIC_RETAIL_RE = /\b(?:stores?|shops?|showrooms?|dealers?|marts?|outlets?|retail|cent(?:er|re)s?|suppliers?|merchants?)\b/gi;
  const coreOf = (text) => String(text || '').replace(GENERIC_RETAIL_RE, ' ').replace(/\s+/g, ' ').trim();

  if (specificity?.isProductQuery) {
    // Category-first: when a category exists, generic/compatible categories require name confirmation too.
    if (rawCat && specificity.strictFilterRe) {
      const catCore = coreOf(rawCat) || rawCat;
      const categoryCompatible = Boolean(specificity.compatibleCategoryRe?.test(rawCat));
      const catDirectMatch = specificity.strictFilterRe.test(catCore) || specificity.strictFilterRe.test(rawCat);
      if (!catDirectMatch) {
        if (!categoryCompatible || !specificity.strictFilterRe.test(nameWithoutLandmark)) return false;
      }
    }
    if (specificity.rejectCategoryRe && rawCat && specificity.rejectCategoryRe.test(rawCat)) return false;
    if (specificity.rejectCategorySoftRe && rawCat && specificity.rejectCategorySoftRe.test(rawCat) && !specificity.strictFilterRe.test(nameWithoutLandmark)) return false;
    if (specificity.key !== 'medical_pharma_products' && !specificity.strictFilterRe?.test(nameWithoutLandmark) && /\b(?:hospital|nursing\s*home|clinic|dental|eye\s*care|diagnostic|pathology)\b/i.test(nameWithoutLandmark) && !/\b(?:computer|laptop|store|shop)\b/i.test(nameWithoutLandmark)) return false;
  }

  // Cross-Sector Veto: reject Hospitals, Clinics, Diagnostics, Dental & Eye Care from ALL non-medical queries
  // (protects against spoofed/inherited categories like "Saijyothi Eye Hospital" appearing under "Photographers").
  const isMedicalSearch = Boolean(
    specificity?.sector === 'medical'
    || specificity?.intentType === 'healthcare'
    || specificity?.key === 'medical_pharma_products'
    || specificity?.key === 'optical_eyewear_products'
    || HEALTHCARE_FAMILY_SET.has(specificity?.categoryFamily)
    || HEALTHCARE_FAMILY_SET.has(specificity?.key)
    || /\b(hospitals?|clinics?|doctors?|physicians?|surgeons?|dental|dentists?|eye\s*care|diagnostics?|pathology|pharma\w*|medical|medic\w*|healthcare|health\s*care|ayurved\w*|homeo\w*|physio\w*|vet\w*|veterinary|lab\w*|imaging|scan|cardio\w*|ortho\w*|dermat\w*|gynec\w*|gynaec\w*|pediatr\w*|paediatr\w*|neuro\w*|ophthalm\w*|gastro\w*|urolog\w*|nephrol\w*|oncolog\w*|diabet\w*|endocrin\w*|pulmon\w*|rheumat\w*|psychiatr\w*|psycholog\w*|dietitian\w*|nutrition\w*|radiolog\w*|patholog\w*)\b/i.test(String(specificity?.label || lead.query || ''))
  );
  if (!isMedicalSearch) {
    const contactText = `${lead.website || ''} ${lead.email || ''}`;
    const isAestheticSalonClinic = specificity?.key === 'salons' && /\b(skin|laser|aesthetic|esthetic|beauty|med\s*spa)\b/i.test(nameWithoutLandmark);
    const isAutoDiagnostics = specificity?.key === 'automotive' && /\bdiagnostics?\b/i.test(nameWithoutLandmark) && !/\b(medical|pathology|blood|radiology|lab)\b/i.test(nameWithoutLandmark);
    const isTeachingCollegeHospital = (specificity?.key === 'colleges' || specificity?.key === 'educational_institutions') && /\b(colleges?|schools?|facult(?:y|ies)|universit(?:y|ies)|academ(?:y|ies))\b/i.test(nameWithoutLandmark);
    const isHealthcareNamed = !isAestheticSalonClinic && !isAutoDiagnostics && !isTeachingCollegeHospital && NON_MEDICAL_HEALTHCARE_NAME_RE.test(nameWithoutLandmark);
    const isDoctorPrefixWithoutTarget = /^dr\.?\s+/i.test(nameWithoutLandmark) && (!specificity?.strictFilterRe || !specificity.strictFilterRe.test(nameWithoutLandmark));
    const isHealthcareDomain = !isAestheticSalonClinic && HEALTHCARE_CONTACT_DOMAIN_RE.test(contactText) && (!specificity?.strictFilterRe || !specificity.strictFilterRe.test(nameWithoutLandmark));
    const isHealthcareModel = /healthcare\s*&\s*medical/i.test(String(lead.businessModel || '')) && (!specificity?.strictFilterRe || !specificity.strictFilterRe.test(nameWithoutLandmark));
    if (isHealthcareNamed || isDoctorPrefixWithoutTarget || isHealthcareDomain || isHealthcareModel) {
      return false;
    }
  }

  // Strict domain reject rule: hardRejectRe is unconditional across all leads;
  // regular rejectRe for service/healthcare verticals is resolved by shouldRejectByCrossDomain()
  // so valid multi-trade contractors (e.g. "Kiran Electrician & Plumber [Electrician]") are preserved.
  if (specificity?.hardRejectRe && specificity.hardRejectRe.test(purityText)) {
    return false;
  }
  const deferRejectToCrossDomain = specificity?.intentType === 'service' || specificity?.intentType === 'healthcare';
  if (!deferRejectToCrossDomain && specificity?.rejectRe && specificity.rejectRe.test(purityText)) {
    return false;
  }

  // Explicit Cross-Sector Veto for Financial, Investment & Angel searches
  if (specificity?.key === 'angel_investors' || specificity?.sector === 'financial') {
    const isHealthcareOrTradeMismatch = /\b(hospital|clinic|dental|dentist|eye\s*care|physiotherap\w*|health\s*care|nursing|maternity|pharmacy|chemist|diagnostic|pathology|medical|doctor|plumber|electrician|hvac|carpenter|restaurant|bakery|cafe|hotel|school|college|automotive|salon)\b/i.test(`${rawCat} ${nameWithoutLandmark}`);
    if (isHealthcareOrTradeMismatch) {
      return false;
    }
  }

  // Explicit Cross-Sector Veto for Healthcare & Medical searches: reject financial & trade noise
  if (specificity?.categoryFamily === 'dental' || specificity?.key === 'dental' || specificity?.key === 'dental_niche' || specificity?.key === 'dental_implants_strict') {
    const isCrossSpecNonDental = /\b(?:ent\s+(?:clinic|hospital|care|cent(?:er|re))|eye\s+(?:clinic|hospital|care)|ortho(?:paedic|pedic)?\s+(?:clinic|hospital|care)|cardio(?:logy)?\s+(?:clinic|hospital)|skin\s+(?:clinic|hospital))\b/i.test(nameWithoutLandmark);
    const hasDentalIdentity = /\b(?:dental|dentist|tooth|teeth|oral|orthodont|endodont|prosthodont|periodont|implant)\b/i.test(nameWithoutLandmark);
    if (isCrossSpecNonDental && !hasDentalIdentity) {
      return false;
    }
  }

  if (specificity?.sector === 'medical' || specificity?.categoryFamily === 'healthcare' || specificity?.categoryFamily === 'dental' || specificity?.key === 'hospitals') {
    const isFinancialOrTradeMismatch = /\b(stock\s*broker|financial\s*consultant|mutual\s*fund|venture\s*capital|wealth\s*management|bank|atm)\b/i.test(`${rawCat} ${nameWithoutLandmark}`);
    if (isFinancialOrTradeMismatch) {
      return false;
    }
  }

  // Category-First Veto: explicit cross-sector Google Maps category mismatch for education/schools/colleges
  const isTrainingSpecific = specificity?.key === 'iti_vocational' || specificity?.key === 'teacher_training_colleges' || specificity?.key === 'educational_institutions';
  const isCoachingCat = /\b(?:coaching|tuition|tutoring|exam\s*prep|ssc|rrb|upsc|ias|neet|jee)\b/i.test(rawCat);
  const isEducationMismatch = (!isCoachingCat && /\b(?:bank|atm\b|post\s*office|auditorium|library|guest\s*house)\b/i.test(rawCat))
    || /\b(book\s*store|stationery|computer\s*(?:store|shop)|electronics\s*store|sporting\s*goods|saw\s*mill|seed\s*store|clothing|apparel|shoe\s*store|grocery|supermarket|beauty\s*parlou?r|salon|spa|makeup|hairdresser|playground|sports\s*ground|stadium|cricket\s*ground|driving\s*school|music\s*school|dance\s*school|martial\s*arts|kung\s*fu|karate|rice\s*wholesaler|wholesal|distributor|mandi|mill|two[\s-]*wheeler|motorcycle\s*dealer|bus\s*(?:stop|depot|stand)|department\s*of\s*motor\s*vehicles|\brto\b|\brta\b|student\s*dormitory|hostel|housing\s*development|residency|apartment|entertainment\s*agency|overseas\s*education\s*consultant|study\s*abroad|immigration|public\s*garden|park\b)\b/i.test(rawCat)
    || (!isTrainingSpecific && /\b(?:training\s*cent(?:er|re)|computer\s*training)\b/i.test(rawCat));
  const isEduTarget = specificity?.key === 'schools' || specificity?.key === 'colleges' || specificity?.key === 'educational_institutions' || specificity?.key === 'preschools' || specificity?.key === 'iti_vocational' || specificity?.categoryFamily === 'schools' || specificity?.categoryFamily === 'education';
  if (isEducationMismatch && isEduTarget) {
    return false;
  }

  // Education sub-entity & non-institution name veto (blocks banks named after college roads, gates, blocks, hostels, gardens, theatres, RTOs)
  if (isEduTarget) {
    const isNonCollegeEntityName = /\b(?:sbi\s+branch|canara\s+bank|hdfc\s+bank|icici\s+bank|axis\s+bank|bank\s+branch|atm\b|rto\s+|rta\s+|bus\s+stop|sub\s+post\s+office|entertainment\s+stalls?|motorcycle\s*(?:dealer|showroom)?|suzuki\s+motorcycle|boys'?\s*hostel|girls'?\s*hostel|men'?s\s*hostel|ladies'?\s*hostel|student\s*dormitory|guest\s*house|open\s*air\s*theatre|herbal\s*garden|main\s*library|auditorium\s+cum\s+seminar|overseas\s+education\s+consultant|study\s+abroad|university\s+online)\b/i.test(nameWithoutLandmark);
    const isCampusSubUnitName = /(?:\b(?:u|s\s*&\s*h|hi[\s-]*tech|admin|academic|science|civil|mech|cse|ece|eee|it|[a-z])\s*[-\u2013]?\s*block\b|\b(?:south|north|east|west|main|lh|bh)\s*(?:\([^)]+\)\s*)?gate\b|\bdepartment\s+of\s+|\b(?:ece|cse|eee|it|mech|civil)\s+department\b)/i.test(nameWithoutLandmark);
    if (isNonCollegeEntityName || isCampusSubUnitName) {
      return false;
    }
  }

  // Explicit higher-education separation: if searching colleges/universities, reject K-12 schools, elementary, preschools, and daycares
  if (specificity?.key === 'colleges') {
    const isK12Mismatch = /\b(elementary\s*school|primary\s*school|middle\s*school|high\s*school|preschool|kindergarten|play\s*school|day\s*care|child\s*care|nursery\s*school)\b/i.test(`${rawCat} ${nameWithoutLandmark}`);
    if (isK12Mismatch && !/(college|university|polytechnic|institute|campus|higher\s*secondary)/i.test(nameWithoutLandmark)) {
      return false;
    }
  }

  // Explicit Intermediate / PU / Junior College separation: accept authentic +2/PU/Junior/HSS/VHSE/Inter colleges, reject elementary & cross-sector universities
  if (specificity?.key === 'intermediate_colleges') {
    const isMismatch = /\b(elementary\s*school|primary\s*school|middle\s*school|preschool|kindergarten|play\s*school|day\s*care|child\s*care|nursery|engineering\s*college|medical\s*college|law\s*college|b-school|mba\s*institute)\b/i.test(`${rawCat} ${nameWithoutLandmark}`);
    if (isMismatch && !/(intermediate|pu\s*college|pre[\s-]*university|\bpuc\b|junior\s*college|\+2|plus\s*two|inter\s*college|fyjc|syjc|vhse|higher\s*secondary|sixth\s*form)/i.test(nameWithoutLandmark)) {
      return false;
    }
    if (!/(intermediate|pu\s*college|pre[\s-]*university|\bpuc\b|junior\s*college|\+2|plus\s*two|inter\s*college|fyjc|syjc|vhse|higher\s*secondary|senior\s*secondary|sixth\s*form|\bgic\b|\bggic\b|vocational\s*junior|college)/i.test(`${nameWithoutLandmark} ${rawCat}`)) {
      return false;
    }
  }

  // Explicit Degree College separation
  if (specificity?.key === 'degree_colleges') {
    const isMismatch = /\b(elementary\s*school|primary\s*school|middle\s*school|preschool|kindergarten|play\s*school|day\s*care|child\s*care|nursery)\b/i.test(`${rawCat} ${nameWithoutLandmark}`);
    if (isMismatch && !/(degree\s*college|arts\s*(&|and)\s*science|degree\s*(&|and)\s*pg)/i.test(nameWithoutLandmark)) {
      return false;
    }
    if (!/(degree|arts\s*(&|and)\s*science|degree\s*(&|and)\s*pg|b\.?sc|b\.?com|b\.?a\b|college)/i.test(`${nameWithoutLandmark} ${rawCat}`)) {
      return false;
    }
  }

  // Category-First Veto for Agro Commodities (reject building materials, hardware, electronics, vegetables, fruits, dry fruits, grocery, supermarkets)
  if (specificity?.categoryFamily === 'agro_commodity') {
    const isCommodityMismatch = /\b(building\s*materials?\s*store|hardware\s*store|dry\s*fruit\s*store|vegetable\s*(?:wholesale\s*market|shop|market)|fruits?\s*wholesaler|supermarket|grocery\s*store|wholesale\s*grocer|industrial\s*chemicals|beverage|book\s*store|shoe\s*store|clothing|salon|parlou?r|hospital|clinic)\b/i.test(rawCat);
    if (isCommodityMismatch) return false;
  }

  // Drop bare empty locality pins with no category and no phone (e.g. "Purani Haveli")
  if (!rawCat && !lead.phone && !lead.mobilePhone && lead.zone && rawName.toLowerCase() === String(lead.zone).toLowerCase()) {
    return false;
  }

  // Universal Noise Category Filter: drops blatant cross-sector retail/amenity pins on non-store searches
  const isRetailOrNoiseQuery = specificity?.key === 'retail' ||
    specificity?.categoryFamily === 'retail' ||
    specificity?.categoryFamily === 'retail_store' ||
    specificity?.isProductQuery ||
    specificity?.key === 'supermarket' ||
    specificity?.key === 'furniture' ||
    specificity?.key === 'hardware' ||
    specificity?.intentType === 'store' ||
    UNIVERSAL_NOISE_CATEGORY_RE.test(String(specificity?.label || ''));
  if (!isRetailOrNoiseQuery && rawCat && UNIVERSAL_NOISE_CATEGORY_RE.test(rawCat) && !specificity?.strictFilterRe?.test(rawCat)) {
    return false;
  }

  // Strict Hospital-vs-Store/Doctor-Only Guard: block retail stores, pharmacies, labs, hospital departments & standalone solo clinics/doctors
  if (specificity?.key === 'hospitals') {
    const RETAIL_MED_BLEED_RE = /\b(?:medicals|medical\s*(?:&|and)\s*general\s*stores?|medical\s*(?:stores?|shops?|halls?|agenc(?:y|ies)|suppl\w*|emporium)|general\s*stores?|chemist\w*|druggist\w*|pharmac(?:y|ies)|opticals?|lenskart|titan\s*eye|specsmakers|diagnost(?:ic|ics)|pathology|blood\s*bank|x[\s-]*ray|ultrasound|mri\s*scan|ct\s*scan|ct\/mri|imaging\s*cent(?:er|re)|sonography|surgical\s*store|medicine\s*(?:corner|point|shop|store)|hospital\s*department|stockist|distributor|wholesal\w*)\b/i;
    const EXPLICIT_HOSP_NOUN_RE = /\b(?:hospitals?|nursing\s*homes?|medicit(?:y|ies)|medical\s*colleges?|medical\s*cent(?:er|re)s?|infirmar(?:y|ies)|sanatoriums?|netralayam?s?|maternity\s*(?:home|cent(?:er|re))|heart\s*institutes?|cancer\s*institutes?)\b/i;
    const primaryBrandTitle = (nameWithoutLandmark.split(/\s*(?:\||;|–|—)\s*/)[0] || nameWithoutLandmark)
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || nameWithoutLandmark;
    if (RETAIL_MED_BLEED_RE.test(rawCat) || (RETAIL_MED_BLEED_RE.test(nameWithoutLandmark) && (!EXPLICIT_HOSP_NOUN_RE.test(primaryBrandTitle) || /\b(?:medicals|medical\s*(?:&|and)\s*general\s*stores?|general\s*stores?|pharmac(?:y|ies)|opticals?|lenskart|hospital\s*department)\b/i.test(nameWithoutLandmark)))) {
      return false;
    }
    const INPATIENT_HOSP_RE = /\b(?:hospitals?|nursing\s*homes?|medicit(?:y|ies)|medical\s*cent(?:er|re)s?|surgery\s*cent(?:er|re)s?|health\s*cent(?:er|re)s?|health\s*systems?|infirmar(?:y|ies)|sanatoriums?|medical\s*colleges?|day\s*surger(?:y|ies)|netralayam?s?|(?:heart|cardiac|cancer|oncology|eye|ophthalmic|orthop[ae]dic|neuro\w*|maternity|ivf|fertility|pediatric|children'?s?|ent|gastro\w*|urology|kidney|dialysis|pulmonology|dermatology|psychiatr\w*|bariatric|vascular|endocrine|rheumatology|geriatric|hospice|rehab\w*|ayurveda|homeopathy)\s*(?:hospitals?|institutes?|cent(?:er|re)s?|care)|emergency\s*care|cliniques?|klinik(?:en|um)?|krankenh(?:aus|äuser)|h[oô]pit(?:al|aux))\b/i;
    const isPersonalDoctorName = /^dr\.?\s+/i.test(primaryBrandTitle);
    const hasDoctorDegOrRole = /\b(?:m\.?d\b|d\.?m\b|m\.?s\b|m\.?ch\b|d\.?n\.?b\b|m\.?b\.?b\.?s|b\.?d\.?s|m\.?d\.?s|f\.?r\.?c\.?s|cardiologist|surgeon|physician|gynecologist|pediatrician|dermatologist|orthopedic\s*doctor|urologist|oncologist|neurologist)\b/i.test(nameWithoutLandmark);
    const isNamedDrHospitalChain = isPersonalDoctorName && !hasDoctorDegOrRole && !/\bclinics?\b/i.test(primaryBrandTitle) && EXPLICIT_HOSP_NOUN_RE.test(primaryBrandTitle);
    const isSoloDoctorOrClinicCat = /^(?:doctors?|physician|surgeon|medical\s*clinic|clinic|polyclinic|dentist|dental\s*clinic|physiotherapist|physiotherapy\s*clinic|physical\s*therapy\s*clinic|hospital\s*department)$/i.test(rawCat);
    const isDoctorOrSoloClinic = (isPersonalDoctorName && !isNamedDrHospitalChain)
      || (/\bclinics?\b/i.test(primaryBrandTitle) && !EXPLICIT_HOSP_NOUN_RE.test(primaryBrandTitle))
      || (isSoloDoctorOrClinicCat && (!EXPLICIT_HOSP_NOUN_RE.test(primaryBrandTitle) || isPersonalDoctorName));
    if (isDoctorOrSoloClinic) {
      return false;
    }
    const isPhysioOrDentalSolo = /\b(?:dental\s*(?:clinic|care|studio)|physio(?:therapy)?\s*(?:clinic|rehab))\b/i.test(primaryBrandTitle) && !/\b(?:hospital|medical\s*college|nursing\s*home|medicity)\b/i.test(primaryBrandTitle);
    if (isPhysioOrDentalSolo) {
      return false;
    }
    const hasStrictHospitalTitle = EXPLICIT_HOSP_NOUN_RE.test(primaryBrandTitle)
      || /\b(?:super\s*special\w*|multi[\s-]*special\w*)\b/i.test(primaryBrandTitle)
      || HOSPITAL_CONTAINER_CAT_RE.test(rawCat);
    const isStructuredHospital = isStructuredSourceLead(lead) && /\b(?:hospital|nursing\s*home|medicity)\b/i.test(rawCat) && (!isPersonalDoctorName || isNamedDrHospitalChain);
    const hasInpatientIdentity = hasStrictHospitalTitle || isStructuredHospital || (INPATIENT_HOSP_RE.test(primaryBrandTitle) && !/\bclinic\b/i.test(primaryBrandTitle));
    if (!hasInpatientIdentity) {
      return false;
    }
  }

  const rawCatFolded = rawCat ? rawCat.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
  const nameFolded = nameWithoutLandmark ? nameWithoutLandmark.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
  if (rawCat && specificity?.key && specificity.strictFilterRe && !specificity.strictFilterRe.test(rawCat) && !specificity.strictFilterRe.test(rawCatFolded)) {
    for (const u of UMBRELLA_REGISTRY) {
      if (u.key === specificity.key) continue;
      const medicalPair = new Set(['hospitals', 'clinics', 'dental']);
      if (medicalPair.has(specificity.key) && medicalPair.has(u.key)) {
        if (specificity.key === 'hospitals') {
          const isDoctorOrNarrow = /^(?:dr\.?\s+)|\b(?:dental|ortho\w*|skin|derma\w*|cosmetic|hair|sexolog\w*|physio\w*)\s*clinics?\b/i.test(nameWithoutLandmark);
          const isStructuredContainer = isStructuredSourceLead(lead) && CONTAINER_CATEGORY_RE.test(rawCat) && !isDoctorOrNarrow;
          const inpatientName = /\b(?:hospitals?|nursing\s*homes?|medicit(?:y|ies)|medical\s*cent(?:er|re)s?|infirmar(?:y|ies)|sanatoriums?|netralayam?s?|heart\s*institutes?|cancer\s*institutes?)\b/i.test(nameWithoutLandmark);
          if (!inpatientName && !isStructuredContainer) return false;
        }
        continue;
      }
      const isRetailOrB2bCategory = u.key === 'retail' || u.key === 'wholesale' || u.key === 'manufacturing';
      if (u.strictFilterRe && (u.strictFilterRe.test(coreOf(rawCat) || rawCat) || u.strictFilterRe.test(coreOf(rawCatFolded) || rawCatFolded))) {
        const nameMatchesTarget = specificity.strictFilterRe.test(coreOf(nameWithoutLandmark) || nameWithoutLandmark) || specificity.strictFilterRe.test(coreOf(nameFolded) || nameFolded);
        if ((specificity.intentType === 'service' && isRetailOrB2bCategory) || !nameMatchesTarget) {
          return false;
        }
      }
    }
  }

  // For structured primary scrapers returning container categories ("Hospital", "Clinic", "Doctor"),
  // preserve generic Hospital/Clinic leads cleanly while keeping Hospitals free of solo doctors/clinics.
  if (specificity?.key === 'hospitals' && isStructuredSourceLead(lead) && HOSPITAL_CONTAINER_CAT_RE.test(rawCat)) {
    return true;
  }
  if (specificity?.key === 'clinics' && isStructuredSourceLead(lead) && CONTAINER_CATEGORY_RE.test(rawCat)) {
    return true;
  }

  // Never include echoed matchedSubcategory here; match strictly against authentic business name + category
  // For dynamically learned custom categories on structured primary sources with a valid non-noise category, preserve synonyms cleanly.
  if (specificity?.isLearned && isStructuredSourceLead(lead) && rawCat && !UNIVERSAL_NOISE_CATEGORY_RE.test(rawCat)) {
    return true;
  }
  if (specificity?.strictFilterRe && !specificity.strictFilterRe.test(purityText) && !specificity.strictFilterRe.test(coreOf(purityText) || purityText)) return false;

  return true;
}

const PARTICULAR_NICHE_REGISTRY = [
  // ── 1a. Implants Safeguard (bare "implants" / "implant center" MUST strictly match dental implants, never hair/breast/cochlear) ──
  {
    key: 'dental_implants_strict',
    patterns: [/\b(dental\s*implants?|implants?\s*cent(?:er|re)|^implants?$)\b/i],
    categoryFamily: 'dental',
    label: 'Dental Implants Centers',
    strictFilterRe: /(dental|dentist|tooth|teeth|oral|implantology|prosthodont)/i,
    rejectRe: /(hair\s*implant|hair\s*transplant|breast\s*implant|cochlear\s*implant|eye\s*clinic|orthopedic|maternity|veterinary)/i,
    synonyms: { default: ['Dental Implants Centers', 'Implant Dentistry & Oral Surgery', 'Full Mouth Dental Implants'] }
  },
  // ── 1b. Specific Dental Sub-Niches (e.g. 'dental clinic', 'orthodontist', 'root canal') ──
  {
    key: 'dental_niche',
    patterns: [/\b(dental\s*(?:clinic|hospital|surgery|practice|implant\w*|specialists?|doctors?|cent(?:er|re)s?)|pediatric\s*(?:&[^a-z]+)?\s*(?:family\s+)?dent\w*|orthodont\w*|endodont\w*|root\s*canal|oral\s*surgery|prosthodont\w*|zahnarztpraxis|zahnimplantat\w*|cabinet\s*dentaire|implants?\s*dentaires?)\b/i],
    categoryFamily: 'dental',
    label: 'Dental Specialty',
    strictFilterRe: /(dental|dentist|orthodont|endodont|teeth|tooth|dental\s*implant|periodont|prosthodont|oral\s*care|oral\s*surgery|dento|zahn|chirurgien\s*dentiste|cabinet\s*dentaire)/i,
    rejectRe: /(eye\s*clinic|eye\s*hospital|optician|lenskart|optical|netralaya|ophthalmolog|vision\s*care|lasik|ayurved|homeo|pediatric\s*hospital|ent\s*clinic|maternity|fertility|gynec|orthopedic|ortho\s*care|spine|psychiatry|general\s*hospital|hair\s*implant|breast\s*implant|cochlear)/i,
    synonyms: {
      IN: [
        'Dental Clinics & Dental Care',
        'Multispeciality Dental Hospitals',
        'Dentists & Dental Surgeons',
        'Dental Implants & Root Canal Centers',
        'Orthodontists & Braces Specialists',
        'Oral & Maxillofacial Surgeons',
        'Endodontists & Root Canal Specialists',
        'Periodontists & Gum Specialists'
      ],
      GB: ['Dental Practice', 'Dental Surgery', 'Dentists & Dental Surgeons', 'Dental Implants & Orthodontics', 'Endodontists & Periodontists'],
      US: ['Family Dentistry', 'Dental Practice', 'Dentists & Dental Surgeons', 'Dental Implants & Orthodontics', 'Oral & Maxillofacial Surgeons'],
      AU: ['Dental Surgery', 'Dental Clinic & Implants', 'Dentists & Dental Surgeons', 'Orthodontics', 'Endodontists & Oral Surgeons'],
      DE: ['Zahnarztpraxis', 'Zahnklinik', 'Zahnimplantate & Kieferorthopädie'],
      FR: ['Cabinet Dentaire', 'Chirurgien-Dentiste', 'Implants Dentaires'],
      default: ['Dental Clinics', 'Dental Hospitals', 'Dentists & Dental Surgeons', 'Dental Implants & Orthodontics', 'Endodontists & Root Canal Specialists']
    }
  },
  // ── 2. Eye & Vision Care ──
  {
    key: 'eye_hospital',
    patterns: [/\b(eye\s*(?:hospital|clinic|care|cent(?:er|re))?|netralaya\w*|ophthalmolog\w*|vision\s*care|lasik|cataract|augenklinik|ophtalmolog\w*)\b/i],
    categoryFamily: 'eye',
    label: 'Eye Hospitals & Ophthalmology',
    strictFilterRe: /(eye|netralaya|ophthalmolog|vision|lasik|cataract|cornea|augenklinik|ophtalmolog)/i,
    rejectRe: /(dental|dentist|teeth|tooth|maternity|fertility|gynec|orthopedic|ortho|bone|general\s*hospital|psychiatry|pet\s*hospital|veterinary)/i,
    synonyms: { default: ['Eye Hospitals & Laser Centers', 'Ophthalmology & Cataract Clinics', 'Eye Care Centers'] }
  },
  // ── 3. Orthopedics & Joint Care ──
  {
    key: 'orthopedic_hospital',
    patterns: [/\b(ortho|orthop[ae]dic\w*|joint\s*replacement|spine\s*(?:hospital|clinic|surgery)|arthroscop\w*|knee\s*surgery|bone\s*(?:hospital|clinic)|orthop[aä]d\w*)\b/i],
    categoryFamily: 'ortho',
    label: 'Orthopedic & Joint Hospitals',
    strictFilterRe: /(ortho|bone|joint|spine|arthroscop|knee|shoulder|orthop[aä]d)/i,
    rejectRe: /(dental|dentist|teeth|eye\s*hospital|optician|lenskart|maternity|fertility|gynec|pediatric)/i,
    synonyms: { default: ['Orthopedic & Spine Hospitals', 'Joint Replacement & Arthroscopy Clinics'] }
  },
  // ── 4. Maternity & Women Healthcare ──
  {
    key: 'maternity_clinic',
    patterns: [/\b(materni\w*|women\s*(?:hospital|care|clinic)|gynec\w*|fertilit\w*|ivf|obstetric\w*|frauenklinik)\b/i],
    categoryFamily: 'maternity',
    label: 'Maternity & Women Care Hospitals',
    strictFilterRe: /(materni|women|gynec|fertilit|ivf|obstetric|frauenklinik)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|optician|ortho|bone|spine)/i,
    synonyms: { default: ['Maternity & Fertility Hospitals', 'Women Care & Gynecology Hospitals'] }
  },
  // ── 5. Pediatrics & Child Healthcare ──
  {
    key: 'pediatric_hospital',
    patterns: [/\b(p[ae]diatr\w*|children\s*(?:hospital|clinic)|child\s*specialist|neonat\w*|kinderklinik)\b/i],
    categoryFamily: 'pediatric',
    label: 'Children & Pediatric Hospitals',
    strictFilterRe: /(p[ae]diatr|child|neonat|infant|kinderklinik)/i,
    rejectRe: /(geriatric|eye\s*hospital|optician|dental|dentist)/i,
    synonyms: { default: ['Children & Pediatric Hospitals', 'Neonatal & Child Care Clinics'] }
  },
  // ── 6. Cardiac, Oncology, Neuro, ENT, Gastro, Urology Specific Hospitals ──
  {
    key: 'cardiac_hospital',
    patterns: [/\b(cardiac|cardiolog\w*|heart\s*(?:hospital|cent(?:er|re)|institute)|herzzentrum)\b/i],
    categoryFamily: 'cardiac',
    label: 'Cardiac & Heart Hospitals',
    strictFilterRe: /(cardiac|cardio|heart|vascular|herzzentrum)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary)/i,
    synonyms: { default: ['Cardiac & Heart Hospitals', 'Cardiology Institutes'] }
  },
  {
    key: 'oncology_hospital',
    patterns: [/\b(oncolog\w*|cancer\s*(?:hospital|cent(?:er|re)|institute))\b/i],
    categoryFamily: 'oncology',
    label: 'Cancer & Oncology Hospitals',
    strictFilterRe: /(oncolog|cancer|tumor|radiotherapy|chemotherapy)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary)/i,
    synonyms: { default: ['Cancer & Oncology Hospitals', 'Radiation & Medical Oncology Centers'] }
  },
  {
    key: 'ent_hospital',
    patterns: [/\b(\bent\b|ear\s*nose\s*throat|hno[\s-]*klinik)\b/i],
    categoryFamily: 'ent',
    label: 'ENT Hospitals & Clinics',
    strictFilterRe: /(\bent\b|ear|nose|throat|head\s*&\s*neck|audiolog|hno)/i,
    rejectRe: /(dental|dentist|optician|maternity|veterinary)/i,
    synonyms: { default: ['ENT, Head & Neck Hospitals', 'Ear, Nose & Throat Clinics'] }
  },
  {
    key: 'neuro_hospital',
    patterns: [/\b(neuro\w*\s*(?:hospital|cent(?:er|re)|institute)|brain\s*(?:&|and)?\s*spine\s*hospital|stroke\s*hospital)\b/i],
    categoryFamily: 'neuro',
    label: 'Neurology & Neurosurgery Hospitals',
    strictFilterRe: /(neuro|brain|spine|stroke|epilepsy)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary|store)/i,
    synonyms: { default: ['Neurology & Brain Hospitals', 'Neurosurgery & Spine Hospitals', 'Stroke Care Centers'] }
  },
  {
    key: 'gastro_hospital',
    patterns: [/\b(gastro\w*\s*(?:hospital|cent(?:er|re)|institute)|liver\s*(?:hospital|institute)|digestive\s*hospital)\b/i],
    categoryFamily: 'gastro',
    label: 'Gastroenterology & Liver Hospitals',
    strictFilterRe: /(gastro|liver|hepatolog|digestive|endoscop)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary|store)/i,
    synonyms: { default: ['Gastroenterology & Liver Hospitals', 'Hepatology & GI Surgery Hospitals'] }
  },
  {
    key: 'urology_kidney_hospital',
    patterns: [/\b(urolog\w*\s*(?:hospital|cent(?:er|re)|institute)|kidney\s*(?:hospital|institute)|nephrolog\w*\s*hospital|dialysis\s*(?:hospital|cent(?:er|re)))\b/i],
    categoryFamily: 'urology',
    label: 'Urology, Kidney & Dialysis Hospitals',
    strictFilterRe: /(urolog|kidney|nephrol|renal|dialysis|stone\s*hospital)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary|store)/i,
    synonyms: { default: ['Urology & Kidney Hospitals', 'Nephrology & Dialysis Hospitals'] }
  },
  {
    key: 'pulmonology_hospital',
    patterns: [/\b(pulmonol\w*\s*hospital|chest\s*hospital|respirat\w*\s*hospital|tb\s*hospital)\b/i],
    categoryFamily: 'pulmonary',
    label: 'Pulmonology, Chest & Respiratory Hospitals',
    strictFilterRe: /(pulmon|chest|respirat|lung|tb\b|tuberculosis|thoracic)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|veterinary|store)/i,
    synonyms: { default: ['Pulmonology & Chest Hospitals', 'Respiratory & Critical Care Hospitals'] }
  },
  {
    key: 'ayurveda_hospital',
    patterns: [/\b(ayurved\w*\s*hospital\w*|homeopath\w*\s*hospital\w*|naturopath\w*\s*hospital\w*|siddha\s*hospital\w*|unani\s*hospital\w*)\b/i],
    categoryFamily: 'ayush_hospital',
    label: 'Ayurveda, Homeopathy & AYUSH Hospitals',
    strictFilterRe: /(ayurved|homeopath|naturopath|panchakarma|siddha|unani|ayush)/i,
    hardRejectRe: /\b(store|shop|medical\s*store|chemist|pharmacy|traders)\b/i,
    rejectRe: /(dental|optician|veterinary|stores?|shops?)/i,
    synonyms: { default: ['Ayurveda Hospitals', 'Homeopathy & Naturopathy Hospitals', 'Panchakarma Centers & Hospitals'] }
  },
  {
    key: 'govt_teaching_hospital',
    patterns: [/\b(govt\s*hospital\w*|government\s*hospital\w*|district\s*hospital\w*|civil\s*hospital\w*|medical\s*college\s*hospital\w*|esi\s*hospital\w*|cghs\s*hospital\w*|railway\s*hospital\w*|charitable\s*hospital\w*|mission\s*hospital\w*)\b/i],
    categoryFamily: 'hospital_specific',
    label: 'Government, Teaching & Charitable Hospitals',
    strictFilterRe: /(hospital|medical\s*college|infirmary|civil|district|govt|government|charitable|mission|trust|esi\b|cghs|railway|military|aiims|nhs)/i,
    hardRejectRe: /\b(store|shop|chemist|pharmacy|dental\s*clinic(?!.*hospital))\b/i,
    rejectRe: /(optician|lenskart|veterinary)/i,
    synonyms: { default: ['Government & District Hospitals', 'Medical College & Teaching Hospitals', 'Charitable & Trust Hospitals'] }
  },
  // ── 7. Specific Multi-Speciality / Super-Speciality / General Hospital Queries ──
  {
    key: 'multispeciality_hospital',
    patterns: [/\b(multi[\s-]*special\w*\s*hospital\w*|super[\s-]*special\w*\s*hospital\w*|general\s*hospital\w*|trauma\s*(?:care\s*)?hospital\w*)\b/i],
    categoryFamily: 'hospital_specific',
    label: 'Multi-Speciality & General Hospitals',
    strictFilterRe: /(hospital|medical\s*cent(?:er|re)|healthcare|nursing\s*home|trauma|super\s*special|multi\s*special)/i,
    rejectRe: /(optician|lenskart|spectacle|eyewear|\bopticals\b|apollo\s*pharmacy|medical\s*store|pet\s*hospital|animal\s*hospital|veterinary)/i,
    synonyms: { default: ['Multi-Speciality Hospitals', 'Super Speciality Hospitals', 'General Hospitals', 'Trauma & Emergency Hospitals'] }
  },
  // ── 8. Plumbing Service Trades (All 11 Countries — strictly service contractors, never stores/suppliers) ──
  {
    key: 'plumbing_trades',
    patterns: [/\b(plumb\w*|pipe\s*(?:repair|fitter|leak\w*)|drain\w*|leak\w*\s*(?:repair|detection)|boiler\s*(?:repair|service)|gas\s*safe|sewer|septic\s*tank\s*clean\w*|plombier\w*|klempner)\b/i],
    categoryFamily: 'plumbing',
    label: 'Plumbers & Plumbing Contractors',
    strictFilterRe: /\b(plumb\w*|plambar|plambing|pipe\s*(?:repair|fitter|fitting|leak\w*|work\w*)|drain\w*|sewer\w*|septic|leak\w*|water\s*leak\w*|boiler|gas\s*safe|rooter|water\s*works|sanitary\s*(?:inspection|service|contractor|fitting)|plombier\w*|canalisation|klempner|heizung|rohrreinig\w*)\b/i,
    rejectRe: /\b(real\s*estate|builder|apartment\s*(?:building|complex)|housing\s*society|hospital|clinic|dental|dentist|optician|beauty\s*salon|barber|lawyer|restaurant|hotel|training\s*cent\w*|artist|publisher|warehouse|corporate\s*office|electrician\w*|electrical\s*(?:shop|repair|install\w*|engineer|supply|product\w*)|appliance\s*repair|motor\s*repair|machine\s*repair|water\s*purifier|air\s*conditioning|house\s*painter\w*|paint\s*store|tile\s*(?:store|dealer|contractor|fixing)|mirror\s*shop|waterproof\w*|drilling\s*contractor|well\s*drilling|borewell\w*|water\s*tank\w*|pump\s*(?:supplier|dealer|repair)|water\s*pump|submersible|sanitary\s*ware|bathroom\s*(?:supply|fitting|accessory)|pipe\s*(?:supplier|dealer|wholesaler)|geyser|grouting|design\s*engineer|mep\s*design|civil\s*contractor|general\s*contractor|home\s*health|home\s*help|hardware|building\s*material\w*|wholesaler\w*|manufacturer\w*|supplier\w*|dealer\w*|showroom\w*|tools\s*on\s*rent|public\s*bathroom|public\s*toilet|restroom)\b|(?:تركيبات\s*كهربائية|كهربائي|متجر\s*مستلزمات)/i,
    synonyms: {
      US: [
        'Plumbers', 'Emergency Plumbing & Rooter', 'Drain Cleaning & Hydro Jetting',
        'Water Heater & Tankless Repair', 'Sewer Line & Trenchless Repair',
        'Septic Tank Pumping & Repair', 'Gas Line & Leak Repair',
        'Bathroom & Kitchen Remodel Plumbing', 'Commercial Plumbing Contractors'
      ],
      CA: [
        'Plumbers', 'Emergency Plumbing & Rooter', 'Drain Cleaning & Hydro Jetting',
        'Water Heater & Boiler Repair', 'Septic & Sump Pump Service',
        'Commercial Plumbing Contractors'
      ],
      GB: [
        'Plumbers & Heating Engineers', 'Gas Safe Boiler Repair',
        'Emergency Drainage & Blocked Drains', 'Bathroom Fitters & Plumbing',
        'Leak Detection & Pipe Repair', 'Septic Tank & Drainage Service',
        'Commercial Plumbing Contractors'
      ],
      AU: [
        'Licensed Plumbers & Gasfitters', 'Blocked Drains & Hydro-Jetting',
        'Hot Water System Specialists', 'Roof Plumbing & Stormwater',
        'Septic & Wastewater Service', 'Commercial Plumbing Contractors'
      ],
      AE: ['Plumbing Contractors & Maintenance', 'MEP Plumbing Services', 'Drainage & Pipe Repair', 'Emergency Leak Repair', 'Water Heater & Tank Installation', 'Water Tank Cleaning & Disinfection'],
      IN: [
        'Plumbers', 'Plumbing Contractors', 'Emergency Plumbing Services',
        'Drainage & Septic Tank Cleaning', 'Water Leak Detection Services',
        'Bathroom & Kitchen Pipe Fitting', 'Water Tank Cleaning & Repair',
        'Borewell & Motor Repair'
      ],
      default: ['Plumbers', 'Emergency Plumbing & Drain Repair', 'Water Heater & Boiler Service', 'Commercial Plumbing Contractors']
    }
  },
  // ── 8b. Borewell & Water Pump Repair Services ──
  {
    key: 'borewell_pump_repair',
    patterns: [/\b(borewell\w*|submersible\s*pump\s*repair|water\s*pump\s*repair|motor\s*winding)\b/i],
    categoryFamily: 'plumbing',
    label: 'Borewell & Water Pump Repair Services',
    strictFilterRe: /\b(borewell|submersible|water\s*pump|pump\s*repair|motor\s*winding|drilling)\b/i,
    rejectRe: /\b(supplier|dealer|wholesaler|store|shop|showroom|hospital|clinic|dental|lawyer)\b/i,
    synonyms: {
      IN: ['Borewell & Submersible Pump Repair', 'Water Pump Repair & Winding Services', 'Borewell Drilling Contractors'],
      US: ['Well Pump Repair Services', 'Submersible Pump Service Contractors'],
      GB: ['Water Pump & Borehole Engineers', 'Booster Pump Repair Services'],
      AU: ['Bore Pump Repair & Service', 'Submersible Water Pump Technicians'],
      AE: ['Water Booster Pump Repair', 'MEP Submersible Pump Maintenance'],
      default: ['Water Pump Repair & Service', 'Submersible Pump Technicians']
    }
  },
  // ── 8c. Geyser & Appliance Repair Services ──
  {
    key: 'geyser_appliance_repair',
    patterns: [/\b(geyser\s*repair|water\s*heater\s*repair|appliance\s*repair|washing\s*machine\s*repair)\b/i],
    categoryFamily: 'appliances',
    label: 'Geyser & Home Appliance Repair Services',
    strictFilterRe: /\b(geyser|water\s*heater|appliance\s*repair|washing\s*machine|refrigerator\s*repair|microwave\s*repair)\b/i,
    rejectRe: /\b(dealer|supplier|store|showroom|wholesaler|hospital|clinic|lawyer)\b/i,
    synonyms: {
      IN: ['Geyser & Water Heater Repair', 'Washing Machine & Fridge Repair', 'Home Appliance Service Centers'],
      US: ['Appliance Repair Services', 'Water Heater Repair Technicians'],
      GB: ['Domestic Appliance Repair Engineers', 'Boiler & Water Heater Repair'],
      AU: ['Hot Water & Appliance Repair', 'Whitegoods Repair Technicians'],
      AE: ['Home Appliance & Water Heater Repair', 'Kitchen Appliance Maintenance'],
      default: ['Home Appliance Repair Services', 'Water Heater Repair Technicians']
    }
  },
  // ── 8d. Company Formation, PRO & Business Setup Services ──
  {
    key: 'business_formation_pro',
    patterns: [/\b(company\s*(?:formation|setup)|business\s*setup|pro\s*services|free[\s-]*zone(?:\s*(?:company|business)\s*(?:setup|formation))?|gst\s*registration|roc\s*filing)\b/i],
    categoryFamily: 'corporate',
    label: 'Company Formation & Corporate PRO Services',
    strictFilterRe: /\b(formation|business\s*setup|pro\s*service|freezone|licensing|corporate\s*service|registration|company\s*secretary)\b/i,
    rejectRe: /\b(hospital|clinic|plumber|electrician|restaurant|hotel|store|shop)\b/i,
    synonyms: {
      IN: ['Company Registration & ROC Consultants', 'GST & Startup Compliance Firms', 'MSME & Trademark Consultants'],
      US: ['LLC & Corporate Formation Services', 'Registered Agent & Business Licensing'],
      GB: ['Company Formation Agents', 'Corporate Secretarial & Compliance Firms'],
      AU: ['ASIC Company Registration Agents', 'Business Setup & ABN Advisors'],
      AE: ['Dubai & Abu Dhabi PRO Services', 'Freezone & Mainland Business Setup', 'DED Licensing & Golden Visa Consultants'],
      default: ['Company Formation Consultants', 'Business Licensing & PRO Services']
    }
  },
  // ── 8e. Computer, Laptop & Printer Repair Services (strictly service, separated from retail computer stores) ──
  {
    key: 'computer_repair',
    patterns: [/\b((?:computer|laptop|desktop|macbook|pc|printer|notebook)\s*(?:repair\w*|service\s*cent(?:er|re)s?|fix|maintenance|upgrade)|computer\s*support|it\s*support\s*services?|data\s*recovery\s*(?:cent(?:er|re)s?|services?)|chip[\s-]*level\s*(?:repair|service))\b/i],
    categoryFamily: 'it_repair',
    intentType: 'service',
    label: 'Computer, Laptop & Printer Repair Services',
    strictFilterRe: /\b(repair|service\s*cent(?:er|re)|chip[\s-]*level|motherboard\s*repair|screen\s*replacement|data\s*recovery|it\s*support|computer\s*support|fix|troubleshooting|amc|ubreakifix|techy)\b/i,
    rejectRe: /\b(shopping\s*mall|hospital|clinic|dental|pharmacy|grocery|supermarket|furniture|clothing|jewel|restaurant|hotel|training\s*institute|college|school|coaching|software\s*company|cyber\s*cafe)\b/i,
    synonyms: {
      IN: ['Computer & Laptop Repair Centers', 'Printer & Scanner Repair Services', 'Chip-Level Motherboard & Data Recovery', 'Desktop & MacBook Service Centers'],
      US: ['Computer Repair Service', 'Laptop & MacBook Repair Shops', 'Printer Repair & IT Support', 'Data Recovery & Virus Removal'],
      GB: ['Computer & Laptop Repair Shops', 'PC & MacBook Repair Specialists', 'IT Support & Data Recovery', 'Printer Repair Engineers'],
      AU: ['Computer & Laptop Repairs', 'PC & Mac Repair Services', 'IT Support & Data Recovery', 'Printer & Tech Repair Shops'],
      AE: ['Computer & Laptop Repair Centers', 'MacBook & Chip-Level Repair Services', 'IT Support & Printer Maintenance', 'Data Recovery Specialists'],
      default: ['Computer Repair Service', 'Laptop & MacBook Repair Centers', 'Printer Repair & Data Recovery', 'IT Support & Maintenance']
    }
  },
  // ── 9. Electrical & Solar ──
  {
    key: 'electrical_trades',
    patterns: [/\b(electricians?|electrical\s*(?:contractors?|services?|works?|maintenance|installations?|engineers?|repairs?)|wirem[ae]n|spark(?:y|ies)|wiring|house\s*wiring|rewiring|short\s*circuit\s*repair|switchboard\s*(?:repair|fitting)|mcb\s*repair|db\s*box\s*repair|earthing\s*work|ceiling\s*fan\s*installation|motor\s*rewinding|ev\s*charger\s*install\w*|elektrik\w*|électricien\w*)\b/i],
    categoryFamily: 'electrical',
    intentType: 'service',
    label: 'Electricians & Electrical Contractors',
    strictFilterRe: /\b(electrician\w*|electrical\s*(?:contractor\w*|installation\s*service|engineer\w*|service\w*|work\w*|maintenance|repair\s*shop)|electric\s*motor\s*repair|house\s*wiring|rewiring|wiring|switchboard|panel\s*board|armature\s*winding|motor\s*winding|ev\s*charger\w*(?:\s*install\w*)?|elektriker|électricien)\b/i,
    hardRejectRe: /\b(electrical\s*substation|sub[\s-]*station|33\/11\s*kv|11\s*kv|33\s*kv|electric\s*utility\s*company|power\s*(?:utility|distribution|grid|plant)|charging\s*station|ev\s*charging\s*station|academic\s*department|state\s*government|electrical\s*inspectorate|tutoring|tuition|dry\s*cleaner|laundry|auto\s*electrical|car\s*electric(?:al|ian)|auto\s*repair|two\s*wheeler\s*repair|bike\s*(?:electrical|mechanic|repair)|rv\s*repair|car\s*repair|vulcanage|television\s*repair|tv\s*(?:service|repair)|electronics?\s*repair(?:\s*shop)?|mobile\s*phone\s*repair|laptop\s*repair|computer\s*repair|closed\s*circuit\s*television|cctv|microwave\s*oven\s*repair|refrigerator\s*repair|fridge\s*repair|washer\s*&\s*dryer|washing\s*machine\s*repair|copier\s*service|xerox|tent\s*house|cement\s*works|national\s*stores|digital\s*store)\b/i,
    rejectRe: /\b(plumb|pipe|drain|roof|paint|carpet|beauty\s*salon|welding|furniture|lock\s*maker|bakery|medical\s*store|traders?|stores?|shops?(?!.*electric\s*motor\s*repair|.*electrical\s*repair\s*shop)|deal(?:er|ers)|wholesaler\w*)\b/i,
    synonyms: {
      IN: ['Electricians', 'Electrical Contractors', 'Residential House Wiring & Rewiring', 'Commercial & Office Electrical Contractors', 'Electrical Panel, MCB & Switchboard Technicians', 'Industrial Electrical & Motor Rewinding Contractors'],
      US: ['Licensed Electricians', 'Electrical Contractors', 'Residential Wiring & Panel Upgrade', 'Commercial Electrical Contractors', 'EV Charger & Circuit Installers'],
      GB: ['NICEIC Approved Electricians', 'Domestic & House Rewiring Electricians', 'Commercial Electrical Contractors', 'Consumer Unit & Fuse Box Electricians'],
      AU: ['Master Electricians & Sparkies', 'Electrical Contractors', 'Residential Wiring & Switchboard Upgrades', 'Commercial & Strata Electricians'],
      AE: ['DEWA Approved Electricians', 'Electrical Contractors & MEP Wiring', 'Residential Villa & Apartment Electricians', 'Commercial Panel & Fit-Out Electricians'],
      default: ['Licensed Electrical Contractors', 'Residential & Commercial Electricians', 'Wiring & Switchboard Technicians']
    }
  },
  // ── 9b. Painters, Carpenters, Welders & Handymen (Pure Service Trades) ──
  {
    key: 'painting_trades',
    patterns: [/\b(painters?(?!\s*(?:store|shop|dealer))|house\s*painting|wall\s*painting|painting\s*(?:contractors?|services?)|whitewash|texture\s*painting|painter\s*&\s*decorator|painters?\s*and\s*decorators?)\b/i],
    categoryFamily: 'painting',
    intentType: 'service',
    label: 'Painters & Painting Contractors',
    strictFilterRe: /\b(painter\w*|painting|decorator\w*|decorating|whitewash|wall\s*putty\s*work|texture\s*coat\w*|waterproof\w*\s*coat\w*)\b/i,
    hardRejectRe: /\b(paint\s*(?:store|shop|dealer|gallery|showroom)|auto\s*(?:body|paint)|denting\s*painting|car\s*painting|hardware\s*store|building\s*materials?\s*store|saw\s*mill|timber)\b/i,
    rejectRe: /\b(stores?|shops?|dealers?|wholesalers?|suppliers?|dental|hospital|clinic|electrician|plumber)\b/i,
    synonyms: {
      IN: ['Painting Contractors', 'House & Apartment Painters', 'Interior & Exterior Wall Painting', 'Texture, Putty & Waterproof Painting'],
      US: ['Painting Contractors', 'Residential House Painters', 'Commercial Painting Contractors', 'Interior & Exterior Painters'],
      GB: ['Painters & Decorators', 'Residential Decorating Contractors', 'Commercial Painting & Decorating', 'Exterior Masonry Painters'],
      AU: ['House Painters & Decorators', 'Residential & Commercial Painters', 'Exterior & Roof Painters'],
      AE: ['Villa & Apartment Painting Contractors', 'Commercial Fit-Out Painters', 'Interior Texture & Coating Painters'],
      default: ['House Painters', 'Painting Contractors', 'Interior & Exterior Painting Services']
    }
  },
  {
    key: 'welding_fabrication_trades',
    patterns: [/\b(weld(?:er|ers|ing)|metal\s*fabrication|steel\s*fabrication|ms\s*grill|gate\s*fabrication|ss\s*railing|truss\s*work)\b/i],
    categoryFamily: 'welding',
    intentType: 'service',
    label: 'Welders & Metal Fabrication Works',
    strictFilterRe: /\b(weld\w*|fabricat\w*|grill\s*work|gate\s*work|railing|truss|iron\s*work|metal\s*work)\b/i,
    hardRejectRe: /\b(cement\s*works|steel\s*(?:stockist|merchant|trader)|hospital|clinic|dental|bakery)\b/i,
    rejectRe: /\b(electrician|plumber|painter|stores?|showrooms?)\b/i,
    synonyms: {
      IN: ['Welding & Fabrication Works', 'MS Grill, Gate & Rolling Shutter Works', 'SS Railing & Staircase Fabrication', 'Roofing Truss & Shed Fabrication'],
      US: ['Welding & Metal Fabrication Services', 'Mobile Welding & Structural Steel Repair', 'Custom Gate & Ironworks'],
      GB: ['Coded Welders & Metal Fabricators', 'Bespoke Gates, Railings & Steelwork', 'Mobile Welding Engineers'],
      AU: ['Licensed Welders & Metal Fabricators', 'Structural Steel & Gate Fabrication', 'Mobile Welding Services'],
      AE: ['Steel Fabrication & Welding Workshops', 'Aluminium, Gate & Railing Fabrication'],
      default: ['Welding & Metal Fabrication', 'Gate, Grill & Railing Works', 'Mobile Welding Services']
    }
  },
  {
    key: 'auto_electrical_service',
    patterns: [/\b(auto\s*electric\w*|car\s*electric(?:al|ian)\w*|bike\s*electric\w*|starter\s*alternator\s*repair|vehicle\s*wiring)\b/i],
    categoryFamily: 'automotive',
    intentType: 'service',
    label: 'Auto Electrical, Battery & ECM Repair Services',
    strictFilterRe: /\b(auto\s*electr\w*|car\s*electr\w*|alternator|starter|ecm|battery\s*repair|two\s*wheeler|auto\s*repair)\b/i,
    hardRejectRe: /\b(substation|utility\s*company|house\s*wiring|dental|hospital)\b/i,
    rejectRe: /\b(house\s*wiring|plumb|paint|carpenter)\b/i,
    synonyms: {
      IN: ['Car & Bike Auto Electricians', 'Starter, Alternator & Wiring Repair', 'Car Battery & ECM Scanning Specialists'],
      default: ['Auto Electricians', 'Car Electrical & Alternator Repair']
    }
  },
  // ── 10. HVAC, Roofing, Pest Control, Cleaning, Painting, Solar ──
  {
    key: 'hvac_trades',
    patterns: [/\b(hvac|air\s*conditioning|ac\s*(?:repair|service|installation|duct\s*clean\w*)|duct\s*clean\w*|aircon|heating\s*contractor|chiller\w*)\b/i],
    categoryFamily: 'hvac',
    label: 'HVAC & Air Conditioning Contractors',
    strictFilterRe: /(hvac|air\s*condition|\bac\b|aircon|cooling|heating|furnace|duct|chiller|ventilation|refrigerat)/i,
    rejectRe: /(beauty\s*salon|dental|hospital|lawyer)/i,
    synonyms: {
      IN: ['AC Repair & Service', 'Split & Window AC Installation', 'HVAC & VRF Commercial Contractors', 'Cold Storage & Chiller Repair'],
      US: ['HVAC Contractors', 'Air Conditioning Repair & Service', 'Heating & Furnace Repair', 'Duct Cleaning & Ventilation'],
      GB: ['Air Conditioning Engineers', 'Commercial HVAC & Heat Pump Contractors', 'Ventilation & Chiller Engineers'],
      AU: ['Air Conditioning Installers & Repair', 'Ducted HVAC Specialists', 'Commercial Refrigeration & Cooling'],
      AE: ['AC Maintenance & Duct Cleaning', 'HVAC Chillers & VRF Contractors', 'District Cooling Maintenance'],
      default: ['HVAC Contractors', 'Air Conditioning Repair & Service', 'Heating & Ventilation Contractors']
    }
  },
  {
    key: 'roofing_trades',
    patterns: [/\b(roof\w*|gutter|shingle|fascia|waterproofing|terrace\s*leak|dachdecker\w*|couvreur\w*)\b/i],
    categoryFamily: 'roofing',
    label: 'Roofing & Waterproofing Contractors',
    strictFilterRe: /(roof|gutter|shingle|fascia|waterproof|damp\s*proof|leak|epoxy|dachdecker|couvreur|étanchéité)/i,
    rejectRe: /(electr|flooring|carpet|beauty\s*salon)/i,
    synonyms: {
      IN: ['Waterproofing Contractors', 'Terrace & Roof Leakage Repair', 'Roofing Sheet & Shed Contractors', 'Epoxy Grouting & Damp Proofing'],
      US: ['Residential Roofing Contractors', 'Commercial Flat Roofing', 'Storm Damage & Gutter Repair'],
      GB: ['Roofing Contractors & Roofers', 'Flat Roof & Leadwork Specialists', 'Damp Proofing & Gutter Repair'],
      AU: ['Metal & Tile Roofers', 'Roof Restoration & Gutter Guards', 'Waterproofing & Membrane Contractors'],
      AE: ['Roof Waterproofing Contractors', 'Terrace Thermal & Leak Insulation', 'Industrial Roofing & Cladding'],
      default: ['Roofing Contractors & Roof Repair', 'Commercial & Residential Roofing', 'Waterproofing & Gutter Specialists']
    }
  },
  {
    key: 'pest_control',
    patterns: [/\b(pest\s*control|termite|cockroach|rodent|fumigation|exterminator|bed\s*bug)\b/i],
    categoryFamily: 'pest_control',
    label: 'Pest Control & Termite Services',
    strictFilterRe: /(pest|termite|cockroach|rodent|fumigat|exterminat|bed\s*bug|mosquito|sanitiz)/i,
    rejectRe: /(hospital|clinic|restaurant|hotel)/i,
    synonyms: {
      IN: ['Pest Control Services', 'Termite Treatment & Anti-Termite', 'Cockroach & Bed Bug Control', 'Rodent & Mosquito Fogging'],
      US: ['Pest Control & Exterminators', 'Termite Inspection & Treatment', 'Commercial Wildlife & Rodent Removal'],
      GB: ['BPCA Pest Control Services', 'Rodent & Wasp Nest Removal', 'Commercial Pest Management'],
      AU: ['Licensed Pest & Termite Control', 'Pre-Purchase Timber Pest Inspections', 'Cockroach & Spider Treatment'],
      AE: ['Dubai Municipality Approved Pest Control', 'Termite & Bed Bug Control', 'Commercial Sanitization & Fumigation'],
      default: ['Pest Control Services', 'Termite Inspection & Treatment', 'Commercial Exterminators']
    }
  },
  {
    key: 'cleaning_services',
    patterns: [/\b(cleaning\s*service|deep\s*cleaning|housekeeping|janitorial|sofa\s*cleaning|carpet\s*cleaning|facility\s*management|(?:airbnb|short[\s-]*stay|bond|end\s*of\s*lease|vacate|pool)\s*clean\w*|pressure\s*wash\w*|power\s*wash\w*)\b/i],
    categoryFamily: 'cleaning',
    label: 'Deep Cleaning & Facility Services',
    strictFilterRe: /(clean|housekeep|janitor|facility|carpet|sofa|maid|sanitiz|tank\s*clean|pressure\s*wash|power\s*wash)/i,
    rejectRe: /(dry\s*clean\s*clothes|laundry\s*only|hospital)/i,
    synonyms: {
      IN: ['Home Deep Cleaning Services', 'Office & Commercial Housekeeping', 'Water Tank & Sump Cleaning', 'Sofa & Carpet Cleaning'],
      US: ['Commercial Janitorial & Office Cleaning', 'Residential Deep Cleaning', 'Carpet & Upholstery Cleaning'],
      GB: ['Commercial Office Cleaning', 'End of Tenancy & Deep Cleaning', 'Carpet & Oven Cleaning Services'],
      AU: ['Commercial & Strata Cleaning', 'Bond & End of Lease Cleaning', 'Carpet & Water Tank Cleaning'],
      AE: ['Deep Villa & Apartment Cleaning', 'Water Tank Cleaning & Disinfection', 'Commercial Facility Management'],
      default: ['Commercial Cleaning & Janitorial', 'Residential Deep Cleaning', 'Carpet & Upholstery Cleaning']
    }
  },
  {
    key: 'solar_energy',
    patterns: [/\b(solar|photovoltaic|rooftop\s*solar|solar\s*panel|solar\s*water\s*heater)\b/i],
    categoryFamily: 'solar',
    label: 'Solar EPC & Renewable Energy',
    strictFilterRe: /(solar|photovoltaic|pv\b|inverter|renewable|battery\s*storage)/i,
    rejectRe: /(beauty|salon|hospital)/i,
    synonyms: {
      IN: ['Solar EPC Contractors', 'Rooftop Solar Installers', 'Solar Water Heater Installers', 'Commercial Solar Systems'],
      US: ['Residential Solar Installers', 'Commercial Solar EPC', 'Solar Battery & Backup Systems'],
      GB: ['MCS Accredited Solar PV Installers', 'Solar Battery Storage Installers', 'Commercial Rooftop Solar'],
      AU: ['CEC Accredited Solar Installers', 'Rooftop Solar & Home Battery Systems', 'Commercial Solar Energy'],
      AE: ['DEWA Shams Solar Contractors', 'Commercial Solar EPC', 'Solar Water Heating Systems'],
      default: ['Residential Solar Installers', 'Commercial Solar Contractors', 'Solar Energy & Battery Storage']
    }
  },
  // ── 11. Legal Niches ──
  {
    key: 'personal_injury',
    patterns: [/\b(personal\s*injury|accident\s*lawyer|car\s*accident|slip\s*and\s*fall)\b/i],
    categoryFamily: 'legal',
    label: 'Personal Injury Law',
    strictFilterRe: /(personal\s*injury|accident|slip\s*and\s*fall|catastrophic|injury\s*law)/i,
    rejectRe: /(divorce|family\s*law|corporate\s*tax|estate\s*planning)/i,
    synonyms: { default: ['Personal Injury Law Firms', 'Accident Trial Lawyers'] }
  },
  {
    key: 'divorce_family',
    patterns: [/\b(divorce|family\s*law|child\s*custody|matrimonial)\b/i],
    categoryFamily: 'legal',
    label: 'Divorce & Family Law',
    strictFilterRe: /(divorce|family\s*law|child\s*custody|matrimonial)/i,
    rejectRe: /(personal\s*injury|accident|corporate\s*tax|criminal)/i,
    synonyms: { default: ['Family Law & Divorce Attorneys', 'Child Custody Advocates'] }
  },
  // ── 12. Educational Disciplinary Particular Niches (India State-Wide & Global) ──
  {
    key: 'intermediate_colleges',
    patterns: [/\b(intermediate\s*college\w*|pu\s*college\w*|pre[\s-]*university\s*college\w*|puc\s*college\w*|junior\s*college\w*|inter\s*college\w*|rajkiya\s*inter\s*college\w*|\+2\s*(?:college\w*|junior\s*college\w*|high\s*school\w*)|plus\s*two\s*college\w*|fyjc|syjc|vhse(?:\s*school\w*)?|sixth\s*form\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Intermediate, PU, Junior & +2 Colleges',
    strictFilterRe: /(intermediate|pu\s*college|pre[\s-]*university|\bpuc\b|junior\s*college|\+2|plus\s*two|inter\s*college|fyjc|syjc|vhse|higher\s*secondary|sixth\s*form|\bgic\b|\bggic\b)/i,
    rejectRe: /(primary\s*school|elementary|kindergarten|preschool|play\s*school|daycare|nursery|engineering\s*college|medical\s*college|law\s*college|mba|b-school)/i,
    synonyms: eduSubs.INTERMEDIATE_PU_SUBS_BY_COUNTRY
  },
  {
    key: 'residential_govt_schools',
    patterns: [/\b(kendriya\s*vidyalaya\w*|navodaya\s*(?:vidyalaya\w*)?|\bjnv\b|sainik\s*school\w*|military\s*school\w*|army\s*public\s*school\w*|eklavya\s*model\s*school\w*|\bemrs\b|\bkgbv\b|sarvodaya\s*vidyalaya\w*|rpvv|apreis|tsreis|gurukulam|(?:murarji|morarji)\s*desai\s*school\w*|kittur\s*rani\s*chennamma|zphs|mpps|zp\s*prashala|ashram\s*shala\w*|cm\s*rise\s*school\w*|swami\s*atmanand|\bsages\b|odisha\s*adarsha\s*vidyalaya|\boav\b|model\s*sanskriti\s*school\w*|meritorious\s*school\w*)\b/i],
    categoryFamily: 'education',
    label: 'Central, Sainik, Navodaya & State Model Schools',
    strictFilterRe: /(kendriya|navodaya|\bjnv\b|sainik|military\s*school|army\s*public|eklavya|\bemrs\b|kasturba|\bkgbv\b|sarvodaya|rpvv|apreis|tsreis|gurukulam|murarji|morarji|kittur|chennamma|zphs|mpps|prashala|ashram\s*shala|cm\s*rise|atmanand|adarsha|model\s*school|meritorious|vidyalaya|residential\s*school)/i,
    rejectRe: eduSubs.EDU_COMMON_NOISE_RE,
    synonyms: eduSubs.RESIDENTIAL_GOVT_SCHOOLS_SUBS_BY_COUNTRY
  },
  {
    key: 'degree_colleges',
    patterns: [/\b(degree\s*college\w*|arts\s*(?:&|and)\s*science\s*college\w*|commerce\s*college\w*|bba\s*college\w*|bca\s*college\w*|degree\s*(?:&|and)\s*pg\s*college\w*|(?<!sanskrit\s+)mahavidyalaya\w*|womens?\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Degree Colleges (Arts, Science, Commerce, BBA & BCA)',
    strictFilterRe: /(degree\s*college|arts\s*(&|and)\s*science|degree\s*(&|and)\s*pg|mahavidyalaya|b\.?sc|b\.?com|b\.?a\b|\bbba\b|\bbca\b|women'?s\s*college)/i,
    rejectRe: /(primary\s*school|elementary|kindergarten|preschool|play\s*school|daycare|nursery)/i,
    synonyms: {
      IN: [
        'Degree Colleges',
        'Degree College for Women',
        'Govt Degree Colleges',
        'Autonomous Arts, Science & Commerce Colleges',
        'Degree & PG Colleges (B.Sc, B.Com, B.A, BBA & BCA)'
      ],
      default: [
        'Degree Colleges',
        'Undergraduate Liberal Arts & Science Colleges',
        'Arts, Science & Commerce Colleges',
        'Women\'s Degree Colleges'
      ]
    }
  },
  {
    key: 'engineering_colleges',
    patterns: [/\b(engineering\s*college\w*|polytechnic\s*(?:college|institute)\w*|b\.?tech\s*college\w*|m\.?tech\s*college\w*|architecture\s*college\w*|b\.?arch\s*college\w*|\biits?\b|\bnits?\b|\biiits?\b)\b/i],
    categoryFamily: 'education',
    label: 'Engineering, Technology, Architecture & Polytechnic Colleges',
    strictFilterRe: /(engineering|technology\s*institute|polytechnic|b\.?tech|m\.?tech|b\.?arch|architecture\s*college|\biit\b|\bnit\b|\biiit\b|institute\s*of\s*technology)/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|pu\s*college)/i,
    synonyms: {
      IN: [
        'Engineering Colleges (B.Tech / M.Tech / AICTE)',
        'Autonomous & Top Engineering Institutes (IIT / NIT / IIIT)',
        'Polytechnic & Diploma Engineering Institutes',
        'Architecture & Planning Colleges (B.Arch / COA)',
        'Computer Science, IT, Aeronautical & Marine Colleges'
      ],
      default: [
        'Engineering & Technology Colleges',
        'Architecture & Applied Sciences Schools',
        'Polytechnic & Engineering Institutes'
      ]
    }
  },
  {
    key: 'pharmacy_colleges',
    patterns: [/\b(pharmacy\s*(?:college|institute|school)\w*|b\.?pharm\w*\s*(?:college|institute)?|d\.?pharm\w*\s*(?:college|institute)?|pharm\.?d\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)',
    strictFilterRe: /(pharmacy\s*(?:college|institute|school)|pharmaceutic\w*\s*(?:college|institute|science)|b\.?pharm|d\.?pharm|pharm\.?d|\bpci\b)/i,
    hardRejectRe: /\b(medical\s*store|chemist|apollo\s*pharmacy|medplus|drug\s*store|primary\s*school|preschool)\b/i,
    rejectRe: /(elementary|preschool|kindergarten|retail\s*pharmacy|medical\s*store)/i,
    synonyms: {
      IN: ['Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D / PCI)', 'Pharmaceutical Sciences Institutes'],
      default: ['Pharmacy Colleges & Schools', 'Pharmaceutical Sciences Faculties']
    }
  },
  {
    key: 'nursing_colleges',
    patterns: [/\b(nursing\s*(?:college|school|institute)\w*|b\.?sc\s*nursing|gnm\s*(?:college|school|nursing)|anm\s*(?:college|school|nursing)|paramedical\s*(?:college|institute)\w*|physiotherapy\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Nursing, Paramedical & Physiotherapy Colleges',
    strictFilterRe: /(nursing\s*(?:college|school|institute)|b\.?sc\s*nursing|\bgnm\b|\banm\b|paramedical|physiotherapy\s*(?:college|institute)|\bbpt\b|allied\s*health\s*(?:college|school))/i,
    hardRejectRe: /\b(nursing\s*home|old\s*age\s*home|senior\s*living|preschool|primary\s*school)\b/i,
    rejectRe: /(elementary|preschool|kindergarten|engineering\s*college|law\s*college)/i,
    synonyms: {
      IN: ['Nursing Colleges & Schools (B.Sc Nursing / GNM / ANM)', 'Physiotherapy (BPT) & Paramedical Colleges'],
      default: ['Nursing & Midwifery Schools', 'Allied Health & Physiotherapy Colleges']
    }
  },
  {
    key: 'dental_colleges',
    patterns: [/\b(dental\s*(?:college|school|institute)\w*|\bbds\b\s*college\w*|\bmds\b\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Dental Colleges & Hospitals (BDS / MDS)',
    strictFilterRe: /(dental\s*(?:college|school|institute|university)|\bbds\b|\bmds\b|\bdci\b)/i,
    hardRejectRe: /\b(dental\s*clinic(?!.*college)|primary\s*school|preschool)\b/i,
    rejectRe: /(elementary|preschool|engineering\s*college|law\s*college)/i,
    synonyms: {
      IN: ['Dental Colleges & Hospitals (BDS / MDS / DCI)', 'Postgraduate Dental Institutes'],
      default: ['Schools of Dentistry', 'Dental Colleges & Universities']
    }
  },
  {
    key: 'ayush_colleges',
    patterns: [/\b(ayush\s*college\w*|ayurved\w*\s*(?:college|university)\w*|homeopath\w*\s*(?:college|university)\w*|unani\s*college\w*|siddha\s*college\w*|bams\s*college\w*|bhms\s*college\w*|bums\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'AYUSH Colleges (Ayurveda BAMS, Homeopathy BHMS, Unani)',
    strictFilterRe: /(ayush|ayurved\w*\s*(?:college|medical|university)|homeopath\w*\s*(?:college|medical|university)|unani\s*college|siddha\s*college|\bbams\b|\bbhms\b|\bbums\b|\bbnys\b)/i,
    hardRejectRe: /\b(ayurved\w*\s*store|medical\s*store|primary\s*school|preschool)\b/i,
    rejectRe: /(elementary|preschool|engineering\s*college|law\s*college)/i,
    synonyms: {
      IN: ['Ayurvedic Medical Colleges (BAMS)', 'Homeopathic Medical Colleges (BHMS)', 'Unani & Naturopathy Colleges'],
      default: ['Traditional & Integrative Medicine Colleges']
    }
  },
  {
    key: 'hotel_management_colleges',
    patterns: [/\b(hotel\s*management\s*(?:college|institute|school)\w*|\bihm\b|culinary\s*(?:college|institute|school)\w*|aviation\s*(?:college|academy|institute)\w*|maritime\s*(?:college|institute|academy)\w*)\b/i],
    categoryFamily: 'education',
    label: 'Hotel Management (IHM), Culinary, Aviation & Maritime Colleges',
    strictFilterRe: /(hotel\s*management|\bihm\b|hospitality\s*(?:college|institute)|culinary|aviation|pilot\s*training|cabin\s*crew|maritime|merchant\s*navy)/i,
    hardRejectRe: /\b(resort|restaurant|preschool|primary\s*school)\b/i,
    rejectRe: /(primary\s*school|preschool|dental|hospital)/i,
    synonyms: {
      IN: ['Hotel Management & Catering Institutes (IHM)', 'Culinary Arts & Hospitality Colleges', 'Aviation, Cabin Crew & Maritime Academies'],
      default: ['Hospitality & Culinary Colleges', 'Aviation & Maritime Academies']
    }
  },
  {
    key: 'medical_colleges',
    patterns: [/\b(medical\s*college\w*|medical\s*school\w*|mbbs\s*college\w*|\baiims\b)\b/i],
    categoryFamily: 'education',
    label: 'Medical Colleges & Teaching Hospitals (MBBS / MD)',
    strictFilterRe: /(medical\s*(?:college|school|university)|mbbs|aiims|\bnmc\b|teaching\s*hospital)/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|pu\s*college)/i,
    synonyms: {
      IN: ['Medical Colleges & Teaching Hospitals (MBBS / NMC / AIIMS)', 'Govt Medical Colleges', 'Postgraduate Medical Institutes'],
      default: ['Medical Schools & Teaching Hospitals']
    }
  },
  {
    key: 'law_colleges',
    patterns: [/\b(law\s*colleges?|law\s*schools?|law\s*universit(?:y|ies)|llb\s*colleges?|ba\s*llb|national\s*law\s*universit(?:y|ies)|\bnlu\b|legal\s*education\s*institutes?)\b/i],
    categoryFamily: 'education',
    label: 'Law Colleges, NLUs & Legal Institutes',
    strictFilterRe: /(law\s*college|law\s*school|law\s*university|llb|legal\s*studies|national\s*law|\bnlu\b)/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|law\s*firm\s*only|advocate\s*office)/i,
    synonyms: {
      IN: ['Law Colleges & LLB / BA LLB Institutes (BCI)', 'National Law Universities (NLU)'],
      default: ['Law Schools & Colleges', 'Faculties of Law']
    }
  },
  {
    key: 'mba_colleges',
    patterns: [/\b(mba\s*(?:colleges?|institutes?)|b-schools?|pgdm\s*(?:colleges?|institutes?)|management\s*(?:institutes?|colleges?)|\biims?\b)\b/i],
    categoryFamily: 'education',
    label: 'MBA, PGDM & Management Business Schools',
    strictFilterRe: /(mba|pgdm|business\s*school|management\s*(?:institute|college|school)|b-school|\biim\b|commerce\s*college)/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|pu\s*college)/i,
    synonyms: {
      IN: ['MBA & PGDM Management Institutes', 'IIM & Autonomous Business Schools', 'Executive MBA & Commerce Colleges'],
      default: ['Business Schools & MBA Programs', 'Management & Commerce Colleges']
    }
  },
  {
    key: 'teacher_training_colleges',
    patterns: [/\b(b\.?ed\s*college\w*|m\.?ed\s*college\w*|d\.?el\.?ed\s*college\w*|teacher\s*training\s*(?:college|institute)\w*|\bdiet\b\s*college\w*|btc\s*college\w*|ntt\s*institute\w*|b\.?p\.?ed\s*college\w*|physical\s*education\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'B.Ed, D.El.Ed, DIET & Teacher Training Colleges',
    strictFilterRe: /(b\.?ed|m\.?ed|d\.?el\.?ed|teacher\s*training|teachers?\s*college|\bdiet\b|\bbtc\b|\bntt\b|b\.?p\.?ed|physical\s*education|pedagogy|ncte|pgce)/i,
    rejectRe: eduSubs.EDU_COMMON_NOISE_RE,
    synonyms: eduSubs.TEACHER_TRAINING_SUBS_BY_COUNTRY
  },
  {
    key: 'agricultural_vet_colleges',
    patterns: [/\b(agricultur(?:al|e)\s*(?:college|university|universities|institute)\w*|veterinary\s*(?:college|university|universities|school)\w*|horticulture\s*college\w*|forestry\s*college\w*|dairy\s*(?:technology\s*)?college\w*|fisheries\s*college\w*|agri\s*college\w*)\b/i],
    categoryFamily: 'education',
    label: 'Agricultural, Veterinary, Dairy & Fisheries Colleges',
    strictFilterRe: /(agricultur\w*\s*(?:college|university|institute)|veterinary\s*(?:college|university|school)|horticulture|forestry|dairy\s*tech|fisheries|\bicar\b|bvsc)/i,
    rejectRe: /(seed\s*store|fertilizer|pesticide|tractor\s*dealer|vet\s*clinic\s*only|pet\s*shop)/i,
    synonyms: eduSubs.AGRI_VET_SUBS_BY_COUNTRY
  },
  {
    key: 'design_media_arts_colleges',
    patterns: [/\b(fashion\s*(?:design\s*)?(?:college|institute)\w*|\bnift\b|\bnid\b|design\s*(?:college|institute|school)\w*|fine\s*arts\s*(?:college|institute)\w*|applied\s*arts\s*college\w*|film\s*(?:institute|school|college)\w*|mass\s*communication\s*(?:college|institute)\w*|journalism\s*college\w*|animation\s*(?:college|institute)\w*|conservatoire\w*)\b/i],
    categoryFamily: 'education',
    label: 'Design, Fashion, Fine Arts & Media Colleges',
    strictFilterRe: /(fashion|nift|nid\b|design\s*(?:college|institute|school)|fine\s*arts|applied\s*arts|film\s*(?:institute|school)|mass\s*comm|journalism|animation|conservatoire|conservatory)/i,
    rejectRe: /(boutique|tailor|clothing\s*store|photo\s*studio\s*only|paint\s*store|hospital|clinic)/i,
    synonyms: eduSubs.DESIGN_MEDIA_ARTS_SUBS_BY_COUNTRY
  },
  {
    key: 'special_education_schools',
    patterns: [/\b(special\s*(?:education\s*)?schools?|inclusive\s*schools?|autism\s*schools?|braille\s*schools?|(?:deaf|blind|hearing|speech)\s*(?:and\s*dumb\s*)?schools?|sen\s*schools?|ssp\s*schools?)\b/i],
    categoryFamily: 'education',
    label: 'Special Education, Autism & Inclusive Schools',
    strictFilterRe: /(special\s*(?:education|school)|inclusive\s*school|autism|braille|deaf|blind|hearing\s*impair|speech\s*therapy|rehabilitation|\bsen\b|\bssp\b|rci\b|neurodevelopmental|school)/i,
    rejectRe: eduSubs.EDU_COMMON_NOISE_RE,
    synonyms: eduSubs.SPECIAL_ED_SUBS_BY_COUNTRY
  },
  {
    key: 'religious_seminaries',
    patterns: [/\b(gurukuls?|vedic\s*pathshalas?|sanskrit\s*(?:pathshalas?|mahavidyalayas?)|madrasas?|madarsas?|darul\s*uloom|theological\s*seminaries|seminaries|bible\s*colleges?|monastic\s*schools?)\b/i],
    categoryFamily: 'education',
    label: 'Gurukuls, Madrasas, Sanskrit Pathshalas & Seminaries',
    strictFilterRe: /(gurukul|pathshala|sanskrit|mahavidyalaya|madrasa|madarsa|darul\s*uloom|jamia|seminary|bible\s*college|theological|monastic|school|college)/i,
    rejectRe: eduSubs.EDU_COMMON_NOISE_RE,
    synonyms: eduSubs.RELIGIOUS_SEMINARIES_SUBS_BY_COUNTRY
  },
  // ── 12b. Granular Real Estate Sub-Niches & Automotive Showrooms ──
  {
    key: 'real_estate_developers',
    patterns: [/\b(real\s*estate\s*(?:developers?|builders?)|property\s*developers?|gated\s*community\s*(?:projects?|builders?)|plot\s*(?:promoters?|developers?)|layout\s*promoters?)\b/i],
    categoryFamily: 'real_estate',
    intentType: 'service',
    label: 'Real Estate Developers, Builders & Plot Promoters',
    strictFilterRe: /\b(developers?|builders?|promoters?|real\s*estate|housing|gated\s*community|villa\s*projects?|townships?|construction|rera)\b/i,
    rejectRe: /\b(cement\s*(?:retail|store|dealer)|paint\s*shop|hardware\s*store|building\s*materials?\s*store|hospital|clinic|pharmacy|restaurant|hotel|pg\b|hostel|bank\s*atm)\b/i,
    synonyms: {
      IN: ['Real Estate Developers & Builders', 'Villa & Gated Community Promoters', 'Open Plot & DTCP/RERA Layout Promoters'],
      default: ['Real Estate Developers & Home Builders', 'Residential & Mixed-Use Developers', 'Land & Subdivision Developers']
    }
  },
  {
    key: 'property_management',
    patterns: [/\b(property\s*(?:management|managers?)|letting\s*agents?|rental\s*agenc(?:y|ies)|strata\s*(?:management|managers?)|hoa\s*management|facility\s*management\s*firms?|holiday\s*homes?\s*management)\b/i],
    categoryFamily: 'real_estate',
    intentType: 'service',
    label: 'Property Management, Lettings & Strata Agencies',
    strictFilterRe: /\b(property\s*management|property\s*managers?|letting\s*agents?|rental\s*agenc\w*|strata\w*|hoa\b|facility\s*management|holiday\s*homes?|real\s*estate|estate\s*agents?)\b/i,
    rejectRe: /\b(cement\s*retail|paint\s*shop|hardware\s*store|hospital|clinic|pharmacy|restaurant|pg\b|hostel|self\s*storage)\b/i,
    synonyms: {
      IN: ['Property Management & Rental Agencies', 'Facility & Apartment Management Firms'],
      US: ['Property Management Companies', 'Multi-Family & HOA Management', 'Residential Leasing Agencies'],
      GB: ['Lettings Agents & Property Management', 'Block & Estate Management Companies'],
      AU: ['Property Management & Rental Agencies', 'Strata & Body Corporate Managers'],
      AE: ['Property Management & Holiday Homes', 'Community & Owners Association Management'],
      default: ['Property Management Companies', 'Rental & Letting Agencies', 'Facility Management Firms']
    }
  },
  {
    key: 'commercial_real_estate',
    patterns: [/\b(commercial\s*(?:real\s*estate|property\s*(?:agents?|brokers?|consultants?))|office\s*space\s*(?:brokers?|consultants?|agents?)|warehouse\s*leasing|industrial\s*real\s*estate)\b/i],
    categoryFamily: 'real_estate',
    intentType: 'service',
    label: 'Commercial Real Estate & Office Space Brokers',
    strictFilterRe: /\b(commercial\s*(?:real\s*estate|property|leasing)|office\s*space|retail\s*leasing|warehouse|industrial\s*property|realtors?|brokers?|real\s*estate)\b/i,
    rejectRe: /\b(hardware\s*store|hospital|clinic|pharmacy|restaurant|pg\b|hostel|hotel)\b/i,
    synonyms: {
      IN: ['Commercial Property & Office Space Consultants', 'Retail, Warehouse & Industrial Leasing Brokers'],
      default: ['Commercial Real Estate Brokers', 'Corporate Office & Retail Leasing Advisors']
    }
  },
  {
    key: 'car_dealerships',
    patterns: [/\b(car\s*(?:dealerships?|dealers?|showrooms?)|auto\s*(?:dealerships?|dealers?|showrooms?)|used\s*car\s*(?:dealers?|lots?|showrooms?)|pre[\s-]*owned\s*car\s*dealers?|vehicle\s*dealerships?|franchised\s*car\s*dealers?)\b/i],
    categoryFamily: 'automotive_store',
    intentType: 'store',
    label: 'New & Used Car Dealerships & Showrooms',
    strictFilterRe: /\b(car\s*(?:dealer|dealership|showroom|sales)|auto\s*(?:dealer|dealership|sales)|used\s*car|pre[\s-]*owned|motors?|automobiles?|vehicle\s*dealer|maruti|hyundai|tata\s*motors|kia|toyota|honda|ford|chevrolet|bmw|mercedes|audi|mg\s*motor)\b/i,
    rejectRe: /\b(car\s*wash|oil\s*change|tyre\s*puncture|hospital|clinic|pharmacy|driving\s*school|furniture|hardware|supermarket)\b/i,
    synonyms: {
      IN: ['Authorized Car Dealerships & Showrooms', 'Pre-Owned & Used Car Dealers', 'EV & SUV Showrooms'],
      US: ['Auto Dealerships & New Car Showrooms', 'Used Car & Pre-Owned Dealers', 'Truck & SUV Dealerships'],
      GB: ['Car Dealerships & Franchised Dealers', 'Approved Used Car Showrooms', 'EV & Fleet Vehicle Dealers'],
      AU: ['New & Used Car Dealerships', '4x4 & Ute Dealerships', 'Certified Pre-Owned Car Yards'],
      AE: ['Luxury & Exotic Car Dealerships', 'Official New Car Showrooms', 'Pre-Owned Vehicle Showrooms'],
      default: ['New Car Dealerships & Showrooms', 'Used & Pre-Owned Car Dealers']
    }
  },
  {
    key: 'coaching_tuition',
    patterns: [/\b(coachings?(?:\s*(?:cent(?:er|re)s?|institutes?|classes?|academ(?:y|ies)))?|tuitions?(?:\s*(?:cent(?:er|re)s?|classes?))?|tutorials?|(?:iit|jee|neet|upsc|appsc|ssc|bank|ielts|gre|gmat)\s*(?:coaching|institute|academy|prep)|test\s*prep(?:aration)?)\b/i],
    categoryFamily: 'education',
    label: 'Coaching, Tuition & Exam Prep Centers',
    strictFilterRe: /\b(coachings?|tuitions?|tutorials?|jee|neet|upsc|appsc|ssc|ielts|gre|gmat|competitive\s*exam|test\s*prep\w*|study\s*cent(?:er|re)s?|career\s*institutes?|allen\b|aakash|fiitjee|byju|vedantu|time\s*institute|kumon|kaplan|princeton\s*review)\b/i,
    rejectRe: /\b(primary\s*school|elementary\s*school|preschool|kindergarten|play\s*school|daycare|nursery|computer\s*(?:store|shop|hardware)|laptop|hospital|clinic|dental|driving\s*school|dance\s*school|pharmacy|restaurant|hotel|shopping\s*mall)\b/i,
    synonyms: {
      IN: ['IIT-JEE & NEET Coaching Centers', 'Civil Services & UPSC Coaching', 'Bank, SSC & Railway Coaching', 'Degree & Junior College Tuitions', 'IELTS, GRE & Spoken English Coaching'],
      US: ['SAT, ACT & Test Prep Centers', 'Academic Tutoring & Learning Centers', 'MCAT, LSAT & GMAT Prep Institutes', 'Coding & Exam Prep Academies'],
      GB: ['11+ & GCSE Tuition Centres', 'A-Level & Oxbridge Prep Tutors', 'GAMSAT, UCAT & IELTS Prep Centres'],
      AU: ['HSC, VCE & NAPLAN Tutoring Centres', 'GAMSAT, UCAT & Selective School Coaching', 'University Academic Tuition Centres'],
      AE: ['IELTS, SAT & EmSAT Coaching Centers', 'British & IB Curriculum Tuition Centers', 'Medical, Engineering & Professional Exam Prep'],
      default: ['Competitive Exam Coaching Centers', 'Academic Tuition & Tutoring Centers', 'Test Prep & Language Coaching']
    }
  },
  // ── 13. Sovereign Market Regional Specialties (AE, AU, SG) ──
  {
    key: 'ae_typing_pro',
    patterns: [/\b(typing\s*cent(?:er|re)s?|amer\s*cent(?:er|re)s?|tasheel(?:\s*cent(?:er|re)s?)?|tadbeer|document\s*clearing|golden\s*visa(?:\s*typing)?)\b/i],
    categoryFamily: 'corporate',
    label: 'Typing Centers, PRO & Document Clearing',
    strictFilterRe: /(typing|amer\b|tasheel|tadbeer|pro\s*service|document\s*clear|business\s*cent|visa\s*service|attestation)/i,
    rejectRe: /(hospital|clinic|restaurant|hotel|supermarket|hypermarket|school|plumber|electrician)/i,
    synonyms: {
      AE: ['Typing Centers & Document Clearing', 'PRO Services & Business Setup', 'Amer, Tasheel & Visa Typing Centers', 'Corporate Attestation & Translation'],
      default: ['Document Clearing & Business Centers', 'PRO & Visa Services']
    }
  },
  {
    key: 'au_panel_beaters',
    patterns: [/\b(panel\s*beaters?|smash\s*repairs?|crash\s*repairs?|auto\s*body\s*repair\w*)\b/i],
    categoryFamily: 'automotive',
    label: 'Panel Beaters, Smash & Collision Repairs',
    strictFilterRe: /(panel\s*beat|smash\s*repair|crash\s*repair|auto\s*body|collision|dent|spray\s*paint|car\s*repair|body\s*shop)/i,
    rejectRe: /(supermarket|department\s*store|hospital|clinic|pharmacy|restaurant|driving\s*school)/i,
    synonyms: {
      AU: ['Panel Beaters & Smash Repairs', 'Insurance Collision & Hail Repairers', 'Auto Body & Spray Painting Workshops'],
      GB: ['Crash Repair & Body Shops', 'Accident & Dent Repair Centres'],
      default: ['Auto Body & Collision Repair Shops', 'Panel Beaters & Dent Painting']
    }
  },
  {
    key: 'sg_hdb_renovation',
    patterns: [/\b(hdb\s*renovation\w*|bto\s*renovation\w*|condo\s*renovation\w*)\b/i],
    categoryFamily: 'renovation',
    label: 'HDB & Condo Renovation Contractors',
    strictFilterRe: /(renovation|interior|hdb|bto|carpentry|contractor|fit[\s-]*out|design)/i,
    rejectRe: /(hospital|clinic|restaurant|hotel|supermarket|school)/i,
    synonyms: {
      SG: ['HDB Registered Renovation Contractors', 'BTO & Condo Interior Renovation', 'Commercial Fit-Out Contractors'],
      default: ['Home Renovation & Interior Contractors', 'Commercial Fit-Out Contractors']
    }
  },
  ...TRENDING_5_COUNTRY_NICHES
];

const ENTITY_TERM_RE = /^(near|with|best|top|service|services|center|centre|company|companies|care|clinic|clinics|hospital|hospitals|store|stores|shop|shops|dealer|dealers|supplier|suppliers|merchant|merchants|distributor|distributors|contractor|contractors|wholesale|wholesaler|wholesalers)$/i;
const CONTAINER_NOUN_TOKENS = new Set([
  'school', 'schools', 'college', 'colleges', 'institute', 'institutes', 'academy', 'academies',
  'hotel', 'hotels', 'lab', 'labs', 'club', 'clubs', 'center', 'centre', 'centers', 'centres',
  'clinic', 'clinics', 'hospital', 'hospitals', 'store', 'stores', 'shop', 'shops',
  'park', 'parks', 'kitchen', 'kitchens', 'agency', 'agencies', 'studio', 'studios',
  'farm', 'farms', 'mill', 'mills', 'class', 'classes', 'firm', 'firms'
]);

function buildCustomDomainFilters(lower = '') {
  const clauses = String(lower || '')
    .split(/\s*(?:&|\/|\band\b|,)\s*/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const domainTokens = [];
  const allTokens = [];
  for (const clause of clauses) {
    const normalizedClause = clause.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const rawWords = normalizedClause.split(/[\s-]+/).map((w) => w.replace(/[^a-z0-9]/g, '')).filter(Boolean);
    for (const w of rawWords) {
      if (w.length < 3 && !/^(?:ca|it|ac|ev|tv|hr|ai|pr|dj)$/i.test(w)) continue;
      allTokens.push(w);
      if (!ENTITY_TERM_RE.test(w)) domainTokens.push(w);
    }
  }
  const effectiveTokens = domainTokens.length > 0 ? domainTokens : allTokens;

  const toStem = (w) => {
    if (w.length === 2) return `\\b${w}\\b`;
    const stripped = w.replace(/(?:ing|ers?|ies|ed|s)$/i, '');
    return (stripped.length >= 3 ? stripped : w).slice(0, 6).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  const uniqueTokens = Array.from(new Set(effectiveTokens));
  const qualifierTokens = uniqueTokens.filter((w) => !CONTAINER_NOUN_TOKENS.has(w));
  const containerTokens = uniqueTokens.filter((w) => CONTAINER_NOUN_TOKENS.has(w));
  const hasModifiedContainer = clauses.length === 1 && qualifierTokens.length >= 1 && containerTokens.length >= 1;

  const uniqueStems = [];
  for (const w of (hasModifiedContainer ? qualifierTokens : uniqueTokens)) {
    uniqueStems.push(toStem(w));
    if (w === 'ca') uniqueStems.push('chartered\\s*account', 'audit', 'tax');
    if (w.startsWith('semiconductor')) uniqueStems.push('semi');
  }
  if (hasModifiedContainer && /\bbusiness\b/i.test(lower) && /\bschools?\b/i.test(lower)) {
    uniqueStems.push('mba', 'pgdm', 'b[\\s-]*school', 'managem', 'commer');
  }
  const stems = uniqueStems.length > 0 ? uniqueStems : ['commercial'];
  const customFilter = new RegExp(stems.map((s) => `(?:${s})`).join('|'), 'i');

  let sectorRejectRe = null;
  const isPaintingServiceOnly = /\b(?:painters?|house\s*painting|painting\s*(?:contractors?|services?)|whitewash)\b/i.test(lower)
    && !/\b(?:stores?|shops?|dealers?|suppliers?|chemicals?|putty|enamel|emulsion|distemper)\b/i.test(lower);
  const isChemicalPaintQuery = !isPaintingServiceOnly && /\b(?:paints?|waterproof\w*|chemic\w*|coatings?\b|hardware\b|tiles?\b|marble\b|granite\b|cement\b|steel\b)/i.test(lower);
  if (isChemicalPaintQuery) {
    sectorRejectRe = /\b(book\s*(?:store|shop)|stationery|computer|laptop|mobile\s*phone|electronics\s*store|saw\s*mill|timber|seed\s*store|fertilizer|pesticide|pharmacy|chemist|dental|hospital|clinic|doctor|jewell?er|clothing|apparel|shoe\s*store|bakery|restaurant|hotel)\b/i;
  } else if (hasModifiedContainer && containerTokens.some((t) => /^schools?$/i.test(t)) && !/\b(high|primary|elementary|pre|play|montessori|cbse|icse|public|international)\b/i.test(lower)) {
    sectorRejectRe = /\b(kindergarten|preschool|pre[\s-]*school|play\s*school|montessori|elementary\s*school|primary\s*school|high\s*school|highschool|junior\s*college|nursery\s*school|cbse|icse)\b/i;
  }

  return { stems, customFilter, sectorRejectRe, isChemicalPaintQuery };
}

function classifyQuery(query, countryCode = 'IN') {
  const code = String(countryCode || 'IN').toUpperCase();
  const clean = String(query || '').trim();
  const lower = clean.toLowerCase();
  const intent = detectIntentAndProduct(clean, code);

  // 1. Check Exhaustive Generic Umbrella Registry FIRST
  const umbrella = resolveUmbrella(clean, code);
  if (umbrella) {
    // When specifically searching auto repair / mechanic / garage (not tire showrooms or car dealers),
    // keep automotive umbrella purity while blocking standalone Tire shop / Car dealer leads.
    const isAutoRepairSpecific = umbrella.key === 'automotive'
      && /\b(auto\s*repairs?|car\s*repairs?|car\s*services?|mechanics?|garages?|mot\s*garages?)\b/i.test(lower)
      && !/\b(tyre|tire|wheel|dealer|showroom|store|shop|spares?|parts?)\b/i.test(lower);
    const out = {
      ...umbrella,
      intentType: resolveIntentForUmbrellaKey(umbrella.key),
      businessModelLabel: intent.businessModelLabel
    };
    if (isAutoRepairSpecific) {
      out.hardRejectRe = /\b(?:(?:tire|tyre)\s*(?:shop|store|showroom|dealer)|car\s*dealer(?:ship)?|auto\s*parts?\s*store)\b(?!.*\b(?:repair|service|mechanic|garage|workshop|body\s*shop|mot)\b)/i;
    }
    return out;
  }

  // 2. Check Product -> Related Stores / Showrooms / Malls BEFORE generic service trades
  if (intent.matchedProduct) {
    const mp = intent.matchedProduct;
    return {
      key: mp.key,
      isGeneric: false,
      isParticular: true,
      isProductQuery: true,
      isLeafQuery: Boolean(mp.isLeafQuery),
      intentType: 'store',
      businessModelLabel: 'Product Store / Showroom',
      mode: mp.isLeafQuery ? 'direct_leaf' : 'product_store_purity',
      expansionMode: mp.isLeafQuery ? 'leaf' : 'expanded',
      label: mp.label,
      categoryFamily: 'retail_store',
      countryCode: code,
      strictFilterRe: mp.strictFilterRe || null,
      compatibleCategoryRe: mp.compatibleCategoryRe || null,
      rejectRe: mp.rejectRe || /(repair\s*only|freelance\s*technician|hospital|clinic|lawyer)/i,
      rejectCategoryRe: mp.rejectCategoryRe || null,
      rejectCategorySoftRe: mp.rejectCategorySoftRe || null,
      subvectors: mp.subvectors
    };
  }

  // 3. Check All 16 Medical Specialist & Trade Service Niches
  for (const niche of [...SPECIALIST_NICHES, ...PARTICULAR_NICHE_REGISTRY]) {
    if (niche.patterns.some((p) => p.test(lower))) {
      const syns = (niche.synonyms[code]) || ((code === 'IE' || code === 'AU' || code === 'NZ') && niche.synonyms.GB) || niche.synonyms.default;
      return {
        key: niche.key,
        isGeneric: false,
        isParticular: true,
        intentType: intent.intentType === 'b2b' ? 'b2b' : (niche.intentType || intent.intentType || 'service'),
        businessModelLabel: intent.businessModelLabel,
        mode: 'laser_domain_purity',
        expansionMode: syns && syns.length > 1 ? 'expanded' : 'direct',
        label: niche.label,
        categoryFamily: niche.categoryFamily,
        countryCode: code,
        strictFilterRe: niche.strictFilterRe || null,
        hardRejectRe: niche.hardRejectRe || null,
        rejectRe: niche.rejectRe || null,
        subvectors: syns
      };
    }
  }

  // 4. Check Pan-India & Global Commodity Trade Entities (Turmeric, Chilli, Cotton, Rice, Steel, etc.)
  const commodity = resolveCommodity(lower);
  if (commodity) {
    return {
      key: `commodity_${commodity.key}`,
      isGeneric: false,
      isParticular: true,
      intentType: 'b2b',
      businessModelLabel: 'Commodity Mandi & Mill Processing Unit',
      isProductQuery: false,
      mode: 'laser_domain_purity',
      label: commodity.label,
      categoryFamily: 'agro_commodity',
      countryCode: code,
      strictFilterRe: commodity.strictFilterRe || new RegExp(`(?:${commodity.key})`, 'i'),
      rejectRe: commodity.rejectRe || /\b(book\s*store|computer|laptop|mobile|shoe|clothing|hospital|clinic|doctor|dentist|salon)\b/i,
      subvectors: commodity.subvectors
    };
  }

  // 5. Check Universal Taxonomy Brain for Colloquials & Synonyms
  // Only expand generic umbrellas when query is purely generic (e.g. 'manufacturers'), NOT specific qualifiers ('corrugated box manufacturers', 'Apollo Pharmacy')
  const brainHit = resolveQuerySync(clean, code);
  if (brainHit && brainHit.subvectors && brainHit.subvectors.length > 0) {
    const canonicalUmbrella = resolveUmbrella(brainHit.key, code);
    const isUmbrella = Boolean(canonicalUmbrella) || UMBRELLA_REGISTRY.some((u) => u.key === brainHit.key);
    const wordCount = lower.split(/\s+/).filter(Boolean).length;
    const isBrandLike = /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*$/.test(clean) && wordCount >= 2;
    const hasSpecificQualifier = wordCount >= 2 && isUmbrella && !/^(?:best|top|all|local|near|nearby)\b/i.test(lower);
    if (!hasSpecificQualifier && (!isBrandLike || !isUmbrella)) {
      const derived = buildCustomDomainFilters(lower);
      return {
        ...brainHit,
        subvectors: canonicalUmbrella?.subvectors?.length ? canonicalUmbrella.subvectors : brainHit.subvectors,
        strictFilterRe: canonicalUmbrella?.strictFilterRe || brainHit.strictFilterRe || derived.customFilter,
        rejectRe: canonicalUmbrella?.rejectRe || brainHit.rejectRe || derived.sectorRejectRe || /\b(shopping\s*mall|general\s*store|kirana)\b/i,
        isGeneric: isUmbrella,
        isParticular: !isUmbrella,
        mode: isUmbrella ? 'umbrella' : 'laser_domain_purity',
        intentType: (brainHit.isLearned && (intent.intentType === 'b2b' || intent.intentType === 'store'))
          ? intent.intentType
          : (brainHit.intentType || resolveIntentForUmbrellaKey(brainHit.key)),
        businessModelLabel: intent.businessModelLabel || (brainHit.intentType === 'store' ? 'Retail Store' : 'Service Provider')
      };
    }
  }

  // Multi-word & compound niche fallback: reuse unified domain-stem & sector-reject builder
  const { stems, customFilter, sectorRejectRe, isChemicalPaintQuery } = buildCustomDomainFilters(lower);

  // 6. Clean Direct Pass-Through for specialized/uncataloged queries (e.g. "business schools", "culinary schools", "driving schools"):
  // Keep exact spell-corrected phrasing untouched without appending "Enterprises" or collapsing into K-12 umbrellas.
  const directSubvectors = isChemicalPaintQuery
    ? [clean, 'Paint Stores & Dealers', 'Waterproofing Chemical Suppliers', 'Construction Chemical Dealers']
    : [clean];
  const cleanSubvectors = Array.from(new Set(directSubvectors.filter(Boolean))).slice(0, 5);

  return {
    key: `custom_${stems.slice(0, 3).join('_')}`,
    isGeneric: false,
    isParticular: true,
    intentType: intent.intentType,
    businessModelLabel: intent.businessModelLabel,
    isProductQuery: intent.isProductQuery,
    mode: isChemicalPaintQuery ? 'direct_niche' : 'direct_passthrough',
    expansionMode: 'direct',
    label: clean,
    categoryFamily: isChemicalPaintQuery ? 'construction_chemicals' : intent.intentType === 'store' ? 'retail_store' : 'custom',
    countryCode: code,
    strictFilterRe: customFilter,
    rejectRe: sectorRejectRe,
    subvectors: cleanSubvectors
  };
}

/**
 * One category label for a lead, from the shared taxonomy.
 * A generic umbrella label hides the exact speciality, so the speciality is
 * kept on the end of it. Every engine uses this one rule.
 */
/** Drop the old hand-built suffixes so the classifier sees a clean phrase. */
function cleanSpec(value) {
  return String(value || '')
    .replace(/\s*·\s*Doctors?\s*&\s*Medical\s*Practitioners.*$/i, '')
    .replace(/\s*·\s*Hospitals?\s*&\s*Clinics.*$/i, '')
    .replace(/^Doctors?\s*&\s*Medical\s*Practitioners$/i, 'Doctors')
    .replace(/^Hospitals?\s*&\s*Clinics$/i, 'Hospitals')
    .trim();
}

function taxonomyCategory(spec, fallback = 'Healthcare') {
  const text = cleanSpec(spec) || String(fallback || '').trim();
  if (!text) return 'Healthcare';
  const tax = classifyQuery(text, 'IN') || {};
  const label = String(tax.label || '').trim();
  if (!label) return text;
  if (tax.isGeneric) {
    const leaf = text.charAt(0).toUpperCase() + text.slice(1);
    return label.includes(leaf) ? label : `${label} · ${leaf}`;
  }
  return label;
}

/** Stable taxonomy key for a lead, used as the subcategory. */
function taxonomyKey(spec, fallback = '') {
  const text = cleanSpec(spec) || String(fallback || '').trim();
  if (!text) return '';
  const tax = classifyQuery(text, 'IN') || {};
  return String(tax.key || text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).trim();
}

module.exports = {
  PARTICULAR_NICHE_REGISTRY,
  classifyQuery,
  passesUniversalPurityGate,
  taxonomyCategory,
  taxonomyKey,
  cleanSpec
};
