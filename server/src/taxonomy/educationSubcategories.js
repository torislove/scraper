'use strict';

/**
 * server/src/taxonomy/educationSubcategories.js
 * Exhaustive India State-Wide & All-Country Educational Institutions, Pre-University (+2 / PU / Junior / Inter),
 * Schools, Universities, Professional Colleges, Vocational/ITI, Teacher Training, Special Ed & Coaching Taxonomy.
 */

const EDU_COMMON_NOISE_RE = /(driving\s*school|motor\s*training|dog\s*training|pet\s*school|bookstore|book\s*store|stationery|uniform\s*shop|plant\s*nursery|garden\s*cent(?:er|re)|hairdresser|beauty\s*(?:parlou?r|salon|spa|studio|school|therapy)|makeup\s*studio|scuba|diving\s*instructor|martial\s*arts|karate|taekwondo|kickboxing|kung\s*fu|samba\s*school|flamenco\s*school|salsa\s*school|dance\s*(?:school|studio|class)|ballet\s*school|swim\s*school|playground|sports\s*ground|stadium|cricket\s*ground|rice\s*wholesaler|computer\s*(?:store|shop|hardware)|laptop\s*store)/i;

const EDU_STRICT_ALL_RE = /(school|college|universit\w*|institution|institute|academy|academies|facult(?:y|ies)|polytechnic|\biti\b|itc\b|industrial\s*training|pu\s*college|pre[\s-]*university|junior\s*college|inter\s*college|intermediate|higher\s*secondary|senior\s*secondary|vhse|vidyalaya|vidyalay|vidyapeeth|pathshala|prashala|shala|gurukul|madrasa|darul\s*uloom|montessori|kindergarten|preschool|pre[\s-]*school|playschool|play\s*school|daycare|creche|balvatika|anganwadi|early\s*(?:learning|childhood)|eyfs|kohanga|sarvodaya|navodaya|kendriya|sainik|eklavya|convent|sixth\s*form|tafe|rto\b|charter|magnet|grammar\s*school|preparatory|prep\s*school|coaching|tuition|tutoring|tutorial|seminary|conservatoire|conservatory|schule|ecole|lycee|hochschule|gymnasi\w*|realschule|grundschule|kita\w*|berufsschule|classes?\s*preparatoire\w*|cpge\b|bts\b|oberstuf\w*)/i;

const EDU_INSTITUTIONS_SUBS_BY_COUNTRY = {
  IN: [
    'CBSE, ICSE & ISC High Schools',
    'International, IB & Cambridge IGCSE Schools',
    'State Board High & Higher Secondary Schools (HSS / VHSE)',
    'Intermediate & Junior Colleges (+2 / MPC / BiPC / FYJC-SYJC)',
    'PU Colleges & Pre-University Colleges (Karnataka)',
    'Inter Colleges & Rajkiya Inter Colleges (GIC / GGIC)',
    'Kendriya Vidyalaya, Navodaya (JNV), Sainik & EMRS Schools',
    'Sarvodaya, CM Rise, SAGES, OAV, ZPHS & State Model Schools',
    'Play Schools, Montessori, Kindergarten & Daycare Centers',
    'Central, State, Deemed & Private Universities',
    'Degree Colleges (Arts, Science, Commerce, BBA & BCA)',
    'Engineering Colleges (B.Tech / M.Tech / IIT / NIT / B.Arch)',
    'Polytechnic & Diploma Institutes',
    'ITI & ITC (Industrial Training Institutes & Skill Centers)',
    'Medical, Dental, Nursing, Pharmacy & AYUSH Colleges',
    'MBA, PGDM & Management Business Schools',
    'Law Colleges (NLU / LLB / BA LLB) & Legal Institutes',
    'B.Ed, D.El.Ed, DIET & Teacher Training Colleges',
    'Agricultural, Veterinary, Dairy & Fisheries Colleges',
    'Special Education, Inclusive Schools & Rehab Institutes',
    'IIT-JEE, NEET, UPSC, SSC & Competitive Coaching Centers'
  ],
  US: [
    'Public Elementary, Middle & High Schools',
    'Charter Schools & STEM Magnet Academies',
    'Private, Preparatory & Independent Schools',
    'Montessori, Pre-K, Kindergarten & Early Childhood Centers',
    'Parochial, Catholic & Christian Schools',
    '4-Year Public & Private Research Universities',
    '2-Year Community & Junior Colleges',
    'Technical, Trade & Vocational Career Institutes',
    'Medical, Nursing & Allied Health Schools',
    'Law Schools & Business / MBA Schools',
    'Special Education & Therapeutic Schools',
    'SAT, ACT, MCAT & Academic Tutoring Centers'
  ],
  GB: [
    'Primary, Infant & Junior Schools',
    'Secondary Comprehensive, Academy & Free Schools',
    'Grammar Schools (11+ Selective) & Sixth Form Colleges',
    'Independent, Public, Prep & Boarding Schools',
    'EYFS Nurseries, Pre-Schools & Montessori Schools',
    'Further Education (FE) Colleges & Apprentice Providers',
    'UK Universities & Higher Education Campuses',
    'Medical, Nursing, Law & Business Schools',
    'SEN (Special Educational Needs) Schools',
    '11+, GCSE & A-Level Tuition Centres'
  ],
  AU: [
    'Government Primary, State High & Secondary Colleges',
    'Independent, Grammar & Catholic Regional Colleges',
    'Early Learning Centres (ELC), Kindys & Preschools',
    'Australian Universities & Research Campuses',
    'TAFE Institutes & Registered Training Organisations (RTOs)',
    'Medical, Nursing, Law & Business Faculties',
    'Special Assistance (SSP) Schools',
    'HSC, VCE & NAPLAN Tutoring Centres'
  ],
  AE: [
    'British (IGCSE / A-Level) & IB World Schools',
    'American Curriculum (AP) High Schools',
    'Indian CBSE, ICSE & State Curriculum Schools',
    'MOE National & Bilingual Emirati Schools',
    'SABIS, French, German & Canadian Curriculum Schools',
    'EYFS Nurseries & Early Learning Centers',
    'KHDA & ADEK International University Branch Campuses',
    'Federal Universities & Higher Colleges of Technology (HCT)',
    'Aviation, Business, Hospitality & FinTech Institutes',
    'EmSAT, IELTS, SAT & Academic Tutoring Centers'
  ],
  CA: [
    'Public Elementary, Secondary & Collegiate Schools',
    'Catholic District & French Immersion Schools',
    'Montessori & Licensed Early Learning Daycares',
    'CEGEP (Quebec) & Pre-University Colleges',
    'Community Colleges, Polytechnics & Universities'
  ],
  DE: [
    'Grundschulen, Realschulen & Gesamtschulen',
    'Gymnasien & Abitur-Oberstufenzentren',
    'Kitas, Kindergärten & Montessori-Einrichtungen',
    'Berufsschulen & Fachhochschulen',
    'Universitäten & Technische Hochschulen'
  ],
  FR: [
    'Écoles Maternelles & Écoles Élémentaires',
    'Collèges, Lycées Généraux & Lycées Professionnels',
    'Classes Préparatoires (CPGE) & BTS',
    'Universités, IUT & Grandes Écoles'
  ],
  IE: [
    'National & Primary Schools',
    'Secondary, Community Schools & Gaelscoileanna',
    'Technological Universities, Institutes & FET Colleges'
  ],
  NZ: [
    'Primary, Intermediate & Secondary Colleges',
    'Early Childhood Centres (ECE) & Kohanga Reo',
    'Universities & Te Pukenga / Polytechnics'
  ],
  SG: [
    'MOE Primary & Secondary Schools',
    'Junior Colleges (JC) & Millennia Institute',
    'Polytechnics & Institute of Technical Education (ITE)',
    'Autonomous & International Universities',
    'Tuition & Enrichment Centres'
  ],
  default: [
    'Primary & Elementary Schools',
    'High, Secondary & Higher Secondary Schools',
    'International, IB & Cambridge Schools',
    'Pre-University, Junior & +2 Colleges',
    'Preschools, Kindergarten & Montessori',
    'Universities & Degree Colleges',
    'Engineering, Medical, Law & MBA Colleges',
    'Technical, Polytechnic & Vocational Institutes',
    'Special Education & Tutoring Centers'
  ]
};

const SCHOOLS_SUBS_BY_COUNTRY = {
  IN: [
    'CBSE & ICSE Senior Secondary Schools',
    'International, IB & Cambridge IGCSE Schools',
    'State Board High & Higher Secondary Schools (HSS)',
    'Primary & Upper Primary Schools (MPPS / LP / UP)',
    'CBSE & ICSE Primary Schools',
    'Kendriya Vidyalayas (KV) & Navodaya Vidyalayas (JNV)',
    'Sainik Schools, Military & Army Public Schools',
    'ZPHS, Sarvodaya, CM Rise, SAGES, OAV & Govt Model Schools',
    'Residential, Ashram Shala & Convent Schools',
    'Special Education & Inclusive Schools'
  ],
  US: [
    'Public Elementary Schools (K-5)',
    'Middle & Junior High Schools (6-8)',
    'Public High Schools (9-12)',
    'Charter Schools & STEM Magnet Academies',
    'Private, Preparatory & Boarding Schools',
    'Parochial, Catholic & Christian Schools',
    'Special Education & Alternative Schools'
  ],
  GB: [
    'Primary, Infant & Junior Schools',
    'Secondary Comprehensive & Academy Schools',
    'Grammar Schools (11+ Selective)',
    'Independent, Public & Preparatory Schools',
    'Sixth Form Schools & Colleges',
    'Faith & SEN (Special Educational Needs) Schools'
  ],
  AU: [
    'Government Primary & State Schools',
    'State High Schools & Secondary Colleges',
    'Independent & Grammar Schools',
    'Catholic Primary & Regional Colleges',
    'Steiner & Special Assistance (SSP) Schools'
  ],
  AE: [
    'British (IGCSE / A-Level) Curriculum Schools',
    'IB World & Continuum Schools',
    'American Curriculum (AP) Schools',
    'Indian CBSE, ICSE & State Curriculum Schools',
    'MOE National & Bilingual Emirati Schools',
    'Foundation & Primary International Schools'
  ],
  default: [
    'Primary & Elementary Schools',
    'High & Secondary Schools',
    'International & Private Schools',
    'Residential & Boarding Schools',
    'Special Education Schools'
  ]
};

const PRESCHOOLS_SUBS_BY_COUNTRY = {
  IN: ['Play Schools & Pre-Nursery', 'Montessori House of Children', 'Kindergarten (LKG & UKG)', 'Daycare & Creche Centers', 'Balvatika & Anganwadi Early Learning Centers'],
  US: ['Preschools & Pre-K Academies', 'Montessori Early Childhood Schools', 'Daycare & Child Care Centers', 'Head Start & Early Learning Centers'],
  GB: ['EYFS Day Nurseries', 'Pre-Schools & Playgroups', 'Montessori Nursery Schools', 'Reception & Early Years Centres'],
  AU: ['Early Learning Centres (ELC)', 'Kindergartens (Kindy) & Preschools', 'Long Day Care & Montessori Centres'],
  AE: ['British EYFS Nurseries', 'Montessori Early Learning Centers', 'Arabic-English Preschools & Daycare'],
  default: ['Preschools & Play Schools', 'Montessori Kindergartens', 'Daycare & Early Learning Centers']
};

const RESIDENTIAL_GOVT_SCHOOLS_SUBS_BY_COUNTRY = {
  IN: [
    'Kendriya Vidyalayas (KV)',
    'Jawahar Navodaya Vidyalayas (JNV)',
    'Sainik Schools & Rashtriya Military Schools',
    'Eklavya Model Residential Schools (EMRS)',
    'Kasturba Gandhi Balika Vidyalayas (KGBV)',
    'Army, Air Force & Naval Public Schools',
    'Sarvodaya Vidyalayas, RPVV & SoSE (Delhi)',
    'APREIS, TSREIS & Gurukulam Residential Schools',
    'Morarji Desai & Kittur Rani Chennamma Schools (Karnataka)',
    'ZPHS, MPPS, ZP Prashala & Ashram Shalas',
    'CM Rise (MP), Swami Atmanand SAGES (CG) & OAV (Odisha)'
  ],
  US: ['Charter & Magnet Schools', 'Public Boarding & Military Academies', 'Private Boarding Schools'],
  GB: ['State Boarding Schools', 'Grammar Schools & Free Schools', 'Independent Boarding Schools'],
  AU: ['State Selective & Agricultural High Schools', 'Boarding Schools & Regional Colleges'],
  AE: ['MOE Government National Schools', 'Emirati Model & Applied Technology High Schools'],
  default: ['Government Residential & Model Schools', 'Boarding & Military Academies']
};

const COLLEGES_SUBS_BY_COUNTRY = {
  IN: [
    'Central, State, Deemed & Open Universities',
    'Private & Autonomous Universities',
    'Engineering & Technology Colleges (B.Tech / M.Tech / IIT / NIT)',
    'Medical Colleges & Teaching Hospitals (MBBS / MD / AIIMS)',
    'Dental Colleges & Hospitals (BDS / MDS)',
    'Nursing Colleges & Schools (B.Sc Nursing / GNM / ANM)',
    'Pharmacy Colleges (B.Pharm / D.Pharm / Pharm.D)',
    'Paramedical, Physiotherapy (BPT) & Allied Health Colleges',
    'AYUSH Colleges (BAMS / BHMS / BUMS / Naturopathy)',
    'Degree Colleges (Arts, Science, Commerce, BBA & BCA)',
    'Government Degree Colleges & Women\'s Colleges',
    'Intermediate, PU & Junior Colleges (+2 / FYJC-SYJC / GIC)',
    'MBA, PGDM & Management Business Schools (IIM)',
    'Law Colleges & National Law Universities (LLB / BA LLB / NLU)',
    'Polytechnic & Diploma Engineering Institutes',
    'ITI & ITC (Industrial Training & Skill Institutes)',
    'B.Ed, M.Ed, D.El.Ed, DIET & Teacher Training Colleges',
    'Agricultural (ICAR), Veterinary (BVSc), Dairy & Fisheries Colleges',
    'Architecture (B.Arch), Fashion (NIFT), Design (NID) & Mass Comm Colleges',
    'Hotel Management (IHM), Culinary, Aviation & Maritime Colleges',
    'Sanskrit Mahavidyalayas, Vedic Vidyapeeths & Theological Seminaries'
  ],
  US: [
    '4-Year Public & Private Research Universities',
    'Community & Junior Colleges',
    'Liberal Arts Colleges & HBCUs',
    'Engineering, STEM & Technical Institutes',
    'Medical, Dental & Nursing Schools',
    'Pharmacy & Allied Health Colleges',
    'Business & MBA Schools',
    'Law Schools',
    'Teacher Education, Art, Design & Culinary Institutes',
    'Vocational, Trade, Aviation & Career Colleges'
  ],
  GB: [
    'UK Universities & Higher Education',
    'Further Education (FE) Colleges',
    'Sixth Form Colleges (A-Level)',
    'Medical, Dental, Pharmacy & Nursing Schools',
    'Business & Law Schools',
    'Teacher Training (PGCE), Engineering & Maritime Colleges',
    'Art, Music, Fashion & Drama Conservatoires'
  ],
  AU: [
    'Australian Universities & Campuses',
    'TAFE & Vocational Institutes (RTOs)',
    'Medical, Dental, Nursing & Pharmacy Faculties',
    'Business, Law, Engineering & Architecture Colleges',
    'Hospitality, Culinary & Aviation Academies'
  ],
  AE: [
    'International University Branch Campuses (KHDA / ADEK)',
    'Federal Universities & Higher Colleges of Technology (HCT)',
    'Business, Finance & Management Institutes',
    'Engineering, AI, Aviation & Maritime Academies',
    'Medical, Dental, Nursing & Health Sciences Colleges'
  ],
  default: [
    'Universities & State Colleges',
    'Engineering & Technology Colleges',
    'Medical, Dental, Nursing & Pharmacy Colleges',
    'Degree, Arts, Science & Commerce Colleges',
    'Intermediate, Junior & Pre-University Colleges',
    'Management & MBA Institutes',
    'Law & Teacher Training Colleges',
    'Polytechnic, ITI & Vocational Institutes',
    'Agriculture, Architecture, Design & Hotel Management Colleges'
  ]
};

const INTERMEDIATE_PU_SUBS_BY_COUNTRY = {
  IN: [
    'Intermediate & Junior Colleges (+2)',
    'PU Colleges & Pre-University Colleges (1st & 2nd PUC)',
    'Inter Colleges & Rajkiya Inter Colleges (GIC / GGIC)',
    'Higher Secondary Schools (HSS) & +2 Junior Colleges',
    'Vocational Higher Secondary Schools (VHSE)',
    'MPC, BiPC, CEC & MEC Junior Colleges',
    'Residential Junior Colleges & Girls Junior Colleges',
    'FYJC & SYJC Junior Colleges (HSC)'
  ],
  GB: ['Sixth Form Colleges', 'Further Education A-Level Colleges'],
  SG: ['Junior Colleges (JC)', 'Millennia Institute & Pre-University Centres'],
  default: ['Junior Colleges', 'Community Colleges', 'Pre-University & Sixth Form Colleges', 'Higher Secondary Colleges']
};

const ITI_VOCATIONAL_SUBS_BY_COUNTRY = {
  IN: [
    'Government & Private ITI (Industrial Training Institutes)',
    'ITC & NCVT / SCVT Trade Training Institutes',
    'Polytechnic & Diploma Skill Centers',
    'NSDC, PMKVY & Kaushal Vikas Kendras',
    'Hotel Management & Culinary Institutes (IHM)',
    'Aviation, Cabin Crew & Pilot Academies',
    'Maritime & Merchant Navy Training Institutes'
  ],
  US: ['Trade, Technical & Career Schools', 'Vocational & Apprenticeship Institutes', 'Community Technical Colleges', 'Culinary & Aviation Schools'],
  GB: ['Further Education (FE) Trade Colleges', 'NVQ & Apprenticeship Training Providers', 'Technical & Maritime Colleges'],
  AU: ['TAFE Institutes & Campuses', 'Registered Training Organisations (RTOs)', 'VET Trade & Hospitality Colleges'],
  AE: ['Higher Colleges of Technology', 'Aviation, Hospitality & Vocational Institutes', 'ACTVET & Technical Training Institutes'],
  default: ['Technical & Vocational Institutes', 'Industrial Training Institutes (ITI)', 'Culinary, Aviation & Trade Colleges']
};

const TEACHER_TRAINING_SUBS_BY_COUNTRY = {
  IN: ['B.Ed & M.Ed Colleges (NCTE)', 'D.El.Ed, BTC, JBT & TTC Colleges', 'DIET (District Institutes of Education & Training)', 'NTT (Nursery Teacher Training) Institutes', 'Special B.Ed & B.P.Ed Physical Education Colleges'],
  US: ['Schools & Colleges of Education', 'Teacher Certification & Credential Programs'],
  GB: ['Teacher Training Colleges & PGCE Institutes', 'Initial Teacher Education (ITT) Providers'],
  AU: ['Faculties of Education & Teacher Training', 'Early Childhood Teaching Institutes'],
  AE: ['Teacher Training & Educational Leadership Institutes'],
  default: ['B.Ed & Teacher Training Colleges', 'Institutes of Education & Pedagogy']
};

const AGRI_VET_SUBS_BY_COUNTRY = {
  IN: ['Agricultural Colleges & B.Sc Agriculture Universities (ICAR)', 'Veterinary & Animal Science Colleges (BVSc)', 'Horticulture & Forestry Colleges', 'Dairy Technology & Fisheries Colleges'],
  US: ['Colleges of Agriculture & Land-Grant Institutes', 'Schools of Veterinary Medicine (DVM)'],
  GB: ['Agricultural & Land-Based Colleges', 'Veterinary Schools & Universities'],
  AU: ['Agricultural Colleges & Rural Universities', 'Veterinary Science Faculties'],
  AE: ['Agricultural, Food Science & Veterinary Colleges'],
  default: ['Agricultural Colleges', 'Veterinary Science Colleges', 'Horticulture & Dairy Institutes']
};

const DESIGN_MEDIA_ARTS_SUBS_BY_COUNTRY = {
  IN: ['Fashion Design & NIFT / Interior Institutes', 'Fine Arts & Applied Arts Colleges (BFA / MFA)', 'Film, Television, Journalism & Mass Comm Colleges', 'Animation, VFX & Design Academies (NID)'],
  US: ['Art, Design & Architecture Schools', 'Film, Media & Journalism Colleges', 'Fashion & Culinary Institutes', 'Music & Performing Arts Conservatories'],
  GB: ['Art & Design Colleges', 'Drama, Music & Film Conservatoires', 'Fashion & Media Institutes'],
  AU: ['Design, Creative Arts & Film Colleges', 'Conservatoriums & Performing Arts Institutes'],
  AE: ['Design, Architecture & Fashion Institutes', 'Media, Film & Creative Academies'],
  default: ['Art & Design Colleges', 'Fashion & Interior Institutes', 'Film, Media & Mass Communication Colleges']
};

const SPECIAL_ED_SUBS_BY_COUNTRY = {
  IN: ['Special Education & Inclusive Schools (RCI)', 'Schools for Hearing, Speech & Visually Impaired', 'Autism, ADHD & Developmental Therapy Schools', 'Vocational Rehab & Special Children Centers'],
  US: ['Special Education & Therapeutic Day Schools', 'Autism, Dyslexia & Neurodivergent Academies'],
  GB: ['SEN (Special Educational Needs) Schools', 'Specialist Autism, Deaf & Blind Schools'],
  AU: ['SSP (Schools for Specific Purposes)', 'Special Assistance & Inclusive Schools'],
  AE: ['Special Needs & People of Determination Inclusion Centers', 'Autism & Speech Therapy Special Schools'],
  default: ['Special Education & Inclusive Schools', 'Autism & Developmental Learning Centers']
};

const RELIGIOUS_SEMINARIES_SUBS_BY_COUNTRY = {
  IN: ['Gurukuls & Vedic Pathshalas', 'Sanskrit Mahavidyalayas & Vidyapeeths', 'Madrasas, Jamia & Darul Uloom Seminaries', 'Christian Theological Seminaries & Buddhist Monastic Schools'],
  US: ['Theological Seminaries & Bible Colleges', 'Yeshiva, Islamic & Faith Seminaries'],
  GB: ['Theological Colleges & Seminaries', 'Darul Uloom & Faith Seminaries'],
  AU: ['Theological & Bible Colleges', 'Seminary & Faith Education Institutes'],
  AE: ['Islamic Studies & Quranic Centers', 'Arabic Language & Heritage Institutes'],
  default: ['Theological Seminaries & Faith Colleges', 'Gurukuls, Madrasas & Pathshalas']
};

const COACHING_SUBS_BY_COUNTRY = {
  IN: [
    'IIT-JEE & NEET Coaching Centers',
    'CUET, Olympiad & Foundation Coaching Academies',
    'Civil Services (UPSC & State PSC) Coaching',
    'Bank, SSC, Railway (RRB) & Defence Coaching',
    'GATE, CAT, CLAT & CA / CS Exam Coaching',
    'IELTS, GRE, GMAT, PTE & Spoken English Centers',
    'Degree, Inter / PU & Board Exam Tuition Centers',
    'Coding Bootcamps, Abacus & Mental Math Centers'
  ],
  US: ['SAT, ACT & AP Test Prep Centers', 'MCAT, LSAT, GRE & GMAT Prep Institutes', 'K-12 Academic Tutoring & Learning Centers', 'Coding Bootcamps & STEM Enrichment Academies'],
  GB: ['11+ Grammar Entrance & SATs Tuition Centres', 'GCSE, A-Level & Oxbridge Prep Tutors', 'GAMSAT, UCAT, IELTS & LNAT Prep Centres'],
  AU: ['HSC, VCE, ATAR & NAPLAN Tutoring Centres', 'GAMSAT, UCAT & Selective School Coaching', 'University Academic & IELTS Tuition Centres'],
  AE: ['EmSAT, IELTS, SAT & AP Coaching Centers', 'British IGCSE / IB & CBSE Tuition Centers', 'Medical, Engineering & ACCA / CPA Prep Institutes'],
  default: ['Competitive Exam Coaching Centers', 'Academic Tuition & Tutoring Centers', 'Test Prep & Language Coaching Academies']
};

module.exports = {
  EDU_COMMON_NOISE_RE,
  EDU_STRICT_ALL_RE,
  EDU_INSTITUTIONS_SUBS_BY_COUNTRY,
  SCHOOLS_SUBS_BY_COUNTRY,
  PRESCHOOLS_SUBS_BY_COUNTRY,
  RESIDENTIAL_GOVT_SCHOOLS_SUBS_BY_COUNTRY,
  COLLEGES_SUBS_BY_COUNTRY,
  INTERMEDIATE_PU_SUBS_BY_COUNTRY,
  ITI_VOCATIONAL_SUBS_BY_COUNTRY,
  TEACHER_TRAINING_SUBS_BY_COUNTRY,
  AGRI_VET_SUBS_BY_COUNTRY,
  DESIGN_MEDIA_ARTS_SUBS_BY_COUNTRY,
  SPECIAL_ED_SUBS_BY_COUNTRY,
  RELIGIOUS_SEMINARIES_SUBS_BY_COUNTRY,
  COACHING_SUBS_BY_COUNTRY
};
