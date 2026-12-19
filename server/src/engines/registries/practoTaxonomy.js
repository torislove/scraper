'use strict';

/**
 * server/src/engines/registries/practoTaxonomy.js
 * Complete Practo category, subcategory & specialty slug catalog for India
 * (and Practo markets): Hospitals, Clinics, Diagnostics, and Doctors/Allied.
 *
 * Used strictly on-demand inside the server's active scrape pipeline, scoped
 * to the user's requested city & zones (zero background sweeps, zero leaks).
 */

/** All Practo hospital & inpatient establishment listing slugs. */
const PRACTO_HOSPITAL_SLUGS = [
  'hospitals',
  'multispeciality-hospitals',
  'eye-hospitals',
  'dental-hospitals',
  'orthopedic-hospitals',
  'maternity-hospitals',
  'pediatric-hospitals',
  'cardiology-hospitals',
  'cancer-hospitals',
  'neurology-hospitals',
  'ent-hospitals',
  'gastroenterology-hospitals',
  'urology-hospitals',
  'dermatology-hospitals',
  'psychiatric-hospitals',
  'pulmonology-hospitals',
  'nephrology-hospitals',
  'ayurvedic-hospitals',
  'homeopathy-hospitals',
  'ivf-hospitals',
  'cosmetic-surgery-hospitals',
  'nursing-homes'
];

/** All Practo clinic, polyclinic & diagnostic listing slugs. */
const PRACTO_CLINIC_SLUGS = [
  'clinics',
  'dental-clinics',
  'skin-clinics',
  'eye-clinics',
  'orthopedic-clinics',
  'gynecology-clinics',
  'pediatric-clinics',
  'ent-clinics',
  'cardiology-clinics',
  'neurology-clinics',
  'gastroenterology-clinics',
  'urology-clinics',
  'psychiatry-clinics',
  'physiotherapy-clinics',
  'ayurveda-clinics',
  'homeopathy-clinics',
  'ivf-clinics',
  'diabetes-clinics',
  'polyclinics',
  'diagnostic-centers',
  'hair-transplant-clinics'
];

/** All Practo doctor & allied specialist listing slugs. */
const PRACTO_DOCTOR_SLUGS = [
  'doctors',
  'general-physician',
  'dentist',
  'gynecologist',
  'pediatrician',
  'dermatologist',
  'orthopedist',
  'cardiologist',
  'neurologist',
  'psychiatrist',
  'ophthalmologist',
  'ear-nose-throat-ent-specialist',
  'gastroenterologist',
  'urologist',
  'endocrinologist',
  'diabetologist',
  'oncologist',
  'nephrologist',
  'pulmonologist',
  'rheumatologist',
  'general-surgeon',
  'laparoscopic-surgeon',
  'neurosurgeon',
  'orthopedic-surgeon',
  'urological-surgeon',
  'plastic-surgeon',
  'cosmetic-surgeon',
  'bariatric-surgeon',
  'pediatric-surgeon',
  'vascular-surgeon',
  'spine-surgeon',
  'orthodontist',
  'periodontist',
  'endodontist',
  'prosthodontist',
  'pediatric-dentist',
  'physiotherapist',
  'ayurveda',
  'homeopath',
  'yoga-and-naturopathy',
  'dietitian-nutritionist',
  'psychologist',
  'speech-therapist',
  'sexologist',
  'infertility-specialist',
  'radiologist',
  'pathologist',
  'anesthesiologist'
];

/** Combined exhaustive list for full-city medical taxonomy sweeps. */
const PRACTO_ALL_SLUGS = Array.from(new Set([
  ...PRACTO_HOSPITAL_SLUGS,
  ...PRACTO_CLINIC_SLUGS,
  ...PRACTO_DOCTOR_SLUGS
]));

/** Keyword -> specific Practo slug(s) for targeted subcategory resolution. */
const PRACTO_SUBCATEGORY_RULES = [
  { re: /\b(?:eye|ophthalm|netralaya|lasik|cataract|vision)\b/i, hosp: ['eye-hospitals', 'eye-clinics'], doc: ['ophthalmologist'] },
  { re: /\b(?:dental|dentist|orthodont|endodont|periodont|prosthodont|tooth|teeth|oral)\b/i, hosp: ['dental-hospitals', 'dental-clinics'], doc: ['dentist', 'orthodontist', 'endodontist', 'periodontist', 'prosthodontist', 'pediatric-dentist'] },
  { re: /\b(?:orthop[ae]d|bone|joint|spine|fracture|arthroscop)\b/i, hosp: ['orthopedic-hospitals', 'orthopedic-clinics'], doc: ['orthopedist', 'orthopedic-surgeon', 'spine-surgeon'] },
  { re: /\b(?:maternity|gynecol|obstetric|women|fertility|ivf|infertility)\b/i, hosp: ['maternity-hospitals', 'gynecology-clinics', 'ivf-hospitals', 'ivf-clinics'], doc: ['gynecologist', 'infertility-specialist'] },
  { re: /\b(?:pediatr|paediatr|child|children|neonat)\b/i, hosp: ['pediatric-hospitals', 'pediatric-clinics'], doc: ['pediatrician', 'pediatric-surgeon', 'pediatric-dentist'] },
  { re: /\b(?:cardio|heart|vascular)\b/i, hosp: ['cardiology-hospitals', 'cardiology-clinics'], doc: ['cardiologist', 'vascular-surgeon'] },
  { re: /\b(?:cancer|oncolog|tumor|tumour)\b/i, hosp: ['cancer-hospitals'], doc: ['oncologist'] },
  { re: /\b(?:neuro|brain|stroke|epilepsy)\b/i, hosp: ['neurology-hospitals', 'neurology-clinics'], doc: ['neurologist', 'neurosurgeon'] },
  { re: /\b(?:ent|ear|nose|throat|otolaryng)\b/i, hosp: ['ent-hospitals', 'ent-clinics'], doc: ['ear-nose-throat-ent-specialist'] },
  { re: /\b(?:gastro|liver|hepatolog|digestive|stomach|bariatric)\b/i, hosp: ['gastroenterology-hospitals', 'gastroenterology-clinics'], doc: ['gastroenterologist', 'bariatric-surgeon'] },
  { re: /\b(?:urolog|kidney|renal|nephrol|dialysis)\b/i, hosp: ['urology-hospitals', 'urology-clinics', 'nephrology-hospitals'], doc: ['urologist', 'nephrologist', 'urological-surgeon'] },
  { re: /\b(?:dermatol|skin|hair\s*transplant|tricholog|cosmet)\b/i, hosp: ['dermatology-hospitals', 'skin-clinics', 'hair-transplant-clinics', 'cosmetic-surgery-hospitals'], doc: ['dermatologist', 'cosmetic-surgeon', 'plastic-surgeon'] },
  { re: /\b(?:psychiatr|psycholog|mental\s*health|behavioral)\b/i, hosp: ['psychiatric-hospitals', 'psychiatry-clinics'], doc: ['psychiatrist', 'psychologist'] },
  { re: /\b(?:pulmonol|chest|respiratory|lung|asthma)\b/i, hosp: ['pulmonology-hospitals'], doc: ['pulmonologist'] },
  { re: /\b(?:diabet|endocrin|thyroid)\b/i, hosp: ['diabetes-clinics'], doc: ['diabetologist', 'endocrinologist'] },
  { re: /\b(?:physiotherap|physio|rehab|speech\s*therap)\b/i, hosp: ['physiotherapy-clinics'], doc: ['physiotherapist', 'speech-therapist'] },
  { re: /\b(?:ayurved|panchakarma)\b/i, hosp: ['ayurvedic-hospitals', 'ayurveda-clinics'], doc: ['ayurveda'] },
  { re: /\b(?:homeopath|homoeopath)\b/i, hosp: ['homeopathy-hospitals', 'homeopathy-clinics'], doc: ['homeopath'] },
  { re: /\b(?:diagnostic|patholog|radiolog|scan|imaging|blood\s*bank|lab)\b/i, hosp: ['diagnostic-centers'], doc: ['pathologist', 'radiologist'] },
  { re: /\b(?:rheumatol|arthritis)\b/i, hosp: [], doc: ['rheumatologist'] },
  { re: /\b(?:dietitian|nutrition|naturopath|yoga)\b/i, hosp: [], doc: ['dietitian-nutritionist', 'yoga-and-naturopathy'] },
  { re: /\b(?:sexolog)\b/i, hosp: [], doc: ['sexologist'] },
  { re: /\b(?:surgeon|surgery|laparoscop|plastic)\b/i, hosp: ['cosmetic-surgery-hospitals'], doc: ['general-surgeon', 'laparoscopic-surgeon', 'plastic-surgeon', 'cosmetic-surgeon'] },
  { re: /\b(?:physician|family\s*doctor|general\s*practitioner|gp)\b/i, hosp: ['polyclinics', 'clinics'], doc: ['general-physician', 'doctors'] }
];

const BROAD_HOSPITAL_RE = /^(?:hospitals?(?:\s*(?:&|and|\/)\s*(?:nursing\s*homes?|clinics?))?|general\s*hospitals?|multi[\s-]*speciali?ty\s*hospitals?|super[\s-]*speciali?ty\s*hospitals?|medical\s+cent(?:er|re)s?|healthcare|health\s*care)$/i;
const BROAD_CLINIC_RE = /^(?:clinics?(?:\s*(?:&|and|\/)\s*doctors?)?|medical\s+clinics?|polyclinics?)$/i;
const BROAD_DOCTOR_RE = /^(?:doctors?(?:\s*(?:&|and|\/)\s*clinics?)?|physicians?|specialists?|medical\s*doctors?)$/i;

/**
 * Resolve a user query (+ optional subcategory list) into the exact Practo
 * establishment slugs and doctor specialty slugs to sweep.
 *
 * - Broad "Hospitals": ALL hospital + clinic slugs + core doctor specialties
 * - Broad "Clinics": ALL clinic slugs + hospital fallback + doctor specialties
 * - Broad "Doctors": ALL doctor slugs + clinics
 * - Specific niche (e.g. "Eye Hospitals"): targeted hospital/clinic + doctor slugs
 */
function resolvePractoSlugsForQuery(query = '', subcategories = []) {
  const clean = String(query || '').trim();
  const estSet = new Set();
  const docSet = new Set();

  if (BROAD_HOSPITAL_RE.test(clean)) {
    for (const s of PRACTO_HOSPITAL_SLUGS) estSet.add(s);
    for (const s of PRACTO_CLINIC_SLUGS) estSet.add(s);
    for (const s of PRACTO_DOCTOR_SLUGS) docSet.add(s);
    return {
      establishmentSlugs: [...estSet],
      doctorSlugs: [...docSet],
      isBroad: true
    };
  }

  if (BROAD_CLINIC_RE.test(clean)) {
    for (const s of PRACTO_CLINIC_SLUGS) estSet.add(s);
    estSet.add('hospitals');
    estSet.add('multispeciality-hospitals');
    for (const s of PRACTO_DOCTOR_SLUGS) docSet.add(s);
    return {
      establishmentSlugs: [...estSet],
      doctorSlugs: [...docSet],
      isBroad: true
    };
  }

  if (BROAD_DOCTOR_RE.test(clean)) {
    for (const s of PRACTO_DOCTOR_SLUGS) docSet.add(s);
    for (const s of PRACTO_CLINIC_SLUGS) estSet.add(s);
    return {
      establishmentSlugs: [...estSet],
      doctorSlugs: [...docSet],
      isBroad: true
    };
  }

  const texts = [clean, ...(Array.isArray(subcategories) ? subcategories : [])]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  for (const text of texts) {
    for (const rule of PRACTO_SUBCATEGORY_RULES) {
      if (rule.re.test(text)) {
        for (const h of rule.hosp) estSet.add(h);
        for (const d of rule.doc) docSet.add(d);
      }
    }
  }

  if (estSet.size === 0 && /hospital|nursing\s*home|medical\s*cent/i.test(clean)) {
    estSet.add('hospitals');
    estSet.add('multispeciality-hospitals');
  }
  if (estSet.size === 0 && /clinic|polyclinic/i.test(clean)) {
    estSet.add('clinics');
  }
  if (estSet.size === 0 && docSet.size === 0) {
    docSet.add('doctors');
    estSet.add('hospitals');
    estSet.add('clinics');
  }

  return {
    establishmentSlugs: [...estSet],
    doctorSlugs: [...docSet],
    isBroad: false
  };
}

/** Normalize a zone/locality name into Practo's locality URL slug format. */
function localitySlug(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

module.exports = {
  PRACTO_HOSPITAL_SLUGS,
  PRACTO_CLINIC_SLUGS,
  PRACTO_DOCTOR_SLUGS,
  PRACTO_ALL_SLUGS,
  resolvePractoSlugsForQuery,
  localitySlug
};
