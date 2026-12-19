'use strict';

/**
 * server/src/services/geoBoundaryGate.js
 * Universal 5-Country (IN, US, GB, AU, AE) Strict Geographic Boundary Gate.
 * Clips out-of-country, out-of-state, cross-border, and wrong-PIN/ZIP leads
 * consistently across zone-fetch, local-engine, client-ingest, and CSV exports.
 */

const { parseAddress, US_STATES } = require('./addressParser');
const { resolveCityAliases, resolveTwinCityNames } = require('../geo/geoCanonical');

const COUNTRY_BOXES = {
  IN: { minLat: 6.5, maxLat: 35.8, minLng: 68.0, maxLng: 97.5 },
  US: { minLat: 18.9, maxLat: 71.5, minLng: -179.2, maxLng: -66.8 },
  GB: { minLat: 49.8, maxLat: 60.9, minLng: -8.7, maxLng: 1.8 },
  AU: { minLat: -43.7, maxLat: -10.5, minLng: 112.8, maxLng: 153.7 },
  AE: { minLat: 22.6, maxLat: 26.2, minLng: 51.5, maxLng: 56.5 },
  CA: { minLat: 41.6, maxLat: 83.2, minLng: -141.1, maxLng: -52.5 },
  DE: { minLat: 47.2, maxLat: 55.1, minLng: 5.8, maxLng: 15.1 },
  FR: { minLat: 41.3, maxLat: 51.2, minLng: -5.2, maxLng: 9.7 },
  IE: { minLat: 51.3, maxLat: 55.5, minLng: -10.7, maxLng: -5.9 },
  NZ: { minLat: -47.4, maxLat: -34.0, minLng: 166.2, maxLng: 178.9 },
  SG: { minLat: 1.13, maxLat: 1.48, minLng: 103.58, maxLng: 104.12 }
};

// Authoritative Indian Postal Index Number (PIN) prefix rules per State/UT
const IN_STATE_PIN_PREFIXES = {
  'delhi': ['11'],
  'haryana': ['12', '13'],
  'punjab': ['14', '15', '160'],
  'chandigarh': ['160', '14', '15'],
  'himachal pradesh': ['17'],
  'jammu and kashmir': ['18', '19'],
  'ladakh': ['194'],
  'uttar pradesh': ['20', '21', '22', '23', '24', '25', '26', '27', '28'],
  'uttarakhand': ['244', '246', '247', '248', '249', '262', '263'],
  'rajasthan': ['30', '31', '32', '33', '34'],
  'gujarat': ['36', '37', '38', '39'],
  'dadra and nagar haveli and daman and diu': ['396'],
  'maharashtra': ['40', '41', '42', '43', '44'],
  'goa': ['403'],
  'madhya pradesh': ['45', '46', '47', '48'],
  'chhattisgarh': ['49'],
  'telangana': ['50'],
  'andhra pradesh': ['51', '52', '53'],
  'karnataka': ['56', '57', '58', '59'],
  'tamil nadu': ['60', '61', '62', '63', '64'],
  'puducherry': ['605', '609', '533', '673'],
  'kerala': ['67', '68', '69'],
  'lakshadweep': ['682'],
  'west bengal': ['70', '71', '72', '730', '731', '732', '733', '734', '735', '736', '74'],
  'sikkim': ['737'],
  'andaman and nicobar islands': ['744'],
  'odisha': ['75', '76', '77'],
  'assam': ['78'],
  'arunachal pradesh': ['790', '791', '792'],
  'meghalaya': ['793', '794'],
  'manipur': ['795'],
  'mizoram': ['796'],
  'nagaland': ['797', '798'],
  'tripura': ['799'],
  'bihar': ['80', '81', '82', '83', '84', '85'],
  'jharkhand': ['814', '815', '816', '82', '83']
};

const IN_STATE_ALIASES = {
  'delhi': 'delhi', 'new delhi': 'delhi', 'nct of delhi': 'delhi', 'dl': 'delhi',
  'tamilnadu': 'tamil nadu', 'tn': 'tamil nadu',
  'uttar pradesh': 'uttar pradesh', 'up': 'uttar pradesh',
  'madhya pradesh': 'madhya pradesh', 'mp': 'madhya pradesh',
  'andhra pradesh': 'andhra pradesh', 'ap': 'andhra pradesh',
  'telangana': 'telangana', 'ts': 'telangana', 'tg': 'telangana',
  'karnataka': 'karnataka', 'ka': 'karnataka',
  'maharashtra': 'maharashtra', 'mh': 'maharashtra',
  'west bengal': 'west bengal', 'wb': 'west bengal',
  'jammu & kashmir': 'jammu and kashmir', 'j&k': 'jammu and kashmir', 'jk': 'jammu and kashmir',
  'uttaranchal': 'uttarakhand', 'uk': 'uttarakhand',
  'orissa': 'odisha', 'pondicherry': 'puducherry',
  'sikkim': 'sikkim', 'sk': 'sikkim',
  'gujarat': 'gujarat', 'gj': 'gujarat', 'rajasthan': 'rajasthan', 'rj': 'rajasthan',
  'kerala': 'kerala', 'kl': 'kerala', 'punjab': 'punjab', 'pb': 'punjab',
  'haryana': 'haryana', 'hr': 'haryana', 'bihar': 'bihar', 'br': 'bihar',
  'jharkhand': 'jharkhand', 'jh': 'jharkhand', 'assam': 'assam', 'as': 'assam',
  'odisha': 'odisha', 'od': 'odisha', 'goa': 'goa', 'ga': 'goa',
  'himachal pradesh': 'himachal pradesh', 'hp': 'himachal pradesh',
  'chhattisgarh': 'chhattisgarh', 'cg': 'chhattisgarh',
  'arunachal pradesh': 'arunachal pradesh', 'meghalaya': 'meghalaya',
  'manipur': 'manipur', 'mizoram': 'mizoram', 'nagaland': 'nagaland', 'tripura': 'tripura',
  'chandigarh': 'chandigarh', 'ladakh': 'ladakh', 'lakshadweep': 'lakshadweep',
  'andaman & nicobar islands': 'andaman and nicobar islands', 'andaman and nicobar': 'andaman and nicobar islands'
};

// US ZIP first-digit regions for fast state mismatch detection
const US_STATE_ZIP_FIRST_DIGIT = {
  CT: ['0'], MA: ['0'], ME: ['0'], NH: ['0'], NJ: ['0'], PR: ['0'], RI: ['0'], VT: ['0'],
  DE: ['1'], NY: ['1', '0'], PA: ['1'],
  DC: ['2'], MD: ['2'], NC: ['2'], SC: ['2'], VA: ['2'], WV: ['2'],
  AL: ['3'], FL: ['3'], GA: ['3'], MS: ['3'], TN: ['3'],
  IN: ['4'], KY: ['4'], MI: ['4'], OH: ['4'],
  IA: ['5'], MN: ['5'], MT: ['5'], ND: ['5'], SD: ['5'], WI: ['5'],
  IL: ['6'], KS: ['6'], MO: ['6'], NE: ['6'],
  AR: ['7'], LA: ['7'], OK: ['7'], TX: ['7'],
  AZ: ['8'], CO: ['8'], ID: ['8'], NM: ['8'], NV: ['8'], UT: ['8'], WY: ['8'],
  AK: ['9'], CA: ['9'], HI: ['9'], OR: ['9'], WA: ['9']
};

const AU_STATE_POSTCODE_PREFIX = {
  NSW: ['1', '2'], VIC: ['3', '8'], QLD: ['4', '9'], SA: ['5'], WA: ['6'], TAS: ['7'], NT: ['08', '09'], ACT: ['02', '26', '29']
};

const FOREIGN_COUNTRY_TERMS = {
  IN: /\b(nepal|bhutan|bangladesh|pakistan|sri\s*lanka|birtamode|kathmandu|pokhara|biratnagar|thimphu|paro|phuentsholing|dhaka|chittagong|karachi|lahore|colombo)\b/i,
  US: /(?:,\s*(mexico|canada)\b|\b(tijuana|ciudad\s+juarez|monterrey|mexicali|toronto|vancouver|montreal|quebec\s+city|british\s+columbia)\b)/i,
  GB: /(?:,\s*(france|ireland)\b|\b(republic\s+of\s+ireland|dublin|cork|galway|limerick|calais)\b)/i,
  AU: /(?:,\s*(new\s+zealand|singapore|indonesia)\b|\b(auckland|wellington|christchurch)\b)/i,
  AE: /(?:,\s*(saudi\s+arabia|qatar|oman|kuwait|bahrain|iran|islamic\s+republic\s+of\s+iran)\b|\b(riyadh|jeddah|dammam|doha|muscat|sohar|buraimi|manama|iran|tehran|tehran\s+province|shiraz|isfahan|mashhad|tabriz|karaj|ahvaz|qom)\b|\u062a\u0647\u0631\u0627\u0646|\u0627\u06cc\u0631\u0627\u0646)/i
};

const IN_BORDER_SPILLOVER_RE = /\b(siliguri|kalimpong|darjeeling|dārjiling|kurseong|mirik|bagdogra|matigara|jalpaiguri|alipurduar|cooch\s*behar|chalsa|salbari|dagapur|sevoke|gorubathan|naxalbari)\b/i;

const IN_STATE_BOXES = {
  sikkim: { minLat: 27.07, maxLat: 28.14, minLng: 88.00, maxLng: 88.95 },
  goa: { minLat: 14.88, maxLat: 15.82, minLng: 73.65, maxLng: 74.35 },
  karnataka: { minLat: 11.55, maxLat: 18.48, minLng: 74.05, maxLng: 78.60 },
  kerala: { minLat: 8.28, maxLat: 12.80, minLng: 74.85, maxLng: 77.45 }
};

const GENERIC_NOISE_NAME_RE = /^(?:hospitals?|clinics?|doctors?|pharmacies|medical\s*stores?|facebook|instagram|youtube|justdial|linkedin|whatsapp|sulekha|practo)$/i;

// IN spillover metro checks (rejected when scraping outside that metro/state)
const IN_MAJOR_METROS = [
  { city: 'mumbai', state: 'maharashtra', re: /\b(mumbai|navi mumbai|thane|andheri|bandra|borivali|malad|kandivali|powai|dadar|ulhasnagar|kalyan|ambernath|dombivli)\b/i },
  { city: 'delhi', state: 'delhi', re: /\b(new delhi|delhi|dwarka|rohini|saket|karol bagh|noida|gurgaon|gurugram|faridabad|ghaziabad)\b/i },
  { city: 'bengaluru', state: 'karnataka', re: /\b(bengaluru|bangalore|whitefield|indiranagar|koramangala|jayanagar|marathahalli|yelahanka)\b/i },
  { city: 'hyderabad', state: 'telangana', re: /\b(hyderabad|secunderabad|gachibowli|madhapur|kukatpally|banjara hills|jubilee hills)\b/i },
  { city: 'chennai', state: 'tamil nadu', re: /\b(chennai|madras|adyar|velachery|tambaram|anna nagar|t nagar)\b/i },
  { city: 'kolkata', state: 'west bengal', re: /\b(kolkata|calcutta|salt lake|howrah|ballygunge|new town|barasat)\b/i },
  { city: 'pune', state: 'maharashtra', re: /\b(pune|pimpri|chinchwad|hinjewadi|kothrud|baner|wakad)\b/i },
  { city: 'ahmedabad', state: 'gujarat', re: /\b(ahmedabad|gandhinagar|sg highway|satellite|navrangpura)\b/i },
  { city: 'jaipur', state: 'rajasthan', re: /\b(jaipur|vaishali nagar|malviya nagar|mansarovar)\b/i },
  { city: 'guwahati', state: 'assam', re: /\b(guwahati|dispur|assam|silchar|dibrugarh)\b/i },
  { city: 'vijayawada', state: 'andhra pradesh', re: /\b(vijayawada|kanuru|poranki|gudlavalleru|patamata|benz\s*circle|gannavaram)\b/i },
  { city: 'guntur', state: 'andhra pradesh', re: /\b(guntur|brodipet|arundelpet|gorantla|koritepadu|tenali|mangalagiri|namburu)\b/i },
  { city: 'visakhapatnam', state: 'andhra pradesh', re: /\b(visakhapatnam|vizag|anakapalli|gajuwaka|madhurawada)\b/i },
  { city: 'tirupati', state: 'andhra pradesh', re: /\b(tirupati|chittoor|madanapalle|srikalahasti)\b/i },
  { city: 'nellore', state: 'andhra pradesh', re: /\b(nellore|ongole|chirala|kavali)\b/i },
  { city: 'kurnool', state: 'andhra pradesh', re: /\b(kurnool|nandyal|adoni)\b/i },
  { city: 'rajahmundry', state: 'andhra pradesh', re: /\b(rajahmundry|rajamahendravaram|kakinada|bhimavaram|amalapuram|eluru|tanuku)\b/i },
  { city: 'nagpur', state: 'maharashtra', re: /\b(nagpur|amravati|nashik|aurangabad)\b/i },
  { city: 'siliguri', state: 'west bengal', re: /\b(siliguri|darjeeling|dārjiling|kalimpong|jalpaiguri|kurseong|bagdogra|west bengal|matigara|chalsa|salbari|dagapur|sevoke)\b/i },
  { city: 'belgaum', state: 'karnataka', re: /\b(belgaum|belagavi)\b/i },
  { city: 'hubli', state: 'karnataka', re: /\b(hubli|hubballi|dharwad)\b/i },
  { city: 'mangaluru', state: 'karnataka', re: /\b(mangalore|mangaluru|udupi|manipal)\b/i },
  { city: 'goa', state: 'goa', re: /\b(panaji|margao|madgaon|vasco|ponda|mapusa|pajifond)\b/i },
  { city: 'kochi', state: 'kerala', re: /\b(kochi|cochin|ernakulam|thiruvananthapuram|trivandrum|kozhikode|calicut|thrissur)\b/i },
  { city: 'coimbatore', state: 'tamil nadu', re: /\b(coimbatore|madurai|salem|tiruchirappalli|trichy|tirunelveli)\b/i },
  { city: 'indore', state: 'madhya pradesh', re: /\b(indore|bhopal|gwalior|jabalpur|ujjain)\b/i },
  { city: 'lucknow', state: 'uttar pradesh', re: /\b(lucknow|kanpur|varanasi|agra|prayagraj|allahabad|meerut)\b/i },
  { city: 'surat', state: 'gujarat', re: /\b(surat|vadodara|baroda|rajkot|bhavnagar)\b/i },
  { city: 'patna', state: 'bihar', re: /\b(patna|gaya|muzaffarpur|bhagalpur)\b/i },
  { city: 'bhubaneswar', state: 'odisha', re: /\b(bhubaneswar|cuttack|rourkela|puri)\b/i },
  { city: 'ranchi', state: 'jharkhand', re: /\b(ranchi|jamshedpur|dhanbad)\b/i },
  { city: 'raipur', state: 'chhattisgarh', re: /\b(raipur|bilaspur|bhilai)\b/i },
  { city: 'chandigarh', state: 'chandigarh', re: /\b(chandigarh|mohali|panchkula|ludhiana|amritsar|jalandhar)\b/i }
];

// 3-digit Indian PIN prefixes for major city/district clusters (prevents cross-district leaks within the same state)
const IN_CITY_PIN3 = {
  guntur: ['522'], tenali: ['522'], mangalagiri: ['522'],
  vijayawada: ['520', '521'], machilipatnam: ['521'],
  visakhapatnam: ['530', '531'], vizag: ['530', '531'],
  kakinada: ['533'], rajahmundry: ['533'], rajamahendravaram: ['533'],
  eluru: ['534'], bhimavaram: ['534'],
  ongole: ['523'], chirala: ['523'],
  nellore: ['524'],
  tirupati: ['517'], chittoor: ['517'], madanapalle: ['517'],
  kurnool: ['518'], nandyal: ['518'],
  anantapur: ['515'], kadapa: ['516'],
  hyderabad: ['500', '501', '502'], secunderabad: ['500'],
  warangal: ['506'], karimnagar: ['505'], nizamabad: ['503'],
  bengaluru: ['560', '562'], bangalore: ['560', '562'],
  mysuru: ['570'], mysore: ['570'],
  ballari: ['583'], bellary: ['583'],
  hubballi: ['580'], hubli: ['580'], dharwad: ['580'],
  belagavi: ['590'], belgaum: ['590'],
  mangaluru: ['575'], mangalore: ['575'],
  chennai: ['600', '601', '602', '603'], coimbatore: ['641'], madurai: ['625'],
  mumbai: ['400', '401', '410'], 'navi mumbai': ['400', '410'], thane: ['400', '401'],
  pune: ['411', '412'], 'pimpri chinchwad': ['411', '412'], nagpur: ['440'], nashik: ['422'],
  delhi: ['110'], 'new delhi': ['110'], 'delhi ncr': ['110', '201', '122', '121'],
  noida: ['201'], gurugram: ['122'], gurgaon: ['122'],
  kolkata: ['700', '711', '743'], howrah: ['711'],
  ahmedabad: ['380', '382'], gandhinagar: ['382'], surat: ['395'], vadodara: ['390'],
  jaipur: ['302'], lucknow: ['226'], kanpur: ['208'], indore: ['452'], bhopal: ['462'],
  kochi: ['682'], ernakulam: ['682'], thiruvananthapuram: ['695'],
  patna: ['800'], bhubaneswar: ['751', '753'], cuttack: ['753'],
  chandigarh: ['160', '140', '134']
};

const US_FULL_TO_ABBR = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO',
  connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY',
  louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH',
  'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND',
  ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
  'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA',
  washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY'
};

function canonState(raw = '', cc = 'IN') {
  const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (cc === 'IN') return IN_STATE_ALIASES[clean] || clean;
  if (cc === 'US') {
    const up = clean.toUpperCase();
    if (US_STATES instanceof Set ? US_STATES.has(up) : Boolean(US_STATES[up])) return up;
    return US_FULL_TO_ABBR[clean] || up;
  }
  if (cc === 'AU') {
    const map = { 'new south wales': 'NSW', 'victoria': 'VIC', 'queensland': 'QLD', 'western australia': 'WA', 'south australia': 'SA', 'tasmania': 'TAS', 'northern territory': 'NT', 'australian capital territory': 'ACT' };
    return map[clean] || clean.toUpperCase();
  }
  if (cc === 'AE') {
    const map = { 'dubai': 'DU', 'abu dhabi': 'AZ', 'sharjah': 'SH', 'ajman': 'AJ', 'umm al quwain': 'UQ', 'ras al khaimah': 'RK', 'fujairah': 'FU' };
    return map[clean] || clean;
  }
  return clean;
}

function packCompactBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const minLat = Number(bounds.minLat), maxLat = Number(bounds.maxLat);
  const minLng = Number(bounds.minLng), maxLng = Number(bounds.maxLng);
  if (![minLat, maxLat, minLng, maxLng].every(Number.isFinite)) return null;
  const r = (n) => Math.round(n * 10000) / 10000;
  return [r(minLat), r(maxLat), r(minLng), r(maxLng)];
}

function unpackCompactBounds(packed) {
  if (Array.isArray(packed) && packed.length === 4 && packed.every(Number.isFinite)) {
    return { minLat: packed[0], maxLat: packed[1], minLng: packed[2], maxLng: packed[3] };
  }
  if (packed && Number.isFinite(Number(packed.minLat)) && Number.isFinite(Number(packed.maxLat))
      && Number.isFinite(Number(packed.minLng)) && Number.isFinite(Number(packed.maxLng))) {
    return {
      minLat: Number(packed.minLat), maxLat: Number(packed.maxLat),
      minLng: Number(packed.minLng), maxLng: Number(packed.maxLng)
    };
  }
  return null;
}

function extractPostalCode(lead, fullText, cc) {
  const direct = String(lead?.pincode || lead?.postalCode || '').trim();
  if (direct) return direct;
  const parsed = parseAddress(fullText, cc);
  return String(parsed?.postalCode || '').trim();
}

function checkPostalCodeMatch(postalCode, targetStateCanon, cc) {
  const code = String(postalCode || '').trim();
  if (!code || !targetStateCanon) return true;
  if (cc === 'IN') {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) return true;
    const allowed = IN_STATE_PIN_PREFIXES[targetStateCanon];
    if (!allowed || !allowed.length) return true;
    return allowed.some((p) => digits.startsWith(p));
  }
  if (cc === 'US') {
    const digits = code.replace(/\D/g, '');
    if (digits.length < 5) return true;
    const allowed = US_STATE_ZIP_FIRST_DIGIT[targetStateCanon];
    return !allowed || allowed.includes(digits[0]);
  }
  if (cc === 'AU') {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 4) return true;
    const allowed = AU_STATE_POSTCODE_PREFIX[targetStateCanon];
    return !allowed || allowed.some((p) => digits.startsWith(p));
  }
  if (cc === 'GB') {
    const clean = code.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{1,2}\d/.test(clean)) return true;
    const prefix2 = clean.slice(0, 2);
    if (targetStateCanon === 'northern ireland') return prefix2 === 'BT';
    if (targetStateCanon === 'scotland') return /^(AB|DD|DG|EH|FK|G\d|HS|IV|KA|KW|KY|ML|PA|PH|TD|ZE)/.test(clean);
    if (targetStateCanon === 'wales') return /^(CF|LD|LL|NP|SA|SY)/.test(clean);
  }
  return true;
}

/**
 * Strict 5-country geographic clip.
 * @param {object} lead
 * @param {object} target { country, targetCity, targetState, targetDistrict, scope, bounds }
 * @returns {{ ok: boolean, reason: string }}
 */
function passesGeoBoundaryGate(lead = {}, target = {}) {
  if (!lead || typeof lead !== 'object') return { ok: false, reason: 'invalid_lead' };
  const leadNameClean = String(lead.name || '').trim();
  if (!leadNameClean || GENERIC_NOISE_NAME_RE.test(leadNameClean)) {
    return { ok: false, reason: 'generic_noise_name' };
  }
  const cc = String(target.country || lead.country || 'IN').toUpperCase().slice(0, 4);
  const targetStateRaw = String(target.targetState || target.stateName || '').trim();
  const targetCityRaw = String(target.targetCity || target.city || '').trim();
  const targetStateCanon = canonState(targetStateRaw, cc);
  const targetCityLower = targetCityRaw.toLowerCase();
  const scope = String(target.scope || 'city').toLowerCase();

  // 1. Coordinate Bounds Gate
  const lat = Number(lead.lat);
  const lng = Number(lead.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
  if (hasCoords) {
    const cBox = COUNTRY_BOXES[cc];
    if (cBox && (lat < cBox.minLat || lat > cBox.maxLat || lng < cBox.minLng || lng > cBox.maxLng)) {
      return { ok: false, reason: `outside_country_${cc}` };
    }
    const stateBox = cc === 'IN' && targetStateCanon ? IN_STATE_BOXES[targetStateCanon] : null;
    if (stateBox && (lat < stateBox.minLat || lat > stateBox.maxLat || lng < stateBox.minLng || lng > stateBox.maxLng)) {
      return { ok: false, reason: `outside_state_box_${targetStateCanon}` };
    }
    const tb = unpackCompactBounds(target.bounds);
    if (tb) {
      const pad = scope === 'state' ? 0.03 : (scope === 'district' ? 0.05 : 0.035);
      if (lat < tb.minLat - pad || lat > tb.maxLat + pad || lng < tb.minLng - pad || lng > tb.maxLng + pad) {
        return { ok: false, reason: 'outside_target_bounds' };
      }
    }
  }

  // Build text corpus from actual lead location fields (avoid trusting synthesized zone suffix alone)
  const rawAddr = String(lead.address || '').trim();
  const leadCity = String(lead.city || '').trim();
  const leadState = String(lead.state || '').trim();
  const leadLoc = String(lead.locality || lead.area || '').trim();
  const platformLink = String(lead.platformLink || '').trim();
  const fullText = [rawAddr, leadLoc, leadCity, leadState, String(lead.pincode || lead.postalCode || '')].filter(Boolean).join(', ');

  // 2. Foreign / Adjacent border spill rejection (Nepal/Bhutan/Mexico/Canada/Ireland/GCC)
  const foreignRe = FOREIGN_COUNTRY_TERMS[cc];
  if (foreignRe) {
    const targetText = `${targetCityLower} ${targetStateRaw.toLowerCase()}`;
    const addrToCheck = `${rawAddr} ${leadCity} ${leadState} ${lead.name || ''}`;
    const m = addrToCheck.match(foreignRe);
    const matchedTerm = String((m && (m[1] || m[2])) || '').trim().toLowerCase();
    if (matchedTerm && !targetText.includes(matchedTerm)) {
      return { ok: false, reason: `foreign_or_border_leak:${matchedTerm}` };
    }
  }

  // 2b. Foreign phone country-code leak guard (e.g. +98 Iran inside AE, +92/+880 inside IN)
  const phoneList = [lead.phone, lead.mobilePhone, lead.landlinePhone, ...(Array.isArray(lead.phones) ? lead.phones : [])].filter(Boolean);
  if (cc === 'AE' && phoneList.some((p) => /^(?:\+|00)?98\d{7,}$/.test(String(p).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\s()-]/g, '')))) {
    return { ok: false, reason: 'foreign_phone_leak:IR:+98' };
  }
  if (cc === 'IN' && phoneList.some((p) => /^(?:\+|00)?(?:92|880)\d{7,}$/.test(String(p).replace(/[\s()-]/g, '')))) {
    return { ok: false, reason: 'foreign_phone_leak:PK_BD' };
  }

  // 3. Postal code / PIN / ZIP prefix validation against targetState (and IN 3-digit city/district cluster)
  const postalCode = extractPostalCode(lead, fullText, cc);
  if (postalCode && targetStateCanon && !checkPostalCodeMatch(postalCode, targetStateCanon, cc)) {
    return { ok: false, reason: `postal_mismatch:${postalCode}:${targetStateCanon}` };
  }
  if (cc === 'IN' && postalCode && targetCityLower && (scope === 'city' || scope === 'district')) {
    const pinDigits = String(postalCode).replace(/\D/g, '');
    if (pinDigits.length === 6) {
      const targetCityAliasesPin = [targetCityLower, ...resolveCityAliases(targetCityLower)];
      let expectedPin3 = Array.isArray(target.expectedPinPrefixes) && target.expectedPinPrefixes.length
        ? target.expectedPinPrefixes
        : null;
      if (!expectedPin3) {
        for (const a of targetCityAliasesPin) {
          if (IN_CITY_PIN3[a]) { expectedPin3 = IN_CITY_PIN3[a]; break; }
        }
      }
      if (expectedPin3 && expectedPin3.length && !expectedPin3.some((p) => pinDigits.startsWith(p))) {
        return { ok: false, reason: `pin3_district_mismatch:${pinDigits}:${targetCityLower}` };
      }
    }
  }

  // 4. Parsed state conflict check
  const parsed = parseAddress(fullText, cc);
  const parsedStateCanon = canonState(parsed?.state || leadState, cc);
  if (targetStateCanon && parsedStateCanon && parsedStateCanon !== targetStateCanon) {
    // Allow Delhi-NCR or Greater London inside England exceptions
    const allowedAlias = (targetStateCanon === 'delhi' && (parsedStateCanon === 'haryana' || parsedStateCanon === 'uttar pradesh') && targetCityLower.includes('ncr'))
      || (targetStateCanon === 'chandigarh' && (parsedStateCanon === 'punjab' || parsedStateCanon === 'haryana'))
      || (cc === 'GB' && targetStateCanon === 'england' && parsedStateCanon === 'greater london')
      || (cc === 'CA' && targetStateCanon === 'ontario' && parsedStateCanon === 'quebec' && targetCityLower.includes('ottawa'));
    if (!allowedAlias) {
      return { ok: false, reason: `state_mismatch:${parsedStateCanon}!=${targetStateCanon}` };
    }
  }

  // 5. Indian cross-metro / border town / platform slug leak check (e.g. JustDial /comp/mumbai/ or /comp/siliguri/ in Sikkim)
  if (cc === 'IN') {
    const mediaUrls = `${platformLink} ${lead.photo || ''} ${lead.logo || ''}`.toLowerCase();
    const isTargetWb = targetStateCanon === 'west bengal' || IN_BORDER_SPILLOVER_RE.test(targetCityLower);
    if (!isTargetWb) {
      const bm = `${rawAddr} ${leadCity} ${leadState} ${leadNameClean} ${mediaUrls}`.match(IN_BORDER_SPILLOVER_RE);
      if (bm) return { ok: false, reason: `wb_border_spillover:${bm[1].toLowerCase()}` };
    }
    const targetCityAliases = Array.from(new Set([
      ...resolveCityAliases(targetCityLower),
      ...resolveTwinCityNames(targetCityLower, cc)
    ]));
    const isStateOrDistrictTarget = scope === 'state' || scope === 'district' || !targetCityLower || targetCityLower === targetStateCanon;
    for (const metro of IN_MAJOR_METROS) {
      const targetMatchesMetro = targetCityLower.includes(metro.city)
        || metro.re.test(targetCityLower)
        || targetCityAliases.some((a) => a === metro.city || metro.re.test(a))
        || (isStateOrDistrictTarget && targetStateCanon && targetStateCanon === metro.state);
      if (targetMatchesMetro) continue;
      if (mediaUrls.includes(`/comp/${metro.city}/`) || platformLink.toLowerCase().includes(`/${metro.city}/`)) {
        return { ok: false, reason: `platform_metro_leak:${metro.city}` };
      }
      if (!hasCoords && metro.re.test(`${rawAddr} ${leadCity} ${leadNameClean}`)) {
        return { ok: false, reason: `coordless_metro_leak:${metro.city}` };
      }
    }
  }

  return { ok: true, reason: 'ok' };
}

module.exports = {
  COUNTRY_BOXES,
  IN_STATE_PIN_PREFIXES,
  canonState,
  packCompactBounds,
  unpackCompactBounds,
  checkPostalCodeMatch,
  passesGeoBoundaryGate
};
