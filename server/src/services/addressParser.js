'use strict';

/**
 * server/src/services/addressParser.js
 * Multi-Country Structured Address Parser across IN, US, GB, AU, AE.
 * Extracts streetToken, area/locality, city, state/emirate/county, postalCode, and country
 * without stamping Search Zone metadata into city or locality.
 */

const US_STATES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
  'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC',
  'SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'
]);
const US_STATE_NAMES = {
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

const { IN_STATE_NAMES } = require('../geo/geoCanonical');

const IN_STATES = IN_STATE_NAMES;

const GUNTUR_LOCALITIES = {
  'brodipet': { name: 'Brodipet', pin: '522002' },
  'arundelpet': { name: 'Arundelpet', pin: '522002' },
  'arundalpet': { name: 'Arundelpet', pin: '522002' },
  'gorantla': { name: 'Gorantla', pin: '522034' },
  'koritepadu': { name: 'Koritepadu', pin: '522007' },
  'old guntur': { name: 'Old Guntur', pin: '522001' },
  'kothapet': { name: 'Kothapet', pin: '522001' },
  'main road': { name: 'Main Road', pin: '522001' },
  'sangadigunta': { name: 'Sangadigunta', pin: '522003' },
  'lalapet': { name: 'Lalapet', pin: '522003' },
  'at agraharam': { name: 'At Agraharam', pin: '522004' },
  'ananda theertha agraharam': { name: 'At Agraharam', pin: '522004' },
  'nallapadu': { name: 'Nallapadu', pin: '522005' },
  'krishna nagar': { name: 'Krishna Nagar', pin: '522006' },
  'pattabhipuram': { name: 'Pattabhipuram', pin: '522006' },
  'gujjanagundla': { name: 'Gujjanagundla', pin: '522006' },
  'vidya nagar': { name: 'Vidya Nagar', pin: '522006' },
  'vidyanagar': { name: 'Vidya Nagar', pin: '522006' },
  'syamala nagar': { name: 'Syamala Nagar', pin: '522006' },
  'auto nagar': { name: 'Auto Nagar', pin: '522006' },
  'autonagar': { name: 'Auto Nagar', pin: '522006' },
  'amaravathi road': { name: 'Amaravathi Road', pin: '522007' },
  'amaravati road': { name: 'Amaravathi Road', pin: '522007' },
  'chandramouli nagar': { name: 'Chandramouli Nagar', pin: '522007' },
  'brindavan gardens': { name: 'Brindavan Gardens', pin: '522006' },
  'naaz centre': { name: 'Naaz Centre', pin: '522001' },
  'naaz center': { name: 'Naaz Centre', pin: '522001' },
  'chuttugunta': { name: 'Chuttugunta', pin: '522004' },
  'nallacheruvu': { name: 'Nallacheruvu', pin: '522004' },
  'hanuman nagar': { name: 'Hanuman Nagar', pin: '522006' },
  'lakshmipuram': { name: 'Lakshmipuram', pin: '522007' },
  'laxmipuram': { name: 'Lakshmipuram', pin: '522007' },
  'gujjannaguntla': { name: 'Gujjanagundla', pin: '522006' },
  'gujjanagunta': { name: 'Gujjanagundla', pin: '522006' },
  'kotha peta': { name: 'Kothapet', pin: '522001' },
  'kothapeta': { name: 'Kothapet', pin: '522001' },
  'nagarampalem': { name: 'Nagarampalem', pin: '522004' },
  'donka road': { name: 'Donka Road', pin: '522007' },
  'bharath peta': { name: 'Bharath Peta', pin: '522002' },
  'bharathpet': { name: 'Bharath Peta', pin: '522002' },
  'panduranga nagar': { name: 'Panduranga Nagar', pin: '522007' },
  'guntur bazar': { name: 'Guntur Bazar', pin: '522001' },
  'takkellapadu': { name: 'Takkellapadu', pin: '522509' },
  'nagaral': { name: 'Nagaral', pin: '522001' },
  'rajendra nagar': { name: 'Rajendra Nagar', pin: '522006' },
  'ring road': { name: 'Ring Road', pin: '522007' },
  'inner ring road': { name: 'Inner Ring Road', pin: '522034' },
  'svn colony': { name: 'SVN Colony', pin: '522006' },
  'stambalagaruvu': { name: 'Stambalagaruvu', pin: '522006' },
  'kanna vari thota': { name: 'Kanna Vari Thota', pin: '522004' },
  'pedakakani': { name: 'Pedakakani', pin: '522509' },
  'namburu': { name: 'Namburu', pin: '522508' },
  'mangalagiri': { name: 'Mangalagiri', pin: '522503' },
  'perecherla': { name: 'Perecherla', pin: '522009' }
};

const IN_CITY_STATE_MAP = {
  guntur: 'Andhra Pradesh', vijayawada: 'Andhra Pradesh', visakhapatnam: 'Andhra Pradesh', vizag: 'Andhra Pradesh',
  tirupati: 'Andhra Pradesh', nellore: 'Andhra Pradesh', kakinada: 'Andhra Pradesh', rajahmundry: 'Andhra Pradesh',
  kurnool: 'Andhra Pradesh', kadapa: 'Andhra Pradesh', anantapur: 'Andhra Pradesh', ongole: 'Andhra Pradesh',
  eluru: 'Andhra Pradesh', machilipatnam: 'Andhra Pradesh', vizianagaram: 'Andhra Pradesh', tenali: 'Andhra Pradesh',
  hyderabad: 'Telangana', secunderabad: 'Telangana', warangal: 'Telangana', karimnagar: 'Telangana', nizamabad: 'Telangana',
  bangalore: 'Karnataka', bengaluru: 'Karnataka', mysore: 'Karnataka', mysuru: 'Karnataka', mangalore: 'Karnataka',
  chennai: 'Tamil Nadu', coimbatore: 'Tamil Nadu', madurai: 'Tamil Nadu', salem: 'Tamil Nadu', trichy: 'Tamil Nadu',
  mumbai: 'Maharashtra', pune: 'Maharashtra', nagpur: 'Maharashtra', nashik: 'Maharashtra', thane: 'Maharashtra',
  delhi: 'Delhi', 'new delhi': 'Delhi', noida: 'Uttar Pradesh', ghaziabad: 'Uttar Pradesh', gurgaon: 'Haryana', gurugram: 'Haryana',
  ahmedabad: 'Gujarat', surat: 'Gujarat', vadodara: 'Gujarat', rajkot: 'Gujarat',
  kolkata: 'West Bengal', howrah: 'West Bengal', jaipur: 'Rajasthan', jodhpur: 'Rajasthan', udaipur: 'Rajasthan',
  lucknow: 'Uttar Pradesh', kanpur: 'Uttar Pradesh', varanasi: 'Uttar Pradesh', agra: 'Uttar Pradesh',
  kochi: 'Kerala', cochin: 'Kerala', thiruvananthapuram: 'Kerala', bhopal: 'Madhya Pradesh', indore: 'Madhya Pradesh',
  patna: 'Bihar', bhubaneswar: 'Odisha', chandigarh: 'Chandigarh'
};

const US_CITY_STATE_MAP = {
  austin: 'TX', dallas: 'TX', houston: 'TX', 'san antonio': 'TX', 'fort worth': 'TX',
  'los angeles': 'CA', 'san francisco': 'CA', 'san diego': 'CA', 'san jose': 'CA', sacramento: 'CA',
  miami: 'FL', orlando: 'FL', tampa: 'FL', jacksonville: 'FL', chicago: 'IL',
  'new york': 'NY', brooklyn: 'NY', queens: 'NY', manhattan: 'NY', seattle: 'WA', atlanta: 'GA',
  denver: 'CO', phoenix: 'AZ', boston: 'MA', philadelphia: 'PA', nashville: 'TN', charlotte: 'NC',
  troy: 'MI', detroit: 'MI', 'auburn hills': 'MI', 'rochester hills': 'MI', clawson: 'MI',
  birmingham: 'MI', 'royal oak': 'MI', 'bloomfield hills': 'MI', 'madison heights': 'MI',
  'sterling heights': 'MI', utica: 'MI', pontiac: 'MI', 'grand rapids': 'MI', warren: 'MI'
};

const NON_AREA_FRAGMENT_RE = /^(?:buildings?(?:\s+[a-z0-9-]+)?|.*\bbuilding\b.*|[a-z]\s+(?:and|&)\s+[a-z]|suite\s*[\w-]*|ste\.?\s*[\w-]*|unit\s*[\w-]*|floor\s*[\w-]*|fl\.?\s*\d+|wing\s*[\w-]*|tower\s*[\w-]*|shop\s*(?:no\.?)?(?:\s*-\s*)?[\w-]*|office\s*(?:no\.?)?\s*[\w-]*|p\.?\s*o\.?\s*box\s*\d*)$/i;
const ISO_COUNTRY_ONLY_RE = /^(?:IN|US|GB|UK|AU|AE|UAE|CA|DE|FR|SA|IR)$/i;
const AE_AREA_EMIRATE_RE = [
  { re: /\b(?:dubai|deira|bur\s*dubai|mankhool|karama|satwa|al\s*quoz|al\s*barsha|jumeirah|jlt|jvc|business\s*bay|downtown\s*dubai|difc|silicon\s*oasis|international\s*city|mirdif|oud\s*metha|jebel\s*ali|motor\s*city|al\s*wasl|al\s*warqa|meydan|al\s*qiyadah)\b|\u062f\u0628\u064a/i, emirate: 'Dubai' },
  { re: /\b(?:abu\s*dhabi|muss?aff?ah|al\s*ain|khalifa\s*city|reem\s*island|yas\s*island|saadiyat|al\s*zahiyah|al\s*khalidiyah|al\s*bateen|bani\s*yas|al\s*shahama|madinat\s*zayed|ruwais|al\s*dhafra)\b|\u0623\u0628\u0648\u0638\u0628\u064a|\u0627\u0628\u0648\u0638\u0628\u064a/i, emirate: 'Abu Dhabi' },
  { re: /\b(?:sharjah|al\s*majaz|muwaileh|al\s*qasimia|al\s*khan|al\s*nahda\s*sharjah|rolla)\b|\u0627\u0644\u0634\u0627\u0631\u0642\u0629/i, emirate: 'Sharjah' },
  { re: /\b(?:ajman|al\s*nuaimiya|nuaimiya|al\s*jurf|al\s*rashidiya\s*ajman)\b|\u0639\u062c\u0645\u0627\u0646/i, emirate: 'Ajman' },
  { re: /\b(?:ras\s*al\s*khaimah|al\s*nakheel|al\s*hamra\s*rak)\b|\u0631\u0623\u0633\s*\u0627\u0644\u062e\u064a\u0645\u0629/i, emirate: 'Ras Al Khaimah' },
  { re: /\b(?:fujairah|dibba\s*al\s*fujairah|al\s*faseel)\b|\u0627\u0644\u0641\u062c\u064a\u0631\u0629/i, emirate: 'Fujairah' },
  { re: /\b(?:umm\s*al\s*quwain|uaq)\b|\u0623\u0645\s*\u0627\u0644\u0642\u064a\u0648\u064a\u0646/i, emirate: 'Umm Al Quwain' }
];

const AU_CITY_STATE_MAP = {
  sydney: 'NSW', newcastle: 'NSW', melbourne: 'VIC', geelong: 'VIC',
  brisbane: 'QLD', 'gold coast': 'QLD', perth: 'WA', adelaide: 'SA', hobart: 'TAS', canberra: 'ACT', darwin: 'NT'
};

const AE_CITY_STATE_MAP = {
  dubai: 'Dubai', 'abu dhabi': 'Abu Dhabi', sharjah: 'Sharjah', ajman: 'Ajman',
  'ras al khaimah': 'Ras Al Khaimah', fujairah: 'Fujairah', 'umm al quwain': 'Umm Al Quwain'
};

const AU_STATES = new Set(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);
const AU_STATE_NAMES = {
  nsw: 'NSW', 'new south wales': 'NSW',
  vic: 'VIC', victoria: 'VIC',
  qld: 'QLD', queensland: 'QLD',
  wa: 'WA', 'western australia': 'WA',
  sa: 'SA', 'south australia': 'SA',
  tas: 'TAS', tasmania: 'TAS',
  act: 'ACT', 'australian capital territory': 'ACT',
  nt: 'NT', 'northern territory': 'NT'
};
const AE_EMIRATES = ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Fujairah', 'Umm Al Quwain'];

function extractStreetToken(rawAddress = '') {
  const m = String(rawAddress || '').match(/\b(\d{1,6})\s+([a-z0-9]{3,})/i);
  return m ? `${m[1]} ${m[2].toLowerCase()}` : '';
}

function parseAddress(rawAddress = '', countryCode = 'IN', fallbackCity = '') {
  const addr = String(rawAddress || '').replace(/\s+/g, ' ').trim();
  const cc = String(countryCode || 'IN').toUpperCase();
  const out = {
    area: '',
    city: '',
    state: '',
    postalCode: '',
    country: cc,
    streetToken: extractStreetToken(addr)
  };
  const safeFallbackCity = ISO_COUNTRY_ONLY_RE.test(String(fallbackCity || '').trim()) ? '' : String(fallbackCity || '').trim();
  if (!addr) {
    out.city = safeFallbackCity;
    if (cc === 'AE' && safeFallbackCity && AE_CITY_STATE_MAP[safeFallbackCity.toLowerCase()]) {
      out.state = AE_CITY_STATE_MAP[safeFallbackCity.toLowerCase()];
    }
    return out;
  }

  const parts = addr.split(',').map((s) => s.trim()).filter(Boolean);

  if (cc === 'US' || cc === 'CA') {
    const stateZipMatch = addr.match(/\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+(\d{5})(?:-\d{4})?\b/i);
    const fullStateZipMatch = !stateZipMatch && cc === 'US'
      ? addr.match(new RegExp(`\\b(${Object.keys(US_STATE_NAMES).join('|')})\\s+(\\d{5})(?:-\\d{4})?\\b`, 'i'))
      : null;
    if (stateZipMatch) {
      out.postalCode = stateZipMatch[1];
    } else if (fullStateZipMatch) {
      out.state = US_STATE_NAMES[fullStateZipMatch[1].toLowerCase()] || out.state;
      out.postalCode = fullStateZipMatch[2];
    } else {
      const caMatch = addr.match(/\b([A-Z]\d[A-Z]\s?\d[A-Z]\d)\b/i);
      if (caMatch) {
        out.postalCode = caMatch[1].toUpperCase();
      } else {
        const trailingText = parts.length > 1 ? parts.slice(1).join(', ') : '';
        const allZips = trailingText ? Array.from(trailingText.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)) : [];
        if (allZips.length > 0) out.postalCode = allZips[allZips.length - 1][1];
      }
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const seg = parts[i].replace(/\b\d{5}(?:-\d{4})?\b/g, '').trim();
      if (/^(?:usa|united states|us|canada|ca)$/i.test(seg)) continue;
      const stCode = seg.toUpperCase();
      if (US_STATES.has(stCode)) { out.state = stCode; continue; }
      const stFull = US_STATE_NAMES[seg.toLowerCase()];
      if (stFull) { out.state = stFull; continue; }
      const combo = seg.match(/^(.+?)\s+([A-Z]{2})$/);
      if (combo && US_STATES.has(combo[2])) {
        out.state = combo[2];
        if (!out.city && !NON_AREA_FRAGMENT_RE.test(combo[1].trim())) out.city = combo[1].trim();
        continue;
      }
      if (!out.city && seg && !/^\d/.test(seg) && !NON_AREA_FRAGMENT_RE.test(seg) && seg.length <= 40) {
        out.city = seg;
      } else if (out.city && !out.area && i > 0 && !/^\d/.test(seg) && !NON_AREA_FRAGMENT_RE.test(seg) && seg.length <= 40) {
        out.area = seg;
      }
    }
    if (parts.length === 1 && safeFallbackCity && parts[0].toLowerCase() !== safeFallbackCity.toLowerCase()) {
      out.city = safeFallbackCity;
      if (!NON_AREA_FRAGMENT_RE.test(parts[0])) out.area = parts[0];
    } else if (!out.city && safeFallbackCity) {
      out.city = safeFallbackCity;
    }
    const usCityKey = String(out.city || safeFallbackCity || '').toLowerCase().trim();
    if (!out.state && US_CITY_STATE_MAP[usCityKey]) {
      out.state = US_CITY_STATE_MAP[usCityKey];
    }
    return out;
  }

  if (cc === 'IN') {
    const allPins = Array.from(addr.matchAll(/\b([1-8]\d{5})\b/g));
    if (allPins.length > 0) out.postalCode = allPins[allPins.length - 1][1];
    for (const st of IN_STATES) {
      if (new RegExp(`\\b${st}\\b`, 'i').test(addr)) { out.state = st; break; }
    }
    const cleanParts = [];
    for (const p of parts) {
      const cleaned = p.replace(/\b[1-8]\d{5}\b/g, '').replace(/\bIndia\b/gi, '').trim();
      if (!cleaned || IN_STATES.some((s) => s.toLowerCase() === cleaned.toLowerCase()) || NON_AREA_FRAGMENT_RE.test(cleaned)) continue;
      if (cleanParts.length === 0 || cleanParts[cleanParts.length - 1].toLowerCase() !== cleaned.toLowerCase()) {
        cleanParts.push(cleaned);
      }
    }
    if (cleanParts.length >= 2) {
      out.city = cleanParts[cleanParts.length - 1];
      out.area = cleanParts[cleanParts.length - 2];
    } else if (cleanParts.length === 1) {
      if (safeFallbackCity && cleanParts[0].toLowerCase() !== safeFallbackCity.toLowerCase()) {
        out.city = safeFallbackCity;
        out.area = cleanParts[0];
      } else {
        out.city = cleanParts[0];
      }
    }
    if (!out.city && safeFallbackCity) out.city = safeFallbackCity;

    const cityKey = String(out.city || safeFallbackCity || '').toLowerCase().trim();
    const fbKey = String(safeFallbackCity || '').toLowerCase().trim();
    if (!out.state) {
      out.state = IN_CITY_STATE_MAP[cityKey] || IN_CITY_STATE_MAP[fbKey] || '';
    }
    return out;
  }

  if (cc === 'GB') {
    const ukPost = addr.match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i);
    if (ukPost) {
      const compact = ukPost[1].toUpperCase().replace(/\s+/g, '');
      out.postalCode = compact.length > 4 ? `${compact.slice(0, -3)} ${compact.slice(-3)}` : compact;
    }
    const cleanParts = parts
      .map((p) => p.replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi, '').replace(/\b(?:UK|United Kingdom|England|Scotland|Wales)\b/gi, '').replace(/\blondon\s+colony\b/gi, 'London').trim())
      .filter(Boolean);
    if (cleanParts.length >= 2) {
      out.city = cleanParts[cleanParts.length - 1];
      out.area = cleanParts[cleanParts.length - 2];
    } else if (cleanParts.length === 1) {
      if (fallbackCity && cleanParts[0].toLowerCase() !== fallbackCity.toLowerCase()) {
        out.city = fallbackCity;
        out.area = cleanParts[0];
      } else {
        out.city = cleanParts[0];
      }
    }
    if (/\b(?:london\s+colony|greater\s+london)\b/i.test(out.city)) out.city = 'London';
    if (!out.city && /\blondon\b/i.test(addr)) out.city = 'London';
    if (!out.city && fallbackCity) out.city = /\blondon\s+colony\b/i.test(fallbackCity) ? 'London' : fallbackCity;
    const ukPcCompact = String(out.postalCode || '').toUpperCase().replace(/\s+/g, '');
    if (/\bscotland\b/i.test(addr) || /\b(edinburgh|glasgow|aberdeen|dundee|inverness|stirling)\b/i.test(addr) || /^(AB|DD|DG|EH|FK|G\d|HS|IV|KA|KW|KY|ML|PA|PH|TD|ZE)/.test(ukPcCompact)) {
      out.state = 'Scotland';
    } else if (/\bwales\b/i.test(addr) || /\b(cardiff|swansea|newport|wrexham)\b/i.test(addr) || /^(CF|LD|LL|NP|SA)/.test(ukPcCompact)) {
      out.state = 'Wales';
    } else if (/\bnorthern\s+ireland\b/i.test(addr) || /\b(belfast|derry|lisburn|newry)\b/i.test(addr) || /^BT/.test(ukPcCompact)) {
      out.state = 'Northern Ireland';
    } else if (/\blondon\b/i.test(addr) || /^london$/i.test(out.city)) {
      out.state = 'Greater London';
    } else {
      out.state = 'England';
    }
    return out;
  }

  if (cc === 'AU') {
    const m = addr.match(/\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s+(\d{4})\b/i);
    if (m) {
      out.state = m[1].toUpperCase();
      out.postalCode = m[2];
    } else {
      const trailingAu = parts.length > 1 ? parts.slice(1).join(', ') : '';
      const allAuPins = trailingAu ? Array.from(trailingAu.matchAll(/\b(\d{4})\b/g)) : [];
      if (allAuPins.length > 0) out.postalCode = allAuPins[allAuPins.length - 1][1];
    }
    const cleanParts = parts
      .map((p) => p.replace(/\b(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/gi, '').replace(/\b\d{4}\b/g, '').replace(/\bAustralia\b/gi, '').trim())
      .filter((p) => p && !NON_AREA_FRAGMENT_RE.test(p));
    if (cleanParts.length >= 2) {
      out.city = cleanParts[cleanParts.length - 1];
      out.area = cleanParts[cleanParts.length - 2];
    } else if (cleanParts.length === 1) {
      if (safeFallbackCity && cleanParts[0].toLowerCase() !== safeFallbackCity.toLowerCase()) {
        out.city = safeFallbackCity;
        out.area = cleanParts[0];
      } else {
        out.city = cleanParts[0];
      }
    }
    if (!out.city && safeFallbackCity) out.city = safeFallbackCity;
    const auCityKey = String(out.city || safeFallbackCity || '').toLowerCase().trim();
    if (!out.state && AU_CITY_STATE_MAP[auCityKey]) {
      out.state = AU_CITY_STATE_MAP[auCityKey];
    }
    return out;
  }

  if (cc === 'AE') {
    for (const em of AE_EMIRATES) {
      if (new RegExp(`\\b${em}\\b`, 'i').test(addr)) { out.state = em; break; }
    }
    if (!out.state) {
      const districtHit = AE_AREA_EMIRATE_RE.find((item) => item.re.test(addr));
      if (districtHit) out.state = districtHit.emirate;
    }
    const aeParts = addr.split(/\s*,\s*|\s+-\s+/).map((s) => s.trim()).filter(Boolean);
    const cleanParts = aeParts
      .map((p) => p.replace(/\b(?:UAE|United Arab Emirates|\u0627\u0644\u0625\u0645\u0627\u0631\u0627\u062a(?:\s+\u0627\u0644\u0639\u0631\u0628\u064a\u0629\s+\u0627\u0644\u0645\u062a\u062d\u062f\u0629)?)\b/gi, '').trim())
      .filter((p) => p && !ISO_COUNTRY_ONLY_RE.test(p) && !NON_AREA_FRAGMENT_RE.test(p) && !/^\d{1,5}$/.test(p));
    if (cleanParts.length >= 2) {
      const tailCity = cleanParts[cleanParts.length - 1];
      out.city = out.state || (!ISO_COUNTRY_ONLY_RE.test(tailCity) ? tailCity : '');
      const prev = cleanParts[cleanParts.length - 2];
      const prev2 = cleanParts.length >= 3 ? cleanParts[cleanParts.length - 3] : '';
      out.area = (out.state && prev.toLowerCase() === out.state.toLowerCase() && prev2) ? prev2 : prev;
    } else if (cleanParts.length === 1) {
      if (safeFallbackCity && cleanParts[0].toLowerCase() !== safeFallbackCity.toLowerCase()) {
        out.city = safeFallbackCity;
        out.area = cleanParts[0];
      } else {
        out.city = out.state || cleanParts[0];
      }
    }
    if (!out.city && safeFallbackCity) out.city = safeFallbackCity;
    if (!out.city && out.state) out.city = out.state;
    const aeCityKey = String(out.city || safeFallbackCity || '').toLowerCase().trim();
    if (!out.state && AE_CITY_STATE_MAP[aeCityKey]) {
      out.state = AE_CITY_STATE_MAP[aeCityKey];
    }
    if (!out.state) {
      const combined = `${addr} ${safeFallbackCity}`;
      const districtHit = AE_AREA_EMIRATE_RE.find((item) => item.re.test(combined));
      if (districtHit) {
        out.state = districtHit.emirate;
        if (!out.city) out.city = districtHit.emirate;
      }
    }
    return out;
  }

  // Generic postal code & city extraction for any of the 195+ countries
  if (!out.postalCode) {
    const pcMatch = addr.match(/\b([A-Z\d]{2,4}[-\s]?[A-Z\d]{2,4})\b/i) || addr.match(/\b(\d{4,6})\b/);
    if (pcMatch) out.postalCode = pcMatch[1];
  }
  if (!out.city && parts.length >= 2) {
    out.city = parts[parts.length - 1].replace(/^[,\s-]+|[,\s-]+$/g, '');
    out.area = parts[parts.length - 2].replace(/^[,\s-]+|[,\s-]+$/g, '');
  }

  if (!out.city && fallbackCity) out.city = fallbackCity;
  return out;
}

function getKnownLocalityAndPin(rawText = '', cityName = '') {
  const t = String(rawText || '').toLowerCase();
  if (/guntur/i.test(cityName) || /guntur/i.test(t)) {
    for (const [k, meta] of Object.entries(GUNTUR_LOCALITIES)) {
      if (new RegExp(`\\b${k}\\b`, 'i').test(t)) return meta;
    }
  }
  return null;
}

function normalizeStateForCountry(rawState = '', countryCode = 'IN') {
  const s = String(rawState || '').trim();
  if (!s) return '';
  const cc = String(countryCode || 'IN').toUpperCase();
  if (cc === 'US') {
    const upper = s.toUpperCase();
    if (US_STATES.has(upper)) return upper;
    const mapped = US_STATE_NAMES[s.toLowerCase()];
    if (mapped) return mapped;
  }
  if (cc === 'AU') {
    const upper = s.toUpperCase();
    if (AU_STATES.has(upper)) return upper;
    const mapped = AU_STATE_NAMES[s.toLowerCase()];
    if (mapped) return mapped;
  }
  return s;
}

module.exports = {
  US_STATES,
  US_STATE_NAMES,
  AU_STATES,
  AU_STATE_NAMES,
  GUNTUR_LOCALITIES,
  IN_CITY_STATE_MAP,
  US_CITY_STATE_MAP,
  AU_CITY_STATE_MAP,
  AE_CITY_STATE_MAP,
  extractStreetToken,
  normalizeStateForCountry,
  parseAddress,
  getKnownLocalityAndPin
};
