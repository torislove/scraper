/**
 * shared/data/countries.js
 * Authoritative 11-Market Global Registry (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG)
 * with Native Vocabulary, Local Formats, Easy Payment Rail Meta, and Compliance Summaries.
 */

export function flagOf(code) {
  const v = String(code || '').toUpperCase();
  const map = {
    IN: '🇮🇳', US: '🇺🇸', GB: '🇬🇧', UK: '🇬🇧', AU: '🇦🇺', AE: '🇦🇪',
    CA: '🇨🇦', DE: '🇩🇪', FR: '🇫🇷', IE: '🇮🇪', NZ: '🇳🇿', SG: '🇸🇬'
  };
  return map[v] || '🌍';
}

export const COUNTRIES = [
  {
    code: 'IN',
    name: 'India',
    nativeName: 'India · भारत',
    flag: '🇮🇳',
    phone: '+91',
    phoneSample: '+91 98480 ••••• · STD 0863 ••••••',
    currency: 'INR (₹)',
    paymentRail: 'Razorpay · UPI / QR / Cards',
    hoursSample: 'Mon–Sat · 09:30–20:30 IST',
    isFocus: true,
    centroid: { lat: 20.5937, lng: 78.9629, zoom: 5 },
    adminHierarchy: 'State → District → Mandal / Municipal Ward → PIN',
    defaultCity: 'Hyderabad',
    cities: ['Hyderabad', 'Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Pune', 'Guntur', 'Vijayawada'],
    placeholder: 'e.g. "Plumbers in Hyderabad" or "Sanitaryware in Bengaluru"',
    vocabulary: [
      { term: 'Multi-Speciality Hospital', category: 'Hospitals', sampleCity: 'Hyderabad' },
      { term: 'Plumbing Contractors', category: 'Plumbers', sampleCity: 'Hyderabad' },
      { term: 'Sanitaryware & Pipe Stores', category: 'PVC Pipes', sampleCity: 'Bengaluru' },
      { term: 'Dental Implants & Clinics', category: 'Dental Implants', sampleCity: 'Mumbai' }
    ],
    compliance: {
      laws: 'Digital Personal Data Protection Act (DPDP Act, 2023) & TRAI Commercial Communication Rules',
      summary: 'Covers publicly listed commercial establishments and business contact numbers. Commercial outreach in India is subject to DPDP Act notice/consent rules and TRAI DND preferences.'
    }
  },
  {
    code: 'US',
    name: 'United States',
    nativeName: 'United States',
    flag: '🇺🇸',
    phone: '+1',
    phoneSample: '+1 (214) •••-••••',
    currency: 'USD ($)',
    paymentRail: 'Stripe · Cards / Apple Pay / Link',
    hoursSample: 'Mon–Fri · 8:00 AM – 5:30 PM CT',
    isFocus: true,
    centroid: { lat: 37.0902, lng: -95.7129, zoom: 4 },
    adminHierarchy: 'State → County → City / Metro → ZIP Code',
    defaultCity: 'Dallas',
    cities: ['Dallas', 'Houston', 'Austin', 'New York', 'Chicago', 'Miami', 'Los Angeles', 'Atlanta'],
    placeholder: 'e.g. "Plumbers in Austin" or "Plumbing Supply Stores in Dallas"',
    vocabulary: [
      { term: 'Regional Medical Center', category: 'Hospitals', sampleCity: 'Dallas' },
      { term: 'Emergency Plumbing & Rooter', category: 'Plumbers', sampleCity: 'Austin' },
      { term: 'Kitchen & Bath Showrooms', category: 'Bathroom Fittings', sampleCity: 'Houston' },
      { term: 'Personal Injury Attorneys', category: 'Lawyers', sampleCity: 'Chicago' }
    ],
    compliance: {
      laws: 'CAN-SPAM Act, TCPA (Telephone Consumer Protection Act), & State Privacy Acts (CCPA/CPRA)',
      summary: 'Extracts publicly published business directory listings. Automated calling/SMS and commercial email in the US are regulated by TCPA, Do-Not-Call registries, CAN-SPAM, and state privacy statutes.'
    }
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    nativeName: 'United Kingdom',
    flag: '🇬🇧',
    phone: '+44',
    phoneSample: '+44 7700 •••••• · 020 •••• ••••',
    currency: 'GBP (£)',
    paymentRail: 'Stripe · Cards / Apple Pay / Faster Pay',
    hoursSample: 'Mon–Fri · 08:30–17:30 GMT',
    isFocus: true,
    centroid: { lat: 54.5, lng: -2.5, zoom: 5 },
    adminHierarchy: 'Nation / Region → County → Borough / Postal Town → Postcode',
    defaultCity: 'London',
    cities: ['London', 'Manchester', 'Birmingham', 'Leeds', 'Edinburgh', 'Glasgow', 'Bristol'],
    placeholder: 'e.g. "Gas Safe Plumbers in Manchester" or "Dental Surgery in London"',
    vocabulary: [
      { term: 'NHS & Private Hospital', category: 'Hospitals', sampleCity: 'London' },
      { term: 'Gas Safe Heating Engineer', category: 'Plumbers', sampleCity: 'Manchester' },
      { term: 'Plumbers Merchants & Showrooms', category: 'Bathroom Fittings', sampleCity: 'Birmingham' },
      { term: 'NICEIC Electrician', category: 'Electricians', sampleCity: 'Leeds' }
    ],
    compliance: {
      laws: 'UK GDPR, Data Protection Act 2018, & PECR (Privacy and Electronic Communications Regulations)',
      summary: 'Indexes public corporate and trade listings. B2B outreach in the UK must respect UK GDPR lawful-basis requirements, PECR corporate subscriber rules, and TPS/CTPS screening.'
    }
  },
  {
    code: 'AU',
    name: 'Australia',
    nativeName: 'Australia',
    flag: '🇦🇺',
    phone: '+61',
    phoneSample: '+61 4•• ••• ••• · (02) •••• ••••',
    currency: 'AUD ($)',
    paymentRail: 'Stripe · Cards / Apple Pay / Google Pay',
    hoursSample: 'Mon–Fri · 08:00–17:00 AEST',
    isFocus: true,
    centroid: { lat: -25.2744, lng: 133.7751, zoom: 4 },
    adminHierarchy: 'State / Territory → LGA → Suburb → Postcode',
    defaultCity: 'Sydney',
    cities: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide', 'Canberra', 'Parramatta'],
    placeholder: 'e.g. "Licensed Plumber in Brisbane" or "CEC Solar in Sydney"',
    vocabulary: [
      { term: 'Public & Private Hospital', category: 'Hospitals', sampleCity: 'Sydney' },
      { term: 'Licensed Plumber & Gasfitter', category: 'Plumbers', sampleCity: 'Brisbane' },
      { term: 'CEC Solar Installers', category: 'Solar', sampleCity: 'Melbourne' },
      { term: 'Master Electrician', category: 'Electricians', sampleCity: 'Perth' }
    ],
    compliance: {
      laws: 'Australian Spam Act 2003, Privacy Act 1988 (APPs), & Do Not Call Register Act',
      summary: 'Collects publicly available business contact records. Commercial electronic messages in Australia require consent (express or inferred from conspicuous business publication), sender identification, and an unsubscribe facility.'
    }
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    nativeName: 'UAE · الإمارات',
    flag: '🇦🇪',
    phone: '+971',
    phoneSample: '+971 50 ••• •••• · 04 ••• ••••',
    currency: 'AED (د.إ)',
    paymentRail: 'Stripe UAE / Razorpay Intl · Cards & Apple Pay',
    hoursSample: 'Mon–Fri · 09:00–18:00 GST',
    isFocus: true,
    centroid: { lat: 24.4539, lng: 54.3773, zoom: 6 },
    adminHierarchy: 'Emirate → Mainland / Free Zone → Sector',
    defaultCity: 'Dubai',
    cities: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Business Bay', 'JAFZA'],
    placeholder: 'e.g. "MEP Plumbers in Dubai" or "PRO Services in Abu Dhabi"',
    vocabulary: [
      { term: 'Multi-Specialty Hospital', category: 'Hospitals', sampleCity: 'Dubai' },
      { term: 'MEP & Plumbing Contractors', category: 'Plumbers', sampleCity: 'Dubai' },
      { term: 'Sanitaryware & Tile Showrooms', category: 'Bathroom Fittings', sampleCity: 'Sharjah' },
      { term: 'Freezone PRO & Business Setup', category: 'Company Formation', sampleCity: 'Abu Dhabi' }
    ],
    compliance: {
      laws: 'UAE Federal Decree-Law No. 45 of 2021 (PDPL) & TDRA Telemarketing Regulations',
      summary: 'Indexes public mainland and free-zone commercial listings. Commercial calls and electronic outreach in the UAE are subject to PDPL principles and TDRA Do-Not-Call Registry (DNCR) rules.'
    }
  },
  {
    code: 'CA', name: 'Canada', nativeName: 'Canada', flag: '🇨🇦', phone: '+1',
    phoneSample: '+1 (416) •••-••••', currency: 'CAD ($)', paymentRail: 'Stripe · Cards / Interac / Apple Pay',
    hoursSample: 'Mon–Fri · 08:30–17:30 EST', isFocus: true, centroid: { lat: 56.1304, lng: -106.3468, zoom: 4 },
    adminHierarchy: 'Province / Territory → Census Division → City /FSA Postal', defaultCity: 'Toronto',
    cities: ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa', 'Edmonton'],
    placeholder: 'e.g. "Dental Clinics in Toronto" or "Plumbers in Vancouver"',
    vocabulary: [
      { term: 'Medical & Walk-In Clinics', category: 'Hospitals', sampleCity: 'Toronto' },
      { term: 'Licensed Plumbers & HVAC', category: 'Plumbers', sampleCity: 'Vancouver' },
      { term: 'CPA & Accounting Firms', category: 'Chartered Accountants', sampleCity: 'Montreal' },
      { term: 'Real Estate Brokerages', category: 'Real Estate', sampleCity: 'Calgary' }
    ],
    compliance: {
      laws: 'PIPEDA & Canada Anti-Spam Legislation (CASL)',
      summary: 'Collects publicly published Canadian corporate directory details. Commercial emails remain subject to CASL consent & identification rules.'
    }
  },
  {
    code: 'DE', name: 'Germany', nativeName: 'Deutschland', flag: '🇩🇪', phone: '+49',
    phoneSample: '+49 30 ••••••••', currency: 'EUR (€)', paymentRail: 'Stripe · SEPA / Cards / Apple Pay',
    hoursSample: 'Mon–Fri · 08:30–18:00 CET', isFocus: true, centroid: { lat: 51.1657, lng: 10.4515, zoom: 5 },
    adminHierarchy: 'Bundesland → Bezirk / Kreis → Stadt / Ortsteil → PLZ', defaultCity: 'Berlin',
    cities: ['Berlin', 'Munich', 'Hamburg', 'Frankfurt', 'Cologne', 'Stuttgart'],
    placeholder: 'e.g. "Zahnarzt in Berlin" or "Hospitals in Munich"',
    vocabulary: [
      { term: 'Krankenhaus & Zahnarztpraxis', category: 'Hospitals', sampleCity: 'Berlin' },
      { term: 'Sanitär & Heizungsbau', category: 'Plumbers', sampleCity: 'Munich' },
      { term: 'Steuerberater & Kanzleien', category: 'Chartered Accountants', sampleCity: 'Frankfurt' },
      { term: 'Immobilienmakler', category: 'Real Estate', sampleCity: 'Hamburg' }
    ],
    compliance: {
      laws: 'EU GDPR, BDSG & German UWG § 7 Commercial Outreach Rules',
      summary: 'Indexes public Impressum and commercial business directory listings under GDPR/BDSG legitimate-interest and UWG consent guidelines.'
    }
  },
  {
    code: 'FR', name: 'France', nativeName: 'France', flag: '🇫🇷', phone: '+33',
    phoneSample: '+33 1 •• •• •• ••', currency: 'EUR (€)', paymentRail: 'Stripe · Cartes / SEPA / Apple Pay',
    hoursSample: 'Mon–Fri · 09:00–18:30 CET', isFocus: true, centroid: { lat: 46.2276, lng: 2.2137, zoom: 5 },
    adminHierarchy: 'Région → Département → Commune / Arrondissement → Code Postal', defaultCity: 'Paris',
    cities: ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nice', 'Bordeaux'],
    placeholder: 'e.g. "Dentiste in Paris" or "Restaurants in Lyon"',
    vocabulary: [
      { term: 'Cliniques & Dentistes', category: 'Dental Clinics', sampleCity: 'Paris' },
      { term: 'Plombiers & Chauffagistes', category: 'Plumbers', sampleCity: 'Lyon' },
      { term: 'Experts-Comptables & Avocats', category: 'Lawyers', sampleCity: 'Marseille' },
      { term: 'Boulangeries & Restaurants', category: 'Restaurants', sampleCity: 'Toulouse' }
    ],
    compliance: {
      laws: 'EU GDPR, French Data Protection Act & CNIL B2B Rules',
      summary: 'Indexes public French SIRET/commercial directory records. B2B electronic outreach remains subject to CNIL professional relevance & opt-out notice.'
    }
  },
  {
    code: 'IE', name: 'Ireland', nativeName: 'Ireland · Éire', flag: '🇮🇪', phone: '+353',
    phoneSample: '+353 1 ••• ••••', currency: 'EUR (€)', paymentRail: 'Stripe · Cards / SEPA / Apple Pay',
    hoursSample: 'Mon–Fri · 09:00–17:30 IST', isFocus: true, centroid: { lat: 53.4129, lng: -8.2439, zoom: 6 },
    adminHierarchy: 'Province → County → Townland / District → Eircode', defaultCity: 'Dublin',
    cities: ['Dublin', 'Cork', 'Galway', 'Limerick', 'Waterford'],
    placeholder: 'e.g. "Solicitors in Dublin" or "Dental Clinics in Cork"',
    vocabulary: [
      { term: 'Hospitals & GP Clinics', category: 'Hospitals', sampleCity: 'Dublin' },
      { term: 'Solicitors & Tax Advisors', category: 'Lawyers', sampleCity: 'Cork' },
      { term: 'Plumbing & Heating Trades', category: 'Plumbers', sampleCity: 'Galway' },
      { term: 'Hospitality & Hotels', category: 'Hotels', sampleCity: 'Limerick' }
    ],
    compliance: {
      laws: 'EU GDPR, Irish Data Protection Act 2018 & ePrivacy SI 336/2011',
      summary: 'Collects public Irish commercial & CRO-linked directory records; B2B outreach requires clear identity & opt-out under Irish ePrivacy rules.'
    }
  },
  {
    code: 'NZ', name: 'New Zealand', nativeName: 'New Zealand · Aotearoa', flag: '🇳🇿', phone: '+64',
    phoneSample: '+64 9 ••• •••• · +64 21 ••• ••••', currency: 'NZD ($)', paymentRail: 'Stripe · Cards / Apple Pay',
    hoursSample: 'Mon–Fri · 08:30–17:00 NZST', isFocus: true, centroid: { lat: -40.9006, lng: 174.886, zoom: 5 },
    adminHierarchy: 'Region → Territorial Authority → Suburb → Postcode', defaultCity: 'Auckland',
    cities: ['Auckland', 'Wellington', 'Christchurch', 'Hamilton', 'Tauranga'],
    placeholder: 'e.g. "Tradies in Auckland" or "Dental Clinics in Wellington"',
    vocabulary: [
      { term: 'Medical Centres & Clinics', category: 'Hospitals', sampleCity: 'Auckland' },
      { term: 'Certifying Plumbers & Gasfitters', category: 'Plumbers', sampleCity: 'Wellington' },
      { term: 'Panel Beaters & Auto Service', category: 'Car Repair', sampleCity: 'Christchurch' },
      { term: 'Chartered Accountants', category: 'Chartered Accountants', sampleCity: 'Hamilton' }
    ],
    compliance: {
      laws: 'New Zealand Privacy Act 2020 & Unsolicited Electronic Messages Act 2007',
      summary: 'Indexes public New Zealand business directories; commercial messages must identify the sender and include a working unsubscribe facility.'
    }
  },
  {
    code: 'SG', name: 'Singapore', nativeName: 'Singapore', flag: '🇸🇬', phone: '+65',
    phoneSample: '+65 6••• •••• · +65 9••• ••••', currency: 'SGD ($)', paymentRail: 'Stripe · PayNow / Cards / Apple Pay',
    hoursSample: 'Mon–Fri · 09:00–18:00 SGT', isFocus: true, centroid: { lat: 1.3521, lng: 103.8198, zoom: 11 },
    adminHierarchy: 'Region → Planning Area → Subzone → 6-Digit Postal Code', defaultCity: 'Singapore',
    cities: ['Singapore', 'Orchard', 'Marina Bay', 'Jurong East', 'Tampines', 'Bugis'],
    placeholder: 'e.g. "Dental Clinics in Orchard" or "Accounting Firms in Singapore"',
    vocabulary: [
      { term: 'Specialist Medical & Dental Centres', category: 'Hospitals', sampleCity: 'Singapore' },
      { term: 'Corporate Secretarial & CPA Firms', category: 'Chartered Accountants', sampleCity: 'Marina Bay' },
      { term: 'Renovation & Plumbing Contractors', category: 'Plumbers', sampleCity: 'Jurong East' },
      { term: 'Tuition & Enrichment Centres', category: 'Coaching Centers', sampleCity: 'Tampines' }
    ],
    compliance: {
      laws: 'Singapore PDPA (Business Contact Information Exemption) & Spam Control Act',
      summary: 'Indexes publicly available Singapore Business Contact Information (BCI) in compliance with PDPA exemptions and IMDA DNC rules.'
    }
  }
];

export const FOCUS_COUNTRIES = COUNTRIES;
export const SOVEREIGN_COUNTRIES = COUNTRIES;
export const ALL_COUNTRIES = COUNTRIES;

export function getCountryByCode(code) {
  const norm = String(code || 'IN').toUpperCase();
  return COUNTRIES.find((c) => c.code === norm) || COUNTRIES[0];
}
