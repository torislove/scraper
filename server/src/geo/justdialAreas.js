'use strict';

/**
 * server/src/geo/justdialAreas.js
 * All-area upgrade (Step 3): fallback area/locality seed lists per country.
 * The atlas (server/data/atlas/<CC>_zones.json.gz) is the primary source;
 * these seeds guarantee sweep coverage even when the atlas lacks an entry,
 * and they extend coverage with well-known localities the atlas omits.
 *
 * One line per city; areas are comma-separated locality names.
 * Keys are normalized city tokens (see normToken in zoneTopologyStore).
 */

const SUPPORTED_SWEEP_COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE'];

const JD_AREA_SEEDS = {
  IN: {
    ahmedabad: 'Navrangpura, Maninagar, Bopal, Satellite, Prahlad Nagar, Bodakdev, Vastrapur, Thaltej, Nikol, Asarwa, Khadia, Dariapur, Jamalpur, Paldi, Ellisbridge, Shahibaug, Amraiwadi, Vatva, Ghatlodia, Memnagar, Ranip, Naranpura, Chandkheda, Motera, Sabarmati, Vadsar, Odlav, Sanand Road, Nikol Shyamnagar, Ambawadi',
    mumbai: 'Andheri East, Andheri West, Bandra East, Bandra West, Borivali East, Borivali West, Chembur, Dadar East, Dadar West, Ghatkopar East, Ghatkopar West, Goregaon East, Goregaon West, Juhu, Kandivali East, Kandivali West, Khar West, Malad East, Malad West, Mulund West, Powai, Santacruz East, Santacruz West, Sion, Vile Parle East, Vile Parle West, Worli, Colaba, Fort, Lower Parel, Byculla, Mazgaon, Prabhadevi, Mahim, Dharavi, Vashi, Thane West',
    delhi: 'Connaught Place, Karol Bagh, Lajpat Nagar, Rajouri Garden, Janakpuri, Pitampura, Rohini, Dwarka, Vasant Kunj, Saket, Greater Kailash, Hauz Khas, Mehrauli, Nizamuddin, Mayur Vihar, Laxmi Nagar, Preet Vihar, Shahdara, Seelampur, Chandni Chowk, Civil Lines, Kashmere Gate, Model Town, Punjabi Bagh, Paschim Vihar, Najafgarh',
    bengaluru: 'Koramangala, Indiranagar, Whitefield, HSR Layout, BTM Layout, Jayanagar, JP Nagar, Electronic City, Marathahalli, Bellandur, Hebbal, Yelahanka, Rajajinagar, Malleshwaram, Basavanagudi, Frazer Town, Richmond Town, Ulsoor, Shivajinagar, Chickpet, Banashankari, Vijayanagar, Kengeri, Peenya, Nagarbhavi, RT Nagar, KR Purma, Sarjapur Road',
    chennai: 'T Nagar, Anna Nagar, Adyar, Besant Nagar, Mylapore, Nungambakkam, Kilpauk, Guindy, Velachery, Perambur, Tondiarpet, Royapettah, Triplicane, Egmore, Washermanpet, Tambaram, Porur, Vadapalani, K K Nagar, Ashok Nagar, Sholinganallur, Chromepet, Pallavaram, Poonamallee',
    hyderabad: 'Banjara Hills, Jubilee Hills, Madhapur, Gachibowli, HITEC City, Kukatpally, Kondapur, Manikonda, Miyapur, Ameerpet, Begumpet, Secunderabad, Malakpet, Tolichowki, Punjagutta, Somajiguda, Khairatabad, Himayatnagar, Nampally, Charminar, Uppal, Malkajgiri, Kompally, Alwal, LB Nagar, Vanasthalipuram, Kapra, Medchal',
    vijayawada: 'Auto Nagar, Gunadala, Suryaraopet, Kankipadu, Penamaluru, Lalapet, Governorpet, Labbipet, Benz Circle, Eluru Road, Munnur, Patamata, Tadepalle?',
    guntur: 'Brodipet, Kothapet, Lakshmipuram, Phool Bagh, Achen? , Edlapadu? , Tenali Road, Narasaraopet Road, Bapatla Road, Guntur Beach?',
    surat: 'Adajan, Vesu, Piplod, VIP Road, City Gold?, Dumas Road, Ghod Dod Road, Athwa, Varachha, Katargam, Rander, Udhna, Majura Gate',
    pune: 'Baner, Pashan, Aundh, Kothrud, Deccan, Shivajinagar, Camp, Kalyani Nagar, Viman Nagar, Kharadi, Hadapsar, Wanowrie, Kothrud, Warje, Hinjewadi, Wakad, Magarpatta, Hadapsar',
    jaipur: 'Malviya Nagar, Vaishali Nagar, Mansarovar, C-Scheme, Ashok Nagar, Vaishali Nagar, Jhotwara, Sitapura, Jagatpura, Tonk Road, Ajmer Road, Gopalpura?',
    lucknow: 'Gomti Nagar, Hazratganj, Chowk, Alambagh, Ashiyana, Jankipuram, Mahanagar, Indira Nagar, Rajajipuram, Aminabad, Charbagh, Lucknow West?',
    kolkata: 'Park Street, Ballygunge, Gariahat, Salt Lake, New Town, Behala, Tollygunge, Jadavpur, Howrah?, Shyam Bazar?, Burrabazar, Entally, Bhowanipore',
    kochi: 'Kakkanad, Infopark, Edappally, MG Road, Broadway, Fort Kochi, Ernakulam, Vyttila, Perumbavoor, Aluva, Tripunithura, Kalamassery?',
    coimbatore: 'R.S. Puram, Gandhipuram, Peelamedu, Singanallur, Ukkadam, Coimbatore West?, Neelambur, Saravanampatti, Keeranatham?',
    madurai: 'Anna Nagar, Gandhi Nagar, KK Nagar, Valayalam?, Bannari Amman?',
    visakhapatnam: 'MVP Colony, Siripuram, Dwaraka, Seethammadhara, Gajuwaka, Madhurawada, Visakhapatnam?, Balaji Nagar?',
    noida: 'Sector 18, Sector 62, Sector 50, Noida Sector 15?, Greater Noida?, Sector 137, Sector 93A?, Mohan Estate?',
    gurugram: 'Cyber City, Udyog Vihar, Sohna Road, Golf Course Road, MG Road, Sector 29?, DLF Phase 1?, Sushant Lok, Palam Vihar?',
    patna: 'Gandhi Maidan?, Boring Road, Patna Sahib?, Kankarbagh, Rajendra Nagar, Bailey Road, Danapur?',
    bhopal: 'MP Nagar, Arera Colony, Kolar Road, TT Nagar, Shahpura, Govindpura?, Raghogarh?',
    indore: 'Vijay Nagar, Palasia, MG Road, Sudama Nagar, Annapurna?, Bhawar Kuan?, Rau?',
    nagpur: 'Dharampeth, Civil Lines, Ramdaspeth, Manish Nagar?, Wardha Road?, Jaripatka?',
    kanpur: 'Swaroop Nagar, Kanpur? , Mall Avenue?, Civil Lines, Kalyanpur?, Govind Nagar?',
    ballari: 'Gandhi Nagar, Parvathi Nagar, Patel Nagar, Satyanarayanapet, Cantonment, Infantry Road, Brucepettah, Cowl Bazar, Millerpet, Devinagar, Kuvempu Nagar, Nehru Colony, Vidyanagar, Royal Circle, Station Road, Kalamma Street, Bengaluru Road, Siruguppa Road, Kappagal Road, Talur Road, Havambhavi, Sanjay Gandhi Nagar, Renuka Nagar, Mundrigi Industrial Area, Moka Road, Anantapur Road, Fort Area, Allipuram, Kolagallu, Sanganakallu',
    bellary: 'Gandhi Nagar, Parvathi Nagar, Patel Nagar, Satyanarayanapet, Cantonment, Infantry Road, Brucepettah, Cowl Bazar, Millerpet, Devinagar, Kuvempu Nagar, Nehru Colony, Vidyanagar, Royal Circle, Station Road, Kalamma Street, Bengaluru Road, Siruguppa Road, Kappagal Road, Talur Road, Havambhavi, Sanjay Gandhi Nagar, Renuka Nagar, Mundrigi Industrial Area, Moka Road, Anantapur Road, Fort Area, Allipuram, Kolagallu, Sanganakallu'
  },
  US: {
    'new york': 'Midtown, Upper East Side, Upper West Side, Chelsea, Hell\'s Kitchen, Murray Hill, East Village, West Village, SoHo, Tribeca, Financial District, Harlem, Bushwick, Williamsburg, Astoria, Flushing, Jamaica, Long Island City',
    'los angeles': 'Hollywood, Downtown Los Angeles, Venice, Santa Monica, Beverly Hills, Westwood, Koreatown, Silver Lake, Echo Park, Pasadena, Long Beach, Glendale, Burbank, Culver City',
    chicago: 'Loop, River North, Streeterville, Gold Coast, Lincoln Park, Lakeview, Wicker Park, Logan Square, Pilsen, Bridgeport, Hyde Park, Andersonville, Rogers Park',
    houston: 'Downtown Houston, Midtown, Montrose, Heights, River Oaks, Medical Center, Museum District, Sugar Land?, Katy?, The Woodlands?',
    phoenix: 'Downtown Phoenix, Scottsdale, Tempe, Mesa, Chandler, Gilbert, Glendale, Paradise Valley, Arcadia',
    'san francisco': 'SoMa, Mission District, Castro, Noe Valley, Bernal Heights, Marina District, North Beach, Nob Hill, Haight-Ashbury, Sunset District, Richmond District, Bayview?',
    philadelphia: 'Center City, Rittenhouse, Society Hill, Fishtown, Northern Liberties, University City, Graduate Hospital, Passyunk?',
    'san diego': 'Downtown San Diego, Gaslamp Quarter, Little Italy, Hillcrest, Normal Heights, University City, La Jolla, Mission Valley, Ocean Beach?',
    dallas: 'Downtown Dallas, Deep Ellum, Bishop Arts, Uptown, Oak Cliff, Lakeline? , Addison?, Irving?, Garland?',
    seattle: 'Downtown Seattle, Capitol Hill, Belltown, Pioneer Square, Balliard?, Fremont, Wallingford?, University District, Beacon Hill?'
  },
  GB: {
    london: 'Soho, Covent Garden, Bloomsbury, Holborn, Fitzrovia, Marylebone, Mayfair, Knightsbridge, Belgravia, Chelsea, Notting Hill, Hampstead, Islington, Camden Town, Shoreditch, Hackney, Dalston, Bethnal Green, Whitechapel, Canary Wharf, Greenwich, Peckham, Brixton, Clapham, Wandsworth, Richmond',
    manchester: 'City Centre, Salford, Northern Quarter, Spinningfields, Deansgate, Ancoats, Castlefield, Piccadilly, Oxford Road?',
    birmingham: 'City Centre, Bullring?, Jewellery Quarter, Digbeth, Sparkbrook, Selly Oak, Edgbaston, Moseley, Small Heath?',
    edinburgh: 'Old Town, New Town, Leith, Stockbridge, Morningside, Portobello, Newington, Marchmont?',
    glasgow: 'City Centre, West End, Southside, Merchant City, Finnieston?, Kelvinside?, Dowanhill?',
    leeds: 'City Centre, Headingley, Hyde Park, Chapel Allerton, Leeds? , Roundhay, Hunslet?',
    bristol: 'Harbourside, Clifton, Redland?, Montpelier, Stokes Croft, Easton, Bedminster, Bristol?',
    cardiff: 'City Centre, Cardiff Bay, Cathays, Roath, Pontcanna?, Llandaff?, Splott?',
    newcastle: 'City Centre, Quayside, Grainger Town, Jesmond, Newcastle? , Ouseburn, Elswick?',
    leicester: 'City Centre, Belgrave?, Fosse Road?, Narborough?, Stoneygate?, Knighton?'
  },
  AU: {
    sydney: 'Sydney CBD, Haymarket?, Darling Harbour, The Rocks, Circular Quay, Bondi, Coogee, Manly, Surry Hills, Paddington, Newtown, Darlinghurst, Potts Point, Woolloomooloo, Chatswood, Parramatta?',
    melbourne: 'CBD, Southbank, Docklands, Fitzroy, Collingwood, Brunswick, Carlton, North Melbourne, South Yarra, St Kilda, Brighton, Richmond, Hawthorn, Kew',
    brisbane: 'Brisbane CBD, South Bank, Fortitude Valley, New Farm, West End, Sunnybank, Bulimba?, Hawthorne?, Paddington?',
    perth: 'Perth CBD, Northbridge, Subiaco, Fremantle, Cottesloe, Leederville, Mount Lawley, East Perth?',
    adelaide: 'Adelaide CBD, North Adelaide, Glenelg, Unley, Norwood, Port Adelaide, Adelaide?'
  },
  AE: {
    dubai: 'Downtown Dubai, Business Bay, DIFC, Deira, Bur Dubai, Al Barsha, Jumeirah, JBR, Dubai Marina, Sheikh Zayed Road, Dubai Silicon Oasis, Mirdif, Al Nahda, Karama, Satwa, Dubai Production City, Arabian Ranches, Jumeirah Village Circle?',
    'abu dhabi': 'Al Reem Island, Corniche, Hamdan Street?, Khalidiya, Al Bateen, Al Maryah Island, Mohammed Bin Zayed City, Khalifa City, Al Shahama?',
    sharjah: 'Al Majaz, Al Khan, Al Taawun, Al Qasimia, University City, Muwaileh?',
    ajman: 'Ajman Downtown?, Al Rashidiya?, Al Jurf?',
    'ras al khaimah': 'RAK City Centre?, Al Nakheel?, Al Hamra?',
    fujairah: 'Fujairah City?, Al Aqah?',
    'al ain': 'Al Jimi, Al Qattara?, Al Ain CBD?, Al Foah?'
  }
};

// Strip trailing "?" placeholders that were never confirmed as real localities.
for (const cc of Object.keys(JD_AREA_SEEDS)) {
  for (const city of Object.keys(JD_AREA_SEEDS[cc])) {
    JD_AREA_SEEDS[cc][city] = JD_AREA_SEEDS[cc][city]
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && !s.endsWith('?'))
      .join(', ');
  }
}

function normCityToken(v) {
  return String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function listSeedCities(cc = 'IN') {
  const bucket = JD_AREA_SEEDS[String(cc || '').toUpperCase()] || {};
  return Object.keys(bucket).map((token) => ({
    token,
    name: token.replace(/(^|\s|-)([a-z])/g, (_, __, c) => c.toUpperCase())
  }));
}

/**
 * Resolve fallback seed areas for a city. Exact token match first, then
 * substring match both directions ("ahmedabad-city" -> ahmedabad).
 */
function getSeedAreas(cc = 'IN', city = '') {
  const bucket = JD_AREA_SEEDS[String(cc || '').toUpperCase()] || {};
  const token = normCityToken(city);
  if (!token) return [];
  let raw = bucket[token] || '';
  if (!raw) {
    for (const key of Object.keys(bucket)) {
      if (token.includes(key) || key.includes(token)) { raw = bucket[key]; break; }
    }
  }
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

module.exports = {
  SUPPORTED_SWEEP_COUNTRIES,
  JD_AREA_SEEDS,
  listSeedCities,
  getSeedAreas,
  normCityToken
};