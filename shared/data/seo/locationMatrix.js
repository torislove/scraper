import { COUNTRIES } from '../countries.js';

export const GLOBAL_CITY_MATRIX = {
  IN: [
    ['Hyderabad', 'Telangana'], ['Bengaluru', 'Karnataka'], ['Mumbai', 'Maharashtra'],
    ['Delhi', 'Delhi'], ['Chennai', 'Tamil Nadu'], ['Kolkata', 'West Bengal'],
    ['Pune', 'Maharashtra'], ['Ahmedabad', 'Gujarat'], ['Jaipur', 'Rajasthan'],
    ['Agra', 'Uttar Pradesh'], ['Guntur', 'Andhra Pradesh'], ['Vijayawada', 'Andhra Pradesh'],
    ['Visakhapatnam', 'Andhra Pradesh'], ['Surat', 'Gujarat'], ['Lucknow', 'Uttar Pradesh'],
    ['Indore', 'Madhya Pradesh'], ['Kochi', 'Kerala'], ['Coimbatore', 'Tamil Nadu'],
    ['Chandigarh', 'Chandigarh'], ['Nagpur', 'Maharashtra'], ['Bhopal', 'Madhya Pradesh'],
    ['Patna', 'Bihar'], ['Bhubaneswar', 'Odisha'], ['Guwahati', 'Assam'],
    ['Gangtok', 'Sikkim']
  ],
  US: [
    ['New York', 'New York'], ['Dallas', 'Texas'], ['Austin', 'Texas'],
    ['Houston', 'Texas'], ['Chicago', 'Illinois'], ['Miami', 'Florida'],
    ['Los Angeles', 'California'], ['San Francisco', 'California'], ['Atlanta', 'Georgia'],
    ['Seattle', 'Washington'], ['Phoenix', 'Arizona'], ['Denver', 'Colorado'],
    ['Boston', 'Massachusetts'], ['Orlando', 'Florida'], ['Charlotte', 'North Carolina']
  ],
  GB: [
    ['London', 'England'], ['Manchester', 'England'], ['Birmingham', 'England'],
    ['Leeds', 'England'], ['Bristol', 'England'], ['Liverpool', 'England'],
    ['Sheffield', 'England'], ['Edinburgh', 'Scotland'], ['Glasgow', 'Scotland'],
    ['Cardiff', 'Wales']
  ],
  AU: [
    ['Sydney', 'New South Wales'], ['Melbourne', 'Victoria'], ['Brisbane', 'Queensland'],
    ['Perth', 'Western Australia'], ['Adelaide', 'South Australia'], ['Gold Coast', 'Queensland'],
    ['Canberra', 'Australian Capital Territory'], ['Hobart', 'Tasmania']
  ],
  AE: [
    ['Dubai', 'Dubai'], ['Abu Dhabi', 'Abu Dhabi'], ['Sharjah', 'Sharjah'],
    ['Ajman', 'Ajman'], ['Ras Al Khaimah', 'Ras Al Khaimah']
  ],
  CA: [
    ['Toronto', 'Ontario'], ['Vancouver', 'British Columbia'], ['Montreal', 'Quebec'],
    ['Calgary', 'Alberta'], ['Ottawa', 'Ontario'], ['Edmonton', 'Alberta']
  ],
  DE: [
    ['Berlin', 'Berlin'], ['Munich', 'Bavaria'], ['Hamburg', 'Hamburg'],
    ['Frankfurt', 'Hesse'], ['Cologne', 'North Rhine-Westphalia'], ['Stuttgart', 'Baden-Wurttemberg']
  ],
  FR: [
    ['Paris', 'Ile-de-France'], ['Lyon', 'Auvergne-Rhone-Alpes'], ['Marseille', 'Provence-Alpes-Cote d Azur'],
    ['Toulouse', 'Occitanie'], ['Nice', 'Provence-Alpes-Cote d Azur'], ['Bordeaux', 'Nouvelle-Aquitaine']
  ],
  IE: [
    ['Dublin', 'Leinster'], ['Cork', 'Munster'], ['Galway', 'Connacht'], ['Limerick', 'Munster']
  ],
  NZ: [
    ['Auckland', 'Auckland'], ['Wellington', 'Wellington'], ['Christchurch', 'Canterbury'], ['Hamilton', 'Waikato']
  ],
  SG: [
    ['Singapore', 'Singapore'], ['Orchard', 'Central Region'], ['Marina Bay', 'Central Region'],
    ['Jurong East', 'West Region'], ['Tampines', 'East Region']
  ]
};

export const CORE_CATEGORIES = [
  'Hospitals',
  'Doctors & Clinics',
  'Dental Clinics',
  'Digital Marketing Agencies',
  'Real Estate Agencies',
  'Hotels & Resorts',
  'Chartered Accountants',
  'Lawyers & Law Firms',
  'Restaurants & Cafes',
  'Plumbers',
  'Electricians',
  'Schools & Colleges',
  'Gyms & Fitness Centers',
  'Car Dealerships & Repair',
  'Pharmacies & Chemists',
  'Builders & Contractors',
  'Beauty Salons & Spas',
  'Cold Storage & Warehousing'
];

export function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function humanizeSlug(slug = '') {
  return String(slug || '')
    .replace(/-and-/g, ' & ')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function createLocationGuide(country, city, category, state) {
  const countrySlug = country.code.toLowerCase();
  const stateSlug = slugify(state);
  const citySlug = slugify(city);
  const categorySlug = slugify(category);
  return {
    countryCode: country.code,
    countryName: country.name,
    countrySlug,
    state,
    stateSlug,
    city,
    citySlug,
    category,
    categorySlug,
    path: `/leads/${countrySlug}/${stateSlug}/${citySlug}/${categorySlug}`,
    title: `${category} in ${city}, ${state} — Leads, Phones & WhatsApp | Scraper`,
    description: `Extract verified ${category.toLowerCase()} leads in ${city}, ${state} (${country.name}) across every named ward and spatial zone. Instant mobile numbers, WhatsApp links, emails, CSV/vCard & 1 Free Test Scrape.`,
    hierarchy: country.adminHierarchy,
    isDynamic: false
  };
}

export function buildStaticSeoPages() {
  const byPath = new Map();
  for (const country of COUNTRIES) {
    const cities = GLOBAL_CITY_MATRIX[country.code] || [];
    for (const [city, state] of cities) {
      for (const category of CORE_CATEGORIES) {
        const page = createLocationGuide(country, city, category, state);
        if (!byPath.has(page.path)) byPath.set(page.path, page);
      }
    }
  }
  return Array.from(byPath.values());
}

export function buildLocationFaqs(page) {
  const catLower = page.category.toLowerCase();
  return [
    {
      q: `How does Scraper find all ${catLower} in ${page.city}, ${page.state}?`,
      a: `Scraper automatically splits ${page.city} into named wards, neighborhoods, and spatial grid sectors under ${page.countryName}'s ${page.hierarchy} hierarchy, running multi-engine discovery in ~80 MB User-RAM Web Workers so you capture businesses across the whole city rather than only one viewport.`
    },
    {
      q: `What contact fields are exported for ${catLower} in ${page.city}?`,
      a: `Each extracted row includes normalized business name, verified mobile number, one-click WhatsApp link where mobile-verified, STD/landline phone, email, website, social profiles, street address, state/postal clipping, rating, review count, and map URL.`
    },
    {
      q: `Can I run a free test scrape for ${catLower} in ${page.city}?`,
      a: `Yes — every new device receives 1 Free Client Scrape and 1 Free Master Sample with full CSV/vCard export and free exact zone resume.`
    }
  ];
}
