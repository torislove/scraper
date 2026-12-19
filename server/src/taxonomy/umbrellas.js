'use strict';

/**
 * server/src/taxonomy/umbrellas.js
 * Exhaustive Generic Umbrella Sub-Category Matrix across 15 Major Commercial Sectors
 * and 11 Sovereign Nations (IN, US, GB, AU, CA, DE, FR, AE, SG, NZ, IE).
 * Every sub-category in an umbrella is searched in EVERY municipal zone.
 */

const { EXPANDED_UMBRELLAS } = require('./expandedUmbrellas');
const { DOCTOR_16_BY_COUNTRY } = require('./specialists');
const {
  DENTAL_SUBS_BY_COUNTRY,
  HOTEL_SUBS_BY_COUNTRY,
  TRAVEL_TOURISM_SUBS_BY_COUNTRY,
  AUTOMOTIVE_SUBS_BY_COUNTRY,
  SALON_SUBS_BY_COUNTRY,
  REAL_ESTATE_SUBS_BY_COUNTRY,
  MANUFACTURING_SUBS_BY_COUNTRY,
  WHOLESALE_SUBS_BY_COUNTRY,
  DIAGNOSTICS_SUBS_BY_COUNTRY,
  RETAIL_SUBS_BY_COUNTRY,
  IT_SOFTWARE_SUBS_BY_COUNTRY,
  LOGISTICS_SUBS_BY_COUNTRY,
  FITNESS_SUBS_BY_COUNTRY,
  EVENTS_SUBS_BY_COUNTRY,
  PHOTOGRAPHY_SUBS_BY_COUNTRY,
  CATERING_SUBS_BY_COUNTRY,
  BANQUET_SUBS_BY_COUNTRY,
  VETERINARY_SUBS_BY_COUNTRY,
  EDU_COMMON_NOISE_RE,
  EDU_STRICT_ALL_RE,
  EDU_INSTITUTIONS_SUBS_BY_COUNTRY,
  SCHOOLS_SUBS_BY_COUNTRY,
  PRESCHOOLS_SUBS_BY_COUNTRY,
  COLLEGES_SUBS_BY_COUNTRY,
  ITI_VOCATIONAL_SUBS_BY_COUNTRY,
  RESTAURANTS_SUBS_BY_COUNTRY,
  BARS_PUBS_SUBS_BY_COUNTRY,
  CONTRACTORS_SUBS_BY_COUNTRY,
  LAWYERS_SUBS_BY_COUNTRY,
  FINANCIAL_SUBS_BY_COUNTRY,
  AGRICULTURE_AGRO_SUBS_BY_COUNTRY
} = require('./umbrellaSubs');

const INTERNATIONAL_LOCALE_TAX = {
  CA: require('./international/ca'),
  DE: require('./international/de'),
  FR: require('./international/fr'),
  IE: require('./international/ie'),
  NZ: require('./international/nz'),
  SG: require('./international/sg')
};

const UMBRELLA_TO_INTL_KEY = {
  educational_institutions: ['educational_institutions'],
  schools: ['schools'],
  preschools: ['preschools'],
  colleges: ['colleges'],
  iti_vocational: ['iti_vocational'],
  clinics: ['doctors'],
  doctors: ['doctors'],
  dental: ['dental'],
  contractors: ['contractors', 'builders', 'renovation'],
  lawyers: ['lawyers'],
  financial: ['accountants', 'corporate'],
  real_estate: ['realtor'],
  pharmacies: ['pharmacies'],
  hospitals: ['hospitals']
};

function resolveIntlUmbrellaSubs(key, code) {
  const tax = INTERNATIONAL_LOCALE_TAX[code];
  if (!tax?.sectors) return null;
  const candidateKeys = UMBRELLA_TO_INTL_KEY[key] || [key];
  for (const cats of Object.values(tax.sectors)) {
    if (!cats || typeof cats !== 'object' || Array.isArray(cats)) continue;
    for (const ck of candidateKeys) {
      if (Array.isArray(cats[ck]) && cats[ck].length > 0) return cats[ck];
    }
  }
  return null;
}

const HOSPITAL_SUBS_BY_COUNTRY = {
  IN: [
    'Multi-Speciality Hospitals', 'Super Speciality Hospitals', 'General Hospitals & Nursing Homes',
    'Government, District & Civil Hospitals', 'Medical College & Teaching Hospitals', 'Charitable, Trust & Mission Hospitals',
    'Trauma, Critical Care, ICU & 24/7 Emergency Hospitals', 'Cardiac, Heart Care & Cardiothoracic Hospitals',
    'Cancer, Oncology & Radiotherapy Hospitals', 'Neurology, Brain, Stroke & Neurosurgery Hospitals',
    'Orthopedic, Joint Replacement & Spine Hospitals', 'Maternity, Obstetrics, Gynecology & Women Hospitals',
    'Fertility, IVF & Reproductive Medicine Hospitals', 'Children & Pediatric / NICU Hospitals',
    'Eye Hospitals, Ophthalmology & Netralayam', 'Dental, Maxillofacial & Craniofacial Hospitals',
    'ENT, Head, Neck & Cochlear Hospitals', 'Gastroenterology, Hepatology & Liver Hospitals',
    'Urology, Nephrology, Kidney & Dialysis Hospitals', 'Pulmonology, Chest, Respiratory & TB Hospitals',
    'Dermatology Surgery, Vitiligo & Laser Hospitals', 'Plastic, Burn, Reconstructive & Cosmetic Surgery Hospitals',
    'Psychiatry, Mental Health & De-Addiction Hospitals', 'Bariatric, Laparoscopic & Metabolic Surgery Hospitals',
    'Vascular, Varicose & Diabetic Foot Hospitals', 'Endocrinology, Thyroid & Diabetes Hospitals',
    'Hematology, Rheumatology & Transplant Hospitals', 'Sports Injury, Pain Management & Rehab Hospitals',
    'Geriatric, Palliative & Hospice Hospitals', 'Infectious Disease & Fever Hospitals',
    'Ayurveda, Homeopathy, Siddha, Unani & Naturopathy Hospitals', 'ESI, CGHS, Railway & Defence Hospitals'
  ],
  US: [
    'Regional Medical Centers', 'Acute Care & General Hospitals', 'Multi-Specialty Health Systems',
    'Academic & Teaching Medical Centers', 'Level I Trauma, Critical Care & Emergency Hospitals',
    'VA, Military & County Public Hospitals', 'Heart, Cardiac & Vascular Hospitals',
    'Cancer & Oncology Treatment Hospitals', 'Neurology, Stroke & Spine Hospitals',
    'Orthopedic, Joint & Sports Medicine Hospitals', 'Women, Maternity & OB/GYN Hospitals',
    'Fertility, IVF & Reproductive Medical Centers', 'Children\'s, Pediatric & NICU Hospitals',
    'Ophthalmic & Eye Surgery Hospitals', 'Dental, Oral & Maxillofacial Surgery Hospitals',
    'ENT & Head-Neck Surgical Hospitals', 'Digestive, GI & Liver Transplant Hospitals',
    'Urology, Renal & Kidney Dialysis Hospitals', 'Pulmonary & Respiratory Care Hospitals',
    'Dermatology & Mohs Reconstructive Hospitals', 'Plastic, Burn & Reconstructive Hospitals',
    'Psychiatric, Behavioral Health & Rehab Hospitals', 'Bariatric & Metabolic Surgery Centers',
    'Long-Term Acute Care, Geriatric & Hospice Hospitals', 'Physical Rehabilitation & Transplant Hospitals'
  ],
  GB: [
    'Multi-Speciality Private Hospital', 'NHS Trust & Acute Hospital', 'General Hospital & Infirmary',
    'University & Teaching Hospital', 'Trauma, Urgent Care & Critical Care Hospital',
    'Cardiac, Heart & Cardiothoracic Hospital', 'Oncology, Cancer & Radiotherapy Hospital',
    'Neurology, Stroke & Neurosurgery Hospital', 'Orthopaedic, Joint & Spine Surgery Hospital',
    'Maternity, Women & Gynaecology Hospital', 'Fertility & IVF Specialist Hospitals',
    'Children\'s, Paediatric & NICU Hospital', 'Ophthalmic & Eye Surgery Hospitals',
    'Dental & Oral / Maxillofacial Hospitals', 'ENT, Head-Neck & Cochlear Hospital',
    'Gastroenterology & Liver Hospital', 'Urology, Renal & Kidney Hospital',
    'Respiratory & Thoracic Surgery Hospital', 'Dermatology, Burns & Plastic Surgery Hospital',
    'Psychiatric, Mental Health & Addiction Hospital', 'Bariatric & Laparoscopic Surgery Hospital',
    'Private Day Surgery & Rehab Hospital', 'Geriatric, Palliative & Hospice Care Hospitals'
  ],
  AU: [
    'Public & Private Acute Hospitals', 'Regional & Base Hospitals', 'University Teaching Hospitals',
    'Day Surgery & Specialist Hospitals', 'Emergency, Trauma & Critical Care Hospitals',
    'Cardiac & Cardiothoracic Hospitals', 'Oncology & Cancer Care Hospitals',
    'Neurology, Brain & Spine Hospitals', 'Orthopaedic & Joint Replacement Hospitals',
    'Maternity, Women\'s & IVF Hospitals', 'Children\'s, Paediatric & NICU Hospitals',
    'Eye, Retina & Ophthalmic Hospitals', 'Dental & Oral Surgery Hospitals',
    'ENT & Head-Neck Hospitals', 'Gastroenterology & Hepatology Hospitals',
    'Urology, Renal & Dialysis Hospitals', 'Thoracic, Chest & Respiratory Hospitals',
    'Dermatology, Skin Cancer & Plastic Surgery Hospitals', 'Psychiatric & Mental Health Hospitals',
    'Rehabilitation, Sports Medicine & Palliative Hospitals'
  ],
  AE: [
    'Multi-Specialty Hospitals', 'JCI Accredited Medical Centers', 'Private & Government (DHA / SEHA / EHS) Hospitals',
    '24/7 Emergency, Trauma & ICU Hospitals', 'Cardiac, Heart & Vascular Hospitals',
    'Oncology & Cancer Treatment Hospitals', 'Neurology, Brain & Neurosurgery Hospitals',
    'Orthopedic, Spine & Trauma Hospitals', 'Maternity, Gynecology & Women Hospitals',
    'Fertility, IVF & Genetics Hospitals', 'Children & Pediatric / NICU Hospitals',
    'Eye & Ophthalmology Hospitals', 'Dental & Maxillofacial Surgery Hospitals',
    'ENT & Head-Neck Surgery Hospitals', 'Gastroenterology & Liver Hospitals',
    'Urology, Kidney & Dialysis Hospitals', 'Pulmonology & Chest Hospitals',
    'Dermatology & Aesthetic Surgery Hospitals', 'Plastic, Burn & Reconstructive Hospitals',
    'Psychiatry, Behavioral Health & Rehab Hospitals', 'Bariatric, Endocrinology & Long-Term Care Hospitals'
  ],
  default: [
    'Multi-Speciality Hospitals', 'Super Speciality Medical Centers', 'General Hospitals & Nursing Homes',
    'Government, District & Teaching Hospitals', 'Charitable & Mission Hospitals',
    'Trauma, ICU & Emergency Hospitals', 'Cardiac & Cardiothoracic Hospitals',
    'Cancer & Oncology Hospitals', 'Neurology & Spine Hospitals',
    'Orthopedic & Joint Replacement Hospitals', 'Maternity, Women & IVF Hospitals',
    'Children & Pediatric Hospitals', 'Eye & Ophthalmic Surgery Hospitals',
    'Dental & Maxillofacial Hospitals', 'ENT, Head & Neck Hospitals',
    'Gastroenterology & Liver Hospitals', 'Urology, Kidney & Dialysis Hospitals',
    'Pulmonology & Chest Hospitals', 'Dermatology Surgery & Plastic/Burn Hospitals',
    'Psychiatry & Mental Health Hospitals', 'Bariatric, Diabetes & Vascular Hospitals',
    'Rehabilitation, Geriatric & Hospice Hospitals', 'Ayurveda & Holistic Medicine Hospitals'
  ]
};

const UMBRELLA_REGISTRY = [
  {
    key: 'hospitals',
    label: 'Hospitals (All Specialties)',
    matchRe: /^(?:hospitals?(?:\s*(?:&|and|\/)\s*nursing\s*homes?)?|general\s*hospitals?|multi[\s-]*speciali?ty\s*hospitals?|super[\s-]*speciali?ty\s*hospitals?|krankenh(?:aus|äuser)|kliniken|h[oô]pitaux|h[oô]pital|medical\s+cent(?:er|re)s?)$/i,
    strictFilterRe: /(hospitals?|nursing\s*homes?|super\s*special\w*|multi[\s-]*special\w*|trauma|emergency\s*care|medical\s*cent(?:er|re)s?|surgery\s*cent(?:er|re)s?|health\s*cent(?:er|re)s?|health\s*systems?|medicit(?:y|ies)|netralayam?s?|(?:heart|cardiac|cancer|oncology|eye|ophthalmic|orthop[ae]dic|neuro\w*|maternity|ivf|fertility|pediatric|children'?s?|ent|gastro\w*|urology|kidney|dialysis|pulmonology|dermatology|psychiatr\w*|bariatric|vascular|endocrine|rheumatology|geriatric|hospice|rehab\w*|ayurveda|homeopathy)\s*(?:hospitals?|institutes?|cent(?:er|re)s?|care)|infirmar(?:y|ies)|sanatoriums?|medical\s*colleges?|day\s*surger(?:y|ies)|tertiary|transplant\s*institutes?|krankenh(?:aus|äuser)|klinik(?:en|um)?|h[oô]pit(?:al|aux)|cliniques?)/i,
    rejectRe: /(optician|lenskart|spectacle|eyewear|sunglass|eye\s*care\s*opticals|\bopticals\b|apollo\s*pharmacy|medplus|medical\s*store|ayurved\w*\s*store|herbal\s*store|medicine\s*(?:shop|store)|\bchemist\b|\bpharmacy\b|\bpharmacies\b|\bdrugstore\b|pet\s*hospital|animal\s*hospital|veterinary|\bvet\s*clinic\b|dog\s*clinic|medical\s*equipment\s*supplier|blood\s*test\s*lab|pathology\s*lab(?!.*hospital)|diagnostic\s*(?:center|centre|lab)(?!.*hospital)|dental\s*clinic(?!.*hospital)|physiotherapy\s*clinic(?!.*hospital)|polyclinic(?!.*hospital)|eye\s*care\s*center(?!.*hospital))/i,
    subcategoriesByCountry: HOSPITAL_SUBS_BY_COUNTRY
  },
  {
    key: 'clinics',
    label: 'Medical Clinics & Doctors (All Specialties)',
    matchRe: /^(?:clinics?(?:\s*(?:&|and|\/)\s*doctors?)?|medical\s+(?:clinics?|doctors?|specialists?)|(?:all|specialist|medical)\s+doctors?|doctors?(?:\s*(?:&|and|\/)\s*clinics?)?|physicians?|polyclinics?|(?:private|bulk[\s-]*billing)\s*(?:gp|general\s*practitioners?|doctors?|clinics?)|arztprax(?:is|en)|[aä]rzte|cabinets?\s+m[eé]dicaux|m[eé]decins?)$/i,
    strictFilterRe: /(clinic|doctor|physician|surgeon|polyclinic|specialist|consultant|dent|odont|ortho|eye|ophthalm|ophtalmol|dermat|skin|pediatr|paediatr|ent\b|gynec|gynaec|ob[\s-]*gyn|obstetric|cardio|kardiolog|herz|neuro|gastro|urolog|androlog|oncolog|onkolog|krebs|hematol|haematol|diabet|endocrin|pulmon|pneumolog|respirat|nephrol|rheumatol|rhumatolog|psychiatr|psycholog|physio|chiropract|osteo|podiatr|ayurved|homeopath|homoopath|panchakarma|naturopath|dietitian|nutrition|ernahrung|sexolog|infertility|fertility|ivf|general\s*practitioner|\bgp\b|family\s*medicine|primary\s*care|internal\s*medicine|bariatric|plastic|cosmetic|vascular|gefasschirurg|allgemeinchirurg|geriatr|anesthes|anaesthes|speech|audiol|rehab|pain|sports\s*medicine|allerg|immunol|mohs|hypertension|behavioral|praxis|arzt|cabinet|medecin|tcm\b)/i,
    rejectRe: /(pet\s*clinic|animal\s*clinic|veterinary|\bvet\s*clinic\b|lenskart|\bopticals\b|optician|eyewear|sunglass|medical\s*store|\bchemist\b|\bpharmacy\b|\bpharmacies\b|\bdrugstore\b|beauty\s*salon|hair\s*salon|(?:diagnostic\s*(?:cent(?:er|re)s?|labs?)|pathology\s*(?:labs?|cent(?:er|re)s?)|imaging\s*cent(?:er|re)s?|scan\s*cent(?:er|re)s?|blood\s*banks?)(?!.*\b(?:clinic|doctor|physician|hospital)\b))/i,
    subcategoriesByCountry: DOCTOR_16_BY_COUNTRY
  },
  {
    key: 'dental',
    label: 'Dental & Oral Care (All Sub-Categories)',
    matchRe: /^(?:dental|dentists?(?:\s*(?:&|and|\/)\s*(?:dental\s*(?:hospitals?|clinics?|care)|orthodont\w*))?|dental\s*(?:hospitals?|clinics?|practices?|surger(?:y|ies)|care|(?:clinics?\s*&\s*)?orthodont\w*)|dental\s*clinics?\s*&\s*\w+|orthodont\w*|dentistry|zahn(?:arzt|ärzte|medizin|klinik)|dentistes?)$/i,
    strictFilterRe: /(dental|dentist|orthodont|endodont|teeth|tooth|dental\s*implant|aligners?|braces|implantolog\w*|oralchirurg\w*|kieferorthop\w*|periodont|parodont\w*|prosthodont|prothetik|prothes\w*|oral\s*care|oral\s*(?:&\s*maxillofacial\s*)?(?:surgery|surgeon)|chirurgie\s*orale|smile\s*(?:makeover|design|studio|clinic)|veneers?|whitening|crowns?|dentures?|esthetique\s*dentaire|urgences?\s*dent\w*|pedodont\w*|dento|zahn\w*|chirurgien\s*dentiste|cabinet\s*dentaire|cliniques?\s*dent\w*)/i,
    rejectRe: /(eye\s*clinic|eye\s*hospital|optician|lenskart|optical|netralaya|ophthalmolog|maternity|fertility|gynec|orthopedic|ortho\s*care|general\s*hospital|hair\s*implant|breast\s*implant|cochlear|veterinary)/i,
    subcategoriesByCountry: DENTAL_SUBS_BY_COUNTRY
  },
  {
    key: 'educational_institutions',
    label: 'Educational Institutions (All Schools, +2/PU, Colleges & Institutes)',
    matchRe: /^(?:educational?\s*(?:institutions?|institutes?|establishments?|cent(?:er|re)s?|campuses?)|all\s*(?:schools?\s*(?:and|&)\s*colleges?|educational\s*institutions?)|schools?\s*(?:and|&)\s*colleges?|education|bildungswesen|enseignement)$/i,
    strictFilterRe: EDU_STRICT_ALL_RE,
    rejectRe: EDU_COMMON_NOISE_RE,
    subcategoriesByCountry: EDU_INSTITUTIONS_SUBS_BY_COUNTRY
  },
  {
    key: 'preschools',
    label: 'Preschools, Play Schools, Montessori & Nurseries',
    matchRe: /^(?:preschools?|pre[\s-]*schools?|playschools?|play\s*schools?|kindergartens?|montessoris?|daycare(?:\s*cent(?:er|re)s?)?|creches?|anganwadis?|balvatikas?|early\s*(?:learning|childhood)(?:\s*cent(?:er|re)s?)?|eyfs\s*nurser(?:y|ies)|kind(?:y|ies)|kitas?|maternelles?)$/i,
    strictFilterRe: /(preschool|pre[\s-]*school|playschool|play\s*school|kindergarten|montessori|daycare|day\s*care|creche|crèche|nursery|lkg|ukg|pre[\s-]*k|anganwadi|balvatika|early\s*(?:learning|childhood)|early\s*years|reception\s*cent|eyfs|kindy|kitas?|kindertagesst\w*|maternelle)/i,
    rejectRe: /(plant\s*nursery|garden\s*cent|senior\s*living|nursing\s*home|nursing\s*college|pet\s*daycare|doggy\s*daycare|high\s*school|engineering\s*college|university|hospital)/i,
    subcategoriesByCountry: PRESCHOOLS_SUBS_BY_COUNTRY
  },
  {
    key: 'schools',
    label: 'Schools (All Boards, State Systems & Sub-Categories)',
    matchRe: /^(?:schools?|k[\s-]*12\s*schools?|high\s*schools?|primary\s*schools?|secondary\s*schools?|senior\s*secondary\s*schools?|higher\s*secondary\s*schools?|public\s*schools?|private\s*schools?|international\s*schools?|schulen|[eé]coles?)$/i,
    strictFilterRe: /(schools?|academ(?:y|ies)|vidyalaya|vidyalay|vidyapeeth|pathshala|prashala|shala|gurukul|madrasa|high\s*school|primary\s*(?:school|college|&)|higher\s*secondary|senior\s*secondary|public\s*school|convent|grammar\s*school|charter|magnet|preparatory|sarvodaya|navodaya|kendriya|sainik|eklavya|zphs|mpps|apreis|tsreis|gurukulam|murarji|balika\s*vidyalaya|cm\s*rise|adarsha|schule|[eé]cole|lyc[eé]e|gymnasium|grundschule|realschule|gaelscoil)/i,
    rejectRe: /(driving\s*school|motor\s*training|dog\s*training|pet\s*school|bookstore|uniform\s*shop|plant\s*nursery|garden\s*cent(?:er|re)|hairdresser|beauty\s*(?:parlou?r|salon|spa|studio|school|therapy|academy)|makeup\s*studio|scuba|diving\s*instructor|martial\s*arts|karate|taekwondo|kickboxing|kung\s*fu|samba\s*school|flamenco\s*school|salsa\s*school|dance\s*(?:school|studio|academy|class)|ballet\s*school|music\s*school|chess\s*academy|computer\s*(?:training|institute|school|center|centre)|software\s*training|coaching\s*cent(?:er|re)|tuition\s*cent(?:er|re)|training\s*cent(?:er|re)|playground|sports\s*ground|stadium|cricket\s*ground|religious\s*organi[sz]ation|church|mosque|temple|synagogue|swim\s*school|languages\s*school|wholesal|rice\s*wholesaler|business\s*school|law\s*school|medical\s*school|engineering\s*college|degree\s*college|(?:^|\b)(?:preschools?|pre[\s-]*schools?|playschools?|play\s*schools?|kindergartens?|daycares?|creches?|anganwadis?|balvatikas?|eyfs\s*nurser\w*)(?!.*\b(?:high|primary|elementary|secondary|public|senior|k[\s-]*12)\b))/i,
    subcategoriesByCountry: SCHOOLS_SUBS_BY_COUNTRY
  },
  {
    key: 'colleges',
    label: 'Colleges & Universities (All Disciplines & Councils)',
    matchRe: /^(?:colleges?|universit(?:y|ies)|higher\s+education|all\s*colleges?|colleges?\s*(?:and|&)\s*universit(?:y|ies)|hochschulen|universit[eé]s?)$/i,
    strictFilterRe: /(colleges?|universit\w*|facult(?:y|ies)|polytechnic|\biti\b|itc\b|institute\s+of\s+technology|tech(?:nical)?\s+institute|engineering\s*(?:college|institute|university)|medical\s*(?:college|school|university|facult)|business\s*(?:&|and)?\s*(?:mba\s*)?school|management\s*(?:&|and|mba|institute|college)|law\s*(?:college|school)|nursing\s*(?:college|school)|pharmacy\s*(?:college|institute)|paramedical|physiotherapy\s*college|ayush|bams|bhms|bums|b\.?ed\b|d\.?el\.?ed|diet\b|pu\s*college|pre[\s-]*university|junior\s*college|inter\s*college|intermediate\s*college|community\s*college|liberal\s*arts|hbcu|campus|sixth\s*form|tafe|rto\b|cegep|grandes?\s*ecoles?|iut\b|bts\b|cpge\b|ecoles?\s*d'ingenieurs?|fachhochschule|education\s*institutes?|hct\b|vidyapeeth|mahavidyalaya|hotel\s*management|ihm\b|culinary|aviation|maritime|conservatoire|conservatory|agricult\w*\s*(?:college|university)|veterinary\s*(?:college|university)|architecture|nift\b|nid\b|design\s*(?:college|institute)|fine\s*arts|mass\s*comm|journalism|open\s*university)/i,
    rejectRe: /(\belementary\b|\bprimary\s*school|\bmiddle\s*school|\bkindergarten|\bpreschool|\bplay\s*school|\bdaycare|\bnursery\b|\bchild\s*care|\binfant\b|\bbabies\b|\bmartial\s*arts|jiu-jitsu|karate|kung\s*fu|taekwondo|kickboxing|driving\s*school|motor\s*training|dog\s*training|dance\s*(?:school|studio|academy)|ballet\s*school|music\s*school|swim\s*school|gymnastics|sports\s*academy|^(?!.*\b(?:colleges?|schools?|facult(?:y|ies)|institutes?|universit(?:y|ies)|academ(?:y|ies))\b).*\b(?:hospitals?|medical\s*cent(?:er|re)s?|clinics?|dental|dentists?|pharmac(?:y|ies)|chemists?|diagnostics?)\b|women'?s\s*institute|non-profit\s*organi[sz]ation|wikipedia|britannica|libretexts|explained)/i,
    subcategoriesByCountry: COLLEGES_SUBS_BY_COUNTRY
  },
  {
    key: 'iti_vocational',
    label: 'ITI, Polytechnic & Vocational Training Colleges',
    matchRe: /^(?:\biti\b(?:\s*colleges?|\s*institutes?)?|industrial\s*training\s*institutes?|vocational\s*(?:colleges?|institutes?|schools?|training)|tafe(?:\s*colleges?|\s*institutes?)?|fe\s*colleges?|further\s*education\s*colleges?|skill\s*development\s*(?:cent(?:er|re)s?|institutes?))$/i,
    strictFilterRe: /(\biti\b|itc\b|industrial\s*training|vocational|polytechnic|skill\s*development|nsdc|pmkvy|kaushal|tafe|rto\b|registered\s*training|\bvet\b|\bactvet\b|further\s*education|\bfe\s*college|higher\s*colleges?\s*of\s*technology|technical\s*(?:training\s*institute|(?:&|and)?\s*(?:career|college|school))|trade.*career\s*school|hotel\s*management|\bihm\b|culinary|hospitality\s*(?:college|vocational|&)|aviation|pilot\s*academ|cabin\s*crew|maritime|apprentice|trade\s*(?:school|college)|career\s*college|berufsschule)/i,
    rejectRe: /(\bprimary\s*school|\belementary\b|\bpreschool|\bplay\s*school|\bkindergarten|\bdaycare|\bhospitals?\b|\bclinics?\b|driving\s*school|computer\s*(?:store|shop))/i,
    subcategoriesByCountry: ITI_VOCATIONAL_SUBS_BY_COUNTRY
  },
  {
    key: 'contractors',
    label: 'Contractors & Home Trades (All Trades)',
    matchRe: /^(?:contractors?|trades|tradies|home\s+services?|builders?|mep\s*contractors?|fit[\s-]*out\s*(?:compan(?:y|ies)|contractors?))$/i,
    strictFilterRe: /(contractors?|builders?|bauunternehmen|batiment|entreprises?\s*generales?|constructions?|plumb\w*|electr\w*|hvac|heating|air\s*conditioning|roof\w*|paint\w*|maler|innenausbau|interior\s*design\w*|carpent\w*|joiners?|masons?|floor\w*|til(?:ing|er)s?|solar|waterproof\w*|borewell|false\s*ceiling|gypsum|pop\b|welding|fabricat\w*|cctv|mep\b|glaz\w*|window\w*|upvc|fitter|fit[\s-]*out|renovat\w*)/i,
    rejectRe: /(real\s*estate\s*agent|property\s*broker|interior\s*gift\s*shop|paint\s*store\s*only|hardware\s*store\s*only|sanitary\s*store|tile\s*store|furniture\s*(?:store|showroom)|shopping\s*mall)/i,
    subcategoriesByCountry: CONTRACTORS_SUBS_BY_COUNTRY
  },
  {
    key: 'lawyers',
    label: 'Lawyers & Law Firms (All Practice Areas)',
    matchRe: /^(?:lawyers?|attorneys?|solicitors?|advocates?|law\s+firms?)$/i,
    strictFilterRe: /(lawyers?|attorneys?|solicitors?|barristers?|advocates?|law\s*firms?|legal|chambers?|conveyanc\w*|criminal\s*defense|personal\s*injury|migration\s*(?:agents?|lawyers?)|avocats?|notaires?|notare?|kanzlei\w*|arbeitsrecht|verkehrsrecht|wirtschaftskanzlei\w*|conseils?\s*juridiques?|rechtsanw[ae]lte?)/i,
    rejectRe: /(stamp\s*vendor|photocopy|xerox\s*shop|legal\s*stationery|printing\s*press|copy\s*shop|sub\s*registrar)/i,
    subcategoriesByCountry: LAWYERS_SUBS_BY_COUNTRY
  },
  {
    key: 'restaurants',
    label: 'Restaurants & Dining (All Cuisines)',
    matchRe: /^(?:restaurants?|dining|food\s+and\s+dining|eateries|bar\s*(?:and|&)\s*restaurants?|resto[\s-]*bars?)$/i,
    strictFilterRe: /(restaurant|dining|bistro|brasserie|cafe|coffee|biryani|grill|barbecue|bbq|steakhouse|pizzeria|thali|tiffin|darshini|dhaba|kitchen|eatery|gastropub|resto[\s-]*bar|wine\s*bar|cocktail\s*bar|sports\s*bar|bars?\b|lounge|brewer(?:y|ies)|beer\s*gardens?|taproom|pubs?\b|tavern|shawarma|mandi|chai|meals|diners?|brunch|breakfast|fish\s*(?:&|and)\s*chip|chippies|pie\s*house|asian\s*fusion|ramen|sweet\s*(?:house|shop)|mithai|sweets)/i,
    rejectRe: /(kitchen\s*equipment|utensil\s*wholesaler|grocery\s*supermarket|fertilizer|commercial\s*catering\s*equipment|restaurant\s*supply\s*store)/i,
    subcategoriesByCountry: RESTAURANTS_SUBS_BY_COUNTRY
  },
  {
    key: 'bars_pubs_nightlife',
    label: 'Bars, Pubs, Resto-Bars & Nightlife',
    matchRe: /^(?:bars?|pubs?|resto[\s-]*bars?|gastropubs?|lounges?|lounge\s*bars?|cocktail\s*bars?|wine\s*bars?|sports\s*bars?|nightclubs?|microbrewer(?:y|ies)|brewer(?:y|ies)|taprooms?|taverns?|izakayas?)$/i,
    strictFilterRe: /(bar\b|bars\b|pub\b|pubs\b|gastropub|resto[\s-]*bar|lounge|cocktail|wine\s*bar|sports\s*bar|brewery|brewpub|taproom|microbrewery|tavern|night\s*club|club\b|izakaya|speakeasy|permit\s*room|wine\s*(?:and|&)\s*dine|bistro|grill)/i,
    rejectRe: /(nail\s*bar|nail\s*salon|steel\s*bar|tmt\s*bar|chocolate\s*bar|soap\s*bar|hardware\s*store|hospital|clinic|dental)/i,
    subcategoriesByCountry: BARS_PUBS_SUBS_BY_COUNTRY
  },
  {
    key: 'hotels',
    label: 'Hotels & Hospitality (All Tiers)',
    matchRe: /^(?:hotels?|hospitality|accommodations?|lodging|homestays?|resorts?)$/i,
    strictFilterRe: /(hotel|resort|inn|suites|lodge|serviced\s*apartment|boutique\s*stay|motel|residency|homestay|guest\s*house|aparthotel|bed\s*(?:and|&)\s*breakfast|\bb&b\b|vacation\s*rental|holiday\s*(?:home|villa))/i,
    rejectRe: /(student\s*hostel\s*mess|(?:boys|girls|mens|womens|student)\s*hostel|\bpg\b|railway\s*ticket\s*agent|hostel\s*mess|pg\s*mess|bus\s*stand|real\s*estate\s*agent)/i,
    subcategoriesByCountry: HOTEL_SUBS_BY_COUNTRY
  },
  {
    key: 'travel_tourism',
    label: 'Travel Agencies, Tour Operators & Tourist Transport',
    matchRe: /^(?:travel(?:ling|ing)?|travels?|travel\s*agenc(?:y|ies)|travel\s*agents?|tour\s*operators?|tours?\s*(?:and|&)\s*travels?|holiday\s*planners?|tourism)$/i,
    strictFilterRe: /(travel|tour|tours|tourism|holiday|vacation|safari|excursion|ticketing|visa|passport|forex|cab|taxi|coach|charter|shuttle|transfer|dmc|honeymoon|pilgrimage|itinerar)/i,
    rejectRe: /(courier|parcel|cargo|packers?\s*(?:and|&)?\s*movers|freight|hospital|clinic|pharmacy|hardware|supermarket|driving\s*school)/i,
    subcategoriesByCountry: TRAVEL_TOURISM_SUBS_BY_COUNTRY
  },
  {
    key: 'automotive',
    label: 'Automotive Sales & Service (All Sub-Categories)',
    matchRe: /^(?:automotive|auto\s*(?:services?|repairs?|mechanics?)|car\s*(?:services?|repairs?|garages?|mechanics?)|mechanics?|garages?|mot\s*garages?|two[\s-]*wheelers?)$/i,
    strictFilterRe: /(auto|cars?|motors?|vehicles?|mechanics?|garages?|tyres?|tires?|wheel\s*alignment|body\s*(?:shops?|repair)|crash\s*repair|accident.*repair|collision|smash\s*repairs?|oil\s*change|brake|transmission|smog|detailings?|ppf|car\s*showrooms?|auto\s*showrooms?|car\s*dealerships?|two[\s-]*wheeler|motorcycle|bike\s*(?:repair|mechanic|showroom)|scooter|tractor|\bev\b|\bmot\b)/i,
    rejectRe: /(driving\s*school|bicycle\s*(?:toy\s*)?shop|toy\s*cars|cycle\s*store|bicycle\s*repair\s*only|jewell?ery|furniture|supermarket|grocery|beauty\s*salon)/i,
    subcategoriesByCountry: AUTOMOTIVE_SUBS_BY_COUNTRY
  },
  {
    key: 'salons',
    label: 'Salons, Beauty & Aesthetics (All Sub-Categories)',
    matchRe: /^(?:salons?|beauty|beauty\s*(?:salons?|parlou?rs?)|hair\s*(?:salons?|dressers?)|barbers?(?:\s*shops?)?|spas?)$/i,
    strictFilterRe: /(salons?|parlou?rs?|barbers?|hair|beauty|makeup|bridal|spas?|nail|lash|aesthetics?|esthetics?|cosmetolog\w*|skin.*clinic|laser.*clinic)/i,
    rejectRe: /(hardware|automobile|pet\s*grooming|veterinary|medical\s*clinic|beauty\s*supply|salon\s*equipment|cosmetic\s*(?:store|shop|wholesale))/i,
    subcategoriesByCountry: SALON_SUBS_BY_COUNTRY
  },
  {
    key: 'real_estate',
    label: 'Real Estate & Property (All Sub-Categories)',
    matchRe: /^(?:real\s+estate(?:\s*(?:agents?|agenc(?:y|ies)|brokers?|brokerages?|advisors?|consultants?|dealers?|compan(?:y|ies)))?|realtors?|realty|property(?:\s*(?:agents?|dealers?|brokers?|consultants?|advisors?))?|estate\s+agents?|buyers?\s*agents?|immobilien\w*)$/i,
    strictFilterRe: /\b(real\s*estate|realt(?:y|ors?)|brokers?|brokerages?|propert(?:y|ies)|estate\s*agents?|lettings?|leasing|strata|surveyors?|auctioneers?|developers?|builders?|housing|rera\b|mls\b|commercial\s*(?:real\s*estate|leasing|property)|residential\s*(?:sales|property|real\s*estate)|buying\s*agents?|holiday\s*homes|land\s*(?:agents?|promoters?)|open\s*plot|layout\s*promoters?|industrial\s*sheds?|godowns?|title.*escrow|settlement\s*compan|immobilien\w*|agences?\s*immobilieres?|chasseurs?\s*immobiliers?|gestion\s*locative|makler)\b/i,
    rejectRe: /\b(cement\s*(?:retail|store|dealer)|paint\s*(?:shop|store)|hardware\s*store|building\s*materials?\s*store|shopping\s*mall|hospital|clinic|pharmacy|chemist|restaurant|hotel|pg\b|paying\s*guest|hostels?|bank\s*atm|\batm\b|salon|supermarket|grocery|driving\s*school)\b/i,
    subcategoriesByCountry: REAL_ESTATE_SUBS_BY_COUNTRY
  },
  {
    key: 'financial',
    label: 'Accountants, Banking & Financial Services (All Sub-Categories)',
    matchRe: /^(?:accountants?|accounting|auditors?|auditing|chartered\s*accountants?|ca\s*firms?|cpa\s*firms?|financial\s+services?|finance|banks?|banking|tax\s*(?:consultants?|advisors?)|steuerberater)$/i,
    strictFilterRe: /\b(accountants?|chartered\s*accountants?|\bca\b|\bcpa\b|auditors?|audits?|tax(?:ation)?|bookkeep\w*|wealth|financial\s*advisors?|finance|nbfc|banks?|banking|loans?|insurance|mortgages?|credit\s*unions?|company\s*secretary|steuerberater|lohnbuchhaltung|finanzberatung|experts?[\s-]*comptables?|commissaires?\s*aux\s*comptes|gestion\s*comptable)\b/i,
    rejectRe: /(atm\s*machine|\batm\b|pawn\s*shop|cash\s*point\s*only|money\s*transfer\s*kiosk|shopping\s*mall|general\s*store)/i,
    subcategoriesByCountry: FINANCIAL_SUBS_BY_COUNTRY
  },
  {
    key: 'manufacturing',
    label: 'Manufacturing & Industrial Units (All Sub-Categories)',
    matchRe: /^(?:manufacturing|manufacturers?|factor(?:y|ies)|industrial|industries)$/i,
    strictFilterRe: /(manufactur\w*|factor(?:y|ies)|industrial|machining|\bcnc\b|fabricat\w*|plastic|packaging|processing|engineering\s*works|mills?|chemical|pharma|pcb|assembly\s*facilit\w*|elektronik|maschinenbau)/i,
    rejectRe: /(beauty\s*salon|grocery\s*retail|retail\s*store\s*only|residential\s*society|shopping\s*mall|supermarket)/i,
    subcategoriesByCountry: MANUFACTURING_SUBS_BY_COUNTRY
  },
  {
    key: 'wholesale',
    label: 'Wholesalers & Distributors (All Sub-Categories)',
    matchRe: /^(?:wholesalers?|wholesale|distributors?|stockists?|traders?)$/i,
    strictFilterRe: /(wholesal\w*|distributors?|stockists?|traders?|commission\s*agents?|mandis?|cash\s*and\s*carry|wholesale\s*suppliers?|exporters?|importers?|trade\s*counters?)/i,
    rejectRe: /(salon|beauty\s*parlour|retail\s*store\s*only|hospital|clinic|department\s*store|supermarket)/i,
    subcategoriesByCountry: WHOLESALE_SUBS_BY_COUNTRY
  },
  {
    key: 'pharmacies',
    label: 'Pharmacies, Chemists & Medical Stores',
    matchRe: /^(?:pharmac(?:y|ies)|(?:discount|community|late[\s-]*night|24\/7)?\s*chemists?|medical\s+stores?|drugstores?|apothek(?:e|en))$/i,
    strictFilterRe: /(pharmac|chemist|medical\s*(?:store|supply|equipment|&\s*drug|hall)|tcm\b|surgical|mobility\s*(?:supply|equipment|aid|medical)?|drug\s*stores?|drugstore|apotheke\w*|sanitatsh[ae]us\w*|medizinisch\w*|apollo\s*pharmacy|medplus|wellness\s*forever|generic\s*medicine)/i,
    rejectRe: /(veterinary|animal\s*clinic|pet\s*clinic|beauty\s*salon)/i,
    subcategoriesByCountry: {
      IN: ['Retail Medical Stores & Chemists', '24/7 Apollo / MedPlus Pharmacies', 'Surgical & Medical Supply Stores', 'Ayurvedic & Homeopathy Pharmacies', 'Generic & Jan Aushadhi Medical Stores', 'Compounding & Specialty Chemists', 'Orthopedic & Mobility Aid Stores', 'Wholesale & Hospital Pharma Chemists'],
      US: ['Retail Pharmacies & Drugstores', '24/7 Drive-Thru Pharmacies', 'Compounding & Specialty Pharmacies', 'Surgical & Mobility Supply Stores', 'Independent Neighborhood Pharmacies', 'Infusion & Oncology Specialty Pharmacies'],
      GB: ['NHS & Community Chemists', 'Late-Night & 24/7 Pharmacies', 'Mobility & Medical Equipment Shops', 'Private Travel Clinics & Pharmacies', 'Compounding & Dermatology Chemists', 'Online Prescription & Local Chemists'],
      AU: ['Discount & Community Chemists', '24/7 Late-Night Pharmacies', 'Compounding Pharmacies', 'Medical & Mobility Supply Stores', 'Naturopathic & Wellness Pharmacies', 'Aged Care & Residential Pharmacies'],
      AE: ['24/7 Licensed Pharmacies', 'Clinical & Community Pharmacies', 'Surgical & Medical Equipment Stores', 'Dermatology & Wellness Pharmacies', 'Homeopathy & Herbal Chemists'],
      CA: ['Community Pharmacies & Drugstores', '24/7 Walk-In Pharmacies', 'Compounding & Travel Health Pharmacies', 'Home Health & Mobility Supply Pharmacies', 'Specialty & Infusion Pharmacies'],
      DE: ['Apotheken & Nachtapotheken', 'Internationale & Bahnhofsapotheken', 'Sanitätshäuser & Medizinischer Bedarf', 'Homöopathische & Naturheil-Apotheken', 'Spezialapotheken & Rezeptur'],
      FR: ['Pharmacies de Quartier & de Garde 24/7', 'Parapharmacies & Herboristeries', 'Matériel Médical & Orthopédie Pharmacies', 'Pharmacies Homéopathiques & Préparatoires', 'Pharmacies d\'Officine & Conseil'],
      SG: ['Retail Pharmacies & Community Chemists', '24-Hour Polyclinic & Medical Pharmacies', 'Traditional Chinese Medicine (TCM) Medical Halls', 'Surgical & Home Medical Supply Stores', 'Compounding & Wellness Pharmacies'],
      default: ['Retail Pharmacies & Chemists', '24/7 Medical & Drug Stores', 'Surgical & Medical Supply Stores', 'Compounding & Specialty Pharmacies', 'Orthopedic & Mobility Medical Shops']
    }
  },
  {
    key: 'diagnostics',
    label: 'Diagnostic Labs & Pathology Centers',
    matchRe: /^(?:diagnostics?|diagnostic\s*(?:cent(?:er|re)s?|labs?)|pathology(?:\s*labs?)?|labs?|radiology|mri|ct\s*scan|scan\s*cent(?:er|re)s?)$/i,
    strictFilterRe: /(diagnostics?|patholog\w*|labs?|laborator\w*|radiolog\w*|imaging|mri|ct\s*scan|ultrasound|blood\s*bank|scan\s*cent(?:er|re)s?|health\s*(?:checkup|screening))/i,
    rejectRe: /(veterinary|animal|computer\s*lab|photo\s*lab|blood\s*donation\s*camp\s*only|dental\s*lab|dental|dentist|orthodont|implant|eye\s*hospital|optical)/i,
    subcategoriesByCountry: DIAGNOSTICS_SUBS_BY_COUNTRY
  },
  {
    key: 'retail',
    label: 'Retail, Showrooms & Commercial Stores',
    matchRe: /^(?:retail|retail\s*stores?|stores?|shops?|showrooms?|retailers?)$/i,
    strictFilterRe: /(store|shop|showroom|supermarket|hypermarket|mart|boutique|jewel|furniture|electronics|appliance|apparel|footwear|optical|bookstore)/i,
    rejectRe: /(wholesale\s*only|hospital|clinic|lawyer|plumber)/i,
    subcategoriesByCountry: RETAIL_SUBS_BY_COUNTRY
  },
  {
    key: 'it_software',
    label: 'IT, Software & Digital Agencies',
    matchRe: /^(?:it\s*software|it\s*compan(?:y|ies)|software\s*compan(?:y|ies)|software|information\s*technology|it\s*services?|digital\s*marketing|web\s*design|tech\s*companies)$/i,
    strictFilterRe: /(software|\bit\b|it\s*service|managed\s*service|\bmsp\b|technology|digital\s*marketing|digital\s*transformation|\bai\b|seo|web\s*design|app\s*dev|saas|cloud|cybersecurity|systems|infotech|solutions)/i,
    rejectRe: /(mobile\s*repair|computer\s*spare\s*shop|cafe|cyber\s*cafe|xerox)/i,
    subcategoriesByCountry: IT_SOFTWARE_SUBS_BY_COUNTRY
  },
  {
    key: 'logistics',
    label: 'Logistics, Transport & Packers',
    matchRe: /^(?:logistics?(?:\s*(?:compan(?:y|ies)|services?|providers?))?|transport(?:ation)?(?:\s*compan(?:y|ies))?|packers?\s*(?:and|&)?\s*movers?|freight(?:\s*forwarders?)?|cargo|supply\s*chain(?:\s*compan(?:y|ies))?|shipping\s*compan(?:y|ies)|couriers?)$/i,
    strictFilterRe: /(logistics|transport|packer|mover|moving|removal(?:ist)?s|customs\s*clearing|forwarding|freight|cargo|shipping|warehouse|warehousing|3pl|fulfilment|haulage|cold\s*storage|courier|supply\s*chain|fleet)/i,
    rejectRe: /(travel\s*agent|driving\s*school|bus\s*stop|auto\s*stand)/i,
    subcategoriesByCountry: LOGISTICS_SUBS_BY_COUNTRY
  },
  {
    key: 'fitness',
    label: 'Fitness, Gyms & Sports Clubs',
    matchRe: /^(?:gyms?|fitness|fitness\s*cent(?:er|re)s?|yoga|pilates|crossfit|sports\s*club)$/i,
    strictFilterRe: /(gym|fitness|personal\s*training|yoga|pilates|crossfit|zumba|health\s*club|workout|martial\s*arts|sports\s*academy|aquatic|swim)/i,
    rejectRe: /(sports\s*equipment\s*shop|supplement\s*retail\s*only|physiotherapy|hospital)/i,
    subcategoriesByCountry: FITNESS_SUBS_BY_COUNTRY
  },
  {
    key: 'events',
    label: 'Events, Weddings & Event Planners',
    matchRe: /^(?:events?|event\s*management|weddings?|wedding\s*planners?|events?\s*planners?|corporate\s*events?)$/i,
    strictFilterRe: /(event|wedding|reception\s*organi|party.*planner|celebration\s*planner|decorator|florist|floral|exhibition|conference\s*producer|av\s*production|stage\s*lighting|sound\s*system)/i,
    rejectRe: /(photo\s*xerox|passport\s*photo\s*booth|stationery\s*shop|photographer|photo\s*studio)/i,
    subcategoriesByCountry: EVENTS_SUBS_BY_COUNTRY
  },
  {
    key: 'photography',
    label: 'Photographers, Studios & Videography',
    matchRe: /^(?:photograph(?:y|ers?)|photo\s*studios?|wedding\s*photograph(?:y|ers?)|candid\s*photograph(?:y|ers?)|videograph(?:y|ers?)|studios?)$/i,
    strictFilterRe: /(photograph|photo\s*studio|video\s*studio|videograph|cinematograph|candid|portrait|shoots?|fashion.*studio|editorial.*studio|camera\s*rent|framing)/i,
    rejectRe: /(photo\s*xerox|passport\s*photo\s*booth|stationery\s*shop|event\s*hall|banquet|mandap|caterer|catering|hospital|clinic|diagnostic|pathology|dental|dentist|eye\s*care|nursing\s*home|polyclinic|maternity|pharmacy|chemist)/i,
    subcategoriesByCountry: PHOTOGRAPHY_SUBS_BY_COUNTRY
  },
  {
    key: 'catering',
    label: 'Catering Services & Food Caterers',
    matchRe: /^(?:cater(?:ing|ers?)|food\s*catering)$/i,
    strictFilterRe: /(cater|caterer|catering|biryani\s*cater|buffet\s*service|live\s*counter|wedding\s*food|private\s*chef)/i,
    rejectRe: /(event\s*hall|banquet\s*hall|tent\s*house|mandap|photographer)/i,
    subcategoriesByCountry: CATERING_SUBS_BY_COUNTRY
  },
  {
    key: 'banquet_halls',
    label: 'Banquet Halls, Mandapams & Venues',
    matchRe: /^(?:banquet\s*halls?|function\s*halls?|marriage\s*halls?|wedding\s*venues?|reception\s*halls?|kalyana\s*mandapams?|kalyana\s*mandap|convention\s*cent(?:er|re)s?|community\s*halls?|sabha\s*halls?)$/i,
    strictFilterRe: /(banquet|function\s*hall|function\s*cent|function\s*room|marriage\s*hall|mandapam|sabha\s*hall|convention|conference.*(?:cent|venue)|meeting\s*venue|reception\s*hall|reception\s*venue|ballroom|party\s*hall|wedding\s*venue|event\s*(?:hall|venue|space|lawn|cent)|pavilion|country\s*manor|historic\s*venue|marquee)/i,
    rejectRe: /(caterer\s*only|photographer|tent\s*house\s*only|sound\s*system\s*only|hostel)/i,
    subcategoriesByCountry: BANQUET_SUBS_BY_COUNTRY
  },
  {
    key: 'tent_house',
    label: 'Tent House, Stage & Event Decoration',
    matchRe: /^(?:(?:(?:wedding|marriage|function|party)\s*)?tent\s*wal(?:a|e|ah)s?|tent\s*houses?|tent\s*rentals?|marquee\s*hire|party\s*(?:tent\s*)?rentals?|shamiyanas?|shamianas?|pandals?|stage\s*decorations?|mandap\s*decorations?|wedding\s*decorations?|event\s*decorations?|led\s*light\s*rentals?|chair\s*(?:&|and)?\s*table\s*rentals?)$/i,
    strictFilterRe: /(tents?|marquees?|shamiyanas?|shamianas?|pandals?|german\s*hang(?:er|ar)\s*rentals?|cooling\s*mist|stage\s*(?:&\s*event\s*)?decor\w*|stage.*staging|event\s*staging|mandap\s*decor\w*|floral.*decor|light.*decor|lighting.*hire|led\s*light\s*rental|chair.*rental|seating\s*(?:rental|hire)|chandelier.*rental|furniture\s*rental|linen\s*rental|party\s*(?:hire|rental)|event\s*(?:equipment|rental)|generator\s*rental|sound\s*system)/i,
    rejectRe: /(banquet\s*hall|hotel|hostel|hospital|clinic)/i,
    subcategoriesByCountry: {
      IN: ['Tent House & Shamiyana Rentals', 'Mandap & Stage Decoration Contractors', 'Wedding Floral & Light Decoration', 'Plastic Chair, Table & Furniture Rentals', 'Generator & LED Light Rentals', 'Pandal & Waterproof German Hanger Rentals', 'Cooling Mist Fan & Event Seating Hire'],
      US: ['Party Tent & Canopy Rentals', 'Wedding & Event Stage Decorators', 'Chair, Table & Linen Rentals', 'Outdoor Lighting & Generator Hire'],
      GB: ['Marquee & Stretch Tent Hire', 'Wedding & Event Stage Decor', 'Table, Chair & Event Equipment Hire'],
      AU: ['Marquee & Party Hire', 'Event Staging & Lighting Hire', 'Chair, Table & Linen Rentals'],
      AE: ['Luxury Event Tent & Majlis Rentals', 'Wedding Stage & Lighting Decor', 'Furniture, Chandelier & Seating Rentals'],
      default: ['Tent & Marquee Hire', 'Stage & Event Decoration', 'Chair & Table Rentals']
    }
  },
  {
    key: 'kirana',
    label: 'Kirana, Grocery & Provision Stores',
    matchRe: /^(?:kiran(?:a|as)(?:\s*(?:stores?|shops?))?|kirna|krana|kiryana(?:\s*(?:stores?|shops?))?|provision\s*stores?|general\s*stores?|grocery\s*stores?|milk\s*bars?|dair(?:y|ies)(?:\s*(?:stores?|shops?|parlou?rs?))?|corner\s*shops?|baqala|mama\s*shops?)$/i,
    strictFilterRe: /(kirana|provision|grocery|grocers?|general\s*store|supermarket|supermarkte|supermarche\w*|alimentation|newsagents?|mini\s*market\w*|neighbourhood\s*corner|departmental|kiryana|milk\s*bar|dairy|corner\s*shop|corner\s*market|bodega|convenience|baqala|minimart|deli|iga\b|specialty\s*food|organic\s*food|dry\s*fruits?|spati|bio[\s-]*laden|naturkost|feinkost|superette|epicerie)/i,
    rejectRe: /(hospital|clinic|pharmacy|restaurant|hotel|computer|electrical)/i,
    subcategoriesByCountry: {
      IN: ['Kirana & Provision Stores', 'General & Departmental Stores', 'Wholesale Grocery & Ration Dealers', 'Supermarkets & Mini Marts', 'Organic Food & Dry Fruit Stores', 'Dairy Booths & Milk Parlours'],
      GB: ['Corner Shops & General Stores', 'Off-Licence & Convenience Stores', 'Independent Neighbourhood Grocers', 'Specialty & Organic Food Stores', 'Local Supermarkets & Mini Marts'],
      US: ['Grocery & Convenience Stores', 'Deli & Specialty Food Stores', 'Organic & Natural Grocery Markets', 'Bodegas & Corner Markets', 'Supermarkets & Ethnic Grocers'],
      AU: ['Convenience Stores & Milk Bars', 'Local Grocers & Supermarkets', 'Organic Food & Deli Grocers', 'IGA & Neighbourhood Food Stores', 'Specialty Pantry & Dairy Stores'],
      NZ: ['Dairies & Convenience Stores', 'Local Supermarkets & Grocers', 'Artisan Delis & Organic Food Stores', 'Neighbourhood Corner Stores'],
      IE: ['Local Grocers & Convenience Stores', 'Corner Shops & Supermarkets', 'Delis & Specialty Food Stores', 'Newsagents & Mini Markets'],
      CA: ['Convenience Stores & Dépanneurs', 'Local Grocers & Supermarkets', 'Organic & Specialty Food Markets', 'Delis & Neighbourhood Markets'],
      AE: ['Baqala & Grocery Stores', 'Hypermarkets & Convenience Stores', '24/7 Mini Marts & Supermarkets', 'Organic & Specialty Food Grocers'],
      DE: ['Lebensmittelgeschäfte & Spätis', 'Supermärkte & Nachbarschaftsläden', 'Bio-Läden & Naturkostmärkte', 'Feinkost & Spezialitätenläden'],
      FR: ['Épiceries & Supérettes', 'Commerces d\'Alimentation Générale', 'Épiceries Fines & Bio', 'Supermarchés de Proximité'],
      SG: ['Provision Shops & Minimarts', 'Supermarkets & Neighbourhood Grocers', 'Specialty Food & Organic Grocers', '24-Hour Convenience Stores'],
      default: ['Grocery & Provision Stores', 'General Stores & Supermarkets', 'Convenience & Corner Stores', 'Organic & Specialty Food Grocers']
    }
  },
  {
    key: 'veterinary',
    label: 'Veterinary & Pet Care',
    matchRe: /^(?:veterinar(?:y|ians?)|vets?|pet\s*clinics?|pet\s*hospitals?|animal\s*hospitals?|pet\s*care)$/i,
    strictFilterRe: /(vet|veterinar|pet\s*clinic|pet\s*hospital|pet\s*vaccination|pet\s*hotel|pet\s*boarding|animal\s*(?:hospital|clinic|care|diagnostic)|ngo\s*shelter|equine|falcon|pet\s*care|pet\s*grooming|kennel)/i,
    rejectRe: /(human\s*hospital|dental\s*clinic|maternity|orthopedic|cardiology|pediatric)/i,
    subcategoriesByCountry: VETERINARY_SUBS_BY_COUNTRY
  },
  {
    key: 'agriculture_agro',
    label: 'Agriculture, Agro Inputs, Mandis & Farm Machinery',
    matchRe: /^(?:agricultur(?:e|al)|agri[\s_]*inputs?|agro|farming|farms?|mandis?|seeds?\s*(?:&|and)\s*fertilizers?|farm\s*supply|apmc)$/i,
    strictFilterRe: /(agricultur\w*|agro|farm\w*|mandis?|commission\s*agent|fertiliz\w*|pesticid\w*|seeds?|tractor|harvester|irrigat\w*|rice\s*mill|dal\s*mill|oil\s*mill|flour\s*mill|cold\s*stor\w*|dairy|poultry|hatcher\w*|fisher\w*|aqua\w*|nurser\w*|greenhouse|polyhouse|grain|livestock|stockfeed|hydroponic|apmc)/i,
    rejectRe: /(beauty\s*salon|clothing|apparel|mobile\s*phone\s*shop|computer\s*store|hospital|dental|lawyer|architect)/i,
    subcategoriesByCountry: AGRICULTURE_AGRO_SUBS_BY_COUNTRY
  },
  ...EXPANDED_UMBRELLAS
];

function resolveUmbrella(query, countryCode = 'IN') {
  const clean = String(query || '').trim();
  if (!clean) return null;
  const stripped = clean.replace(/\s+(?:in|near|at|around)\s+[\w\s,.-]+$/i, '').trim();
  const code = String(countryCode || 'IN').toUpperCase();

  const lowClean = clean.toLowerCase();
  const lowStripped = stripped.toLowerCase();

  for (const item of UMBRELLA_REGISTRY) {
    const labelLow = String(item.label || '').toLowerCase();
    const keyLow = String(item.key || '').toLowerCase();
    const keySpaced = keyLow.replace(/_/g, ' ');
    if (
      item.matchRe.test(clean)
      || (stripped && item.matchRe.test(stripped))
      || lowClean === keyLow
      || lowClean === keySpaced
      || (lowStripped && (lowStripped === keyLow || lowStripped === keySpaced))
      || (labelLow && (lowClean === labelLow || lowStripped === labelLow))
    ) {
      const explicitSubs = item.subcategoriesByCountry[code];
      let subs;
      if (Array.isArray(explicitSubs) && explicitSubs.length > 0) {
        subs = explicitSubs;
      } else {
        const intlSubs = resolveIntlUmbrellaSubs(item.key, code);
        const defSubs = item.subcategoriesByCountry.default || [];
        if (Array.isArray(intlSubs) && intlSubs.length >= 6) {
          subs = intlSubs;
        } else if (Array.isArray(intlSubs) && intlSubs.length > 0) {
          subs = Array.from(new Set([...intlSubs, ...defSubs]));
        } else {
          subs = defSubs;
        }
      }
      return {
        key: item.key,
        label: item.label,
        isGeneric: true,
        isParticular: false,
        mode: 'umbrella',
        countryCode: code,
        strictFilterRe: item.strictFilterRe,
        rejectRe: item.rejectRe,
        subvectors: subs
      };
    }
  }
  return null;
}

module.exports = { UMBRELLA_REGISTRY, resolveUmbrella, HOSPITAL_SUBS_BY_COUNTRY };
