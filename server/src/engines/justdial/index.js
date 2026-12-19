'use strict';

/**
 * engines/justdial/index.js
 * Ultra-Fast Native HTTP JustDial Wave-1 + Wave-2 Directory Engine.
 * Direct mobile JSON API (m.justdial.com), zero Chromium overhead, ~0 MB extra RAM.
 * Extracts verified 10-digit mobile numbers, STD landlines, GPS coordinates, and ratings.
 *
 * Split (all-area upgrade Step 1): transport -> mobileFetch.js,
 * desktop SSR/fallback -> ssrFetch.js, taxonomy lookup -> ncatLookup.js.
 */

const { normalizeLead } = require('../contract');
const { parsePhoneDetails } = require('../phoneUtils');
const { RESULTS_URL, isJdMobileBlocked, httpsPost } = require('./mobileFetch');
const { parseJustdialSsrPayload, buildJustdialSsrUrl, fetchJustdialDesktopSsrRows, fetchJustdialWebFallback } = require('./ssrFetch');
const { NCAT_CACHE, lookupNcatId, prewarmNcatIds } = require('./ncatLookup');
const { getLegacyDirectoryAlias } = require('../../geo/geoCanonical');

const EMPTY_JD_CACHE = new Map(); // cacheKey -> expiresAt
const EMPTY_JD_TTL_MS = 30 * 1000;

// Regional towns and AP 2022 reorganized districts mapped to JustDial hub city slugs
const JD_PARENT_HUBS = {
  chilakaluripet: ['Palnadu', 'Narasaraopet', 'Guntur'],
  chilakaluripeta: ['Palnadu', 'Narasaraopet', 'Guntur'],
  sattenapalle: ['Palnadu', 'Narasaraopet', 'Guntur'],
  piduguralla: ['Palnadu', 'Narasaraopet', 'Guntur'],
  vinukonda: ['Palnadu', 'Narasaraopet', 'Guntur'],
  macherla: ['Palnadu', 'Narasaraopet', 'Guntur'],
  gurazala: ['Palnadu', 'Narasaraopet', 'Guntur'],
  narasaraopet: ['Palnadu', 'Guntur'],
  bapatla: ['Bapatla', 'Guntur'],
  chirala: ['Bapatla', 'Prakasam', 'Guntur'],
  repalle: ['Bapatla', 'Guntur'],
  addanki: ['Bapatla', 'Ongole'],
  tenali: ['Guntur'],
  mangalagiri: ['Guntur', 'Vijayawada'],
  ponnur: ['Guntur'],
  tadepalle: ['Vijayawada', 'Guntur'],
  gudivada: ['Krishna', 'Vijayawada'],
  machilipatnam: ['Krishna', 'Vijayawada'],
  nuzvid: ['Eluru', 'Vijayawada'],
  amalapuram: ['Konaseema', 'Rajahmundry', 'Kakinada'],
  bhimavaram: ['West Godavari', 'Eluru'],
  tanuku: ['West Godavari', 'Rajahmundry'],
  palakollu: ['West Godavari', 'Bhimavaram'],
  tadepalligudem: ['West Godavari', 'Eluru'],
  anakapalle: ['Anakapalli', 'Visakhapatnam'],
  narsipatnam: ['Anakapalli', 'Visakhapatnam'],
  srikalahasti: ['Tirupati', 'Chittoor'],
  gudur: ['Tirupati', 'Nellore'],
  madanapalle: ['Annamayya', 'Chittoor'],
  rayachoti: ['Annamayya', 'Kadapa'],
  proddatur: ['Kadapa'],
  nandyal: ['Nandyal', 'Kurnool'],
  hindupur: ['Sri Sathya Sai', 'Anantapur'],
  dharmavaram: ['Sri Sathya Sai', 'Anantapur'],
  parvathipuram: ['Parvathipuram Manyam', 'Vizianagaram'],
  bhadrachalam: ['Khammam'],
  palnadu: ['Narasaraopet', 'Guntur']
};

function resolveParentHubs(city, district = '') {
  const cleanCity = String(city || '').trim();
  const cityLow = cleanCity.toLowerCase();
  const cleanDistrict = String(district || '').replace(/\s+district$/i, '').trim();
  const hubs = [];
  if (cleanDistrict && cleanDistrict.toLowerCase() !== cityLow) hubs.push(cleanDistrict);
  for (const h of JD_PARENT_HUBS[cityLow] || []) {
    if (h && h.toLowerCase() !== cityLow && !hubs.some((x) => x.toLowerCase() === h.toLowerCase())) {
      hubs.push(h);
    }
  }
  return hubs.slice(0, 3);
}

const IN_STATE_JD_HUBS = {
  sikkim: ['Gangtok', 'Namchi', 'Geyzing'],
  goa: ['Panaji', 'Margao', 'Mapusa'],
  tripura: ['Agartala'],
  manipur: ['Imphal'],
  meghalaya: ['Shillong'],
  mizoram: ['Aizawl'],
  nagaland: ['Dimapur', 'Kohima'],
  'arunachal pradesh': ['Itanagar', 'Naharlagun'],
  himachal: ['Shimla', 'Dharamshala', 'Solan'],
  'himachal pradesh': ['Shimla', 'Dharamshala', 'Solan'],
  uttarakhand: ['Dehradun', 'Haridwar', 'Haldwani'],
  kerala: ['Kochi', 'Thiruvananthapuram', 'Kozhikode'],
  telangana: ['Hyderabad', 'Warangal', 'Nizamabad'],
  'andhra pradesh': ['Visakhapatnam', 'Vijayawada', 'Tirupati'],
  karnataka: ['Bengaluru', 'Mysuru', 'Mangaluru'],
  'tamil nadu': ['Chennai', 'Coimbatore', 'Madurai'],
  maharashtra: ['Mumbai', 'Pune', 'Nagpur'],
  gujarat: ['Ahmedabad', 'Surat', 'Vadodara'],
  rajasthan: ['Jaipur', 'Jodhpur', 'Udaipur'],
  'west bengal': ['Kolkata', 'Siliguri', 'Durgapur'],
  assam: ['Guwahati', 'Silchar', 'Dibrugarh'],
  odisha: ['Bhubaneswar', 'Cuttack', 'Rourkela'],
  punjab: ['Ludhiana', 'Chandigarh', 'Amritsar'],
  haryana: ['Gurugram', 'Faridabad', 'Panipat'],
  bihar: ['Patna', 'Gaya', 'Muzaffarpur'],
  jharkhand: ['Ranchi', 'Jamshedpur', 'Dhanbad'],
  chhattisgarh: ['Raipur', 'Bilaspur', 'Durg'],
  'madhya pradesh': ['Indore', 'Bhopal', 'Jabalpur'],
  'uttar pradesh': ['Lucknow', 'Noida', 'Agra'],
  'jammu and kashmir': ['Srinagar', 'Jammu'],
  ladakh: ['Leh']
};

function resolveJustdialCities({ city = '', stateName = '', zones = [] } = {}) {
  const cLower = String(city || '').trim().toLowerCase();
  const sLower = String(stateName || '').trim().toLowerCase();
  const mapped = IN_STATE_JD_HUBS[cLower] || IN_STATE_JD_HUBS[sLower];
  const out = [];
  const push = (val) => {
    const clean = String(val || '').split(',')[0].replace(/\s+district$/i, '').trim();
    if (!clean) return;
    if (IN_STATE_JD_HUBS[clean.toLowerCase()]) return;
    if (!out.some((x) => x.toLowerCase() === clean.toLowerCase())) out.push(clean);
  };
  if (Array.isArray(zones)) {
    for (const z of zones) {
      if (out.length >= 4) break;
      const sl = String(z?.searchLocation || '').trim();
      if (sl) push(sl);
      if (z?.districtName) push(z.districtName);
    }
  }
  if (mapped) {
    for (const m of mapped) push(m);
  } else {
    push(city);
  }
  return out.length ? out.slice(0, 4) : (city ? [city] : []);
}

const JD_KEYWORD_MODIFIERS = [
  [/\bpaint(?:s|\s*(?:store|shop|dealer|supplier|showroom|company|gallery)|ing\s*(?:store|shop|dealer))|enamel|distemper|waterproof\w*\s*chemical|wall\s*putty|asian\s*paints?|berger|nerolac|dulux/i, [
    'Paint Dealers', 'Paint Dealers-Asian Paints', 'Paint Dealers-Berger',
    'Paint Dealers-Nerolac', 'Paint Dealers-Shalimar', 'Paint Dealers-Dulux',
    'Paint Dealers-JSW', 'Paint Shops', 'Waterproofing Chemical Dealers'
  ]],
  [/\bpainters?|house\s*painting|painting\s*(?:contractor|service)|whitewash/i, [
    'Painting Contractors', 'House Painters', 'Wall Painting Services', 'Exterior Painters'
  ]],
  [/\bhospital|medical\s*cent/i, [
    'Hospitals', 'Multi Speciality Hospitals', 'Private Hospitals', 'Clinics', 'Nursing Homes', 'Diagnostic Centres'
  ]],
  [/\bdentist|dental/i, ['Dentists', 'Dental Clinics', 'Dental Hospitals', 'Orthodontists']],
  [/\bpharmac|chemist/i, ['Chemists', 'Pharmacies', '24 Hours Chemists', 'Medical Stores']],
  [/\bhardware|plywood|timber|tile|sanitary/i, ['Hardware Shops', 'Plywood Dealers', 'Sanitaryware Dealers', 'Tile Dealers']],
  [/\belectrician|electrical\s*(?:contractor|work|service|maintenance|repair|engineer)|wiring|wirem[ae]n/i, [
    'Electricians', 'Electrical Contractors', 'Electricians For Residence', 'House Wiring Contractors'
  ]],
  [/\bplumb(?:er|ers|ing)|pipe\s*leak|drain\s*clean/i, [
    'Plumbers', 'Plumbing Contractors', 'Emergency Plumbers'
  ]],
  [/\bcarpent(?:er|ers|ry)|joiner|woodwork/i, [
    'Carpenters', 'Carpentry Contractors', 'Modular Kitchen Carpenters'
  ]],
  [/\belectrical\s*(?:goods|shop|store|dealer|suppl)|switchgear|wire\s*dealer|\blighting\b/i, ['Electrical Shops', 'Electrical Goods Dealers', 'LED Light Dealers']],
  [/\brestaurant|dining|hotel/i, ['Restaurants', 'Family Restaurants', 'Pure Veg Restaurants', 'Biryani Restaurants']],
  [/\bsalon|beauty|parlou?r/i, ['Beauty Parlours', 'Unisex Salons', 'Hair Salons']],
  [/\bphotograph|photo\s*studio|videograph|candid|wedding\s*shoot/i, [
    'Photographers', 'Photo Studios', 'Wedding Photographers', 'Candid Photographers',
    'Videographers', 'Passport Photographers', 'Commercial Photographers', 'Maternity Photographers'
  ]]
];

function expandJdKeywords(category, subcategories = []) {
  const clean = String(category || '').trim();
  const low = clean.toLowerCase();
  const set = [clean];
  for (const sub of subcategories || []) {
    const s = String(sub || '').trim();
    if (s) set.push(s);
  }
  for (const [re, list] of JD_KEYWORD_MODIFIERS) {
    if (re.test(low)) set.push(...list);
  }
  return Array.from(new Set(set.filter(Boolean))).slice(0, 12);
}

const BLOCKED_NUMBERS = new Set(['+919967462575', '+919925252525', '+918124222266', '+918888888888', '+919999999999', '+911141444444']);

function extractAllJdPhones(row) {
  const r23 = row[23] && typeof row[23] === 'object' ? row[23] : {};
  const r51 = row[51] && typeof row[51] === 'object' ? row[51] : {};
  const rawChunks = [row[15], r23.m, r23.t, r23.l, r51.contactdial, r51.contactdisplay]
    .filter(Boolean)
    .flatMap((v) => String(v).split(/[,\n;|/]+/));

  let mobile = '';
  let landline = '';
  let primary = '';
  let waLink = '';
  const allPhones = [];
  const seenDigits = new Set();

  for (const cand of rawChunks) {
    const clean = cand.replace(/^tel:/i, '').trim();
    if (!clean || clean.length < 7) continue;
    const info = parsePhoneDetails(clean, 'IN');
    if (BLOCKED_NUMBERS.has(info.mobile) || BLOCKED_NUMBERS.has(info.primary)) continue;
    const key = (info.mobile || info.primary || clean).replace(/\D/g, '').slice(-10);
    if (!key || seenDigits.has(key)) continue;
    seenDigits.add(key);

    if (info.primary) allPhones.push(info.primary);
    if (!primary && info.primary) primary = info.primary;
    if (info.isMobile && !mobile) {
      mobile = info.mobile || info.primary;
      primary = info.primary || info.mobile;
      waLink = info.whatsappLink;
    } else if (info.isLandline && !landline) {
      landline = info.landline || info.primary;
    }
  }
  return { primary, mobile, landline, waLink, allPhones };
}

function parseJustdialRow(row, city, category, opts = {}) {
  if (!Array.isArray(row) || row.length < 16) return null;
  const name = String(row[1] || '').trim();
  if (!name || name.length < 3 || /^(results|sponsored|top results)$/i.test(name)) return null;

  const { primary, mobile, landline, waLink, allPhones } = extractAllJdPhones(row);
  const address = String(row[3] || '').trim();
  const area = String(row[12] || '').trim();
  const pinMatch = (address + ' ' + area).match(/\b([1-9]\d{5})\b/);
  const pincode = pinMatch ? pinMatch[1] : '';

  const photoUrl = (typeof row[19] === 'string' && row[19].startsWith('http') ? row[19] : '')
    || (typeof row[18] === 'string' && row[18].startsWith('http') ? row[18] : '')
    || (row[51]?.thumbnail && typeof row[51].thumbnail === 'string' ? row[51].thumbnail : '') || '';
  const compCityMatch = photoUrl.toLowerCase().match(/\/comp\/([a-z]+)\//);
  const cityLow = String(city || '').trim().toLowerCase();
  const stateLow = String(opts.stateName || '').trim().toLowerCase();
  if (compCityMatch) {
    const slug = compCityMatch[1];
    const isExpectedMetro = cityLow.includes(slug) || stateLow.includes(slug) || area.toLowerCase().includes(slug);
    const knownWrongMetros = new Set([
      'mumbai', 'delhi', 'bangalore', 'bengaluru', 'hyderabad', 'chennai', 'kolkata',
      'pune', 'ahmedabad', 'jaipur', 'surat', 'lucknow', 'kanpur', 'nagpur',
      'siliguri', 'darjeeling', 'kalimpong', 'jalpaiguri', 'guwahati', 'patna', 'bhubaneswar', 'indore', 'bhopal'
    ]);
    if (!isExpectedMetro && knownWrongMetros.has(slug)) return null;
  }

  const cityIsState = Boolean(IN_STATE_JD_HUBS[cityLow]);
  const cleanCityLabel = cityIsState ? '' : city;
  const rawSite = [row[28], row[36], row[51]?.website, row[51]?.url].find((u) => typeof u === 'string' && /^https?:\/\//i.test(u) && !/justdial\.com/i.test(u)) || '';
  const cleanAddress = address
    ? (cleanCityLabel && !address.toLowerCase().includes(cityLow) && !/\b\d{6}\b/.test(address) ? `${address}, ${cleanCityLabel}` : address)
    : [area, cleanCityLabel].filter(Boolean).join(', ');

  const rawJdCat = String(row[14] || '').trim();
  // Guard JustDial SSR/legacy rows whose category only echoes a generic/noise label for an unrelated store name
  if (rawJdCat && /^(?:electricians?|plumbers?|painters?|carpenters?)$/i.test(rawJdCat)
    && /\b(tent\s*house|cement\s*works|national\s*stores|digital\s*store|wood\s*furniture|lock\s*makers|vulcanage|copier\s*services|institute|textiles?|garments?|jewell?er|bakery|medical\s*store)\b/i.test(name)) {
    return null;
  }

  return normalizeLead({
    name,
    phone: primary,
    mobilePhone: mobile,
    landlinePhone: landline,
    phones: allPhones,
    isMobile: Boolean(mobile),
    isLandline: Boolean(landline && !mobile),
    whatsappAvailable: Boolean(waLink || mobile),
    whatsappLink: waLink,
    website: rawSite,
    address: cleanAddress,
    locality: area || cleanCityLabel,
    city: cleanCityLabel,
    state: opts.stateName || '',
    pincode,
    postalCode: pincode,
    country: 'IN',
    lat: Number(row[4]) || null,
    lng: Number(row[5]) || null,
    rating: Number(row[7]) || null,
    reviewsCount: Number(row[16] || row[20]) || null,
    photo: photoUrl,
    logo: typeof row[19] === 'string' && row[19].startsWith('http') ? row[19] : '',
    photos: (typeof row[19] === 'string' && row[19].startsWith('http') ? [row[19]] : []),
    category: String(row[14] || '').trim(),
    matchedSubcategory: String(category || '').trim(),
    source: 'justdial_turbo',
    verified: Boolean(mobile || primary)
  }, 'justdial_turbo');
}

async function lookupBusinessInJustdial(name, area = '', city = '') {
  if (!name || !city) return null;
  const cleanName = String(name).replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  const body = `action=result&ncatid=&ccode=in&searchcity=${encodeURIComponent(city)}&search=${encodeURIComponent(cleanName)}&source=2&pn=1`;
  const data = await httpsPost(RESULTS_URL, body);
  const rows = data?.getResultData?.results?.data || [];
  const normTarget = cleanName.toLowerCase();
  const firstWord = normTarget.split(/\s+/).find((w) => w.length >= 3) || normTarget;
  for (const row of rows.slice(0, 4)) {
    const rName = String(row?.[1] || '').toLowerCase();
    if (!rName.includes(firstWord)) continue;
    const { primary, mobile, landline, waLink } = extractAllJdPhones(row);
    if (mobile || landline || primary) {
      return {
        name: String(row?.[1] || '').trim(),
        phone: primary || mobile || landline,
        mobilePhone: mobile || '',
        landlinePhone: landline || '',
        whatsappLink: waLink || '',
        rating: Number(row[7]) || null,
        reviewsCount: Number(row[16] || row[20]) || null
      };
    }
  }
  return null;
}

async function scrapeJustdialTurbo({ category, city, district = '', stateName = '', targetBounds = null, subcategories = [], zones = [], onLead, signal, ownerUserId = '' }) {
  if (signal?.aborted) return { success: false, leads: [] };

  const cityIsState = Boolean(IN_STATE_JD_HUBS[String(city || '').trim().toLowerCase()]);
  const effectiveState = stateName || (cityIsState ? city : '');
  const jdHubCities = resolveJustdialCities({ city, stateName: effectiveState, zones });
  const queryCity = jdHubCities[0] || city;
  const keywords = expandJdKeywords(category, subcategories);
  const hubs = [...new Set([...jdHubCities.slice(1), ...resolveParentHubs(queryCity, district)])].slice(0, 3);
  const ncatid = (await lookupNcatId(category, queryCity)) || (hubs[0] ? await lookupNcatId(category, hubs[0]) : null);

  const seenKeys = new Set();
  const leads = [];

  const refZone = (Array.isArray(zones) && zones.find((z) => Number.isFinite(Number(z?.lat)) && Number.isFinite(Number(z?.lng)))) || null;
  const refLat = refZone ? Number(refZone.lat) : null;
  const refLng = refZone ? Number(refZone.lng) : null;
  const hasRefCoords = Number.isFinite(refLat) && Number.isFinite(refLng) && (refLat !== 0 || refLng !== 0);
  const geoSuffix = hasRefCoords ? `&lat=${refLat}&lng=${refLng}&long=${refLng}&median_latitude=${refLat}&median_longitude=${refLng}` : '';

  const maxDistKm = cityIsState ? 70 : 30;
  const withinRegionalRadius = (lat, lng) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return true;
    if (targetBounds && Number.isFinite(Number(targetBounds.minLat)) && Number.isFinite(Number(targetBounds.maxLat))) {
      const pad = 0.06;
      if (lat < Number(targetBounds.minLat) - pad || lat > Number(targetBounds.maxLat) + pad
          || lng < Number(targetBounds.minLng) - pad || lng > Number(targetBounds.maxLng) + pad) {
        return false;
      }
    }
    if (!hasRefCoords) return true;
    const dLat = (lat - refLat) * 111;
    const dLng = (lng - refLng) * 111 * Math.cos((refLat * Math.PI) / 180);
    return Math.hypot(dLat, dLng) <= maxDistKm;
  };

  const ingestRows = (rows, catLabel = category) => {
    let added = 0;
    for (const row of rows || []) {
      if (signal?.aborted) break;
      const lead = parseJustdialRow(row, queryCity, catLabel, { stateName: effectiveState });
      if (!lead || !withinRegionalRadius(lead.lat, lead.lng)) continue;
      const key = `${lead.name.toLowerCase()}_${(lead.mobilePhone || lead.phone || '').replace(/\D/g, '')}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      added++;
      leads.push(lead);
      if (typeof onLead === 'function') onLead(lead);
    }
    return added;
  };

  const townAreaEnc = encodeURIComponent(queryCity);

  // Wave 1: Mobile JSON burst (skips instantly if m.justdial.com returns 403 Akamai block)
  if (ncatid && !isJdMobileBlocked()) {
    for (let pn = 1; pn <= 28; pn += 4) {
      if (signal?.aborted || isJdMobileBlocked()) break;
      let rowsInBatch = 0;
      await Promise.all([pn, pn + 1, pn + 2, pn + 3].map(async (pageNo) => {
        if (signal?.aborted || pageNo > 28 || isJdMobileBlocked()) return;
        const body = `action=result&ncatid=${ncatid}&ccode=in&searchcity=${encodeURIComponent(queryCity)}${geoSuffix}&source=2&pn=${pageNo}`;
        const data = await httpsPost(RESULTS_URL, body, signal);
        const rows = data?.getResultData?.results?.data || [];
        rowsInBatch += rows.length;
        ingestRows(rows, category);
      }));
      if (rowsInBatch === 0) break;
    }
  }

  if (hubs.length > 0 && ncatid && !signal?.aborted && !isJdMobileBlocked()) {
    await Promise.all(hubs.slice(0, 2).map(async (pHub) => {
      const pBody = `action=result&ncatid=${ncatid}&ccode=in&searchcity=${encodeURIComponent(pHub)}&areaname=${townAreaEnc}&area=${townAreaEnc}${geoSuffix}&source=2&pn=1`;
      const pData = await httpsPost(RESULTS_URL, pBody, signal);
      ingestRows(pData?.getResultData?.results?.data || [], category);
    }));
  }

  const ftPairs = [];
  for (const kw of keywords) {
    ftPairs.push({ searchCity: queryCity, area: '', kw });
    if (hubs[0]) ftPairs.push({ searchCity: hubs[0], area: queryCity, kw });
  }
  if (!isJdMobileBlocked()) {
    for (let i = 0; i < ftPairs.length; i += 4) {
      if (signal?.aborted || isJdMobileBlocked()) break;
      await Promise.all(ftPairs.slice(i, i + 4).map(async ({ searchCity, area, kw }) => {
        if (signal?.aborted || isJdMobileBlocked()) return;
        const areaPart = area ? `&areaname=${encodeURIComponent(area)}&area=${encodeURIComponent(area)}` : '';
        const ftBody = `action=result&ncatid=&ccode=in&searchcity=${encodeURIComponent(searchCity)}${areaPart}&search=${encodeURIComponent(kw)}${geoSuffix}&source=2&pn=1`;
        const ftData = await httpsPost(RESULTS_URL, ftBody, signal);
        ingestRows(ftData?.getResultData?.results?.data || [], kw);
      }));
    }
  }

  // Wave 1b: Paginated Desktop SSR (__NEXT_DATA__ via TLS sidecar) across distinct category ncatids + top city zones
  if (!signal?.aborted) {
    const resolvedCats = [];
    const seenCatNcats = new Set();
    const catLookupPairs = await Promise.all(
      keywords.slice(0, 20).map(async (kw) => {
        if (signal?.aborted) return null;
        const nid = (await lookupNcatId(kw, queryCity).catch(() => null))
          || (hubs[0] ? await lookupNcatId(kw, hubs[0]).catch(() => null) : null)
          || ncatid;
        return nid ? { kw, nid } : null;
      })
    );
    for (const pair of catLookupPairs) {
      if (!pair || seenCatNcats.has(pair.nid) || resolvedCats.length >= 16) continue;
      seenCatNcats.add(pair.nid);
      resolvedCats.push(pair);
    }
    if (ncatid && resolvedCats.length === 0) resolvedCats.push({ kw: category, nid: ncatid });

    // City-wide paginated sweep across up to 16 distinct ncatid taxonomies (12 pages primary, 6 pages secondary)
    for (let ci = 0; ci < resolvedCats.length; ci += 4) {
      if (signal?.aborted) break;
      await Promise.all(
        resolvedCats.slice(ci, ci + 4).map(async ({ kw, nid }, idx) => {
          if (signal?.aborted) return;
          const ssrRows = await fetchJustdialDesktopSsrRows({
            category: kw,
            city: queryCity,
            ncatid: nid,
            maxPages: ci === 0 && idx === 0 ? 12 : 6,
            ownerUserId,
            signal
          });
          ingestRows(ssrRows, kw);
        })
      );
    }

    // Neighborhood zone SSR pages across commercial hubs & twin corridors
    if (!signal?.aborted && Array.isArray(zones) && zones.length > 0 && resolvedCats[0]) {
      const topZ = zones.filter((z) => z?.name).slice(0, 75);
      for (let zi = 0; zi < topZ.length; zi += 6) {
        if (signal?.aborted) break;
        await Promise.all(
          topZ.slice(zi, zi + 6).map(async (z) => {
            if (signal?.aborted) return;
            const zoneCity = String(z.searchLocation || z.districtName || '').split(',')[0].replace(/\s+district$/i, '').trim() || queryCity;
            const zRows = await fetchJustdialDesktopSsrRows({
              category: resolvedCats[0].kw,
              city: IN_STATE_JD_HUBS[zoneCity.toLowerCase()] ? queryCity : zoneCity,
              zoneName: z.name,
              ncatid: resolvedCats[0].nid,
              maxPages: 3,
              ownerUserId,
              signal
            });
            ingestRows(zRows, resolvedCats[0].kw);
          })
        );
      }
    }

    if (leads.length < 15 && !signal?.aborted) {
      const legacyAlias = getLegacyDirectoryAlias(queryCity);
      const aliasCity = legacyAlias ? legacyAlias.replace(/\b[a-z]/g, (ch) => ch.toUpperCase()) : '';
      if (aliasCity && aliasCity.toLowerCase() !== queryCity.toLowerCase() && resolvedCats[0]) {
        const aliasSsr = await fetchJustdialDesktopSsrRows({
          category: resolvedCats[0].kw,
          city: aliasCity,
          ncatid: resolvedCats[0].nid,
          maxPages: 8,
          ownerUserId,
          signal
        });
        ingestRows(aliasSsr, resolvedCats[0].kw);
      }
    }

    if (leads.length < 15 && !signal?.aborted) {
      const fallbackRows = await fetchJustdialWebFallback({ category, city: queryCity, ncatid, maxPages: 4 });
      for (const r of fallbackRows) {
        const l = normalizeLead(r, 'justdial_tls');
        if (!l || !withinRegionalRadius(l.lat, l.lng)) continue;
        const key = `${l.name.toLowerCase()}_${(l.mobilePhone || l.phone || '').replace(/\D/g, '')}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          leads.push(l);
          if (typeof onLead === 'function') onLead(l);
        }
      }
    }
  }

  return { success: leads.length > 0, count: leads.length, leads };
}

async function scrapeJustdialSingleZone({ category, city = '', district = '', zoneName = '', zone = null, zoneIndex = 0, subcategories = [], onLead, signal, ownerUserId = '', sessionSeenDocIds = null }) {
  if (signal?.aborted) return [];
  const zoneBudgetSig = signal ? AbortSignal.any([signal, AbortSignal.timeout(28000)]) : AbortSignal.timeout(28000);
  const baseKeywords = expandJdKeywords(category, subcategories);
  const queries = Array.from(new Set([category, ...baseKeywords].map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 20);
  const hubs = resolveParentHubs(city, district);
  // Resolve only the primary category here; other categories use the same short zone budget.

  const lat = Number(zone?.lat);
  const lng = Number(zone?.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
  const geoSuffix = hasCoords ? `&lat=${lat}&lng=${lng}&long=${lng}&median_latitude=${lat}&median_longitude=${lng}` : '';

  const withinZoneRadius = (rLat, rLng) => {
    if (!hasCoords || !Number.isFinite(rLat) || !Number.isFinite(rLng) || (rLat === 0 && rLng === 0)) return true;
    const dLat = (rLat - lat) * 111;
    const dLng = (rLng - lng) * 111 * Math.cos((lat * Math.PI) / 180);
    return Math.hypot(dLat, dLng) <= 95;
  };

  const leads = [];
  const seen = new Set();
  const seenNcats = new Set();
  const seenFt = new Set();

  const emitRow = (row, cat) => {
    const lead = parseJustdialRow(row, city, cat);
    if (!lead || !withinZoneRadius(lead.lat, lead.lng)) return false;
    const docId = String(row?.[0] || '').trim();
    const key = docId || `${lead.name.toLowerCase()}_${(lead.mobilePhone || lead.phone || '').replace(/\D/g, '')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    leads.push(lead);
    if (typeof onLead === 'function') onLead(lead);
    return true;
  };

  const isSyntheticSector = Boolean(zone?.placeTag === 'sector' || zone?.source === 'polygon_grid' || /·|\bsector\b/i.test(String(zoneName || '')));
  const cleanJdZoneName = isSyntheticSector ? '' : zoneName;
  const zoneEnc = encodeURIComponent(cleanJdZoneName);
  const cityEnc = encodeURIComponent(city);
  const primaryFallbackNcat = (await lookupNcatId(category, city)) || (hubs[0] ? await lookupNcatId(category, hubs[0]) : null);

  // Sweep each zone across distinct categories within a bounded request budget.
  const catTargets = [];
  const catNcatPairs = await Promise.all(
    queries.map(async (cat) => ({
      cat,
      resolvedNcat: cat === category
        ? primaryFallbackNcat
        : (NCAT_CACHE.get(`${city.toLowerCase()}::${cat.toLowerCase()}`)
          || await lookupNcatId(cat, city).catch(() => null))
    }))
  );
  for (const { cat, resolvedNcat } of catNcatPairs) {
    if (zoneBudgetSig.aborted) break;
    const useNcat = resolvedNcat && !seenNcats.has(resolvedNcat)
      ? resolvedNcat
      : (catTargets.length === 0 && primaryFallbackNcat && !seenNcats.has(primaryFallbackNcat) ? primaryFallbackNcat : null);
    if (useNcat) seenNcats.add(useNcat);
    const ftKey = cat.toLowerCase();
    if (!useNcat && seenFt.has(ftKey)) continue;
    if (!useNcat) seenFt.add(ftKey);
    catTargets.push({ cat, useNcat, ftKey });
  }

  for (let i = 0; i < catTargets.length; i += 3) {
    if (zoneBudgetSig.aborted) break;
    const batch = catTargets.slice(i, i + 3);
    await Promise.all(
      batch.map(async ({ cat, useNcat, ftKey }, bIdx) => {
        if (zoneBudgetSig.aborted) return;

        const dedupeTag = useNcat ? `ncat:${useNcat}` : `ft:${ftKey}`;
        const emptyKey = `${city.toLowerCase()}::${zoneName.toLowerCase()}::${dedupeTag}`;
        if ((EMPTY_JD_CACHE.get(emptyKey) || 0) > Date.now()) return;

        let totalCatRows = 0;

        // Primary paginated SSR __NEXT_DATA__ path active across every zone
        if ((i === 0 && bIdx === 0) || useNcat) {
          const isPrimaryQuery = i === 0 && bIdx === 0;
          const ssrPages = !useNcat ? 3 : (zoneIndex < 15 ? (isPrimaryQuery ? 6 : 3) : (isPrimaryQuery ? 3 : 2));
          const ssrRows = await fetchJustdialDesktopSsrRows({
            category: cat,
            city,
            zoneName: cleanJdZoneName,
            ncatid: useNcat,
            maxPages: ssrPages,
            ownerUserId,
            sessionSeenDocIds,
            signal: zoneBudgetSig
          });
          for (const row of ssrRows) {
            totalCatRows++;
            emitRow(row, cat);
          }
        }

        if (!isJdMobileBlocked() && !zoneBudgetSig.aborted) {
          const maxPages = useNcat ? 6 : 3;
          let lastPageSig = '';
          for (let pn = 1; pn <= maxPages; pn++) {
            if (zoneBudgetSig.aborted || isJdMobileBlocked()) break;
            const body = useNcat
              ? `action=result&ncatid=${useNcat}&ccode=in&searchcity=${cityEnc}&areaname=${zoneEnc}&area=${zoneEnc}${geoSuffix}&source=2&pn=${pn}`
              : `action=result&ncatid=&ccode=in&searchcity=${cityEnc}&areaname=${zoneEnc}&area=${zoneEnc}&search=${encodeURIComponent(cat)}${geoSuffix}&source=2&pn=${pn}`;
            const data = await httpsPost(RESULTS_URL, body, zoneBudgetSig);
            const rows = data?.getResultData?.results?.data || [];
            const pageSig = rows.slice(0, 3).map((r) => String(r?.[1] || '')).join('|');
            if (pn > 1 && pageSig && pageSig === lastPageSig) break;
            if (pn === 1 && pageSig) lastPageSig = pageSig;
            let addedThisPage = 0;
            for (const row of rows) {
              totalCatRows++;
              if (emitRow(row, cat)) addedThisPage++;
            }
            if (pn === 1 && hubs[0] && (rows.length === 0 || !useNcat) && !isJdMobileBlocked()) {
              const pHub = hubs[0];
              const ar = zoneName || city;
              const arEnc = encodeURIComponent(ar);
              const pBody = useNcat && rows.length === 0
                ? `action=result&ncatid=${useNcat}&ccode=in&searchcity=${encodeURIComponent(pHub)}&areaname=${arEnc}&area=${arEnc}${geoSuffix}&source=2&pn=1`
                : `action=result&ncatid=&ccode=in&searchcity=${encodeURIComponent(pHub)}&areaname=${arEnc}&area=${arEnc}&search=${encodeURIComponent(cat)}${geoSuffix}&source=2&pn=1`;
              const pData = await httpsPost(RESULTS_URL, pBody, zoneBudgetSig);
              for (const row of (pData?.getResultData?.results?.data || [])) {
                totalCatRows++;
                if (emitRow(row, cat)) addedThisPage++;
              }
            }
            if (rows.length === 0) break;
          }
        }
        if (totalCatRows === 0) EMPTY_JD_CACHE.set(emptyKey, Date.now() + EMPTY_JD_TTL_MS);
      })
    );
  }
  return leads;
}

module.exports = {
  scrapeJustdialTurbo,
  scrapeJustdialSingleZone,
  lookupNcatId,
  prewarmNcatIds,
  lookupBusinessInJustdial,
  parseJustdialRow,
  parseJustdialSsrPayload,
  buildJustdialSsrUrl,
  fetchJustdialDesktopSsrRows,
  expandJdKeywords,
  resolveParentHubs,
  resolveJustdialCities
};