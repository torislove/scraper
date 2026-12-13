'use strict';

/**
 * local-engine/agraScrape.js
 * One city, every engine we can run today, for a true count.
 *
 * Sources:
 *   1. Google Maps bulk through the Python sidecar: every locality x category.
 *   2. Treato register: every specialty page for the city (doctor names).
 *   3. HospitalNear: the city hospital list (names and tel: numbers).
 *
 * Writes data/practo/agra-all-engines.jsonl and prints a source table.
 * Local only, no server, no browser.
 *
 * Usage:
 *   node local-engine/agraScrape.js
 *   node local-engine/agraScrape.js --city=Agra --skip-treato=1
 */

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, 'data', 'practo', 'export');
const OUT_FILE = path.join(OUT_DIR, 'agra-all-engines.jsonl');
const SIDECAR = (process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003').replace(/\/+$/, '');

const LOCALITIES = [
  'Agra Central', 'Kamla Nagar', 'Sanjay Place', 'Civil Lines', 'Tajganj',
  'Dayalbagh', 'Sikandra', 'Shahganj', 'Fatehabad Road', 'Bodla',
  'Avas Vikas Colony', 'Khandari', 'Artoni', 'Etmadpur', 'Shamshabad'
];

const CATEGORIES = [
  'hospital', 'clinic', 'nursing home', 'doctor',
  'dentist', 'gynecologist', 'pediatrician', 'orthopedist'
];

const LOCALITY_COORDS = {
  'Agra Central': [27.1795, 78.0211],
  'Kamla Nagar': [27.2106, 78.0053],
  'Sanjay Place': [27.1968, 78.0076],
  'Civil Lines': [27.2072, 78.0194],
  Tajganj: [27.1698, 78.0369],
  Dayalbagh: [27.2109, 78.0081],
  Sikandra: [27.2206, 77.9727],
  Shahganj: [27.1892, 77.9985],
  'Fatehabad Road': [27.1609, 78.0462],
  Bodla: [27.1833, 77.9685],
  'Avas Vikas Colony': [27.1961, 77.9734],
  Khandari: [27.2060, 77.9981],
  Artoni: [27.2333, 78.0400],
  Etmadpur: [27.2300, 78.2000],
  Shamshabad: [27.0167, 78.1333]
};

const args = new Map(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const CITY = args.get('city') || 'Agra';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const isMobile = (v) => /^[6-9]\d{9}$/.test(digits(v));

async function sidecarFetch(url, timeoutMs = 30000) {
  const res = await fetch(`${SIDECAR}/fetch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url, timeout: Math.round(timeoutMs / 1000), unwrap: true }),
    signal: AbortSignal.timeout(timeoutMs + 10000)
  });
  if (!res.ok) throw new Error(`sidecar ${res.status}`);
  const data = await res.json();
  return { status: data.status_code, text: String(data.text || '') };
}

async function zoneBatch(zone, queries) {
  const body = {
    zones: queries.map((q) => ({ q: `${q} in ${zone.name}, ${CITY}`, lat: zone.lat, lng: zone.lng, variants: [] })),
    country: 'IN',
    maxPages: 5,
    radius: 6000,
    workers: 6,
    dedupRadiusM: 300
  };
  const res = await fetch(`${SIDECAR}/scrape/gmap-zone-batch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180000)
  });
  if (!res.ok) throw new Error(`zone batch ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.leads) ? data.leads : [];
}

function pushRecord(store, rec) {
  const phone = digits(rec.phone);
  const key = phone ? `p:${phone}` : `n:${norm(rec.name)}|${norm(rec.area || '')}`;
  const prev = store.get(key);
  if (prev) {
    prev.sources.add(rec.source);
    if (!prev.phone && rec.phone) prev.phone = rec.phone;
    if (!prev.website && rec.website) prev.website = rec.website;
    if (!prev.address && rec.address) prev.address = rec.address;
    return false;
  }
  store.set(key, { ...rec, sources: new Set([rec.source]) });
  return true;
}

async function gmapPass(store) {
  let calls = 0;
  let raw = 0;
  for (const locality of LOCALITIES) {
    const latlng = LOCALITY_COORDS[locality] || [27.1795, 78.0211];
    const zone = { name: locality, lat: latlng[0], lng: latlng[1] };
    for (let i = 0; i < CATEGORIES.length; i += 5) {
      const chunk = CATEGORIES.slice(i, i + 5);
      try {
        const leads = await zoneBatch(zone, chunk);
        calls += 1;
        raw += leads.length;
        for (const lead of leads) {
          pushRecord(store, {
            source: 'google_maps',
            kind: /hospital|clinic|nursing|centre|center/i.test(String(lead.name || '')) ? 'facility' : 'doctor',
            name: lead.name || '',
            phone: lead.phone || '',
            website: lead.website || '',
            address: lead.address || '',
            area: locality,
            placeId: lead.placeId || ''
          });
        }
        console.log(`  gmaps ${locality} [${chunk.join('+')}]: ${leads.length} leads`);
      } catch (err) {
        console.log(`  ! gmaps ${locality}: ${err.message}`);
      }
      await sleep(400);
    }
  }
  console.log(`gmaps done: calls=${calls} rawLeads=${raw}`);
  return raw;
}

const SPECIALITY_SLUGS = [
  'general-physician', 'general-medicine', 'obstetrics-and-gynecology', 'general-surgery',
  'anesthesiology', 'orthopedics', 'pediatrics', 'radiology', 'pathology', 'ent',
  'ophthalmology', 'community-medicine', 'psychiatry', 'anatomy', 'cardiology',
  'microbiology', 'radiation-oncology', 'pulmonology', 'urology', 'dermatology',
  'dentistry', 'neurology', 'neurosurgery', 'gastroenterology', 'nephrology',
  'endocrinology', 'oncology', 'plastic-surgery', 'physiotherapy', 'ayurveda',
  'homeopathy', 'biochemistry', 'physiology', 'pharmacology', 'forensic-medicine'
];

async function treatoPass(store) {
  let pages = 0;
  let doctors = 0;
  let claimed = 0;
  for (const slug of SPECIALITY_SLUGS) {
    const url = `https://treatoapp.com/${slug}-in-agra`;
    try {
      const { text } = await sidecarFetch(url, 30000);
      pages += 1;
      // The page carries a JSON-LD ItemList: numberOfItems plus one name per
      // doctor. That is the register list, so it is complete per speciality.
      const total = Number((text.match(/"numberOfItems":(\d+)/) || [])[1] || 0);
      if (total) claimed += total;
      const names = new Set();
      for (const m of text.matchAll(/"@type":"ListItem"[^}]*?"name":"([^"]+)"/g)) {
        const name = String(m[1]).replace(/\\u0026/g, '&').trim();
        if (name) names.add(name);
      }
      for (const name of names) {
        doctors += 1;
        pushRecord(store, { source: 'treato', kind: 'doctor', name, phone: '', area: '', website: '' });
      }
      console.log(`  treato ${slug}: ${names.size} doctors (page says ${total})`);
    } catch (err) {
      console.log(`  ! treato ${slug}: ${err.message}`);
    }
    await sleep(300);
  }
  console.log(`treato done: pages=${pages} doctors=${doctors} claimed=${claimed}`);
  return doctors;
}

const AGRA_LEAD_FILES = [
  'uttar-pradesh/agra-doctors.jsonl',
  'uttar-pradesh/agra-specialities.jsonl',
  'uttar-pradesh/agra-hospitals.jsonl'
];

function practoPass(store) {
  let rows = 0;
  for (const rel of AGRA_LEAD_FILES) {
    const file = path.join(__dirname, 'data', 'practo', 'leads', rel);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let lead;
      try { lead = JSON.parse(line); } catch (_) { continue; }
      const phones = [lead.phone, lead.mobilePhone];
      for (const p of Array.isArray(lead.phonesDetail) ? lead.phonesDetail : []) {
        if (p && p.type !== 'virtual') phones.push(p.number);
      }
      const phone = phones.map(digits).find(isMobile) || phoneFromDigits(phones) || '';
      rows += 1;
      pushRecord(store, {
        source: 'practo',
        kind: lead.entityType === 'establishment' ? 'facility' : 'doctor',
        name: lead.name || '',
        phone,
        website: lead.website || '',
        address: lead.address || '',
        area: lead.area || lead.locality || ''
      });
    }
  }
  console.log(`practo done: rows=${rows}`);
  return rows;
}

function phoneFromDigits(list) {
  for (const v of list) {
    const d = digits(v);
    if (d.length === 10) return d;
  }
  return '';
}

async function hospitalNearPass(store) {
  const url = `https://hospitalnear.in/hospitals/${CITY.toLowerCase()}`;
  try {
    const { text } = await sidecarFetch(url, 30000);
    const claimed = (text.match(/([0-9][0-9,]{2,6})\s+Hospitals?/i) || [])[1] || '';
    const links = [...new Set([...text.matchAll(/href="(\/hospital\/[^"?#]+)"/g)].map((m) => m[1]))];
    let added = 0;
    for (const link of links) {
      const name = link.split('/').pop().replace(/-[a-z0-9]{4,8}$/, '').replace(/-/g, ' ');
      if (pushRecord(store, { source: 'hospitalnear', kind: 'facility', name, phone: '', area: '', website: `https://hospitalnear.in${link}` })) added += 1;
    }
    console.log(`hospitalnear done: claimedTotal=${claimed} visibleLinks=${links.length} added=${added}`);
    return { claimed, visible: links.length };
  } catch (err) {
    console.log(`! hospitalnear: ${err.message}`);
    return { claimed: '', visible: 0 };
  }
}

async function justdialPass(store) {
  const jd = require('../server/src/engines/justdial');
  const areas = ['Agra', 'Kamla Nagar', 'Tajganj'];
  const cats = ['Hospitals', 'Doctors', 'Clinics'];
  let calls = 0;
  let leads = 0;
  for (const zoneName of areas) {
    for (const category of cats) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 60000);
      try {
        await jd.scrapeJustdialSingleZone({
          category,
          city: CITY,
          zoneName,
          zone: { name: zoneName, ...coordsOf(zoneName) },
          onLead: (lead) => {
            leads += 1;
            pushRecord(store, {
              source: 'justdial',
              kind: category === 'Doctors' ? 'doctor' : 'facility',
              name: lead.name || '',
              phone: lead.mobilePhone || lead.phone || '',
              website: lead.website || '',
              address: lead.address || '',
              area: zoneName
            });
          },
          signal: ctrl.signal
        });
        calls += 1;
        console.log(`  justdial ${zoneName}/${category}: ${leads} leads so far`);
      } catch (err) {
        console.log(`  ! justdial ${zoneName}/${category}: ${err.message}`);
      } finally {
        clearTimeout(timer);
      }
      await sleep(600);
    }
  }
  console.log(`justdial done: calls=${calls} rawLeads=${leads}`);
  return leads;
}

function coordsOf(name) {
  const pair = LOCALITY_COORDS[name] || [27.1795, 78.0211];
  return { lat: pair[0], lng: pair[1] };
}

async function main() {
  const health = await fetch(`${SIDECAR}/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null);
  if (!health) {
    console.error(`sidecar not healthy at ${SIDECAR}`);
    process.exit(2);
  }
  console.log(`agra scrape | sidecar ok | city=${CITY}`);

  const store = new Map();
  // Keep an earlier run's rows, so a re-run only adds.
  if (fs.existsSync(OUT_FILE)) {
    for (const line of fs.readFileSync(OUT_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch (_) { continue; }
      const phone = digits(row.phone);
      const key = phone ? `p:${phone}` : `n:${norm(row.name)}|${norm(row.area || '')}`;
      store.set(key, { ...row, sources: new Set(row.sources || []) });
    }
    console.log(`loaded ${store.size} rows from the last run`);
  }
  if (args.get('skip-gmaps') !== '1') await gmapPass(store);
  await hospitalNearPass(store);
  practoPass(store);
  if (args.get('skip-treato') !== '1') await treatoPass(store);
  if (args.get('skip-justdial') !== '1') await justdialPass(store);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows = [...store.values()];
  const stream = fs.createWriteStream(OUT_FILE);
  for (const row of rows) {
    stream.write(JSON.stringify({ ...row, sources: [...row.sources] }) + '\n');
  }
  await new Promise((resolve) => stream.end(resolve));

  const bySource = {};
  for (const row of rows) {
    for (const s of row.sources) bySource[s] = (bySource[s] || 0) + 1;
  }
  const withPhone = rows.filter((r) => digits(r.phone));
  const withMobile = rows.filter((r) => isMobile(r.phone));
  const facilities = rows.filter((r) => r.kind === 'facility');
  const doctors = rows.filter((r) => r.kind === 'doctor');
  console.log('\nAGRA RESULT');
  for (const [s, n] of Object.entries(bySource)) console.log(`  ${s}: ${n} records`);
  console.log(`  unique records: ${rows.length}`);
  console.log(`  facilities: ${facilities.length} (with mobile: ${facilities.filter((r) => isMobile(r.phone)).length})`);
  console.log(`  doctors/people: ${doctors.length} (with mobile: ${doctors.filter((r) => isMobile(r.phone)).length})`);
  console.log(`  any phone: ${withPhone.length} | real mobile: ${withMobile.length}`);
  const csvFile = OUT_FILE.replace(/\.jsonl$/, '.csv');
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = ['name,kind,phone,area,address,website,sources'];
  for (const row of rows) {
    lines.push([row.name, row.kind, digits(row.phone), row.area, row.address, row.website, [...row.sources].join('|')].map(esc).join(','));
  }
  fs.writeFileSync(csvFile, lines.join('\n'));
  console.log('file:', OUT_FILE);
  console.log('csv :', csvFile);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
