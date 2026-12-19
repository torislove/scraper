'use strict';

/**
 * server/src/taxonomy/specialists.js
 * All 16 Medical Doctor & Allied Specialist Definitions across 11 Nations
 * with strict non-bleed domain anchors & localized synonyms.
 */

const DOCTOR_16_BY_COUNTRY = {
  DE: [
    'Allgemeinmedizin & Hausärzte', 'Orthopäden & Unfallchirurgie', 'Kardiologen & Herzpraxen',
    'Hautärzte & Dermatologie', 'Frauenärzte & Gynäkologie', 'Kinderärzte & Pädiatrie',
    'Neurologen & Neurochirurgie', 'Augenärzte & Augenheilkunde', 'HNO-Ärzte',
    'Gastroenterologie & Innere Medizin', 'Urologen', 'Onkologie & Krebszentren',
    'Diabetologie & Endokrinologie', 'Lungenärzte & Pneumologie', 'Nephrologie & Dialyse',
    'Psychiatrie & Psychotherapie', 'Allgemeinchirurgie & Gefäßchirurgie', 'Rheumatologie & Schmerztherapie',
    'Physiotherapie & Rehabilitation', 'Ernährungsberatung & Homöopathie'
  ],
  FR: [
    'Médecins Généralistes', 'Chirurgiens Orthopédistes', 'Cardiologues',
    'Dermatologues', 'Gynécologues Obstétriciens', 'Pédiatres',
    'Neurologues & Neurochirurgiens', 'Ophtalmologues', 'Médecins ORL',
    'Gastro-Entérologues', 'Urologues', 'Oncologues',
    'Diabétologues & Endocrinologues', 'Pneumologues', 'Néphrologues',
    'Psychiatres & Psychothérapeutes', 'Chirurgiens Plasticiens & Esthétiques', 'Rhumatologues',
    'Kinésithérapeutes & Ostéopathes', 'Nutritionnistes & Allergologues'
  ],
  GB: [
    'General Practitioners & Private GPs', 'Orthopaedic Surgeons & Bone Specialists', 'Cardiologists & Heart Specialists',
    'Dermatologists & Skin Specialists', 'Gynaecologists & Obstetricians', 'Paediatricians & Child Doctors',
    'Neurologists & Neurosurgeons', 'Ophthalmologists & Eye Doctors', 'ENT Consultants & Otolaryngologists',
    'Gastroenterologists & Hepatologists', 'Urologists & Andrologists', 'Oncologists & Cancer Specialists',
    'Endocrinologists & Diabetes Doctors', 'Respiratory & Chest Physicians', 'Nephrologists & Renal Consultants',
    'Psychiatrists & Clinical Psychologists', 'General & Laparoscopic Surgeons', 'Plastic & Cosmetic Surgeons',
    'Rheumatologists & Pain Specialists', 'Haematologists & Immunologists', 'Physiotherapists & Osteopaths',
    'Sports Medicine & Rehabilitation Doctors', 'Allergists & Sleep Specialists', 'Dietitians & Nutritionists',
    'Geriatricians & Elderly Care Doctors', 'Vascular & Bariatric Surgeons', 'Fertility & IVF Doctors'
  ],
  IN: [
    'General Physicians & Family Doctors', 'Internal Medicine Specialists', 'Orthopedic Doctors & Bone Specialists',
    'Cardiologists & Heart Specialists', 'Dermatologists & Skin Specialists', 'Gynecologists & Obstetricians',
    'Pediatricians & Neonatologists', 'Neurologists & Brain Specialists', 'Neurosurgeons & Spine Surgeons',
    'Ophthalmologists & Eye Doctors', 'ENT Specialists (Ear Nose Throat)', 'Gastroenterologists & Liver Doctors',
    'Urologists & Andrologists', 'Oncologists & Cancer Specialists', 'Diabetologists & Endocrinologists',
    'Pulmonologists & Chest Physicians', 'Nephrologists & Kidney Doctors', 'Psychiatrists & Mental Health Doctors',
    'General & Laparoscopic Surgeons', 'Plastic, Burns & Cosmetic Surgeons', 'Bariatric & Vascular Surgeons',
    'Pediatric Surgeons', 'Rheumatologists & Arthritis Doctors', 'Hematologists & Immunologists',
    'Fertility, IVF & Infertility Doctors', 'Sexologists & Andrology Doctors', 'Dentists & Orthodontists',
    'Endodontists & Prosthodontists', 'Periodontists & Oral Surgeons', 'Physiotherapists & Rehab Specialists',
    'Ayurveda Doctors & Panchakarma Clinics', 'Homeopathy Doctors & Clinics', 'Naturopathy, Siddha & Unani Doctors',
    'Dietitians & Clinical Nutritionists', 'Clinical Psychologists & Therapists', 'Speech Therapists & Audiologists',
    'Pain Management & Sports Medicine Doctors', 'Allergists & Asthma Specialists', 'Geriatricians & Preventive Doctors',
    'Radiologists, Pathologists & Anesthesiologists'
  ],
  US: [
    'Primary Care & Family Medicine Physicians', 'Internal Medicine Doctors', 'Orthopedic Surgeons & Sports Medicine',
    'Cardiologists & Electrophysiologists', 'Dermatologists & Mohs Surgeons', 'OB-GYN & Maternal-Fetal Doctors',
    'Pediatricians & Neonatologists', 'Neurologists & Neurosurgeons', 'Ophthalmologists & Retina Specialists',
    'Otolaryngologists & ENT Doctors', 'Gastroenterologists & Hepatologists', 'Urologists & Urogynecologists',
    'Oncologists & Hematologists', 'Endocrinologists & Diabetes Doctors', 'Pulmonologists & Critical Care Doctors',
    'Nephrologists & Hypertension Doctors', 'Psychiatrists & Addiction Specialists', 'General, Robotic & Bariatric Surgeons',
    'Plastic & Reconstructive Surgeons', 'Vascular & Colorectal Surgeons', 'Rheumatologists & Immunologists',
    'Allergists & Asthma Doctors', 'Physical Medicine & Pain Management Doctors', 'Podiatrists & Foot Surgeons',
    'Chiropractors & Physical Therapists', 'Geriatricians & Palliative Doctors', 'Registered Dietitians & Nutritionists',
    'Psychologists & Behavioral Therapists', 'Reproductive Endocrinologists & IVF Doctors', 'Radiologists, Pathologists & Anesthesiologists'
  ],
  AE: [
    'General Practitioners & Family Medicine Doctors', 'Internal Medicine Consultants', 'Orthopedic Specialists & Surgeons',
    'Cardiologists & Interventional Heart Doctors', 'Dermatologists & Aesthetic Doctors', 'Obstetrics & Gynecology Specialists',
    'Pediatricians & Neonatology Doctors', 'Neurologists & Neurosurgeons', 'Ophthalmologists & LASIK Surgeons',
    'ENT Specialists & Sinus Surgeons', 'Gastroenterologists & Endoscopy Doctors', 'Urologists & Andrologists',
    'Oncologists & Hematology Consultants', 'Endocrinologists & Diabetologists', 'Pulmonologists & Sleep Medicine Doctors',
    'Nephrologists & Dialysis Consultants', 'Psychiatrists & Behavioral Health Doctors', 'General, Laparoscopic & Bariatric Surgeons',
    'Plastic & Cosmetic Surgery Consultants', 'Rheumatologists & Sports Medicine Doctors', 'Fertility & IVF Doctors',
    'Dentists, Orthodontists & Prosthodontists', 'Physiotherapists & Chiropractors', 'Dietitians & Clinical Nutritionists',
    'Homeopathy, Ayurveda & Holistic Doctors'
  ],
  default: [
    'General Physicians & Family Doctors', 'Internal Medicine Specialists', 'Orthopedic Doctors & Bone Surgeons',
    'Cardiologists & Heart Specialists', 'Dermatologists & Skin Clinics', 'Gynecologists & Obstetricians',
    'Pediatricians & Child Specialists', 'Neurologists & Neurosurgeons', 'Ophthalmologists & Eye Doctors',
    'ENT Specialists (Ear Nose Throat)', 'Gastroenterologists & Liver Doctors', 'Urologists & Andrologists',
    'Oncologists & Cancer Specialists', 'Diabetologists & Endocrinologists', 'Pulmonologists & Chest Physicians',
    'Nephrologists & Dialysis Doctors', 'Psychiatrists & Psychologists', 'General & Laparoscopic Surgeons',
    'Plastic & Cosmetic Surgeons', 'Rheumatologists & Arthritis Doctors', 'Fertility & IVF Specialists',
    'Allergists & Pain Management Doctors', 'Physiotherapists & Chiropractors', 'Dietitians & Nutritionists',
    'Ayurveda & Homeopathy Doctors'
  ]
};
DOCTOR_16_BY_COUNTRY.IE = DOCTOR_16_BY_COUNTRY.GB;
DOCTOR_16_BY_COUNTRY.AU = DOCTOR_16_BY_COUNTRY.GB;
DOCTOR_16_BY_COUNTRY.NZ = DOCTOR_16_BY_COUNTRY.GB;
DOCTOR_16_BY_COUNTRY.CA = DOCTOR_16_BY_COUNTRY.US;
DOCTOR_16_BY_COUNTRY.SG = [
  'GP Clinics & Family Medicine Doctors', 'Internal Medicine Physicians', 'Orthopaedic Surgeons & Sports Medicine',
  'Cardiologists & Heart Specialists', 'Dermatologists & Aesthetic Clinics', 'Obstetricians & Gynaecologists',
  'Paediatricians & Child Specialists', 'Neurologists & Neurosurgeons', 'Ophthalmologists & LASIK Eye Doctors',
  'ENT Surgeons & Sinus Specialists', 'Gastroenterologists & Liver Doctors', 'Urologists & Andrologists',
  'Oncologists & Cancer Specialists', 'Endocrinologists & Diabetes Doctors', 'Respiratory & Chest Physicians',
  'Renal & Nephrology Specialists', 'Psychiatrists & Mental Wellness Doctors', 'General, Laparoscopic & Bariatric Surgeons',
  'Plastic & Reconstructive Surgeons', 'Rheumatologists & Pain Specialists', 'Fertility & IVF Specialists',
  'TCM Physicians & Acupuncture Clinics', 'Physiotherapists & Chiropractors', 'Dietitians & Nutrition Specialists'
];

const SPECIALIST_NICHES = [
  {
    key: 'general_physicians',
    patterns: [/\b(general\s*physicians?|family\s*(?:doctors?|medicine|physicians?)|internal\s*medicine|primary\s*care\s*(?:doctors?|physicians?)|general\s*practitioners?|\bgp\s*(?:doctors?|clinics?))\b/i],
    categoryFamily: 'healthcare',
    label: 'General Physicians, Family & Internal Medicine Doctors',
    strictFilterRe: /\b(general\s*physicians?|family\s*(?:doctors?|medicine|physicians?)|internal\s*medicine|primary\s*care|general\s*practitioners?|\bgps?\b|mbbs|md\s*medicine|physicians?|polyclinics?|clinics?|doctors?|medical\s*cent(?:er|re)s?)\b/i,
    rejectRe: /(veterinary|pet\s*clinic|animal|lenskart|optician|medical\s*store|chemist|pharmacy|shopping\s*mall)/i,
    synonyms: {
      IN: ['General Physicians', 'Family Medicine Doctors', 'Internal Medicine Consultants', 'MBBS & MD Medicine Clinics'],
      US: ['Primary Care Physicians', 'Family Medicine Doctors', 'Internal Medicine Specialists', 'Walk-In Medical Doctors'],
      GB: ['Private GPs', 'General Practitioners', 'Family Doctors', 'Primary Care Medical Practices'],
      AU: ['Bulk Billing GPs', 'General Practitioners', 'Family Medical Clinics'],
      AE: ['General Practitioners', 'Family Medicine Doctors', 'Internal Medicine Consultants'],
      default: ['General Physicians', 'Family Doctors', 'Internal Medicine Specialists']
    }
  },
  {
    key: 'cardiologists',
    patterns: [/\b(cardiolog\w*|heart\s*(?:doctors?|specialists?|surgeons?|clinics?)|electrophysiolog\w*|kardiolog\w*|cardiologues?)\b/i],
    categoryFamily: 'cardiology',
    label: 'Cardiologists & Heart Specialists',
    strictFilterRe: /(cardio|heart|vascular|electrophysiolog|kardiolog|cardiologue|echo|ecg|angioplasty)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|optician|lenskart|dermatolog|orthopedic|veterinary)/i,
    synonyms: {
      DE: ['Kardiologen', 'Kardiologische Praxis', 'Herzzentrum'],
      FR: ['Cardiologues', 'Cabinet de Cardiologie'],
      default: ['Cardiologists', 'Interventional Heart Specialists', 'Echo, ECG & Cardiac Clinics', 'Heart Specialist Doctors']
    }
  },
  {
    key: 'orthopedic_doctors',
    patterns: [/\b(orthop[aeä]d\w*(?:\s*(?:doctors?|surgeons?|specialists?|clinics?|hospitals?))?|bone\s*(?:and\s*|\&\s*)?joint|joint\s*replacement|fracture\s*clinics?|unfallchirurg\w*)\b/i],
    categoryFamily: 'ortho',
    label: 'Orthopedic Doctors & Bone Surgeons',
    strictFilterRe: /(ortho|orthop[aäe]d|bone|joint|spine|arthroscop|knee|shoulder|fracture|unfallchirurg|gelenk)/i,
    rejectRe: /(dental|dentist|teeth|eye\s*hospital|optician|lenskart|maternity|fertility|gynec|pediatric|dermatolog|cardiolog|neurosurg|oncolog|canteen|cafeteria|veterinary)/i,
    synonyms: {
      DE: ['Orthopäden', 'Orthopädische Praxis', 'Facharzt für Orthopädie & Unfallchirurgie', 'Gelenkzentrum & Endoprothetik', 'Wirbelsäulenzentrum'],
      FR: ['Chirurgiens Orthopédistes', 'Orthopédistes', 'Clinique Orthopédique', 'Traumatologie & Articulations'],
      GB: ['Orthopaedic Surgeons', 'Private Orthopaedic Consultants', 'Bone & Joint Clinics', 'Knee & Hip Replacement Specialists'],
      default: ['Orthopedic Doctors', 'Orthopedic Surgeons', 'Bone & Joint Clinics', 'Joint Replacement Centers', 'Spine & Arthritis Specialists', 'Orthopedic Hospitals']
    }
  },
  {
    key: 'dermatologists',
    patterns: [/\b(dermatolog\w*|skin\s*(?:doctors?|specialists?|clinics?|care)|haut[aä]rzt\w*)\b/i],
    categoryFamily: 'dermatology',
    label: 'Dermatologists & Skin Clinics',
    strictFilterRe: /(dermatolog|skin|cosmetolog|tricholog|laser\s*skin|hautarzt|peau|allergolog)/i,
    rejectRe: /(dental|dentist|orthopedic|eye\s*hospital|optician|veterinary|beauty\s*parlour\s*men)/i,
    synonyms: {
      DE: ['Hautärzte', 'Dermatologische Praxis', 'Laser- & Hautzentrum'],
      FR: ['Dermatologues', 'Cabinet de Dermatologie'],
      default: ['Dermatologists', 'Skin Specialist Doctors', 'Laser & Dermatology Clinics', 'Trichology & Skin Care Centers']
    }
  },
  {
    key: 'neurologists',
    patterns: [/\b(neurolog\w*|neurosurgeo\w*|brain\s*(?:doctors?|specialists?|clinics?)|neurochirurg\w*)\b/i],
    categoryFamily: 'neurology',
    label: 'Neurologists & Neurosurgeons',
    strictFilterRe: /(neuro|brain|spine|epilepsy|stroke|nervenarzt)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|maternity|dermatolog|veterinary)/i,
    synonyms: {
      DE: ['Neurologen & Nervenärzte', 'Neurochirurgie Praxis', 'Wirbelsäule & Schlaganfall'],
      FR: ['Neurologues', 'Neurochirurgiens'],
      default: ['Neurologists', 'Neurosurgeons', 'Brain & Spine Clinics', 'Neuro Care Hospitals']
    }
  },
  {
    key: 'gastroenterologists',
    patterns: [/\b(gastroenterolog\w*|gastro\s*(?:doctors?|specialists?|clinics?|hospitals?)|hepatolog\w*|liver\s*(?:doctors?|specialists?))\b/i],
    categoryFamily: 'gastro',
    label: 'Gastroenterologists & Liver Doctors',
    strictFilterRe: /(gastro|hepatolog|liver|endoscop|digestive|bariatric|stomach)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|orthopedic|dermatolog|veterinary)/i,
    synonyms: { default: ['Gastroenterologists', 'Surgical Gastroenterology Clinics', 'Endoscopy & Liver Centers', 'Gastro Hospitals'] }
  },
  {
    key: 'urologists',
    patterns: [/\b(urolog\w*|androlog\w*|nephrolog\w*|kidney\s*(?:doctors?|specialists?|clinics?)|dialysis)\b/i],
    categoryFamily: 'urology',
    label: 'Urologists & Nephrologists',
    strictFilterRe: /(urolog|androlog|nephrolog|kidney|renal|dialysis|prostate|stone)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|orthopedic|dermatolog|veterinary)/i,
    synonyms: { default: ['Urologists & Andrologists', 'Kidney Stone & Urology Clinics', 'Nephrologists & Dialysis Centers', 'Urology Hospitals'] }
  },
  {
    key: 'diabetologists',
    patterns: [/\b(diabetolog\w*|endocrinolog\w*|thyroid\s*(?:doctors?|clinics?)|diabetes\s*(?:doctors?|clinics?|cent(?:er|re)s?))\b/i],
    categoryFamily: 'diabetes',
    label: 'Diabetologists & Endocrinologists',
    strictFilterRe: /(diabet|endocrin|thyroid|hormone|metabolic)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|orthopedic|veterinary)/i,
    synonyms: { default: ['Diabetologists', 'Endocrinologists & Thyroid Clinics', 'Diabetes Care Centers'] }
  },
  {
    key: 'pulmonologists',
    patterns: [/\b(pulmonolog\w*|chest\s*(?:doctors?|physicians?|specialists?)|respiratory\s*(?:doctors?|clinics?)|asthma\s*clinics?|pneumolog\w*)\b/i],
    categoryFamily: 'pulmonology',
    label: 'Pulmonologists & Chest Physicians',
    strictFilterRe: /(pulmon|chest|respirat|asthma|lung|pneumolog|sleep\s*apnea)/i,
    rejectRe: /(dental|dentist|eye\s*hospital|orthopedic|veterinary)/i,
    synonyms: { default: ['Pulmonologists', 'Chest & Respiratory Physicians', 'Asthma & Lung Clinics'] }
  },
  {
    key: 'psychiatrists',
    patterns: [/\b(psychiatr\w*|psycholog\w*|mental\s*health\s*(?:doctors?|clinics?)|neuropsychiatr\w*)\b/i],
    categoryFamily: 'psychiatry',
    label: 'Psychiatrists & Mental Health',
    strictFilterRe: /(psychiatr|psycholog|mental\s*health|counsel|behavioral|therapy|deaddiction)/i,
    rejectRe: /(dental|dentist|orthopedic|eye\s*hospital|veterinary)/i,
    synonyms: { default: ['Psychiatrists', 'Neuropsychiatry Clinics', 'Clinical Psychologists & Counseling Centers'] }
  },
  {
    key: 'physiotherapists',
    patterns: [/\b(physiotherap\w*|physios?|physical\s*therap\w*|chiropract\w*|osteopath\w*|kin[eé]sith[eé]rapeute\w*)\b/i],
    categoryFamily: 'physio',
    label: 'Physiotherapists & Rehab Centers',
    strictFilterRe: /(physio|physical\s*therap|rehab|chiropract|osteopath|kin[eé]|krankengymnastik|sports\s*injury)/i,
    rejectRe: /(dental|eye\s*hospital|veterinary|beauty\s*salon)/i,
    synonyms: {
      DE: ['Physiotherapie Praxen', 'Krankengymnastik & Reha', 'Osteopathie'],
      FR: ['Kinésithérapeutes', 'Ostéopathes & Rééducation'],
      default: ['Physiotherapy Clinics', 'Sports Rehab & Pain Centers', 'Chiropractors & Physical Therapy']
    }
  },
  {
    key: 'oncologists',
    patterns: [/\b(oncolog\w*|cancer\s*(?:doctors?|specialists?|surgeons?|clinics?)|hematolog\w*|haematolog\w*)\b/i],
    categoryFamily: 'oncology',
    label: 'Oncologists, Hematologists & Cancer Specialists',
    strictFilterRe: /(oncolog|cancer|hematolog|haematolog|tumor|chemotherapy|radiotherapy)/i,
    rejectRe: /(dental|dentist|optician|eye\s*hospital|orthopedic|veterinary)/i,
    synonyms: { default: ['Medical Oncologists', 'Surgical Oncologists', 'Hematologists & Cancer Doctors', 'Radiation Oncology Specialists'] }
  },
  {
    key: 'general_surgeons',
    patterns: [/\b((?:general|laparoscopic|bariatric|plastic|cosmetic|reconstructive|vascular|colorectal|thoracic|pediatric|paediatric)\s*surgeons?|hair\s*transplant\s*(?:doctors?|surgeons?|clinics?)|mohs\s*surgeons?)\b/i],
    categoryFamily: 'healthcare',
    label: 'General, Laparoscopic, Plastic & Specialty Surgeons',
    strictFilterRe: /(surgeon|surgery|laparoscop|bariatric|plastic|cosmetic|reconstructive|vascular|colorectal|thoracic|pediatr|paediatr|hair\s*transplant|podiatr|surgical|klinik|chirurg)/i,
    rejectRe: /(dental|dentist|veterinary|pet\s*clinic|beauty\s*supply|hardware)/i,
    synonyms: {
      IN: ['General & Laparoscopic Surgeons', 'Plastic & Cosmetic Surgeons', 'Bariatric & Metabolic Surgeons', 'Vascular & Laser Surgeons', 'Hair Transplant Doctors'],
      US: ['General & Robotic Surgeons', 'Plastic & Reconstructive Surgeons', 'Vascular & Bariatric Surgeons', 'Podiatrists & Foot Surgeons'],
      GB: ['General & Laparoscopic Surgeons', 'Cosmetic & Plastic Surgeons', 'Vascular & Bariatric Consultants', 'Podiatric Surgeons'],
      default: ['General & Laparoscopic Surgeons', 'Plastic & Cosmetic Surgeons', 'Bariatric & Vascular Surgeons']
    }
  },
  {
    key: 'rheumatologists_allergists',
    patterns: [/\b(rheumatolog\w*|arthritis\s*(?:doctors?|specialists?|clinics?)|allergists?|immunolog\w*|pain\s*(?:management|specialists?|doctors?|clinics?)|sports\s*medicine\s*(?:doctors?|clinics?)|geriatric\w*|sleep\s*medicine)\b/i],
    categoryFamily: 'healthcare',
    label: 'Rheumatologists, Allergists, Pain & Sports Medicine Doctors',
    strictFilterRe: /(rheumatolog|arthritis|allerg|immunolog|pain\s*(?:management|clinic|specialist)|sports\s*medicine|geriatr|sleep\s*(?:medicine|disorder))/i,
    rejectRe: /(dental|dentist|optician|veterinary|pet\s*clinic)/i,
    synonyms: { default: ['Rheumatologists & Arthritis Doctors', 'Allergists & Immunologists', 'Pain Management & Sports Medicine Doctors', 'Geriatricians'] }
  },
  {
    key: 'allied_health_specialists',
    patterns: [/\b(dietitians?|nutritionists?|clinical\s*nutrition\w*|speech\s*therap\w*|audiolog\w*|sexolog\w*|occupational\s*therap\w*)\b/i],
    categoryFamily: 'healthcare',
    label: 'Dietitians, Nutritionists, Audiologists & Allied Doctors',
    strictFilterRe: /(dietitian|dietician|nutrition|speech\s*therap|audiolog|hearing|sexolog|occupational\s*therap|clinic|doctor|consultant)/i,
    rejectRe: /(veterinary|pet\s*shop|restaurant|catering|supplement\s*store|gym\s*equipment)/i,
    synonyms: { default: ['Dietitians & Clinical Nutritionists', 'Speech Therapists & Audiologists', 'Sexologists & Wellness Specialists'] }
  },
  {
    key: 'ayurveda_homeopathy_doctors',
    patterns: [/\b(ayurved\w*|homeopath\w*|homoeopath\w*|naturopath\w*|panchakarma|siddha|unani|holistic\s*doctors?)\b/i],
    categoryFamily: 'ayurveda',
    label: 'Ayurveda, Homeopathy & Holistic Doctors',
    strictFilterRe: /(ayurved|homeopath|homoeopath|naturopath|panchakarma|siddha|unani|holistic|herbal\s*clinic|vaidya)/i,
    rejectRe: /(veterinary|pet\s*clinic|grocery|supermarket|beauty\s*salon)/i,
    synonyms: {
      IN: ['Ayurveda Doctors & Panchakarma Clinics', 'Homeopathy Doctors & Clinics', 'Naturopathy, Siddha & Unani Doctors'],
      default: ['Ayurvedic & Holistic Doctors', 'Homeopathy Doctors & Clinics', 'Naturopathy & Integrative Medicine']
    }
  },
  {
    key: 'diagnostic_physicians',
    patterns: [/\b(radiologists?|pathologists?|anesthesiologists?|anaesthesiologists?|critical\s*care\s*(?:doctors?|specialists?)|addiction\s*specialists?)\b/i],
    categoryFamily: 'diagnostics',
    label: 'Radiologists, Pathologists, Anesthesiologists & Critical Care Doctors',
    strictFilterRe: /(radiolog|patholog|anesthesiolog|anaesthesiolog|critical\s*care|icu|addiction|diagnostic|imaging|doctor|consultant)/i,
    rejectRe: /(veterinary|computer\s*lab|photo\s*lab|dental\s*lab)/i,
    synonyms: { default: ['Radiologists & Imaging Specialists', 'Clinical Pathologists', 'Anesthesiologists & Critical Care Doctors'] }
  }
];

function getDoctorSubsByCountry(countryCode = 'IN') {
  const cc = String(countryCode || 'IN').toUpperCase();
  return DOCTOR_16_BY_COUNTRY[cc] || DOCTOR_16_BY_COUNTRY.default;
}

module.exports = { DOCTOR_16_BY_COUNTRY, SPECIALIST_NICHES, getDoctorSubsByCountry };
