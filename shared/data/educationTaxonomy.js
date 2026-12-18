/**
 * shared/data/educationTaxonomy.js
 * Shared UI mirror of India State-Wide & All-Country Educational Institutions, Schools,
 * Pre-University (+2 / PU / Junior / Inter), Vocational/ITI, and University Disciplines.
 */

export const EDUCATION_UMBRELLAS_CLIENT = [
  {
    key: 'educational_institutions',
    matchRe: /^(?:educational?\s*(?:institutions?|institutes?|establishments?|cent(?:er|re)s?|campuses?)|all\s*(?:schools?\s*(?:and|&)\s*colleges?|educational\s*institutions?)|schools?\s*(?:and|&)\s*colleges?|education|bildungswesen|enseignement)$/i,
    label: 'Educational Institutions (All Schools, +2/PU & Colleges)',
    subcategories: [
      'CBSE, ICSE & State Board High Schools',
      'International, IB & Cambridge Schools',
      'Intermediate, PU & Junior Colleges (+2 / FYJC / HSS)',
      'Kendriya Vidyalaya, Navodaya, Sainik & Model Schools',
      'Play Schools, Montessori & Kindergartens',
      'Universities & Autonomous Degree Colleges',
      'Engineering, Polytechnic & ITI Institutes',
      'Medical, Dental, Nursing, Pharmacy & AYUSH Colleges',
      'MBA, Law, B.Ed Teacher Training & Agri Colleges',
      'Special Education & Exam Coaching Centers'
    ]
  },
  {
    key: 'preschools',
    matchRe: /^(?:preschools?|pre[\s-]*schools?|playschools?|play\s*schools?|kindergartens?|montessoris?|daycare(?:\s*cent(?:er|re)s?)?|creches?|anganwadis?|balvatikas?|early\s*learning(?:\s*cent(?:er|re)s?)?|kind(?:y|ies)|kitas?|maternelles?)$/i,
    label: 'Preschools, Play Schools & Montessori',
    subcategories: [
      'Play Schools & Pre-Nursery',
      'Montessori Houses of Children',
      'Kindergarten (LKG / UKG / Pre-K)',
      'Daycare, Creche & Early Learning Centers'
    ]
  },
  {
    key: 'iti_vocational',
    matchRe: /^(?:\biti\b(?:\s*colleges?|\s*institutes?)?|industrial\s*training\s*institutes?|vocational\s*(?:colleges?|institutes?|training)|tafe(?:\s*colleges?|\s*institutes?)?|fe\s*colleges?|skill\s*development\s*(?:cent(?:er|re)s?|institutes?)|hotel\s*management\s*(?:colleges?|institutes?)|\bihm\b)$/i,
    label: 'ITI, Polytechnic & Vocational Training Colleges',
    subcategories: [
      'ITI & ITC (Industrial Training Institutes)',
      'Polytechnic & Diploma Skill Centers',
      'NSDC, TAFE, RTO & FE Trade Colleges',
      'Hotel Management (IHM), Aviation & Culinary'
    ]
  }
];

export const EDUCATION_PARTICULAR_EXPANSIONS_CLIENT = [
  {
    key: 'intermediate_colleges',
    label: 'Intermediate, PU, Junior & +2 Colleges',
    matchRe: /\b(intermediate\s*college\w*|pu\s*college\w*|pre[\s-]*university\s*college\w*|puc\s*college\w*|junior\s*college\w*|inter\s*college\w*|rajkiya\s*inter\s*college\w*|\+2\s*(?:college\w*|junior\s*college\w*|high\s*school\w*)|plus\s*two\s*college\w*|fyjc|syjc|vhse(?:\s*school\w*)?|sixth\s*form\s*college\w*)\b/i,
    subcategories: [
      'Intermediate & Junior Colleges (+2)',
      'PU Colleges & Pre-University (Karnataka)',
      'Inter Colleges & Rajkiya Inter Colleges (GIC)',
      'Higher Secondary (HSS) & VHSE Schools',
      'MPC, BiPC & FYJC/SYJC Junior Colleges'
    ]
  },
  {
    key: 'residential_govt_schools',
    label: 'Central, Sainik, Navodaya & State Model Schools',
    matchRe: /\b(kendriya\s*vidyalaya\w*|navodaya\s*(?:vidyalaya\w*)?|\bjnv\b|sainik\s*school\w*|military\s*school\w*|army\s*public\s*school\w*|eklavya\s*model\s*school\w*|\bemrs\b|\bkgbv\b|sarvodaya\s*vidyalaya\w*|apreis|tsreis|gurukulam|murarji\s*desai\s*school\w*|zphs|mpps|ashram\s*shala\w*|cm\s*rise\s*school\w*|swami\s*atmanand|\bsages\b|\boav\b)\b/i,
    subcategories: [
      'Kendriya Vidyalayas (KV) & Navodaya (JNV)',
      'Sainik, Military & Army Public Schools',
      'EMRS, KGBV, Sarvodaya & Gurukulam Schools',
      'ZPHS, Morarji Desai, CM Rise, SAGES & OAV'
    ]
  },
  {
    key: 'degree_colleges',
    label: 'Degree Colleges (Arts, Science, Commerce, BBA & BCA)',
    matchRe: /\b(degree\s*college\w*|arts\s*(?:&|and)\s*science\s*college\w*|commerce\s*college\w*|bba\s*college\w*|bca\s*college\w*|degree\s*(?:&|and)\s*pg\s*college\w*|mahavidyalaya\w*|womens?\s*college\w*)\b/i,
    subcategories: ['Degree Colleges', 'Degree College for Women', 'Govt Degree Colleges', 'Degree & PG Colleges (B.Sc, B.Com, B.A, BBA & BCA)']
  },
  {
    key: 'engineering_colleges',
    label: 'Engineering, Technology, Architecture & Polytechnic Colleges',
    matchRe: /\b(engineering\s*college\w*|polytechnic\s*(?:college|institute)\w*|b\.?tech\s*college\w*|m\.?tech\s*college\w*|architecture\s*college\w*|b\.?arch\s*college\w*|\biits?\b|\bnits?\b|\biiits?\b)\b/i,
    subcategories: ['Engineering Colleges (B.Tech / M.Tech)', 'IIT, NIT & Autonomous Engineering Institutes', 'Polytechnic & Diploma Institutes', 'Architecture (B.Arch) & IT Colleges']
  },
  {
    key: 'pharmacy_colleges',
    label: 'Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)',
    matchRe: /\b(pharmacy\s*(?:college|institute|school)\w*|b\.?pharm\w*|d\.?pharm\w*|pharm\.?d\w*)\b/i,
    subcategories: ['Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)', 'Pharmaceutical Sciences Institutes']
  },
  {
    key: 'nursing_colleges',
    label: 'Nursing & Allied Health Colleges (B.Sc Nursing / GNM / ANM)',
    matchRe: /\b(nursing\s*(?:college|school|institute)\w*|gnm\s*nursing|anm\s*nursing|b\.?sc\s*nursing|paramedical\s*(?:college|institute)\w*|physiotherapy\s*college\w*)\b/i,
    subcategories: ['Nursing Colleges & Schools (B.Sc Nursing / GNM / ANM)', 'Physiotherapy (BPT) & Paramedical Colleges']
  },
  {
    key: 'medical_colleges',
    label: 'Medical, Dental & AYUSH Colleges',
    matchRe: /\b(medical\s*college\w*|dental\s*college\w*|ayush\s*college\w*|ayurvedic\s*college\w*|bams\s*college\w*|bhms\s*college\w*|mbbs\s*college\w*)\b/i,
    subcategories: ['Medical Colleges & Teaching Hospitals (MBBS)', 'Dental Colleges (BDS / MDS)', 'AYUSH Colleges (BAMS / BHMS / BUMS)']
  },
  {
    key: 'hotel_management_colleges',
    label: 'Hotel Management (IHM), Culinary, Aviation & Maritime Colleges',
    matchRe: /\b(hotel\s*management\s*(?:college|institute|school)\w*|\bihm\b|culinary\s*(?:college|institute|school)\w*|aviation\s*(?:college|academy|institute)\w*|maritime\s*(?:college|institute|academy)\w*)\b/i,
    subcategories: ['Hotel Management & Catering Institutes (IHM)', 'Culinary Arts & Hospitality Colleges', 'Aviation, Cabin Crew & Maritime Academies']
  },
  {
    key: 'teacher_training_colleges',
    label: 'B.Ed, D.El.Ed, DIET & Teacher Training Colleges',
    matchRe: /\b(b\.?ed\s*college\w*|m\.?ed\s*college\w*|d\.?el\.?ed\s*college\w*|teacher\s*training\s*(?:college|institute)\w*|\bdiet\b\s*college\w*|btc\s*college\w*|ntt\s*institute\w*|b\.?p\.?ed\s*college\w*)\b/i,
    subcategories: ['B.Ed & M.Ed Colleges (NCTE)', 'D.El.Ed, DIET, BTC & NTT Institutes', 'Physical Education (B.P.Ed) Colleges']
  },
  {
    key: 'agricultural_vet_colleges',
    label: 'Agricultural, Veterinary, Dairy & Fisheries Colleges',
    matchRe: /\b(agricultur(?:al|e)\s*(?:college|university|universities|institute)\w*|veterinary\s*(?:college|university|universities|school)\w*|horticulture\s*college\w*|forestry\s*college\w*|dairy\s*(?:technology\s*)?college\w*|fisheries\s*college\w*)\b/i,
    subcategories: ['Agricultural Universities & Colleges (ICAR)', 'Veterinary & Animal Science Colleges (BVSc)', 'Horticulture, Dairy Tech & Fisheries']
  },
  {
    key: 'design_media_arts_colleges',
    label: 'Design, Fashion, Fine Arts & Media Colleges',
    matchRe: /\b(fashion\s*(?:design\s*)?(?:college|institute)\w*|\bnift\b|\bnid\b|design\s*(?:college|institute)\w*|fine\s*arts\s*(?:college|institute)\w*|film\s*(?:institute|college)\w*|mass\s*communication\s*college\w*|journalism\s*college\w*)\b/i,
    subcategories: ['Fashion & Design Colleges (NIFT / NID)', 'Fine Arts, Film & Animation Institutes', 'Journalism & Mass Communication Colleges']
  },
  {
    key: 'special_education_schools',
    label: 'Special Education, Autism & Inclusive Schools',
    matchRe: /\b(special\s*(?:education\s*)?schools?|inclusive\s*schools?|autism\s*schools?|braille\s*schools?|(?:deaf|blind|hearing|speech)\s*(?:and\s*dumb\s*)?schools?|sen\s*schools?|ssp\s*schools?)\b/i,
    subcategories: ['Special Education & Inclusive Schools', 'Hearing, Speech, Visual & Autism Schools', 'SEN / SSP Therapeutic Schools']
  },
  {
    key: 'religious_seminaries',
    label: 'Gurukuls, Madrasas, Sanskrit Pathshalas & Seminaries',
    matchRe: /\b(gurukuls?|vedic\s*pathshalas?|sanskrit\s*(?:pathshalas?|mahavidyalayas?)|madrasas?|madarsas?|darul\s*uloom|theological\s*seminaries|seminaries)\b/i,
    subcategories: ['Gurukuls & Sanskrit Pathshalas', 'Madrasas & Darul Uloom Seminaries', 'Theological & Monastic Schools']
  }
];
