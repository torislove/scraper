'use strict';

/**
 * server/src/taxonomy/universalBrain.js
 * SQLite FTS5 — Universal Taxonomy Brain.
 * Disk-backed, ~20 MB RAM, zero boot delay, sub-5ms resolution.
 * Replaces the old Orama in-memory version (which would blow 1 GB Railway RAM at 555k villages).
 *
 * Architecture:
 *  - SQLite FTS5 trigram tokenizer → native typo tolerance (no Levenshtein overhead)
 *  - Exact alias match checked first (zero SQL overhead)
 *  - FTS5 MATCH fallback: handles "phtographers" → photography, "borewel" → borewell etc.
 *  - brain.sqlite persisted to server/db/ and reused on restarts
 *  - resolveQuerySync(raw, cc) → { key, label, sector, subvectors, … } (fully synchronous)
 *  - resolveQuery(raw, cc) → same, wrapped in Promise for drop-in async compat
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const eduSubs = require('./educationSubcategories');
const secExp = require('./sectorExpansionSubs');
const { TRAVEL_TOURISM_SUBS_BY_COUNTRY, VETERINARY_SUBS_BY_COUNTRY } = require('./umbrellaSubs');
const { HOSPITAL_SUBS_BY_COUNTRY } = require('./umbrellas');
const { TRENDING_5_COUNTRY_NICHES } = require('./trendingNiches');
const { EXPANDED_UMBRELLAS } = require('./expandedUmbrellas');

// ─── 1. MASTER ENTRY TABLE ────────────────────────────────────────────────────
// { key, label, sector, intentType, aliases[], subvectors{CC, default} }
const MASTER_ENTRIES = [

  // ══ HEALTHCARE ════════════════════════════════════════════════════════════
  { key: 'hospitals', sector: 'healthcare', intentType: 'service',
    label: 'Hospitals, Multi-Specialty & Medical Centers',
    aliases: ['hospital','hospitals','nursing home','nursing homes','medical center','medicity','health center','multi speciality hospital','super speciality hospital','general hospital','trauma hospital','private hospital','krankenhaus','hopital'],
    subvectors: HOSPITAL_SUBS_BY_COUNTRY
  },

  { key: 'clinics', sector: 'healthcare', intentType: 'service',
    label: 'Clinics & Doctors',
    aliases: ['clinic','clinics','doctor','doctors','physician','physicians','polyclinic','medical clinic','gp','general practitioner','arzt','medecin'],
    subvectors: { IN: ['General Physicians & Family Doctors','Internal Medicine Specialists','Orthopedic Doctors & Bone Specialists','Cardiologists & Heart Specialists','Dermatologists & Skin Specialists','Gynecologists & Obstetricians','Pediatricians & Neonatologists','Neurologists & Brain Specialists','Neurosurgeons & Spine Surgeons','Ophthalmologists & Eye Doctors','ENT Specialists (Ear Nose Throat)','Gastroenterologists & Liver Doctors','Urologists & Andrologists','Oncologists & Cancer Specialists','Diabetologists & Endocrinologists','Pulmonologists & Chest Physicians','Nephrologists & Kidney Doctors','Psychiatrists & Mental Health Doctors','General & Laparoscopic Surgeons','Plastic, Burns & Cosmetic Surgeons','Rheumatologists & Arthritis Doctors','Fertility, IVF & Infertility Doctors','Physiotherapists & Rehab Specialists','Ayurveda & Homeopathy Doctors','Dietitians & Clinical Nutritionists'], default: ['General Physicians & Family Doctors','Orthopedic Specialists','Cardiologists','Dermatologists','Gynecologists & Obstetricians','Pediatricians','Neurologists & Neurosurgeons','Ophthalmologists','ENT Specialists','Gastroenterologists','Urologists & Andrologists','Oncologists','Endocrinologists & Diabetologists','Pulmonologists','Nephrologists','Psychiatrists & Psychologists','General & Cosmetic Surgeons','Rheumatologists','Physiotherapists & Dietitians'] }
  },

  { key: 'dental', sector: 'healthcare', intentType: 'service',
    label: 'Dental Clinics & Hospitals',
    aliases: ['dental','dentist','dentists','dental doctors','dental doctor','dentist doctor','dentist doctors','dental surgeons','dental surgeon','dental clinic','dental clinics','dental hospital','dental hospitals','teeth','tooth','orthodontist','braces','implant','root canal','zahnartz','dentiste'],
    subvectors: { IN: ['Dental Clinics & Orthodontists','Dental Hospitals & Implant Centers','Root Canal & Cosmetic Dentistry','Pediatric Dental Specialists','Smile Care & Whitening Clinics'], default: ['Dental Clinics & Orthodontists','Dental Implant Centers','Root Canal Specialists','Cosmetic & Smile Dentistry'] }
  },

  { key: 'eye_hospital', sector: 'healthcare', intentType: 'service',
    label: 'Eye Hospitals & Ophthalmologists',
    aliases: ['eye hospital','eye clinic','netralayam','netralaya','netralayas','ophthalmologist','optometrist','lasik','cataract','eye care'],
    subvectors: { IN: ['Eye Hospitals & Laser Centers','Ophthalmology & Cataract Clinics','Retina & Eye Care Centers','Netralayam & Eye Centers'], default: ['Eye Hospitals & Laser Centers','Ophthalmology & Cataract Clinics','Retina Specialists','Lasik Surgery Centers'] }
  },

  { key: 'pharmacies', sector: 'healthcare', intentType: 'service',
    label: 'Pharmacies & Medical Stores',
    aliases: ['pharmacy','pharmacies','chemist','chemists','medical store','medical shop','drug store','medicine shop','dawa khana','dawakhana','apotheke','pharmacie'],
    subvectors: { IN: ['Retail Medical Stores & Chemists','24/7 Apollo / MedPlus Pharmacies','Surgical & Medical Supply Stores','Ayurvedic & Homeopathy Pharmacies'], default: ['Retail Pharmacies & Chemists','24/7 Pharmacies','Surgical & Medical Supply Stores'] }
  },

  { key: 'diagnostics', sector: 'healthcare', intentType: 'service',
    label: 'Diagnostic Labs & Scan Centers',
    aliases: ['diagnostic','diagnostics','diagnostic center','scan center','scan centre','pathology','lab','blood test','mri','ct scan','x-ray','ultrasound','radiology','imaging center'],
    subvectors: { IN: ['Blood Test & Pathology Labs','MRI & CT Scan Centers','Ultrasound & Radiology Centers','Full Body Checkup Labs','Home Sample Collection Services'], default: ['Pathology & Blood Test Labs','MRI & CT Scan Centers','Radiology & Imaging Centers'] }
  },

  { key: 'ayurveda', sector: 'healthcare', intentType: 'service',
    label: 'Ayurvedic & Homeopathic Clinics',
    aliases: ['ayurveda','ayurvedic','homeopathy','homeopathic','naturopathy','panchakarma','ayurved','siddha','unani','alternative medicine'],
    subvectors: { IN: ['Ayurvedic Clinics & Panchakarma Centers','Homeopathic Clinics','Naturopathy & Wellness Centers'], default: ['Ayurvedic & Naturopathy Clinics','Homeopathic Clinics','Traditional Medicine Centers'] }
  },

  // ══ EDUCATION (India State-Wide & All-Country Complete Matrix) ════════════
  { key: 'educational_institutions', sector: 'education', intentType: 'venue',
    label: 'Educational Institutions (All Schools, +2/PU, Colleges & Institutes)',
    aliases: ['education','educational institution','educational institutions','educational institute','educational institutes','education center','education centre','education centers','all schools and colleges','schools and colleges','bildungswesen','enseignement'],
    strictFilterRe: eduSubs.EDU_STRICT_ALL_RE,
    rejectRe: eduSubs.EDU_COMMON_NOISE_RE,
    subvectors: eduSubs.EDU_INSTITUTIONS_SUBS_BY_COUNTRY
  },

  { key: 'schools', sector: 'education', intentType: 'venue',
    label: 'Schools & K-12 Education (All Boards & State Systems)',
    aliases: ['school','schools','high school','high schools','primary school','primary schools','secondary school','secondary schools','senior secondary school','higher secondary school','higher secondary schools','hss','cbse school','cbse schools','icse school','icse schools','ib school','cambridge school','international school','international schools','convent school','vidyalaya','vidyalayas','public school','state board school','matriculation school','zphs','mpps','lp school','up school','vhse','kumar shala','kanya shala','patha bhavan','sarvodaya vidyalaya','adarsha vidyalaya','english medium school','schule','ecole','gymnasium','lycee'],
    subvectors: eduSubs.SCHOOLS_SUBS_BY_COUNTRY
  },

  { key: 'preschools', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Preschools, Play Schools, Montessori & Nurseries',
    aliases: ['preschool','preschools','pre school','pre schools','playschool','playschools','play school','play schools','kindergarten','kindergartens','montessori','daycare','day care','creche','anganwadi','balvatika','early learning center','early childhood','pre-k','eyfs nursery','kindy','kita','maternelle'],
    subvectors: eduSubs.PRESCHOOLS_SUBS_BY_COUNTRY
  },

  { key: 'residential_govt_schools', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Central, Sainik, Navodaya & State Model Residential Schools',
    aliases: ['kendriya vidyalaya','kendriya vidyalayas','kv school','jawahar navodaya vidyalaya','navodaya vidyalaya','navodaya','jnv','sainik school','sainik schools','military school','army public school','air force school','eklavya school','emrs','kasturba gandhi balika vidyalaya','kgbv','apreis','tsreis','gurukulam','murarji desai school','morarji desai school','sarvodaya vidyalaya','rpvv','cm rise school','swami atmanand school','sages','odisha adarsha vidyalaya','oav','ashram shala','ashram school','model sanskriti school','meritorious school','residential school','boarding school'],
    subvectors: eduSubs.RESIDENTIAL_GOVT_SCHOOLS_SUBS_BY_COUNTRY
  },

  { key: 'colleges', sector: 'education', intentType: 'venue',
    label: 'Colleges & Universities (All Disciplines)',
    aliases: ['college','colleges','university','universities','central university','state university','deemed university','private university','autonomous college','govt college','government college','tafe','higher education','hochschule','universite'],
    subvectors: eduSubs.COLLEGES_SUBS_BY_COUNTRY
  },

  { key: 'intermediate_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Intermediate, PU, Junior & +2 Colleges',
    aliases: ['intermediate college','intermediate colleges','junior college','junior colleges','pu college','pu colleges','pre university college','pre-university college','puc college','inter college','inter colleges','rajkiya inter college','gic','ggic','+2 college','+2 colleges','plus two college','plus two colleges','fyjc','syjc','vhse','vhse school','intermediate education','sixth form college','jc college','inter collge','inter collegs','intermediate collges','junior collges','pu collges'],
    strictFilterRe: /(intermediate|pu\s*college|pre[\s-]*university|puc\b|junior\s*college|\+2|plus\s*two|inter\s*college|fyjc|syjc|vhse|higher\s*secondary|sixth\s*form|\bgic\b|\bggic\b)/i,
    rejectRe: /(primary\s*school|elementary|kindergarten|preschool|play\s*school|daycare|nursery|engineering\s*college|medical\s*college|law\s*college|mba|b-school)/i,
    subvectors: eduSubs.INTERMEDIATE_PU_SUBS_BY_COUNTRY
  },

  { key: 'degree_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Degree Colleges (Arts, Science, Commerce, BBA & BCA)',
    aliases: ['degree college','degree colleges','arts and science college','arts and science colleges','science college','commerce college','bba college','bca college','degree and pg college','degree and pg colleges','degree college for women','degree college for men','womens college','degree collges','degree colege','govt degree college'],
    strictFilterRe: /(degree\s*college|arts\s*(&|and)\s*science|degree\s*(&|and)\s*pg|mahavidyalaya|b\.?sc|b\.?com|b\.?a\s*college|\bbba\b|\bbca\b)/i,
    rejectRe: /(primary\s*school|elementary|kindergarten|preschool|play\s*school|daycare|nursery)/i,
    subvectors: {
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

  { key: 'engineering_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Engineering, Technology, Architecture & Polytechnic Colleges',
    aliases: ['engineering college','engineering colleges','technology institute','technology institutes','btech college','btech colleges','b.tech college','m.tech college','architecture college','b.arch college','polytechnic','polytechnic college','polytechnic colleges','polytechnic institute','polytecnic college','iit','nit','iiit','engineering collges'],
    strictFilterRe: /(engineering|technology\s*institute|polytechnic|b\.?tech|m\.?tech|b\.?arch|architecture\s*college|\biit\b|\bnit\b|\biiit\b|institute\s*of\s*technology)/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|pu\s*college)/i,
    subvectors: {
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

  { key: 'medical_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Medical Colleges & Teaching Hospitals (MBBS / MD / AIIMS)',
    aliases: ['medical college','medical colleges','medical school','medical schools','mbbs college','govt medical college','government medical college','aiims','medical university','physiotherapy college','bpt college','paramedical college','paramedical institute'],
    strictFilterRe: /(medical\s*(?:college|school|institute|university)|mbbs|aiims|paramedical|physiotherapy\s*college|allied\s*health\s*(?:college|school))/i,
    rejectRe: /(primary\s*school|elementary|preschool|intermediate\s*college|junior\s*college|pu\s*college|nursing\s*school|pharmacy\s*shop)/i,
    subvectors: {
      IN: [
        'Medical Colleges & Teaching Hospitals (MBBS / NMC / AIIMS)',
        'Govt Medical Colleges',
        'Private Medical Colleges & Deemed Medical Universities',
        'Physiotherapy (BPT / MPT) & Paramedical Institutes'
      ],
      US: ['Allopathic Medical Schools (MD / LCME)', 'Osteopathic Medical Schools (DO / COCA)', 'Academic Teaching Hospitals'],
      GB: ['University Medical Schools (MBBS / GMC)', 'NHS Teaching Hospitals'],
      AU: ['University Medical Schools (MD / AMC)', 'Teaching & Clinical Schools'],
      AE: ['Medical & Health Sciences Universities (MBBS / MD)', 'Academic Health & Medical Colleges'],
      default: ['Medical Schools & Teaching Hospitals', 'Physiotherapy & Paramedical Colleges']
    }
  },

  { key: 'pharmacy_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Pharmacy Colleges & Pharmaceutical Institutes',
    aliases: ['pharmacy college','pharmacy colleges','pharmacy institute','b.pharm college','b pharm college','d.pharm','pharm.d college','pharmaceutical sciences college','school of pharmacy'],
    strictFilterRe: /(pharmacy\s*(?:college|school|institute|university)|pharmaceutical\s*(?:sciences|college|institute)|b\.?\s*pharm|d\.?\s*pharm|pharm\.?\s*d)/i,
    rejectRe: /(medical\s*store|chemist\b|druggist|apollo\s*pharmacy|medplus|primary\s*school|intermediate\s*college)/i,
    subvectors: {
      IN: ['Pharmacy Colleges (B.Pharm / M.Pharm / PCI)', 'D.Pharm & Pharm.D Institutes', 'Government & University Pharmacy Faculties'],
      US: ['Colleges & Schools of Pharmacy (PharmD / ACPE)'],
      GB: ['Schools of Pharmacy (MPharm / GPhC)'],
      AU: ['Schools of Pharmacy (BPharm / APC)'],
      AE: ['Colleges of Pharmacy (BPharm / CAA)'],
      default: ['Pharmacy Colleges & Schools of Pharmacy']
    }
  },

  { key: 'nursing_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Nursing Colleges & GNM / ANM Nursing Schools',
    aliases: ['nursing college','nursing colleges','nursing school','nursing schools','bsc nursing college','b.sc nursing','gnm nursing','anm nursing','college of nursing','school of nursing'],
    strictFilterRe: /(nursing\s*(?:college|school|institute|academy)|college\s*of\s*nursing|school\s*of\s*nursing|gnm\b|anm\b|midwifery)/i,
    rejectRe: /(old\s*age\s*home|elderly\s*care|home\s*nursing\s*service|primary\s*school|intermediate\s*college)/i,
    subvectors: {
      IN: ['B.Sc Nursing & M.Sc Nursing Colleges (INC)', 'GNM & ANM Nursing Schools', 'Government Colleges of Nursing'],
      US: ['Schools & Colleges of Nursing (BSN / ADN / CCNE)'],
      GB: ['University Schools of Nursing & Midwifery (NMC)'],
      AU: ['University Nursing Schools & TAFE Nursing'],
      AE: ['Colleges of Nursing & Midwifery'],
      default: ['Nursing Colleges & Midwifery Schools']
    }
  },

  { key: 'dental_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Dental Colleges & Dental Hospitals (BDS / MDS)',
    aliases: ['dental college','dental colleges','dental school','dental schools','bds college','mds college','college of dental sciences'],
    strictFilterRe: /(dental\s*(?:college|school|institute|sciences)|college\s*of\s*dental|bds\b|mds\b)/i,
    rejectRe: /(primary\s*school|intermediate\s*college|pharmacy\s*college)/i,
    subvectors: {
      IN: ['Dental Colleges & Hospitals (BDS / MDS / DCI)', 'Govt Dental Colleges'],
      default: ['Schools & Colleges of Dentistry']
    }
  },

  { key: 'ayush_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'AYUSH, Ayurveda, Homeopathy & Unani Colleges',
    aliases: ['ayush college','ayurveda college','ayurvedic college','bams college','homeopathic college','bhms college','unani college','bums college','siddha college','naturopathy college','bnys college'],
    strictFilterRe: /(ayush|ayurved\w*\s*(?:college|medical|institute)|homeopath\w*\s*(?:college|medical|institute)|unani\s*(?:college|medical)|siddha|bnys|bams\b|bhms\b|bums\b|naturopathy\s*college)/i,
    rejectRe: /(primary\s*school|intermediate\s*college|medical\s*store)/i,
    subvectors: {
      IN: ['Ayurvedic Medical Colleges (BAMS / NCISM)', 'Homeopathic Medical Colleges (BHMS / NCH)', 'Unani, Siddha & Naturopathy Colleges (BUMS / BNYS)'],
      default: ['Naturopathic & Integrative Medicine Colleges']
    }
  },

  { key: 'hotel_management_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Hotel Management, Culinary & Hospitality Colleges',
    aliases: ['hotel management college','hotel management colleges','hotel management institute','ihm','culinary college','culinary institute','hospitality college','catering college','tourism college'],
    strictFilterRe: /(hotel\s*management|hospitality\s*(?:college|institute|school)|culinary\s*(?:college|institute|academy)|ihm\b|catering\s*technology)/i,
    rejectRe: /(oyorooms|resort\b|lodge\b|primary\s*school)/i,
    subvectors: {
      IN: ['Hotel Management & Catering Technology Colleges (IHM / NCHMCT)', 'Culinary & Hospitality Management Institutes'],
      default: ['Hospitality & Culinary Arts Colleges']
    }
  },

  { key: 'mba_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'MBA, PGDM & Management Colleges',
    aliases: ['mba college','mba colleges','pgdm college','pgdm institute','management institute','management college','b-school','b school','iim','commerce college'],
    subvectors: { IN: ['MBA & PGDM Management Institutes', 'IIM & Autonomous Management Institutes', 'Executive MBA & Commerce Colleges'], default: ['MBA & PGDM Programs', 'Management & Commerce Colleges'] }
  },

  { key: 'law_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Law Colleges, NLUs & Legal Institutes',
    aliases: ['law college','law colleges','law school','law schools','law university','llb college','ba llb','national law university','nlu','legal studies'],
    subvectors: { IN: ['Law Colleges & LLB / BA LLB Institutes (BCI)', 'National Law Universities (NLU)'], default: ['Law Schools & Colleges', 'Faculties of Law'] }
  },

  { key: 'iti_vocational', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'ITI, Polytechnic & Vocational Training Colleges',
    aliases: ['iti','iti college','iti colleges','itc institute','industrial training institute','industrial training center','vocational college','vocational institute','vocational training','skill development center','nsdc','pmkvy','hotel management college','ihm','culinary college','aviation academy','merchant navy college','rto','fe college','further education college','berufsschule'],
    subvectors: eduSubs.ITI_VOCATIONAL_SUBS_BY_COUNTRY
  },

  { key: 'teacher_training_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'B.Ed, D.El.Ed, DIET & Teacher Training Colleges',
    aliases: ['b.ed college','bed college','b ed college','b.ed colleges','teacher training college','teacher training institute','d.el.ed college','deled college','diet college','btc college','ntt institute','physical education college','bped college'],
    subvectors: eduSubs.TEACHER_TRAINING_SUBS_BY_COUNTRY
  },

  { key: 'agricultural_vet_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Agricultural, Veterinary, Dairy & Fisheries Colleges',
    aliases: ['agricultural college','agriculture college','agriculture university','agri college','veterinary college','veterinary university','horticulture college','forestry college','dairy technology college','fisheries college','icar'],
    subvectors: eduSubs.AGRI_VET_SUBS_BY_COUNTRY
  },

  { key: 'design_media_arts_colleges', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Design, Fashion, Fine Arts & Media Colleges',
    aliases: ['fashion design college','fashion institute','nift','nid','design college','interior design college','fine arts college','applied arts college','film institute','mass communication college','journalism college','animation institute'],
    subvectors: eduSubs.DESIGN_MEDIA_ARTS_SUBS_BY_COUNTRY
  },

  { key: 'special_education_schools', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Special Education, Autism & Inclusive Schools',
    aliases: ['special school','special schools','special education','special education school','inclusive school','deaf and dumb school','blind school','braille school','autism school','sen school','ssp school'],
    subvectors: eduSubs.SPECIAL_ED_SUBS_BY_COUNTRY
  },

  { key: 'religious_seminaries', sector: 'education', intentType: 'venue', isParticular: true, mode: 'laser_domain_purity',
    label: 'Gurukuls, Madrasas, Sanskrit Pathshalas & Seminaries',
    aliases: ['gurukul','gurukuls','vedic pathshala','sanskrit pathshala','sanskrit mahavidyalaya','madrasa','madrasas','madarsa','darul uloom','theological seminary','seminary','bible college','monastic school'],
    subvectors: eduSubs.RELIGIOUS_SEMINARIES_SUBS_BY_COUNTRY
  },

  { key: 'coaching', sector: 'education', intentType: 'service',
    label: 'Coaching, Tuition & Exam Prep Centers',
    aliases: ['coaching','coaching center','coaching centers','coaching centre','coaching centres','tuition','tuition center','tuition centers','tutorial','tutorials','jee coaching','neet coaching','upsc','appsc','ssc coaching','bank coaching','gate coaching','cat coaching','clat coaching','ielts','gre coaching','sat prep','spoken english','abacus','coding bootcamp'],
    subvectors: eduSubs.COACHING_SUBS_BY_COUNTRY
  },

  // ══ FOOD & HOSPITALITY ════════════════════════════════════════════════════
  { key: 'restaurants', sector: 'food_dining', intentType: 'venue',
    label: 'Restaurants & Dining',
    aliases: ['restaurant','restaurants','dining','eatery','eateries','biryani house','biryani','dhaba','hotel restaurant','south indian restaurant','north indian','chinese restaurant','pizza','fast food','cafe','coffee shop','bakery','bar and restaurant','bar & restaurant','family bar and restaurant'],
    subvectors: secExp.RESTAURANTS_SUBS_BY_COUNTRY
  },

  { key: 'bars_pubs_nightlife', sector: 'food_dining', intentType: 'venue',
    label: 'Bars, Pubs, Resto-Bars & Nightlife',
    aliases: ['bar','bars','pub','pubs','resto bar','restobar','restobars','gastropub','gastropubs','cocktail bar','cocktail bars','wine bar','wine bars','sports bar','sports bars','brewery','breweries','microbrewery','microbreweries','brewpub','taproom','taprooms','lounge','lounges','lounge bar','nightclub','nightclubs','tavern','speakeasy'],
    subvectors: secExp.BARS_PUBS_SUBS_BY_COUNTRY
  },

  { key: 'tiffin_mess', sector: 'food_dining', intentType: 'service',
    label: 'Tiffin Centers, Mess & Dabba Service',
    aliases: ['tiffin','tiffin center','tiffin centre','mess','dabba service','meal delivery','home food','lunch delivery','dinner delivery','pg food','hostel mess','cloud kitchen','tiffen','tiffan'],
    subvectors: { IN: ['Tiffin Centers & Dabba Service','Mess & Hostel Meals','Cloud Kitchen & Home Delivery','Corporate Lunch Delivery'], default: ['Meal Prep & Delivery Services','Cloud Kitchen','Dabba & Home Food Delivery'] }
  },

  { key: 'sweet_shops', sector: 'food_dining', intentType: 'store',
    label: 'Sweet Shops & Mithai',
    aliases: ['sweet shop','sweet stall','mithai','mithai shop','sweets','halwa','laddu','gulab jamun','confectionery','bakery sweets','indian sweets'],
    subvectors: { IN: ['Traditional Mithai & Sweet Stalls','Dry Fruit & Ghee Sweets Outlets','Bakery & Confectionery Marts'], default: ['Sweet Shops & Confectioneries','Dessert Stores'] }
  },

  { key: 'hotels', sector: 'accommodation', intentType: 'service',
    label: 'Hotels & Accommodation',
    aliases: ['hotel','hotels','lodge','lodging','resort','motel','inn','serviced apartment','stay','accommodation','guesthouse','guest house','oyo','boutique hotel'],
    subvectors: { IN: ['Budget & Mid-Range Hotels','Business & Corporate Hotels','Resorts & Leisure Stays','OYO & Serviced Apartments'], default: ['Luxury & 5-Star Hotels','Business Hotels','Budget & Economy Hotels','Boutique & Boutique Stays'] }
  },

  { key: 'catering', sector: 'events', intentType: 'service',
    label: 'Catering Services',
    aliases: ['catering','caterer','caterers','food catering','party catering','wedding caterer','veg caterer','non veg caterer','biryani caterer','buffet catering','outdoor catering','corporate catering','birthday catering','live counter'],
    subvectors: { IN: ['Pure Veg Brahmin & Traditional Caterers','Biryani & Non-Veg Party Caterers','Buffet & Live Counter Corporate Caterers','Birthday Cake & Party Caterers','South Indian Meals & Tiffin Delivery'], default: ['Wedding & Reception Caterers','Corporate & Event Catering','Party & Buffet Catering','Private Chef Services'] }
  },

  // ══ EVENTS & CELEBRATIONS ═════════════════════════════════════════════════
  { key: 'banquet_halls', sector: 'events', intentType: 'service',
    label: 'Banquet Halls & Event Venues',
    aliases: ['banquet hall','banquet halls','function hall','function halls','marriage hall','marriage halls','kalyana mandapam','kalyana mandap','convention center','community hall','sabha hall','party hall','reception hall','wedding venue','event venue','ac hall','conference hall','shaadi hall','sabha halls','dharmasala'],
    subvectors: { IN: ['AC Kalyana Mandapams & Marriage Halls','Open Lawn & Garden Venues','Function Halls & Community Halls','Convention Centers & AC Halls','Resort Wedding & Destination Venues'], default: ['Banquet & Reception Halls','Ballrooms & Wedding Venues','Conference & Event Centres','Outdoor Wedding Venues'] }
  },

  { key: 'tent_house', sector: 'events', intentType: 'service',
    label: 'Tent House & Stage Decoration',
    aliases: ['tent house','tent houses','shamiyana','shamiana','shamiyanas','mandap decoration','stage decoration','wedding decoration','event decoration','led light rental','chair rental','table rental','generator rental','canopy rental','wedding stage','floral decoration','shamiyana rental'],
    subvectors: { IN: ['Tent House & Shamiyana Rentals','Mandap & Stage Decoration Contractors','Wedding Floral & Light Decoration','Plastic Chair & Table Rentals','Generator & LED Light Rentals'], default: ['Tent & Marquee Hire','Stage & Event Decoration','Chair & Table Rentals'] }
  },

  { key: 'photography', sector: 'media', intentType: 'service',
    label: 'Photographers, Studios & Videographers',
    aliases: ['photographer','photographers','photography','photo studio','photo studios','wedding photographer','candid photographer','videographer','videography','cinematographer','cinematography','studio photography','portrait studio','drone photography','baby photography','maternity shoot','pre wedding shoot','event photographer','birthday photographer','commercial photographer','product photography','phtographer','photographr'],
    subvectors: { IN: ['Wedding Photographers & Cinematographers','Candid Wedding Photographers','Photo & Video Studios','Pre-Wedding, Maternity & Baby Shoots','Event & Birthday Party Photographers','Commercial, Product & Fashion Photographers','Drone & Aerial Cinematographers'], US: ['Wedding & Engagement Photographers','Portrait & Headshot Studios','Commercial & Product Photographers','Event Photographers','Real Estate & Architectural Photographers'], default: ['Wedding & Event Photographers','Portrait & Studio Photographers','Commercial Photographers','Drone Photographers'] }
  },

  { key: 'events', sector: 'events', intentType: 'service',
    label: 'Event Planners & Coordinators',
    aliases: ['event planner','event planners','event management','wedding planner','wedding planners','event coordinator','birthday planner','corporate event','party planner','event organizer','event organiser'],
    subvectors: { IN: ['Wedding Planners & Event Coordinators','Corporate Event & Exhibition Organizers','Birthday & Anniversary Planners','Sound, DJ & Lighting Services','Mehendi & Bridal Styling'], default: ['Wedding & Event Planners','Corporate Event Organizers','Party Planners & Coordinators'] }
  },

  { key: 'sound_dj', sector: 'events', intentType: 'service',
    label: 'Sound, DJ & Stage Lighting',
    aliases: ['dj','dj service','dj services','sound system','sound system rental','pa system','lighting rental','stage lighting','led wall','led screen rental','band','orchestra','music band','nadaswaram'],
    subvectors: { IN: ['DJ & Sound System Services','Stage Lighting & LED Screens','Music Bands & Orchestras','Nadaswaram & Traditional Music','Sound & Light Rental for Events'], default: ['DJ & Sound Services','Stage Lighting & AV Hire','Live Music & Entertainment'] }
  },

  // ══ RETAIL & DAILY NEEDS ══════════════════════════════════════════════════
  { key: 'kirana', sector: 'retail', intentType: 'store',
    label: 'Kirana & Grocery Stores',
    aliases: ['kirana','kirna','krana','kiryana','kirana store','kirana stores','kirana shop','kirana shops','provision store','provision stores','general store','general stores','grocery store','grocery stores','departmental store','daily needs store','ration shop','fair price shop','baqala','corner shop','corner shops','milk bar','milk bars','dairy','dairies','tienda'],
    subvectors: { IN: ['Kirana & Provision Stores','General & Departmental Stores','Wholesale Grocery & Ration Dealers'], default: ['Grocery & Convenience Stores','General Stores & Supermarkets'] }
  },

  { key: 'jewellery', sector: 'retail', intentType: 'store',
    label: 'Jewellery Showrooms',
    aliases: ['jewellery','jewelry','gold shop','gold jewellery','diamond jewellery','jewellers','jeweler','bangles','silver jewellery','juwelier','bijouterie'],
    subvectors: { IN: ['Gold & Diamond Jewellery Showrooms','Traditional & Bridal Jewellery','Silver & Imitation Jewellery','Platinum & Fashion Jewellery'], default: ['Gold & Diamond Jewellers','Bridal Jewellery Showrooms','Fashion Jewellery Stores'] }
  },

  { key: 'clothing', sector: 'retail', intentType: 'store',
    label: 'Clothing & Textile Stores',
    aliases: ['clothing','clothes','garments','textile','sarees','saris','salwar','lehenga','kurtas','fashion','boutique','designer wear','readymade garments','dress shop','fashion store','apparel'],
    subvectors: { IN: ['Sarees & Ethnic Wear Showrooms','Readymade Garments & Boutiques','Designer Wear & Bridal Outfits','Kids & School Uniform Shops'], default: ['Fashion & Clothing Stores','Designer Boutiques','Sportswear & Casual Clothing'] }
  },

  { key: 'electronics', sector: 'retail', intentType: 'store', isParticular: true, mode: 'product_store_purity',
    label: 'Consumer Electronics & Gadget Stores',
    aliases: ['electronics','electronics store','electronics showroom','gadget store','home entertainment','hifi store'],
    subvectors: { IN: ['Consumer Electronics Showrooms','Audio, Home Theater & Camera Stores','Multi-Brand Electronics Megastores'], default: ['Consumer Electronics Showrooms','Audio Visual & Camera Stores','Smart Gadget Retailers'] }
  },

  { key: 'computer_it_products', sector: 'retail', intentType: 'store', isParticular: true, mode: 'product_store_purity',
    label: 'Computer, Laptop & IT Hardware Stores',
    aliases: ['computer','computers','computer shop','computer store','laptop','laptops','laptop store','gaming pc','desktop pc'],
    subvectors: { IN: ['Computer & Laptop Stores','Computer Hardware & Peripheral Shops','Gaming PC & Custom Build Stores','IT & Networking Equipment Stores'], default: ['Computer & Laptop Stores','Computer Hardware & Peripheral Shops','IT & Networking Equipment Stores'] }
  },

  { key: 'computer_repair', sector: 'retail', intentType: 'service', isParticular: true, mode: 'laser_domain_purity',
    label: 'Computer, Laptop & Printer Repair Services',
    aliases: ['computer repair','laptop repair','pc repair','macbook repair','printer repair','computer support','data recovery'],
    subvectors: { IN: ['Computer & Laptop Repair Centers','Printer & Scanner Repair Services','Chip-Level Motherboard & Data Recovery','Desktop & MacBook Service Centers'], default: ['Computer Repair Service','Laptop & MacBook Repair Centers','Printer Repair & Data Recovery','IT Support & Maintenance'] }
  },

  { key: 'mobile_phone_products', sector: 'retail', intentType: 'store', isParticular: true, mode: 'product_store_purity',
    label: 'Mobile Phone & Smartphone Stores',
    aliases: ['mobile shop','mobile store','phone shop','smartphone','mobile phone','iphone store'],
    subvectors: { IN: ['Mobile Phone & Smartphone Shops','Apple & Samsung Authorized Stores','Mobile Accessories & Dealers'], default: ['Mobile Phone & Smartphone Shops','Smartphone & Accessory Stores','Mobile Carrier Outlets'] }
  },

  { key: 'tv_appliance_products', sector: 'retail', intentType: 'store', isParticular: true, mode: 'product_store_purity',
    label: 'TV, Appliance & Home Electronics Stores',
    aliases: ['tv showroom','tv showrooms','led tv','television','televisions','appliance store','appliance stores','home appliance','home appliances','refrigerator store','washing machine'],
    subvectors: { IN: ['Electronics & Home Appliance Showrooms','TV & Home Entertainment Stores','Refrigerator & Washing Machine Dealers'], default: ['Electronics & Home Appliance Showrooms','TV & Home Entertainment Stores','Appliance Showrooms'] }
  },

  { key: 'bakery_cake_products', sector: 'retail', intentType: 'store', isParticular: true, mode: 'product_store_purity',
    label: 'Bakeries, Cake Shops & Patisseries',
    aliases: ['bakery','bakeries','cake shop','cake shops','patisserie','bäckerei','backerei','boulangerie','pastry shop'],
    subvectors: { IN: ['Cake Shops & Custom Birthday Bakeries','Artisan Bakeries & Confectioneries'], DE: ['Handwerksbäckereien','Konditoreien & Torten'], FR: ['Boulangeries Artisanales','Pâtisseries & Viennoiseries'], default: ['Bakeries & Cake Shops','Patisseries & Confectioneries'] }
  },

  { key: 'furniture', sector: 'retail', intentType: 'store',
    label: 'Furniture Showrooms & Manufacturers',
    aliases: ['furniture','sofa','bed','wardrobe','modular furniture','wooden furniture','steel furniture','office furniture','interior furniture','möbel','meubles'],
    subvectors: { IN: ['Modular Kitchen & Wardrobe Manufacturers','Wooden & Steel Furniture Showrooms','Sofa & Living Room Furniture','Office & Commercial Furniture'], default: ['Residential Furniture Showrooms','Modular Kitchen & Wardrobes','Office Furniture Stores'] }
  },

  // ══ CONSTRUCTION & HARDWARE ═══════════════════════════════════════════════
  { key: 'hardware', sector: 'construction', intentType: 'store',
    label: 'Hardware, Sanitary & Building Materials',
    aliases: ['hardware','hardware shop','hardware store','sanitary','sanitaryware','bathroom fittings','plumbing shop','ironmonger','builders merchant','building materials','pipes fittings','valves','hardware dealer','baumarkt'],
    subvectors: { IN: ['Hardware & Sanitary Stores','Plywood & Laminates Dealers','Tiles & Marbles Showrooms','Paints & Waterproofing Dealers','TMT Steel & Cement Dealers','Pipes, Fittings & Valves'], GB: ['Builders Merchants & Ironmongers','Plumbing Supplies & Merchants','Tile & Flooring Showrooms'], default: ['Hardware & Building Supplies','Plumbing & Sanitary Stores','Tiles & Flooring Showrooms'] }
  },

  { key: 'steel_cement', sector: 'construction', intentType: 'store',
    label: 'Steel, Cement & Building Material Dealers',
    aliases: ['steel','tmt steel','steel bars','cement','cement dealer','concrete','fly ash brick','building material','rod','iron','tmt bars','ready mix concrete','rmc'],
    subvectors: { IN: ['TMT Steel Bars & Rod Dealers','Cement & Ready Mix Concrete Dealers','Fly Ash Bricks & AAC Blocks','Sand, Metal & Aggregate Dealers'], default: ['Steel Dealers & Stockholders','Cement & Concrete Suppliers','Building Material Merchants'] }
  },

  { key: 'contractors', sector: 'construction', intentType: 'service',
    label: 'Building Contractors & Home Services',
    aliases: ['contractor','contractors','builder','builders','construction','civil contractor','home renovation','building contractor','tradie','general contractor'],
    subvectors: { IN: ['Building Construction Contractors','Plumbing Contractors','Electrical Contractors','AC & HVAC Repair Contractors','Waterproofing & Roofing Contractors','Painting & Interior Contractors','Carpentry & Modular Kitchen','Solar EPC Installers'], default: ['General Building Contractors','Plumbers & Plumbing Contractors','Licensed Electricians','HVAC & Air Conditioning','Roofing Contractors'] }
  },

  { key: 'plumbers', sector: 'construction', intentType: 'service',
    label: 'Plumbers & Plumbing Services',
    aliases: ['plumber','plumbers','plumbing','plumbing service','plumbing contractor','pipe repair','leaking pipe','tap repair','tap leak','toilet repair','blocked toilet','drain cleaning','blocked drain','water leak','leak detection','bathroom fitting','water tank cleaning','geyser installation','boiler repair','sewer repair','rooter','gas safe engineer','heating engineer','gasfitter','klempner','plombier'],
    subvectors: {
      IN: ['Plumbers','Plumbing Contractors','Emergency Plumbing Services','Bathroom & Kitchen Pipe Fitting','Drainage & Septic Tank Cleaning','Water Leak Detection Services'],
      US: ['Plumbers','Emergency Plumbing & Rooter','Drain Cleaning & Hydro Jetting','Water Heater & Tankless Repair','Commercial Plumbing Contractors'],
      GB: ['Plumbers & Heating Engineers','Gas Safe Boiler Repair','Emergency Drainage & Blocked Drains','Bathroom Fitters & Plumbing'],
      AU: ['Licensed Plumbers & Gasfitters','Blocked Drains & Hydro-Jetting','Hot Water System Specialists','Commercial Plumbing Contractors'],
      AE: ['Plumbing Contractors & Maintenance','MEP Plumbing Services','Drainage & Pipe Repair','Emergency Leak Repair'],
      default: ['Plumbers & Plumbing Contractors','Emergency Drain Repair','Water Heater & Boiler Repair']
    }
  },

  { key: 'electricians', sector: 'construction', intentType: 'service',
    label: 'Electricians & Electrical Contractors',
    aliases: ['electrician','electricians','electrical contractor','electrical contractors','electrical work','electrical service','electrical maintenance','wiring','house wiring','rewiring','wireman','short circuit repair','switchboard repair','switchboard fitting','mcb repair','db box repair','earthing work','ceiling fan installation','commercial electrician','residential electrician','industrial electrician','motor rewinding','panel board technician','ev charger installer','licensed electrician','master electrician','sparkie','sparkies','niceic electrician','dewa electrician','elektriker','electricien'],
    subvectors: {
      IN: ['Electricians','Electrical Contractors','Residential House Wiring & Rewiring','Commercial & Office Electrical Contractors','Electrical Panel, MCB & Switchboard Technicians','Industrial Electrical & Motor Rewinding Contractors'],
      US: ['Licensed Electricians','Electrical Contractors','Residential Wiring & Panel Upgrade','Commercial Electrical Contractors','EV Charger & Circuit Installers'],
      GB: ['NICEIC Approved Electricians','Domestic & House Rewiring Electricians','Commercial Electrical Contractors','Consumer Unit & Fuse Box Electricians'],
      AU: ['Master Electricians & Sparkies','Electrical Contractors','Residential Wiring & Switchboard Upgrades','Commercial & Strata Electricians'],
      AE: ['DEWA Approved Electricians','Electrical Contractors & MEP Wiring','Residential Villa & Apartment Electricians','Commercial Panel & Fit-Out Electricians'],
      default: ['Licensed Electricians','Electrical Contractors','Residential & Commercial Wiring','Electrical Panel & Switchboard Repair']
    }
  },

  { key: 'painters', sector: 'construction', intentType: 'service',
    label: 'Painters & Painting Contractors',
    aliases: ['painter','painters','house painter','house painters','painting','painting service','painting contractor','painting contractors','wall painting','home painting','exterior painting','texture painting','whitewash','putty work','painter and decorator','painters and decorators','decorating contractor','rangai','maler','peintre'],
    subvectors: {
      IN: ['Painting Contractors','House & Apartment Painters','Interior & Exterior Wall Painting','Texture, Putty & Waterproof Painting'],
      US: ['Painting Contractors','Residential House Painters','Commercial Painting Contractors','Interior & Exterior Painters'],
      GB: ['Painters & Decorators','Residential Decorating Contractors','Commercial Painting & Decorating','Exterior Masonry Painters'],
      AU: ['House Painters & Decorators','Residential & Commercial Painters','Exterior & Roof Painters'],
      AE: ['Villa & Apartment Painting Contractors','Commercial Fit-Out Painters','Interior Texture & Coating Painters'],
      default: ['House Painters','Painting Contractors','Interior & Exterior Painting Services']
    }
  },

  { key: 'carpenters', sector: 'construction', intentType: 'service',
    label: 'Carpenters, Joiners & Woodwork Contractors',
    aliases: ['carpenter','carpenters','carpentry','woodwork','wood worker','woodworker','furniture repair','custom woodwork','door fitting','door lock repair','wardrobe maker','kitchen carpenter','modular kitchen carpenter','joiner','joiners','cabinet maker','chippy','chippies','badhai','tischler','menuisier'],
    subvectors: {
      IN: ['Carpenters & Woodwork Services','Custom Furniture & Wardrobe Carpenters','Door, Window & Lock Carpentry Repair','Modular Kitchen & False Ceiling Carpenters'],
      US: ['Finish Carpenters & Woodworkers','Custom Cabinet Makers','Framing & Trim Carpenters','Door & Window Installation Carpenters'],
      GB: ['Carpenters & Joiners','Bespoke Joinery & Cabinet Makers','Kitchen Fitters & Door Hanging','Roof & First Fix Carpenters'],
      AU: ['Carpenters & Chippies','Custom Cabinetry & Joinery','Decking, Pergola & Framing Carpenters','Commercial Fit-Out Carpenters'],
      AE: ['Carpenters & Joinery Contractors','Custom Door & Wardrobe Carpentry','Fit-Out Woodwork & Furniture Repair'],
      default: ['Carpenters & Joiners','Custom Cabinet Makers','Furniture & Door Carpentry Services']
    }
  },

  { key: 'welders', sector: 'construction', intentType: 'service',
    label: 'Welders & Metal Fabrication Works',
    aliases: ['welder','welders','welding','welding shop','welding work','welding works','metal fabrication','steel fabrication','ms grill','gate fabrication','ss railing','truss work','tig welding','arc welding','mobile welding','lohar','grill work'],
    subvectors: {
      IN: ['Welding & Fabrication Works','MS Grill, Gate & Rolling Shutter Works','SS Railing, Balcony & Staircase Fabrication','Roofing Truss & Shed Fabrication'],
      US: ['Welding & Metal Fabrication Services','Mobile Welding & Structural Steel Repair','Custom Gate, Railing & Ironworks'],
      GB: ['Coded Welders & Metal Fabricators','Bespoke Gates, Railings & Steelwork','Mobile On-Site Welding Engineers'],
      AU: ['Licensed Welders & Metal Fabricators','Structural Steel & Gate Fabrication','Mobile Welding Services'],
      AE: ['Steel Fabrication & Welding Workshops','Aluminium, Gate & Railing Fabrication','Structural MEP Welding Contractors'],
      default: ['Welding & Metal Fabrication','Gate, Grill & Railing Works','Mobile Welding Services']
    }
  },

  { key: 'handyman', sector: 'construction', intentType: 'service',
    label: 'Handyman & Home Maintenance Services',
    aliases: ['handyman','handymen','home maintenance','property maintenance','odd jobs','home repair service','building maintenance'],
    subvectors: {
      IN: ['Home Repair & Maintenance Technicians','Building & Society Maintenance Contractors','Locksmith, Curtain & Drilling Handyman Services'],
      US: ['Handyman & Home Repair Services','Commercial Property Maintenance','Drywall, Door & Fixture Repair Handymen'],
      GB: ['Handyman & Property Maintenance','Home Odd Jobs & Flat Pack Assembly','Commercial Building Maintenance'],
      AU: ['Local Handyman & Odd Jobs','Strata & Property Maintenance Tradies','Home Repair & Installation Services'],
      AE: ['Villa & Apartment Handyman Services','MEP Home Maintenance Contracts','Snagging & Property Repair Technicians'],
      default: ['Handyman & Home Repair','Property Maintenance Services']
    }
  },

  { key: 'auto_electrical', sector: 'automotive', intentType: 'service',
    label: 'Auto Electrical, Battery & ECM Repair Services',
    aliases: ['auto electrician','auto electrical','car electrician','car electrical repair','starter alternator repair','vehicle wiring','bike electrician'],
    subvectors: {
      IN: ['Car & Bike Auto Electricians','Starter, Alternator & Wiring Repair','Car Battery & ECM Scanning Specialists'],
      US: ['Automotive Electricians','Car Electrical & Alternator Repair','Auto Diagnostic & Wiring Specialists'],
      GB: ['Auto Electricians & Vehicle Diagnostics','Car Battery, Alternator & Starter Repair'],
      AU: ['Auto Electricians & Aircon Specialists','Car Electrical & 12V Wiring Repairs'],
      AE: ['Auto Electrical & Computer Diagnostics','Car AC, Battery & Alternator Repair'],
      default: ['Auto Electricians','Car Electrical & Diagnostics']
    }
  },

  { key: 'electrical_stores', sector: 'construction', intentType: 'store',
    label: 'Electrical Goods, Wires & Lighting Stores',
    aliases: ['electrical shop','electrical shops','electrical store','electrical stores','electrical goods','electrical supplies','switchgear dealer','wire and cable dealer','led light shop','lighting showroom','havells dealer','polycab dealer','finolex dealer'],
    subvectors: {
      IN: ['Electrical Goods & Cable Stores','Lighting & Chandelier Showrooms','Inverter, Battery & Solar Dealers','Switchgear & Motor Shops'],
      US: ['Electrical Supply Houses','Lighting & Ceiling Fan Showrooms','Wire & Conduit Supply Stores'],
      GB: ['Electrical Wholesalers & Factors','Lighting Showrooms','Switchgear & Cable Merchants'],
      AU: ['Electrical Wholesalers & Trade Outlets','Lighting & Fan Showrooms'],
      AE: ['Electrical & Lighting Showrooms','Switchgear & Cable Trading Stores','LED & Chandelier Galleries'],
      default: ['Electrical Goods & Cable Stores','Lighting & Chandelier Showrooms','Switchgear & Supply Stores']
    }
  },

  { key: 'plumbing_stores', sector: 'construction', intentType: 'store',
    label: 'Sanitaryware, Pipe & Plumbing Supply Stores',
    aliases: ['plumbing store','plumbing shop','plumbing supply','sanitaryware','sanitary ware','sanitary shop','bathroom fittings','pipe dealer','pvc pipe shop','plumbers merchant','jaquar dealer','hindware dealer'],
    subvectors: {
      IN: ['Plumbing Supply Stores','Sanitaryware & Bathroom Showrooms','PVC & CPVC Pipe Dealers','Water Tank Dealers'],
      US: ['Plumbing Supply Stores','Kitchen & Bath Showrooms','Pipe & Valve Supply Houses'],
      GB: ['Plumbers Merchants','Bathroom Showrooms','Pipe & Sanitary Supply Stores'],
      AU: ['Plumbing Supplies & Trade Stores','Bathroom & Tapware Showrooms','PVC Pipe & Irrigation Stores'],
      AE: ['Sanitaryware & Bath Showrooms','Building Pipe & Valve Suppliers','Plumbing Material Trading Stores'],
      default: ['Plumbing Supply Stores','Sanitaryware & Bathroom Showrooms','Pipe & Fitting Dealers']
    }
  },

  { key: 'borewell', sector: 'construction', intentType: 'service',
    label: 'Borewell & Water Pump Services',
    aliases: ['borewell','borewells','boring','water boring','submersible pump','pump repair','water pump','motor winding','borehole','well pump','tube well','borwell','borwel','borewell contractors','borewell drilling'],
    subvectors: { IN: ['Borewell & Submersible Pump Repair','Water Pump Repair & Winding Services','Borewell Drilling Contractors'], default: ['Well Pump Repair Services','Submersible Pump Technicians'] }
  },

  { key: 'interior_design', sector: 'construction', intentType: 'service',
    label: 'Interior Designers & Decorators',
    aliases: ['interior design','interior designer','interior designers','interior decorator','interior decorators','commercial interior','commercial interior designers','modular kitchen','false ceiling','pop work','wallpaper','renovation','home renovation','office interior'],
    subvectors: { IN: ['Interior Designers & Turnkey Contractors','Modular Kitchen & Wardrobes','False Ceiling & POP Contractors','Home & Office Renovation'], default: ['Interior Design Studios','Modular Kitchen & Fit-Out','Home Renovation Contractors'] }
  },

  { key: 'waterproofing_roofing', sector: 'construction', intentType: 'service',
    label: 'Waterproofing & Roofing Contractors',
    aliases: ['waterproofing','waterproof','roofing','roof repair','terrace waterproofing','leakage repair','damp proofing','epoxy grouting','roof leak','gutter repair'],
    subvectors: { IN: ['Waterproofing Contractors','Terrace & Roof Leakage Repair','Roofing Sheet & Shed Contractors','Epoxy Grouting & Damp Proofing'], default: ['Roofing Contractors & Repair','Waterproofing & Damp Proofing','Commercial Flat Roofing'] }
  },

  { key: 'solar', sector: 'construction', intentType: 'service',
    label: 'Solar Panel Installers & EPC',
    aliases: ['solar','solar panel','rooftop solar','solar installer','solar epc','solar water heater','photovoltaic','pv system','solar company','renewable energy'],
    subvectors: { IN: ['Solar EPC Contractors','Rooftop Solar Installers','Solar Water Heater Installers','Commercial Solar Systems'], default: ['Residential Solar Installers','Commercial Solar EPC','Solar Battery Storage'] }
  },

  { key: 'paint_dealers', sector: 'construction', intentType: 'store',
    label: 'Paint, Waterproofing & Chemical Dealers',
    aliases: ['paint','paints','paint shop','paint store','paint dealer','epoxy','putty','primer','coating','wall paint','exterior paint','asian paints','dulux','nerolac','berger paints'],
    subvectors: { IN: ['Asian Paints & Brand Dealers','Waterproofing Contractors & Dealers','Epoxy & Industrial Coating','Wall Putty & Primer Dealers'], default: ['Paint Dealers & Showrooms','Waterproofing Supplies','Industrial Coating Dealers'] }
  },

  // ══ AGRI / B2B ════════════════════════════════════════════════════════════
  { key: 'rice_mills', sector: 'agri_b2b', intentType: 'b2b',
    label: 'Rice Mills & Boilers',
    aliases: ['rice mill','rice mills','boiler rice mill','rice milling','rice processing','paddy mill','raw rice','sona masuri','ponni rice','boiled rice mill'],
    subvectors: { IN: ['Rice Mills & Boilers','Paddy Processing & Milling','Raw & Boiled Rice Dealers','Rice Bran & Husk Products'], default: ['Rice Processing Mills','Grain Milling Contractors'] }
  },

  { key: 'flour_mills', sector: 'agri_b2b', intentType: 'b2b',
    label: 'Flour Mills & Dal Mills',
    aliases: ['flour mill','flour mills','dal mill','dal mills','atta mill','wheat flour mill','chakki','roller flour mill','oil mill','chekku','groundnut oil mill','cold press oil'],
    subvectors: { IN: ['Roller Flour & Wheat Mills','Dal & Pulse Processing Mills','Oil Mills & Cold Press Extractors','Cattle Feed & Poultry Feed Mills'], default: ['Flour & Grain Processing Mills','Oil Extraction Mills'] }
  },

  { key: 'turmeric_spices', sector: 'agri_b2b', intentType: 'b2b',
    label: 'Turmeric, Spices & Agri Commodity Traders',
    aliases: ['turmeric','haldi','pasupu','turmeric dealer','turmeric mill','spices','chilli','mirchi','red chilli','guntur chilli','spice merchant','mandi','apmc','agri commodity','commission agent'],
    subvectors: { IN: ['Turmeric Wholesalers & Commission Agents','Red Chilli Merchants & Exporters','Spice Processing & Polishing Mills','APMC Yard Commodity Traders'], default: ['Spice Traders & Wholesalers','Commodity Commission Agents'] }
  },

  { key: 'cold_storage', sector: 'agri_b2b', intentType: 'b2b',
    label: 'Cold Storage & Warehousing',
    aliases: ['cold storage','cold store','refrigerated warehouse','cold chain','frozen storage','warehouse','godown','storage facility'],
    subvectors: { IN: ['Agricultural Cold Storage','Fruit & Vegetable Cold Rooms','Frozen Food & Ice Plant','Commercial Warehousing & Godowns'], default: ['Cold Chain & Refrigerated Storage','Commercial Warehousing'] }
  },

  { key: 'fertilizer_agri', sector: 'agri_b2b', intentType: 'store',
    label: 'Fertilizer, Seeds & Agri Input Dealers',
    aliases: ['fertilizer','fertilisers','seeds','agri input','pesticide','insecticide','agricultural shop','farm shop','tractor','tractor showroom','agri dealer','crop protection','herbicide'],
    subvectors: { IN: ['Fertilizer & Agri Chemical Dealers','Seed & Crop Protection Shops','Tractor & Farm Equipment Dealers','Drip & Sprinkler Irrigation Systems'], default: ['Agricultural Supply Stores','Farm Equipment Dealers','Fertilizer & Crop Care'] }
  },

  { key: 'wholesale', sector: 'agri_b2b', intentType: 'b2b',
    label: 'Wholesalers & Distributors',
    aliases: ['wholesale','wholesaler','wholesalers','distributor','distributors','stockist','trader','traders','merchant','commission agent','mandi trader','cash and carry','bulk supplier'],
    subvectors: { IN: ['Wholesale Commodity Traders','Stockists & Distributors','FMCG & General Trade Distributors','Building Material Wholesalers'], default: ['Wholesale Distributors','B2B Stockists & Traders'] }
  },

  // ══ PROFESSIONAL SERVICES ══════════════════════════════════════════════════
  { key: 'lawyers', sector: 'professional', intentType: 'service',
    label: 'Lawyers & Advocates',
    aliases: ['lawyer','lawyers','advocate','advocates','attorney','attorneys','solicitor','solicitors','legal counsel','law firm','high court advocate','criminal lawyer','property lawyer','rechtsanwalt','avocat','abogado'],
    subvectors: { IN: ['High Court & Civil Advocates','Corporate & Commercial Lawyers','Property & RERA Lawyers','Family & Matrimonial Advocates','Criminal Defense Advocates','Tax & GST Advocates'], default: ['Civil & Litigation Law Firms','Corporate Lawyers','Family & Divorce Lawyers','Criminal Defense Advocates'] }
  },

  { key: 'accountants', sector: 'professional', intentType: 'service',
    label: 'Chartered Accountants & Tax Consultants',
    aliases: ['chartered accountant','chartered accountants','ca','ca firm','ca firms','cpa','cpa firm','cpa firms','accountant','accountants','auditor','auditors','tax consultant','tax consultants','tax advisor','tax advisors','gst consultant','income tax','audit','bookkeeping','steuerberater','contador'],
    subvectors: { IN: ['Chartered Accountants (CA)','GST & Income Tax Consultants','Audit & Bookkeeping Firms','Wealth & Mutual Fund Advisors'], default: ['CPA & Chartered Accountants','Tax & VAT Consultants','Audit & Bookkeeping Services'] }
  },

  { key: 'real_estate', sector: 'professional', intentType: 'service',
    label: 'Real Estate Agents & Property Developers',
    aliases: ['real estate','real estate agent','real estate agents','real estate broker','real estate agency','realtor','realtors','property','property dealer','property consultant','estate agent','estate agents','letting agent','strata manager','plots','villas','apartments','flats','house for sale','land sale','immobilien'],
    subvectors: { IN: ['Residential Real Estate Agents & Brokers','Commercial Property & Office Space Consultants','Real Estate Developers & Builders','RERA Approved Property Advisors','Plot, Land & Layout Promoters','Property Management & Rental Agencies'], default: ['Residential Real Estate Agents','Commercial Property & Office Brokers','Real Estate Developers & Builders','Property Management Companies'] }
  },

  { key: 'it_software', sector: 'professional', intentType: 'service',
    label: 'IT Companies & Software Development',
    aliases: ['software company','it company','software development','web design','app development','digital marketing','seo','erp','cloud services','saas','tech startup','it services'],
    subvectors: { IN: ['Custom Software Development','Web & App Development','Digital Marketing & SEO','ERP & Business Solutions'], default: ['Software Development Companies','Web Design & Development','Digital Marketing Agencies'] }
  },

  { key: 'architects', sector: 'professional', intentType: 'service',
    label: 'Architects & Structural Engineers',
    aliases: ['architect','architects','architectural firm','structural engineer','building designer','house design','architectural consultant','architektur','architecte'],
    subvectors: { IN: ['Residential Architects & House Designers','Commercial & Industrial Architects','Structural & Civil Engineers','Landscape & Interior Architects'], default: ['Residential Architects','Commercial Architects','Structural Engineers'] }
  },

  // ══ AUTOMOTIVE ════════════════════════════════════════════════════════════
  { key: 'automotive', sector: 'automotive', intentType: 'service',
    label: 'Car Service, Garages & Auto Repair Workshops',
    aliases: ['car service','auto repair','garage','mechanic','car workshop','automobile repair','car wash','body shop','auto service','vehicle service'],
    subvectors: { IN: ['Multi-Brand Car Service Centers','Car AC & Electrical Repairs','Body Shop & Denting-Painting','Two-Wheeler Service Garages'], default: ['General Auto Repair Shops','Car Electrical & AC Repair','Auto Body & Collision Repair'] }
  },

  { key: 'tyre_battery_shops', sector: 'automotive', intentType: 'store',
    label: 'Tyre Showrooms, Wheel Alignment & Car Battery Shops',
    aliases: ['tyre shop','tire shop','tyre showroom','tyre dealer','wheel alignment','car battery shop','battery dealer','alloy wheels'],
    subvectors: { IN: ['Tyre Dealers & Showrooms (MRF / Apollo / Bridgestone)','Wheel Alignment & Balancing Centers','Car & Bike Battery Dealers'], default: ['Tire Shops & Wheel Alignment','Car Battery & Auto Accessories'] }
  },

  { key: 'car_dealers', sector: 'automotive', intentType: 'store',
    label: 'Car & Bike Dealers & Showrooms',
    aliases: ['car dealer','car showroom','bike dealer','two wheeler dealer','maruti dealer','hyundai dealer','tata dealer','new car','used car','second hand car','pre-owned car','motorcycle dealer','scooter dealer'],
    subvectors: { IN: ['New Car & SUV Showrooms','Used & Pre-Owned Car Dealers','Two-Wheeler & Bike Showrooms','Commercial Vehicle Dealers'], default: ['New Car Dealerships','Used Car Dealers','Motorcycle & Scooter Dealers'] }
  },

  // ══ BEAUTY & WELLNESS ══════════════════════════════════════════════════════
  { key: 'salons', sector: 'beauty', intentType: 'service',
    label: 'Beauty Salons & Parlours',
    aliases: ['salon','salons','beauty salon','beauty parlour','parlour','barber','hair salon','hair cut','hair styling','unisex salon','ladies salon','gents salon','bridal makeup','makeup studio','hair care','hairdresser','coiffeur'],
    subvectors: { IN: ['Ladies Beauty Parlours & Salons','Unisex Hair Salons & Styling','Bridal Makeup & Mehendi Studios','Men\'s Grooming & Barber Shops'], default: ['Hair Salons & Stylists','Beauty Parlours','Bridal Makeup Artists','Barber Shops'] }
  },

  { key: 'spas', sector: 'beauty', intentType: 'service',
    label: 'Spas & Wellness Centers',
    aliases: ['spa','spas','wellness center','wellness centre','massage','body massage','ayurvedic massage','thai massage','jacuzzi','steam bath','detox','beauty spa'],
    subvectors: { IN: ['Ayurvedic & Kerala Massage Spas','Full Body Massage Centers','Luxury Day Spas','Wellness & Detox Centers'], default: ['Day Spas & Wellness Centers','Massage & Relaxation Spas'] }
  },

  { key: 'fitness', sector: 'beauty', intentType: 'service',
    label: 'Gyms, Fitness & Yoga Studios',
    aliases: ['gym','gyms','fitness center','fitness centre','yoga','pilates','crossfit','sports club','health club','workout','zumba','aerobics','swimming pool','martial arts'],
    subvectors: { IN: ['Gyms & Health Clubs','Yoga & Meditation Studios','CrossFit & Functional Training','Swimming Academies','Martial Arts & Karate Centers'], default: ['Gyms & Health Clubs','Yoga & Pilates Studios','CrossFit & Functional Training','Sports & Swimming Academies'] }
  },

  // ══ LOGISTICS & TRANSPORT ════════════════════════════════════════════════
  { key: 'logistics', sector: 'logistics', intentType: 'service',
    label: 'Logistics, Transport & Packers Movers',
    aliases: ['logistics','transport','packers movers','packers and movers','freight','cargo','courier','delivery','warehouse','fleet','trucking','container transport','spediteur'],
    subvectors: { IN: ['Packers & Movers','Freight & Cargo Transport','Courier & Parcel Services','Cold Chain Logistics','Commercial Fleet & Trucking'], default: ['Logistics & Freight Services','Packers & Movers','Courier & Parcel Delivery'] }
  },

  // ══ FINANCIAL ══════════════════════════════════════════════════════════════
  { key: 'insurance', sector: 'financial', intentType: 'service',
    label: 'Insurance Agents & Companies',
    aliases: ['insurance','insurance agent','life insurance','health insurance','vehicle insurance','car insurance','bike insurance','lic agent','term insurance','mediclaim'],
    subvectors: { IN: ['LIC & Life Insurance Agents','Health & Mediclaim Insurance','Vehicle & Motor Insurance','Term & Investment Plans'], default: ['Life Insurance Agents','Health Insurance Brokers','Vehicle & General Insurance'] }
  },

  { key: 'banks_finance', sector: 'financial', intentType: 'service',
    label: 'Banks, Finance & Loan Services',
    aliases: ['bank','banks','finance','loan','home loan','business loan','personal loan','microfinance','chit fund','money lender','nbfc','bank branch','atm'],
    subvectors: { IN: ['Commercial Banks & ATMs','Home & Business Loan Agents','Chit Fund & Microfinance Companies','NBFCs & Investment Companies'], default: ['Banks & Financial Institutions','Loan & Mortgage Services','Investment & Wealth Management'] }
  },

  { key: 'angel_investors', sector: 'financial', intentType: 'service',
    label: 'Angel Investors & Venture Capital',
    strictFilterRe: /(angel|venture|capital|equity|fund|invest|seed|family\s*office|syndicate|portfolio|partner|incubator|accelerator|wealth|asset\s*management|financial)/i,
    rejectRe: /(hospital|clinic|dental|dentist|eye\s*care|physio|health|nursing|maternity|pharmacy|chemist|patholog|diagnostic|doctor|medical|electric|plumb|hvac|roof|carpenter|restaurant|bakery|cafe|hotel|motel|school|college|university|automotive|car\s*repair|salon|spa|boutique|cloth|supermarket|grocery|hardware)/i,
    aliases: [
      'angel investor', 'angel investors', 'venture capital', 'venture capital firm', 'venture capital firms',
      'venture capital funds', 'seed fund', 'seed funds', 'seed capital', 'angel network', 'angel networks',
      'angel syndicate', 'angel syndicates', 'startup investor', 'startup investors', 'early stage investor',
      'private equity', 'private equity firm', 'family office', 'family offices', 'venture partner', 'venture partners'
    ],
    subvectors: {
      IN: [
        'Angel Investors & Networks (IAN, Hyderabad Angels)',
        'Early-Stage Venture Capital Funds',
        'Startup Incubator & Accelerator Mentors (T-Hub)',
        'Seed & Pre-Seed Capital Funds',
        'Private Equity & Family Offices',
        'Fintech & Tech Startup Angels'
      ],
      US: [
        'Angel Investors & AngelList Syndicates',
        'Early-Stage Venture Capital (Seed & Series A)',
        'Angel Capital Association Networks',
        'Silicon Valley & Texas Angel Groups',
        'Healthcare & Biotech Angel Backers',
        'Private Equity & Family Offices'
      ],
      GB: [
        'UK Business Angels Association (UKBAA) Members',
        'SEIS & EIS Angel Investor Syndicates',
        'London Tech Venture Capital Funds',
        'Early-Stage Startup Seed Funds',
        'Family Offices & Private Equity'
      ],
      AU: [
        'Australian Angel Investors & Syndicates (Angel Loop)',
        'Early-Stage Venture Capital (ESVCLP Funds)',
        'Sydney & Melbourne Tech Angels',
        'Startup Accelerators & Seed Funds'
      ],
      AE: [
        'Dubai Angel Investors (DAI) & Syndicates',
        'Hub71 & DIFC FinTech Hive Venture Partners',
        'Abu Dhabi & Dubai Family Offices',
        'MENA Early-Stage Venture Capital Funds',
        'Tech & AI Startup Investors'
      ],
      default: [
        'Angel Investors & Seed Syndicates',
        'Venture Capital Funds',
        'Startup Accelerators & Seed Incubators',
        'Private Equity & Family Offices'
      ]
    }
  },

  // ══ ACCOMMODATION ════════════════════════════════════════════════════════
  { key: 'pg_hostel', sector: 'accommodation', intentType: 'service',
    label: 'PG, Hostel & Rental Accommodation',
    aliases: ['pg','pg accommodation','paying guest','hostel','student hostel','bachelor accommodation','working women hostel','mens hostel','ladies hostel','rental room','room for rent','shared accommodation'],
    subvectors: { IN: ['PG Accommodation for Students & Bachelors','Working Women & Ladies Hostels','Gents & Bachelor Hostels','Furnished Rental Rooms'], default: ['Hostel & Shared Accommodation','Student Housing','Rental Rooms & Apartments'] }
  },

  // ══ HOME SERVICES ═════════════════════════════════════════════════════════
  { key: 'pest_control', sector: 'services', intentType: 'service',
    label: 'Pest Control Services',
    aliases: ['pest control','termite','cockroach','rodent','fumigation','bed bug','mosquito fogging','exterminator'],
    subvectors: { IN: ['Pest Control Services','Termite Treatment','Cockroach & Bed Bug Control','Rodent & Mosquito Fogging'], default: ['Pest Control & Exterminators','Termite Inspection & Treatment'] }
  },

  { key: 'cleaning', sector: 'services', intentType: 'service',
    label: 'Cleaning & Housekeeping Services',
    aliases: ['cleaning service','deep cleaning','housekeeping','sofa cleaning','carpet cleaning','water tank cleaning','office cleaning','janitorial','facility management'],
    subvectors: { IN: ['Home Deep Cleaning Services','Water Tank & Sump Cleaning','Sofa & Carpet Cleaning','Office & Commercial Housekeeping'], default: ['Residential Deep Cleaning','Commercial Janitorial Services','Carpet & Upholstery Cleaning'] }
  },

  { key: 'ac_repair', sector: 'services', intentType: 'service',
    label: 'AC Repair & HVAC Services',
    aliases: ['ac repair','air conditioner repair','ac service','hvac','hvac technician','split ac','split ac service','window ac','central ac','aircon','aircon mechanic','air conditioning','ac installation','ac gas refill','chiller repair','duct cleaning'],
    subvectors: {
      IN: ['AC Repair & Service Centers','Split & Window AC Installation','AC Gas Refill & AMC Services','HVAC & Commercial VRF Systems'],
      US: ['HVAC Contractors','Air Conditioning Repair & Service','Heating & Furnace Repair','Duct Cleaning & Ventilation'],
      GB: ['Air Conditioning Engineers','Commercial HVAC & Heat Pump Contractors','Ventilation & Chiller Engineers'],
      AU: ['Air Conditioning Installers & Repair','Ducted HVAC Specialists','Commercial Refrigeration & Cooling'],
      AE: ['AC Maintenance & Duct Cleaning','HVAC Chillers & VRF Contractors','District Cooling Maintenance'],
      default: ['AC Repair & Service','HVAC Contractors','Air Conditioning Installation']
    }
  },

  { key: 'appliance_repair', sector: 'services', intentType: 'service',
    label: 'Home Appliance & Electronics Repair Services',
    aliases: ['appliance repair','electronics repair','washing machine repair','refrigerator repair','fridge repair','fridge mechanic','geyser repair','water heater repair','microwave repair','ro purifier repair','water purifier repair','tv repair','led tv repair','mobile repair'],
    subvectors: { IN: ['Geyser & Water Heater Repair','Washing Machine & Fridge Repair','RO Water Purifier Repair & Service','LED TV & Electronics Repair','Home Appliance Service Centers'], default: ['Home Appliance Repair','White Goods & Electronics Repair'] }
  },

  // ══ MANUFACTURING ════════════════════════════════════════════════════════
  { key: 'manufacturing', sector: 'manufacturing', intentType: 'b2b',
    label: 'Manufacturing & Industrial Units',
    aliases: ['manufacturing','manufacturer','manufacturers','factory','factories','industrial','industries','contract manufacturing','machining','cnc','plastic','packaging','processing','engineering works','maschinenbau'],
    subvectors: { IN: ['Plastic & Polymer Manufacturing','Packaging & Printing Industries','Metal Fabrication & CNC Machining','Engineering Components & Auto Parts'], default: ['General Manufacturing Units','Metal Fabrication & Engineering','Plastic & Polymer Production'] }
  },

  { key: 'travel_tourism', sector: 'travel_tourism', intentType: 'service',
    label: 'Travel Agencies, Tour Operators & Tourist Transport',
    aliases: ['travel','travels','travel agency','travel agencies','travel agent','travel agents','tour operator','tour operators','tours and travels','holiday planner','tourism','visa agent'],
    subvectors: TRAVEL_TOURISM_SUBS_BY_COUNTRY
  },

  { key: 'financial', sector: 'financial', intentType: 'service',
    label: 'Accountants, Banking & Financial Services',
    aliases: ['financial','financial services','accountants','accounting','ca firms','cpa firms','auditors','auditing','gst consultant','income tax','tax advisor','steuerberater'],
    subvectors: secExp.FINANCIAL_SUBS_BY_COUNTRY
  },

  { key: 'retail', sector: 'retail', intentType: 'store',
    label: 'Retail, Showrooms & Commercial Stores',
    aliases: ['retail','retail store','retail stores','showroom','showrooms','commercial stores','retailers','department store','shopping mall'],
    subvectors: secExp.RETAIL_SUBS_BY_COUNTRY
  },

  { key: 'veterinary', sector: 'veterinary', intentType: 'service',
    label: 'Veterinary & Pet Care',
    aliases: ['veterinary','veterinarian','veterinarians','vet','vets','pet clinic','pet clinics','pet hospital','pet hospitals','animal hospital','animal clinic','pet care','pet grooming'],
    subvectors: VETERINARY_SUBS_BY_COUNTRY
  },

  { key: 'agriculture_agro', sector: 'agriculture', intentType: 'b2b',
    label: 'Agriculture, Agro Inputs, Mandis & Farm Machinery',
    aliases: ['agriculture','agricultural','agro','agro inputs','agri inputs','farming','farm supply','mandi','mandis','apmc','tractor dealer','irrigation','poultry farm','dairy farm'],
    subvectors: secExp.AGRICULTURE_AGRO_SUBS_BY_COUNTRY
  },
];

// Programmatically register all TRENDING_5_COUNTRY_NICHES into MASTER_ENTRIES
// using clean key/label aliases so FTS5 Search Autocomplete covers all 46 niches
// without pulling broad synonym words into unrelated sector subcategories.
for (const niche of TRENDING_5_COUNTRY_NICHES) {
  if (MASTER_ENTRIES.some((e) => e.key === niche.key)) continue;
  const spacedKey = niche.key.replace(/_/g, ' ');
  const singularKey = spacedKey.replace(/s$/i, '');
  const labelClean = String(niche.label || '').replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
  const aliasSet = new Set([spacedKey, singularKey, labelClean].filter((s) => s && s.length >= 3 && !/business\s*school/i.test(s)));
  MASTER_ENTRIES.push({
    key: niche.key,
    sector: niche.categoryFamily || 'general',
    intentType: niche.intentType || 'service',
    isParticular: true,
    mode: 'laser_domain_purity',
    label: niche.label,
    aliases: Array.from(aliasSet),
    subvectors: niche.synonyms || { default: [niche.label] },
    strictFilterRe: niche.strictFilterRe || null,
    rejectRe: niche.rejectRe || null
  });
}

for (const u of EXPANDED_UMBRELLAS) {
  if (MASTER_ENTRIES.some((e) => e.key === u.key)) continue;
  const spacedKey = u.key.replace(/_/g, ' ');
  const labelClean = String(u.label || '').replace(/\s*\([^)]*\)/g, '').trim().toLowerCase();
  const aliasSet = new Set([spacedKey, labelClean].filter((s) => s && s.length >= 3 && !/business\s*school/i.test(s)));
  MASTER_ENTRIES.push({
    key: u.key,
    sector: u.key,
    intentType: 'service',
    isGeneric: true,
    mode: 'umbrella',
    label: u.label,
    aliases: Array.from(aliasSet),
    subvectors: u.subcategoriesByCountry,
    strictFilterRe: u.strictFilterRe || null,
    rejectRe: u.rejectRe || null
  });
}

// ─── 2. ALIAS MAP (for O(1) exact lookup, no SQL needed) ─────────────────────
const _aliasMap = new Map();
for (const e of MASTER_ENTRIES) {
  const keys = [e.key, e.label.toLowerCase(), ...e.aliases];
  for (const a of keys) {
    const k = a.toLowerCase().trim();
    if (!_aliasMap.has(k)) _aliasMap.set(k, e);
  }
}

// ─── 3. SQLite FTS5 INDEX ────────────────────────────────────────────────────
const DB_PATH = path.join(__dirname, '../../db/brain.sqlite');
let _sqliteDb = null;

function _getSqliteDb() {
  if (_sqliteDb) return _sqliteDb;
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = new Database(DB_PATH);
    // FTS5 trigram tokenizer — handles partial matches and typos natively
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS taxonomy USING fts5(
        key UNINDEXED,
        label,
        aliasText,
        tokenize='trigram'
      );
      CREATE TABLE IF NOT EXISTS taxonomy_meta (k TEXT PRIMARY KEY, v TEXT);
    `);
    const crypto = require('crypto');
    const catalogHash = crypto.createHash('sha1').update(JSON.stringify(MASTER_ENTRIES.map(e => [e.key, e.label, e.aliases]))).digest('hex');
    const storedHash = db.prepare("SELECT v FROM taxonomy_meta WHERE k = 'hash'").get()?.v;
    const count = db.prepare('SELECT COUNT(*) AS n FROM taxonomy').get().n;
    if (count !== MASTER_ENTRIES.length || storedHash !== catalogHash) {
      db.exec('DELETE FROM taxonomy;');
      const insert = db.prepare('INSERT INTO taxonomy(key, label, aliasText) VALUES (?, ?, ?)');
      const insertAll = db.transaction(() => {
        for (const e of MASTER_ENTRIES) {
          const aliasText = [e.label, ...e.aliases].join(' ');
          insert.run(e.key, e.label, aliasText);
        }
        db.prepare("INSERT OR REPLACE INTO taxonomy_meta(k, v) VALUES ('hash', ?)").run(catalogHash);
      });
      insertAll();
    }
    _sqliteDb = db;
  } catch (err) {
    // FTS5 or better-sqlite3 not available — degrade gracefully (alias-only mode)
    console.warn('[universalBrain] SQLite FTS5 unavailable, using alias-only mode:', err.message);
  }
  return _sqliteDb;
}

// Pre-build on module load (synchronous, ~1ms for 60 entries)
try { _getSqliteDb(); } catch (_) {}

// ─── 4. RESOLUTION ───────────────────────────────────────────────────────────
function _buildResult(entry, cc) {
  const subvectors = entry.subvectors[cc] || entry.subvectors.default || [];
  const isParticular = Boolean(entry.isParticular || entry.mode === 'laser_domain_purity');
  return {
    key: entry.key,
    label: entry.label,
    sector: entry.sector,
    intentType: entry.intentType,
    isGeneric: !isParticular,
    isParticular,
    mode: isParticular ? 'laser_domain_purity' : 'umbrella',
    countryCode: cc,
    subvectors,
    strictFilterRe: entry.strictFilterRe || null,
    rejectRe: entry.rejectRe || null,
  };
}

/**
 * resolveQuerySync(rawQuery, countryCode = 'IN')
 * Fully synchronous. Returns best matched entry with country-localized subvectors.
 * Step 1: O(1) alias map lookup
 * Step 2: SQLite FTS5 trigram MATCH (handles typos like "phtographers" → photography)
 * Step 3: null
 */
const GENERIC_QUERY_MODIFIERS = new Set([
  'best', 'top', 'good', 'great', 'leading', 'famous', 'popular', 'local', 'near',
  'nearby', 'all', 'licensed', 'certified', 'private', 'govt', 'government', 'authorized',
  'verified', 'emergency', '24hr', '24x7'
]);

function resolveQuerySync(rawQuery = '', countryCode = 'IN') {
  const cc = String(countryCode || 'IN').toUpperCase();
  const clean = String(rawQuery || '').trim().toLowerCase();
  if (!clean || clean.length < 2) return null;

  // Strip location suffix ONLY on full-word prepositions + whitespace ("photographers in guntur", NOT "commercial interior")
  const categoryPart = clean.replace(/\s+(?:in|near|at|around|on(?!\s+(?:rent|hire|lease|sale|emi|installment\w*|credit|cash|demand|call|wheels|site|board|line|hold|time|gold|jewellery|jewelry|property)\b))\s+[\w\s,.-]+$/i, '').trim();
  const term = categoryPart || clean;
  const termWords = term.split(/\s+/).filter(Boolean);
  const coreWords = termWords.filter((w) => !GENERIC_QUERY_MODIFIERS.has(w));
  const coreTerm = (coreWords.length ? coreWords : termWords).join(' ');

  // Step 1: exact alias map (zero overhead)
  const exactEntry = _aliasMap.get(term) || _aliasMap.get(coreTerm);
  if (exactEntry) return _buildResult(exactEntry, cc);

  // Step 1b: word-boundary partial/phrase match while preventing qualified containers
  // (e.g. "business schools" / "driving schools" / "culinary schools" must NOT collapse into K-12 "schools")
  const UNCATALOGED_QUALIFIER_CONTAINER_RE = /\b(schools?|colleges?|universit(?:y|ies)|institutes?|academ(?:y|ies))\b/i;
  {
    let bestEntry = null;
    let bestLen = 0;
    let bestTokens = 0;
    const isMultiWordContainerQuery = coreWords.length >= 2 && UNCATALOGED_QUALIFIER_CONTAINER_RE.test(coreTerm);
    for (const [alias, entry] of _aliasMap) {
      if (alias.length < 3) continue;
      if (coreWords.length >= 2 && !alias.includes(' ') && isMultiWordContainerQuery) continue;
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryHit = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'i').test(coreTerm);
      if (boundaryHit) {
        const aliasTokens = alias.split(/\s+/).length;
        // Skip bare 1-word matches when user typed a multi-word store vs service modifier conflict
        if (coreWords.length >= 2 && aliasTokens === 1) {
          const isStoreQuery = /\b(?:stores?|shops?|showrooms?|dealers?|suppliers?|wholesalers?|merchants?|goods|fittings|materials)\b/i.test(coreTerm);
          const isServiceQuery = /\b(?:repair|service|services|contractor|contractors|technician|installer|maintenance|wiring|leak|fitting)\b/i.test(coreTerm);
          if (isStoreQuery && entry.intentType === 'service') continue;
          if (isServiceQuery && entry.intentType === 'store') continue;
        }
        if (aliasTokens > bestTokens || (aliasTokens === bestTokens && alias.length > bestLen)) {
          bestTokens = aliasTokens;
          bestLen = alias.length;
          bestEntry = entry;
        }
      }
    }
    if (bestEntry && (coreWords.length <= 1 || bestTokens >= 2 || bestLen >= 5)) {
      return _buildResult(bestEntry, cc);
    }
  }

  // Step 2: SQLite FTS5 trigram match — normalize typos & query per-token OR/AND safely
  const db = _getSqliteDb();
  if (db && coreTerm.length >= 4) {
    try {
      const ftsTokens = coreWords
        .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, '').trim())
        .filter((w) => w.length >= 3);
      if (ftsTokens.length > 0) {
        const ftsExpr = ftsTokens.map((t) => `"${t}"`).join(' OR ');
        const rows = db.prepare('SELECT key FROM taxonomy WHERE taxonomy MATCH ? ORDER BY rank LIMIT 5').all(ftsExpr);
        for (const row of rows) {
          const entry = MASTER_ENTRIES.find((e) => e.key === row.key);
          if (!entry) continue;
          const hay = `${entry.label || ''} ${(entry.aliases || []).join(' ')} ${(entry.subvectors?.default || []).join(' ')}`.toLowerCase();
          const allMatch = coreWords.every((w) => {
            if (w.length < 3 || hay.includes(w)) return true;
            const pLen = Math.min(4, w.length);
            return hay.split(/[^a-z0-9]+/).some((hw) => hw.length >= 4 && Math.abs(hw.length - w.length) <= 1 && hw.startsWith(w.slice(0, pLen)));
          });
          if (allMatch) return _buildResult(entry, cc);
        }
      }
    } catch (err) {
      console.warn('[universalBrain] FTS5 query error:', err?.message || err);
    }
  }

  return null;
}

/**
 * resolveQuery(rawQuery, countryCode) — async wrapper for drop-in compat
 */
async function resolveQuery(rawQuery = '', countryCode = 'IN') {
  return resolveQuerySync(rawQuery, countryCode);
}

module.exports = { resolveQuery, resolveQuerySync, MASTER_ENTRIES };
