'use strict';

/**
 * server/src/geo/geoCanonical.js
 * Single source of truth for NFD diacritic folding, Indian 36-State/UT resolution,
 * district/mandal suffix stripping, and cross-country state abbreviation handling.
 */

const IN_STATES_LIST = [
  { name: 'Andhra Pradesh', abbrs: ['ap'] },
  { name: 'Arunachal Pradesh', abbrs: ['ar'] },
  { name: 'Assam', abbrs: ['as'] },
  { name: 'Bihar', abbrs: ['br'] },
  { name: 'Chhattisgarh', abbrs: ['cg', 'ct'] },
  { name: 'Goa', abbrs: ['ga'] },
  { name: 'Gujarat', abbrs: ['gj'] },
  { name: 'Haryana', abbrs: ['hr'] },
  { name: 'Himachal Pradesh', abbrs: ['hp'] },
  { name: 'Jharkhand', abbrs: ['jh'] },
  { name: 'Karnataka', abbrs: ['ka', 'kar'] },
  { name: 'Kerala', abbrs: ['kl', 'ker'] },
  { name: 'Madhya Pradesh', abbrs: ['mp'] },
  { name: 'Maharashtra', abbrs: ['mh', 'mah'] },
  { name: 'Manipur', abbrs: ['mn'] },
  { name: 'Meghalaya', abbrs: ['ml'] },
  { name: 'Mizoram', abbrs: ['mz'] },
  { name: 'Nagaland', abbrs: ['nl'] },
  { name: 'Odisha', abbrs: ['od', 'or', 'orissa'] },
  { name: 'Punjab', abbrs: ['pb'] },
  { name: 'Rajasthan', abbrs: ['rj', 'raj'] },
  { name: 'Sikkim', abbrs: ['sk'] },
  { name: 'Tamil Nadu', abbrs: ['tn', 'tn_in', 'tamilnadu'] },
  { name: 'Telangana', abbrs: ['ts', 'tg'] },
  { name: 'Tripura', abbrs: ['tr'] },
  { name: 'Uttar Pradesh', abbrs: ['up'] },
  { name: 'Uttarakhand', abbrs: ['uk', 'ut', 'ua', 'uttaranchal'] },
  { name: 'West Bengal', abbrs: ['wb'] },
  { name: 'Delhi', abbrs: ['dl', 'ncr', 'new delhi', 'delhi ncr'] },
  { name: 'Jammu and Kashmir', abbrs: ['jk', 'j&k'] },
  { name: 'Ladakh', abbrs: ['la'] },
  { name: 'Chandigarh', abbrs: ['ch'] },
  { name: 'Puducherry', abbrs: ['py', 'pondicherry'] },
  { name: 'Andaman and Nicobar Islands', abbrs: ['an', 'andaman'] },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', abbrs: ['dn', 'dd', 'dnhdd'] },
  { name: 'Lakshadweep', abbrs: ['ld'] }
];

const IN_STATE_NAMES = IN_STATES_LIST.map((s) => s.name);

const IN_STATE_ABBR_MAP = new Map();
for (const st of IN_STATES_LIST) {
  const canonicalLow = st.name.toLowerCase();
  IN_STATE_ABBR_MAP.set(canonicalLow, canonicalLow);
  for (const ab of st.abbrs) {
    IN_STATE_ABBR_MAP.set(ab.toLowerCase(), canonicalLow);
  }
}

const US_STATE_ABBR_MAP = {
  al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california',
  co: 'colorado', ct: 'connecticut', de: 'delaware', dc: 'district of columbia',
  fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois',
  in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana',
  me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan', mn: 'minnesota',
  ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada',
  nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico', ny: 'new york',
  nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma',
  or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina',
  sd: 'south dakota', tn: 'tennessee', tx: 'texas', ut: 'utah', vt: 'vermont',
  va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming'
};

const AU_STATE_ABBR_MAP = {
  nsw: 'new south wales', vic: 'victoria', qld: 'queensland',
  wa: 'western australia', sa: 'south australia', tas: 'tasmania',
  act: 'australian capital territory', nt: 'northern territory'
};

const STATE_ABBR_BY_COUNTRY = {
  IN: Object.fromEntries(IN_STATE_ABBR_MAP.entries()),
  US: US_STATE_ABBR_MAP,
  AU: AU_STATE_ABBR_MAP,
  GB: {
    uk: 'england', eng: 'england', scot: 'scotland', ldn: 'greater london'
  },
  AE: {
    dxb: 'dubai', auh: 'abu dhabi', shj: 'sharjah'
  }
};

// Flat default qualifier lookup used when country isn't explicitly constrained.
// Notice 'tn' stays available contextually per country via resolveStateQualifier().
const STATE_ABBR_DEFAULT = {
  ...AU_STATE_ABBR_MAP,
  ...US_STATE_ABBR_MAP,
  ...Object.fromEntries(IN_STATE_ABBR_MAP.entries()),
  tn_in: 'tamil nadu'
};

function foldDiacritics(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function foldGeoKey(str) {
  return foldDiacritics(str).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function foldGeoWords(str) {
  return foldDiacritics(str).trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeAdminNameKey(str) {
  return foldGeoWords(str)
    .replace(/\b(?:district|mandal|tehsil|taluk|taluka|block|division|subdistrict|county|borough|emirate|parish|state)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function resolveStateQualifier(token, preferredCountry = '') {
  const raw = foldGeoWords(token);
  if (!raw) return '';
  const cc = String(preferredCountry || '').toUpperCase();
  if (cc && STATE_ABBR_BY_COUNTRY[cc]) {
    const hit = STATE_ABBR_BY_COUNTRY[cc][raw];
    if (hit) return hit;
  }
  if (raw === 'tn') {
    if (cc === 'IN') return 'tamil nadu';
    if (cc === 'US') return 'tennessee';
  }
  return STATE_ABBR_DEFAULT[raw] || raw;
}

const CITY_ALIAS_GROUPS = [
  ['mysore', 'mysuru'],
  ['panaji', 'panjim', 'nova goa'],
  ['bangalore', 'bengaluru'],
  ['bombay', 'mumbai'],
  ['calcutta', 'kolkata'],
  ['madras', 'chennai'],
  ['trivandrum', 'thiruvananthapuram'],
  ['cochin', 'kochi'],
  ['baroda', 'vadodara'],
  ['benares', 'varanasi'],
  ['allahabad', 'prayagraj'],
  ['gurgaon', 'gurugram'],
  ['visakhapatnam', 'vizag', 'waltair'],
  ['mangalore', 'mangaluru'],
  ['belgaum', 'belagavi'],
  ['gulbarga', 'kalaburagi'],
  ['hubli', 'hubballi'],
  ['shimoga', 'shivamogga'],
  ['pondicherry', 'puducherry'],
  ['calicut', 'kozhikode'],
  ['trichur', 'thrissur'],
  ['alleppey', 'alappuzha'],
  ['quilon', 'kollam'],
  ['cuddapah', 'kadapa'],
  ['gauhati', 'guwahati'],
  ['nasik', 'nashik'],
  ['poona', 'pune'],
  ['bellary', 'ballari'],
  ['tumkur', 'tumakuru'],
  ['bijapur', 'vijayapura'],
  ['hospet', 'hosapete'],
  ['chikmagalur', 'chikkamagaluru'],
  ['aurangabad', 'chhatrapati sambhajinagar', 'sambhajinagar'],
  ['osmanabad', 'dharashiv'],
  ['faizabad', 'ayodhya'],
  ['rajahmundry', 'rajamahendravaram'],
  ['st louis', 'saint louis'],
  ['st paul', 'saint paul'],
  ['st petersburg', 'saint petersburg'],
  ['fort worth', 'ft worth'],
  ['fort lauderdale', 'ft lauderdale'],
  ['al ain', 'al ayn'],
  ['ras al khaimah', 'rak'],
  ['umm al quwain', 'uaq'],
  ['hull', 'kingston upon hull']
];

const LEGACY_DIRECTORY_ALIAS_MAP = {
  ballari: 'bellary',
  bengaluru: 'bangalore',
  mysuru: 'mysore',
  mangaluru: 'mangalore',
  belagavi: 'belgaum',
  hubballi: 'hubli',
  shivamogga: 'shimoga',
  kalaburagi: 'gulbarga',
  tumakuru: 'tumkur',
  vijayapura: 'bijapur',
  hosapete: 'hospet',
  chikkamagaluru: 'chikmagalur',
  gurugram: 'gurgaon',
  prayagraj: 'allahabad',
  puducherry: 'pondicherry',
  kochi: 'cochin',
  kozhikode: 'calicut',
  thiruvananthapuram: 'trivandrum',
  tiruchirappalli: 'trichy',
  chhatrapatisambhajinagar: 'aurangabad',
  sambhajinagar: 'aurangabad',
  dharashiv: 'osmanabad',
  ayodhya: 'faizabad',
  rajamahendravaram: 'rajahmundry',
  mumbai: 'bombay',
  kolkata: 'calcutta',
  chennai: 'madras'
};

function getLegacyDirectoryAlias(city = '') {
  const k = foldGeoKey(String(city || '').split(',')[0]);
  return LEGACY_DIRECTORY_ALIAS_MAP[k] || '';
}

const CITY_ALIASES_MAP = new Map();
for (const group of CITY_ALIAS_GROUPS) {
  const keys = group.map((g) => foldGeoKey(g)).filter(Boolean);
  for (const k of keys) CITY_ALIASES_MAP.set(k, keys);
}

function resolveCityAliases(str) {
  const k = foldGeoKey(str);
  if (!k) return [];
  return CITY_ALIASES_MAP.get(k) || [k];
}

// Contiguous twin-city & conurbation metro pairs across all 11 countries.
// Kept separate from resolveCityAliases so district-boundary tests remain strict
// while metro sweeps harvest every contiguous suburb across city borders.
const TWIN_CITY_CLUSTERS = {
  IN: [
    ['hyderabad', 'secunderabad'],
    ['mumbai', 'navi mumbai', 'thane'],
    ['delhi', 'new delhi'],
    ['delhi ncr', 'delhi', 'new delhi', 'noida', 'gurugram', 'gurgaon', 'faridabad', 'ghaziabad'],
    ['pune', 'pimpri chinchwad', 'pimpri-chinchwad'],
    ['kolkata', 'howrah', 'salt lake', 'new town'],
    ['ahmedabad', 'gandhinagar'],
    ['bhubaneswar', 'cuttack'],
    ['hubballi', 'hubli', 'dharwad'],
    ['kochi', 'cochin', 'ernakulam'],
    ['durg', 'bhilai'],
    ['tirunelveli', 'palayamkottai'],
    ['chandigarh', 'mohali', 'panchkula'],
    ['asansol', 'durgapur'],
    ['mangalagiri', 'tadepalli']
  ],
  US: [
    ['dallas', 'fort worth', 'arlington'],
    ['minneapolis', 'st paul', 'saint paul'],
    ['tampa', 'st petersburg', 'saint petersburg', 'clearwater'],
    ['san francisco', 'oakland', 'berkeley'],
    ['seattle', 'bellevue'],
    ['miami', 'fort lauderdale']
  ],
  GB: [
    ['manchester', 'salford'],
    ['liverpool', 'birkenhead'],
    ['leeds', 'bradford'],
    ['newcastle', 'newcastle upon tyne', 'gateshead']
  ],
  AU: [
    ['sydney', 'parramatta', 'north sydney'],
    ['melbourne', 'dandenong'],
    ['brisbane', 'logan'],
    ['perth', 'fremantle']
  ],
  AE: [
    ['sharjah', 'ajman']
  ],
  CA: [
    ['toronto', 'mississauga', 'north york', 'scarborough', 'etobicoke'],
    ['vancouver', 'burnaby', 'richmond', 'surrey'],
    ['ottawa', 'gatineau'],
    ['montreal', 'laval']
  ],
  DE: [
    ['cologne', 'koln', 'bonn'],
    ['mannheim', 'ludwigshafen'],
    ['frankfurt', 'offenbach']
  ],
  FR: [
    ['paris', 'saint denis', 'boulogne billancourt', 'nanterre']
  ],
  IE: [
    ['dublin', 'dun laoghaire']
  ],
  NZ: [
    ['auckland', 'north shore', 'manukau'],
    ['wellington', 'lower hutt', 'upper hutt']
  ],
  SG: [
    ['singapore', 'jurong', 'tampines', 'woodlands']
  ]
};

const TWIN_MAP_BY_COUNTRY = new Map();
for (const [cc, groups] of Object.entries(TWIN_CITY_CLUSTERS)) {
  const map = new Map();
  for (const grp of groups) {
    const clean = grp.map((x) => foldGeoWords(x)).filter(Boolean);
    const keys = clean.map((x) => foldGeoKey(x));
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const siblings = clean.filter((_, idx) => idx !== i);
      const prev = map.get(k) || [];
      map.set(k, Array.from(new Set([...prev, ...siblings])));
    }
  }
  TWIN_MAP_BY_COUNTRY.set(cc, map);
}

function resolveTwinCityNames(city = '', countryCode = 'IN') {
  const cc = String(countryCode || 'IN').toUpperCase();
  const norm = cc === 'UK' ? 'GB' : cc;
  const k = foldGeoKey(String(city || '').split(',')[0]);
  if (!k) return [];
  const map = TWIN_MAP_BY_COUNTRY.get(norm);
  if (!map) return [];
  const direct = map.get(k);
  if (direct) return direct;
  for (const alias of resolveCityAliases(k)) {
    const hit = map.get(alias);
    if (hit) return hit;
  }
  return [];
}

function areTwinCities(cityA = '', cityB = '', countryCode = 'IN') {
  const kA = foldGeoKey(String(cityA || '').split(',')[0]);
  const kB = foldGeoKey(String(cityB || '').split(',')[0]);
  if (!kA || !kB) return false;
  if (kA === kB) return true;
  return resolveTwinCityNames(cityA, countryCode).some((t) => foldGeoKey(t) === kB);
}

module.exports = {
  IN_STATES_LIST,
  IN_STATE_NAMES,
  IN_STATE_ABBR_MAP,
  US_STATE_ABBR_MAP,
  AU_STATE_ABBR_MAP,
  STATE_ABBR_BY_COUNTRY,
  STATE_ABBR_DEFAULT,
  LEGACY_DIRECTORY_ALIAS_MAP,
  TWIN_CITY_CLUSTERS,
  foldDiacritics,
  foldGeoKey,
  foldGeoWords,
  normalizeAdminNameKey,
  resolveStateQualifier,
  resolveCityAliases,
  resolveTwinCityNames,
  areTwinCities,
  getLegacyDirectoryAlias
};
