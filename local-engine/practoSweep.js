'use strict';

/**
 * local-engine/practoSweep.js
 * Exhaustive, resumable Practo extraction for the localhost System-RAM worker.
 *
 * Collects EVERY record Practo publishes, city by city:
 *   - every doctor relation in the city directory (deep JSON pagination,
 *     three sort orders unioned so a page-order shift cannot hide a record)
 *   - every hospital and every clinic (SSR listing pages, deep pagination)
 *   - every nested doctor of every establishment
 *   - EVERY phone number Practo exposes: virtual line + extension, schema
 *     telephone, emergency line, owner line (masked ones kept and flagged)
 *
 * Durable by design: leads are appended to JSONL on disk as they are found and
 * a checkpoint is written after every page, so Ctrl+C / reboot / network death
 * resumes at the exact page. Nothing is held only in RAM.
 *
 * Runs ONLY on localhost (local-engine). The server never executes this.
 *
 * Usage:
 *   node local-engine/practoSweep.js --cities=all --kinds=doctors,hospitals,clinics
 *   node local-engine/practoSweep.js --city=hyderabad --kinds=doctors --pages=3
 *   node local-engine/practoSweep.js --upload=1
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const { getLocalSystemRamProfile } = require('./hardwareProfile');
const { createLeadUplink } = require('./leadUplink');
const {
  fetchDoctorPage,
  enrichPhones,
  buildPractoLead,
  citySlug
} = require('../server/src/engines/registries/practoJsonEngine');
const {
  parseEstablishmentPage,
  parseProfilePhones,
  mergePhones,
  primaryPhoneFrom,
  collectEntityPhones
} = require('../server/src/engines/registries/practoState');
const { fetchChain } = require('../server/src/engines/lanes');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const STATE_FILE = path.join(DATA_ROOT, 'sweepState.json');
const STATS_FILE = path.join(DATA_ROOT, 'stats.json');
const LOG_FILE = path.join(DATA_ROOT, 'sweep.log');
const UNIVERSE_FILE = path.join(__dirname, 'data', 'practoCityUniverse.json');
const MISSING_FILE = path.join(DATA_ROOT, 'missingCities.json');
const MISSING_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * A city Practo does not publish: park it for a day and let the other engines
 * (Google Maps, JustDial, Sulekha) take it. Never retry every pass.
 */
function markCityMissing(city) {
  const list = readJson(MISSING_FILE, {});
  list[city.slug] = {
    slug: city.slug,
    city: city.name || city.slug,
    state: city.state || '',
    at: new Date().toISOString(),
    retryAfter: Date.now() + MISSING_RETRY_MS,
    takenBy: ['google_maps', 'justdial', 'sulekha']
  };
  writeJson(MISSING_FILE, list);
  log(`CITY ${city.slug} not on Practo -> parked for 24h, other engines take charge`);
}

function fileRowCount(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).length;
  } catch (_) {
    return 0;
  }
}

const STATE_BY_CITY = {
  delhi: 'Delhi', 'new-delhi': 'Delhi', noida: 'Uttar Pradesh', 'greater-noida': 'Uttar Pradesh',
  ghaziabad: 'Uttar Pradesh', meerut: 'Uttar Pradesh', lucknow: 'Uttar Pradesh', kanpur: 'Uttar Pradesh',
  varanasi: 'Uttar Pradesh', allahabad: 'Uttar Pradesh', agra: 'Uttar Pradesh',
  gurgaon: 'Haryana', faridabad: 'Haryana',
  mumbai: 'Maharashtra', thane: 'Maharashtra', 'navi-mumbai': 'Maharashtra', pune: 'Maharashtra',
  nashik: 'Maharashtra', nagpur: 'Maharashtra', aurangabad: 'Maharashtra',
  bangalore: 'Karnataka', mysore: 'Karnataka', mangalore: 'Karnataka', hubli: 'Karnataka',
  hyderabad: 'Telangana', warangal: 'Telangana',
  chennai: 'Tamil Nadu', coimbatore: 'Tamil Nadu', madurai: 'Tamil Nadu', trichy: 'Tamil Nadu',
  salem: 'Tamil Nadu', tirunelveli: 'Tamil Nadu', vellore: 'Tamil Nadu',
  kolkata: 'West Bengal', siliguri: 'West Bengal', durgapur: 'West Bengal',
  ahmedabad: 'Gujarat', surat: 'Gujarat', vadodara: 'Gujarat', rajkot: 'Gujarat',
  jaipur: 'Rajasthan', jodhpur: 'Rajasthan', udaipur: 'Rajasthan', kota: 'Rajasthan',
  indore: 'Madhya Pradesh', bhopal: 'Madhya Pradesh', jabalpur: 'Madhya Pradesh', gwalior: 'Madhya Pradesh',
  patna: 'Bihar', gaya: 'Bihar', muzaffarpur: 'Bihar',
  ranchi: 'Jharkhand', jamshedpur: 'Jharkhand', dhanbad: 'Jharkhand',
  raipur: 'Chhattisgarh', bhilai: 'Chhattisgarh',
  chandigarh: 'Chandigarh', amritsar: 'Punjab', ludhiana: 'Punjab', jalandhar: 'Punjab',
  ernakulam: 'Kerala', kochi: 'Kerala', trivandrum: 'Kerala', thiruvananthapuram: 'Kerala',
  calicut: 'Kerala', kozhikode: 'Kerala', thrissur: 'Kerala', kollam: 'Kerala',
  visakhapatnam: 'Andhra Pradesh', vijayawada: 'Andhra Pradesh', guntur: 'Andhra Pradesh',
  tirupati: 'Andhra Pradesh', nellore: 'Andhra Pradesh', kurnool: 'Andhra Pradesh',
  bhubaneswar: 'Odisha', cuttack: 'Odisha', rourkela: 'Odisha',
  guwahati: 'Assam', dibrugarh: 'Assam', silchar: 'Assam',
  dehradun: 'Uttarakhand', haridwar: 'Uttarakhand',
  goa: 'Goa', panaji: 'Goa', margao: 'Goa',
  puducherry: 'Puducherry', pondicherry: 'Puducherry',
  vijaywada: 'Andhra Pradesh', rajahmundry: 'Andhra Pradesh', kakinada: 'Andhra Pradesh',
  shimla: 'Himachal Pradesh', solan: 'Himachal Pradesh',
  jammu: 'Jammu & Kashmir', srinagar: 'Jammu & Kashmir',
  bikaner: 'Rajasthan', ajmer: 'Rajasthan', alwar: 'Rajasthan',
  bareilly: 'Uttar Pradesh', aligarh: 'Uttar Pradesh', moradabad: 'Uttar Pradesh',
  jhansi: 'Uttar Pradesh', gorakhpur: 'Uttar Pradesh',
  akola: 'Maharashtra', amravati: 'Maharashtra', kolhapur: 'Maharashtra', solapur: 'Maharashtra',
  belgaum: 'Karnataka', belagavi: 'Karnataka', davangere: 'Karnataka', shimoga: 'Karnataka',
  tirupur: 'Tamil Nadu', erode: 'Tamil Nadu', thoothukudi: 'Tamil Nadu',
  kottayam: 'Kerala', palakkad: 'Kerala', kannur: 'Kerala', alappuzha: 'Kerala',
  kozhencherry: 'Kerala', malappuram: 'Kerala',
  patiala: 'Punjab', bathinda: 'Punjab', mohali: 'Punjab',
  hisar: 'Haryana', karnal: 'Haryana', panipat: 'Haryana', rohtak: 'Haryana',
  nanded: 'Maharashtra', jalgaon: 'Maharashtra', ahmednagar: 'Maharashtra',
  korba: 'Chhattisgarh', bilaspur: 'Chhattisgarh',
  hubballi: 'Karnataka', mangaluru: 'Karnataka', mysuru: 'Karnataka'
};

const EXTRA_CANDIDATES = [
  'mumbai', 'delhi', 'bangalore', 'hyderabad', 'chennai', 'kolkata', 'pune', 'ahmedabad', 'jaipur',
  'surat', 'lucknow', 'kanpur', 'nagpur', 'indore', 'bhopal', 'patna', 'vadodara', 'ludhiana',
  'agra', 'nashik', 'faridabad', 'meerut', 'rajkot', 'varanasi', 'srinagar', 'aurangabad', 'dhanbad',
  'amritsar', 'allahabad', 'ranchi', 'howrah', 'coimbatore', 'jabalpur', 'gwalior', 'vijayawada',
  'jodhpur', 'madurai', 'raipur', 'kota', 'chandigarh', 'guwahati', 'solapur', 'hubli', 'mysore',
  'tiruchirappalli', 'bareilly', 'aligarh', 'tirupati', 'jalandhar', 'bhubaneswar', 'salem',
  'warangal', 'guntur', 'bhiwandi', 'saharanpur', 'gorakhpur', 'bikaner', 'amravati', 'noida',
  'jamshedpur', 'bhilai', 'cuttack', 'firozabad', 'kochi', 'nellore', 'bhavnagar', 'dehradun',
  'durgapur', 'asansol', 'rourkela', 'nanded', 'kolhapur', 'ajmer', 'akola', 'gulbarga', 'jamnagar',
  'ujjain', 'loni', 'siliguri', 'jhansi', 'ulhasnagar', 'jammu', 'sangli', 'mangalore', 'erode',
  'belgaum', 'ambattur', 'tirunelveli', 'malegaon', 'gaya', 'jalgaon', 'udaipur', 'maheshtala',
  'davangere', 'kozhikode', 'kurnool', 'rajahmundry', 'bokaro', 'south-dumdum', 'bellary',
  'patiala', 'gopalpur', 'agartala', 'bhagalpur', 'muzaffarnagar', 'bhatpara', 'panihati',
  'latur', 'dhule', 'rohtak', 'korba', 'bhilwara', 'berhampur', 'muzaffarpur', 'ahmednagar',
  'mathura', 'kollam', 'avadi', 'kadapa', 'kamarhati', 'sambalpur', 'bilaspur', 'shahjahanpur',
  'satara', 'bijapur', 'rampur', 'shivamogga', 'chandrapur', 'junagadh', 'thrissur', 'alwar',
  'bardhaman', 'kulti', 'kakinada', 'nizamabad', 'parbhani', 'tumkur', 'khammam', 'ozhukarai',
  'bihar-sharif', 'panipat', 'darbhanga', 'bally', 'aizawl', 'dewas', 'ichalkaranji', 'karnal',
  'bathinda', 'jalna', 'eluru', 'barasat', 'kirari-suleman-nagar', 'purnia', 'satna', 'mau',
  'sonipat', 'farrukhabad', 'sagar', 'rourkela', 'durg', 'imphal', 'ratlam', 'hapur', 'arrah',
  'anantapur', 'karimnagar', 'etawah', 'ambernath', 'north-dumdum', 'bharatpur', 'begusarai',
  'new-delhi', 'gandhinagar', 'chandigarh', 'pondicherry', 'panaji', 'shimla', 'itanagar',
  'gangtok', 'kohima', 'shillong', 'aizawl', 'agartala', 'dispur', 'raigarh', 'damoh'
];

/* ------------------------------------------------------------------ */
/* small utilities                                                     */
/* ------------------------------------------------------------------ */

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  process.stdout.write(msg + '\n');
  try { fs.appendFileSync(LOG_FILE, msg + '\n'); } catch (_) {}
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function writeJson(file, obj) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function arg(name, fallback = '') {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

/* ------------------------------------------------------------------ */
/* city universe                                                       */
/* ------------------------------------------------------------------ */

function cleanCitySlug(slug) {
  const s = String(slug || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(s)) return '';
  if (/(?:health-wiki|pt-br|^consult$|^providers$|^company$|-in-india$|hospital-|apollo|slimming|^india$)/.test(s)) return '';
  return s;
}

function loadCityUniverse() {
  const raw = readJson(UNIVERSE_FILE, null);
  const counts = new Map();
  if (raw && Array.isArray(raw.cities)) {
    for (const c of raw.cities) {
      const slug = cleanCitySlug(c.slug);
      if (slug) counts.set(slug, { urls: Number(c.urls) || 1, state: c.state || STATE_BY_CITY[slug] || 'Other' });
    }
  }
  const cities = [];
  for (const [slug, info] of counts) {
    if (info.urls < 3 && !STATE_BY_CITY[slug]) continue;
    cities.push({ slug, urls: info.urls, state: STATE_BY_CITY[slug] || info.state });
  }
  cities.sort((a, b) => b.urls - a.urls || a.slug.localeCompare(b.slug));
  return cities;
}

/**
 * Order cities for a state-grouped run: take up to `perState` cities of the
 * same state (biggest first), finish them one by one, then move to the next
 * state. `groupByState=false` keeps the old biggest-city-first order.
 */
function orderCities(cities, { groupByState, perState }) {
  if (!groupByState) return cities.slice().sort((a, b) => b.urls - a.urls || a.slug.localeCompare(b.slug));
  const byState = new Map();
  for (const c of cities) {
    const st = c.state || 'Other';
    if (!byState.has(st)) byState.set(st, []);
    byState.get(st).push(c);
  }
  const out = [];
  for (const list of byState.values()) {
    list.sort((a, b) => b.urls - a.urls || a.slug.localeCompare(b.slug));
    out.push(...(perState > 0 ? list.slice(0, perState) : list));
  }
  return out;
}

async function probeCandidate(slug) {
  const r = await fetchDoctorPage(slug, 1, {});
  if (r && !r.failed && Array.isArray(r.relations) && r.relations.length > 0) {
    return { slug, total: r.total || r.relations.length };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* durable writer                                                      */
/* ------------------------------------------------------------------ */

function createJsonlWriter(file) {
  ensureDir(path.dirname(file));
  const stream = fs.createWriteStream(file, { flags: 'a' });
  let closed = false;
  const write = (obj) => new Promise((resolve) => {
    if (closed) return resolve();
    const ok = stream.write(JSON.stringify(obj) + '\n');
    if (ok) return resolve();
    stream.once('drain', resolve);
  });
  return {
    write,
    close: () => new Promise((resolve) => {
      if (closed) return resolve();
      closed = true;
      stream.end(() => resolve());
    })
  };
}

function loadSeenIds(file) {
  const seen = new Set();
  try {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj.id) seen.add(obj.id);
        else if (obj.sourceId) seen.add(obj.sourceId);
      } catch (_) {}
    }
  } catch (_) {}
  return seen;
}

/* ------------------------------------------------------------------ */
/* main sweep                                                          */
/* ------------------------------------------------------------------ */

async function main() {
  ensureDir(LEAD_ROOT);
  const profile = getLocalSystemRamProfile();
  const heapMb = Number(process.env.LOCAL_ENGINE_HEAP_MB || profile.heapTargetMb);
  const concurrency = Math.max(4, Math.min(profile.directoryConcurrency || 12, Number(arg('concurrency', profile.directoryConcurrency || 12))));
  const lanes = Math.max(2, Math.min(8, Number(arg('lanes', profile.tlsLimit >= 40 ? 6 : 4))));
  const interval = Math.max(80, Number(arg('interval', 220)));
  const maxPages = Number(arg('pages', 0)) || 0;
  const kinds = String(arg('kinds', 'doctors,hospitals,clinics')).split(',').map((s) => s.trim()).filter(Boolean);
  const enrichProfiles = arg('profiles', '0') === '1';
  const upload = arg('upload', process.env.PRACTO_UPLINK === '1' ? '1' : '0') === '1';
  const onlyCity = String(arg('city', '')).trim().toLowerCase();
  const onlyState = String(arg('state', '')).trim().toLowerCase();
  const probeExtra = arg('probe', '1') !== '0';
  // State-grouped run: up to N cities of one state, one by one, then next state.
  const groupByState = arg('group', process.env.PRACTO_GROUP_BY_STATE || 'state') !== 'none';
  const perState = Math.max(0, Number(arg('per-state', process.env.PRACTO_PER_STATE || 0)) || 0);

  log(`PRACTO SWEEP start | heap=${heapMb}MB rss=${profile.rssMb}MB tier=${profile.tier} concurrency=${concurrency} lanes=${lanes} interval=${interval}ms kinds=${kinds.join('+')} profiles=${enrichProfiles}`);

  const state = readJson(STATE_FILE, { startedAt: new Date().toISOString(), cities: {}, probe: {} });
  state.cities = state.cities || {};
  state.probe = state.probe || {};

  let cities = loadCityUniverse();
  // Explicit city scope: PRACTO_CITIES=agra,lucknow or --cities=agra,lucknow.
  // Without it the sweep walks the whole country, which looks like it is
  // scraping other cities while the user searched one.
  const onlyCities = String(arg('cities', process.env.PRACTO_CITIES || '')).trim().toLowerCase();
  if (onlyCities && onlyCities !== 'all') {
    const wanted = new Set(onlyCities.split(',').map((c) => cleanCitySlug(c.trim())).filter(Boolean));
    cities = cities.filter((c) => wanted.has(c.slug));
    log(`city filter: ${cities.length} cities (${cities.map((c) => c.slug).join(' ') || 'none'})`);
  }
  if (onlyCity) {
    cities = [{ slug: citySlug(onlyCity), urls: 1, state: STATE_BY_CITY[citySlug(onlyCity)] || 'Other' }];
  } else if (onlyState) {
    cities = cities.filter((c) => String(c.state || '').toLowerCase() === onlyState);
    log(`state filter "${onlyState}": ${cities.length} cities (${cities.slice(0, 12).map((c) => c.slug).join(' ')})`);
    if (cities.length === 0) log('WARNING: no cities matched that state name');
  } else if (probeExtra) {
    const known = new Set(cities.map((c) => c.slug));
    const pending = EXTRA_CANDIDATES
      .map(cleanCitySlug)
      .filter((s) => s && !known.has(s) && state.probe[s] === undefined);
    log(`probing ${pending.length} extra candidate city slugs`);
    for (const slug of pending) {
      if (state.stop) break;
      const hit = await probeCandidate(slug);
      state.probe[slug] = hit ? { ok: true, total: hit.total } : { ok: false };
      if (hit) {
        cities.push({ slug, urls: hit.total, state: STATE_BY_CITY[slug] || 'Other' });
        log(`  + city ${slug} (${hit.total} doctors)`);
      }
      writeJson(STATE_FILE, state);
    }
    for (const [slug, info] of Object.entries(state.probe)) {
      if (info && info.ok && !cities.some((c) => c.slug === slug)) {
        cities.push({ slug, urls: info.total || 1, state: STATE_BY_CITY[slug] || 'Other' });
      }
    }
  }
  cities = orderCities(cities, { groupByState, perState });
  const stateCount = new Set(cities.map((c) => c.state || 'Other')).size;

  log(`city universe: ${cities.length} cities in ${stateCount} states (${perState > 0 ? `up to ${perState} per state` : 'all per state'}) | ${cities.slice(0, 15).map((c) => c.slug).join(' ')} ...`);

  const uplink = upload ? createLeadUplink({
    serverUrl: process.env.LIVE_SERVER_URL || process.env.ADMIN_VAULT_SYNC_URL || '',
    masterKey: process.env.MASTER_KEY || '',
    bearerToken: process.env.ADMIN_VAULT_TOKEN || '',
    onStats: (s) => { if (s.batchesSent % 20 === 0) log(`uplink queued=${s.queued} uploaded=${s.uploaded} failed=${s.failedBatches}`); }
  }) : null;
  if (uplink && uplink.getStats().enabled) {
    await uplink.initRemoteSession({ engine: 'practo_full', cityCount: cities.length, startedAt: state.startedAt });
  }

  const totals = { cities: 0, doctors: 0, establishments: 0, phones: 0, pages: 0 };
  let shuttingDown = false;
  const onStop = () => { shuttingDown = true; };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);

  for (const city of cities) {
    if (shuttingDown) break;
    const slug = city.slug;
    const cs = state.cities[slug] || { doctors: {}, estab: {}, doneKinds: {} };
    cs.doneKinds = cs.doneKinds || {};
    state.cities[slug] = cs;
    const doctorsComplete = Boolean(cs.doctors && ['default', 'experience', 'fee'].every((k) => cs.doctors[k] && cs.doctors[k].done));
    const estabComplete = (kind) => Boolean(cs.estab && cs.estab[kind] && cs.estab[kind].done);
    const requestedKinds = kinds.filter((k) => k === 'doctors' || k === 'hospitals' || k === 'clinics');
    const allRequestedDone = requestedKinds.every((k) => (k === 'doctors' ? doctorsComplete : estabComplete(k)));
    if (cs.done && allRequestedDone) continue;
    if (cs.absent && Date.now() < (cs.retryAfter || 0)) continue;
    if (doctorsComplete) cs.doneKinds.doctors = true;
    if (estabComplete('hospitals')) cs.doneKinds.hospitals = true;
    if (estabComplete('clinics')) cs.doneKinds.clinics = true;
    const dir = path.join(LEAD_ROOT, String(city.state || 'Other').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase() || 'other');
    ensureDir(dir);

    /* ---------------------------- doctors --------------------------- */
    if (kinds.includes('doctors')) {
      const file = path.join(dir, `${slug}-doctors.jsonl`);
      const seen = loadSeenIds(file);
      const writer = createJsonlWriter(file);
      const passes = ['', 'experience', 'fee'];
      cs.doctors = cs.doctors || {};
      for (let pi = 0; pi < passes.length; pi += 1) {
        const sortBy = passes[pi];
        const key = sortBy || 'default';
        const passState = cs.doctors[key] || { page: 1, added: 0, done: false };
        cs.doctors[key] = passState;
        if (passState.done) continue;
        let consecutiveEmpty = 0;
        // A sort pass often keeps returning the same rows page after page (the
        // fee pass added 11 leads over 521 pages). Stop when pages stop adding
        // new records instead of crawling the whole duplicate tail.
        let noNewPages = 0;
        for (let page = passState.page; ; page += 1) {
          if (shuttingDown) break;
          if (maxPages > 0 && page > maxPages) { passState.done = true; break; }
          const addedBefore = passState.added;
          const fetched = await fetchDoctorPage(slug, page, { sortBy });
          if (!fetched || fetched.failed) {
            log(`  ${slug} doctors p${page} FETCH FAILED - retrying once`);
            await sleep(4000);
            const retry = await fetchDoctorPage(slug, page, { sortBy });
            if (!retry || retry.failed) { log(`  ${slug} doctors p${page} still failing -> leave city resumable`); break; }
            Object.assign(fetched, retry);
          }
          if (fetched.empty) {
            consecutiveEmpty += 1;
            if (consecutiveEmpty >= 2) { passState.done = true; break; }
            await sleep(1500);
            continue;
          }
          consecutiveEmpty = 0;
          const relations = fetched.relations || [];
          await enrichPhones(relations, { concurrency, lanes, interval, signal: undefined });
          for (const raw of relations) {
            const lead = buildPractoLead({ ...raw, city: slug, state: city.state });
            if (!lead) continue;
            lead.sourceKind = 'city_list';
            lead.kind = 'doctor';
            if (seen.has(lead.id)) continue;
            seen.add(lead.id);
            await writer.write(lead);
            passState.added += 1;
            totals.doctors += 1;
            if (uplink) uplink.enqueueLead(lead);
          }
          passState.page = page + 1;
          totals.pages += 1;
          if (relations.length > 0 && passState.added === addedBefore) {
            noNewPages += 1;
            if (noNewPages >= 8) {
              passState.done = true;
              log(`  ${slug} doctors[${key}] no new records for ${noNewPages} pages -> pass complete at page ${page} added=${passState.added}`);
              break;
            }
          } else {
            noNewPages = 0;
          }
          if (page % 5 === 0 || relations.length === 0) {
            log(`  ${slug} doctors[${key}] p${page} +${relations.length} total=${passState.added} city=${totals.doctors} phones=${totals.phones}`);
          }
          writeJson(STATE_FILE, state);
        }
        writeJson(STATE_FILE, state);
        log(`  ${slug} doctors[${key}] pass ${passState.done ? 'complete' : 'paused'} at page ${passState.page} added=${passState.added}`);
      }
      await writer.close();
      if (uplink) await uplink.flush({ progress: { city: slug, stage: 'doctors', pages: cs.doctors } });
    }

    /* ------------------------ hospitals + clinics ------------------- */
    for (const kind of ['hospitals', 'clinics']) {
      if (!kinds.includes(kind) || shuttingDown) continue;
      const file = path.join(dir, `${slug}-${kind}.jsonl`);
      const seen = loadSeenIds(file);
      const writer = createJsonlWriter(file);
      cs.estab = cs.estab || {};
      const ks = cs.estab[kind] || { page: 1, added: 0, done: false };
      cs.estab[kind] = ks;
      if (!ks.done) {
        let consecutiveEmpty = 0;
        let noNewPages = 0;
        // Practo prints "1,588 Hospitals in Hyderabad" on page 1. Keep that
        // number so an empty page 8 cannot be mistaken for the real end of a
        // 158-page list (that is how hospitals got cut to ~70 records).
        let shortOfExpected = false;
        for (let page = ks.page; ; page += 1) {
          if (shuttingDown) break;
          if (maxPages > 0 && page > maxPages) { ks.done = true; break; }
          const url = page === 1
            ? `https://www.practo.com/${slug}/${kind}`
            : `https://www.practo.com/${slug}/${kind}?page=${page}`;
          let res = await fetchChain(url, { kind: 'html', timeout: 60000, skipDirect: true });
          if (!res.ok || !res.body) {
            await sleep(4000);
            res = await fetchChain(url, { kind: 'html', timeout: 60000, skipDirect: true });
          }
          if (!res.ok || !res.body) { log(`  ${slug} ${kind} p${page} FETCH FAILED -> resumable`); break; }
          const parsed = parseEstablishmentPage(res.body, { city: slug, category: kind });
          if (parsed.total && !ks.total) {
            ks.total = parsed.total;
            log(`  ${slug} ${kind} expected total ${parsed.total}`);
          }
          if (!parsed.establishments.length) {
            consecutiveEmpty += 1;
            if (consecutiveEmpty >= 3) {
              // 10 establishments per page, so the printed total tells us how
              // many pages the real list has. Page count is the honest measure;
              // `added` is low on a resume because old rows are skipped.
              const expectedPages = ks.total ? Math.ceil(ks.total / 10) : 0;
              const reached = !expectedPages || (page - 1) >= Math.floor(expectedPages * 0.97);
              ks.done = reached;
              shortOfExpected = !reached;
              log(`  ${slug} ${kind} ${reached ? 'complete' : 'SHORT'} at page ${page}${expectedPages ? ` of ~${expectedPages}` : ''} (${ks.added}${ks.total ? ` of ${ks.total}` : ''}) -> ${reached ? 'done' : 'will retry next pass'}`);
              break;
            }
            await sleep(1500);
            continue;
          }
          consecutiveEmpty = 0;
          const addedBefore = ks.added;

          for (const est of parsed.establishments) {
            if (shuttingDown) break;
            if (enrichProfiles && est.practoUrl) {
              const prof = await fetchChain(est.practoUrl, { kind: 'html', timeout: 60000, skipDirect: true });
              if (prof.ok && prof.body) {
                mergePhones(est.phones, parseProfilePhones(prof.body));
                const p = primaryPhoneFrom(est.phones);
                est.phone = p.number;
                est.phoneExtension = p.extension;
              }
            }
            // Listing entities carry their own number fields; make sure every
            // one of them survives even when the profile page is unavailable.
            mergePhones(est.phones, collectEntityPhones(est));
            const lead = buildPractoLead({ ...est, city: slug, state: city.state, entityType: 'establishment' });
            if (!lead || seen.has(lead.id)) continue;
            lead.sourceKind = 'city_list';
            seen.add(lead.id);
            await writer.write(lead);
            ks.added += 1;
            totals.establishments += 1;
            if (uplink) uplink.enqueueLead(lead);
          }

          if (parsed.doctors.length) {
            await enrichPhones(parsed.doctors, { concurrency, lanes, interval });
            for (const doc of parsed.doctors) {
              const lead = buildPractoLead({ ...doc, city: slug, state: city.state, entityType: 'individual' });
              if (!lead || seen.has(lead.id)) continue;
              lead.sourceKind = 'establishment_nested';
              lead.kind = 'doctor';
              seen.add(lead.id);
              await writer.write(lead);
              ks.added += 1;
              totals.doctors += 1;
              if (uplink) uplink.enqueueLead(lead);
            }
          }
          ks.page = page + 1;
          totals.pages += 1;
          log(`  ${slug} ${kind} p${page} est=${parsed.establishments.length} docs=${parsed.doctors.length} cityEst=${totals.establishments} cityDoc=${totals.doctors}${ks.total ? ` of=${ks.total}` : ''}`);
          writeJson(STATE_FILE, state);
          if (parsed.establishments.length > 0 && ks.added === addedBefore) {
            noNewPages += 1;
            if (noNewPages >= 8) {
              ks.done = true;
              log(`  ${slug} ${kind} no new records for ${noNewPages} pages -> complete at page ${page} (${ks.added}${ks.total ? ` of ${ks.total}` : ''})`);
              break;
            }
          } else {
            noNewPages = 0;
          }
        }
        if (shortOfExpected) {
          // Give up after 3 honest attempts, so one stubborn city cannot hold
          // the whole sweep back forever.
          ks.shortPasses = (ks.shortPasses || 0) + 1;
          if (ks.shortPasses >= 3) {
            ks.done = true;
            log(`  ${slug} ${kind} accepted after ${ks.shortPasses} short passes (${ks.added}${ks.total ? ` of ${ks.total}` : ''})`);
          }
        } else {
          ks.shortPasses = 0;
        }
        writeJson(STATE_FILE, state);
      }
      await writer.close();
      if (uplink) await uplink.flush({ progress: { city: slug, stage: kind, page: ks.page } });
    }

    const cityRows = ['doctors', 'hospitals', 'clinics']
      .reduce((n, k) => n + fileRowCount(path.join(dir, `${slug}-${k}.jsonl`)), 0);
    if (cityRows === 0) {
      cs.absent = true;
      cs.retryAfter = Date.now() + MISSING_RETRY_MS;
      markCityMissing(city);
    } else if (cs.absent) {
      cs.absent = false;
      cs.retryAfter = 0;
    }
    const doctorsDoneNow = Boolean(cs.doctors && ['default', 'experience', 'fee'].every((k) => cs.doctors[k] && cs.doctors[k].done));
    const estabDoneNow = (kind) => Boolean(cs.estab && cs.estab[kind] && cs.estab[kind].done);
    if (doctorsDoneNow) cs.doneKinds.doctors = true;
    if (estabDoneNow('hospitals')) cs.doneKinds.hospitals = true;
    if (estabDoneNow('clinics')) cs.doneKinds.clinics = true;
    cs.done = (!kinds.includes('doctors') || Boolean(cs.doneKinds.doctors))
      && (!kinds.includes('hospitals') || Boolean(cs.doneKinds.hospitals))
      && (!kinds.includes('clinics') || Boolean(cs.doneKinds.clinics));
    totals.cities += 1;
    writeJson(STATE_FILE, state);
    writeJson(STATS_FILE, { ...totals, updatedAt: new Date().toISOString(), rssMb: Math.round(process.memoryUsage().rss / 1048576) });
    log(`CITY ${slug} (${city.state}) ${cs.done ? 'DONE' : 'paused'} | runTotals doctors=${totals.doctors} establishments=${totals.establishments}`);
  }

  if (uplink) await uplink.flush({ progress: { stage: 'final', totals } });
  writeJson(STATS_FILE, { ...totals, finishedAt: new Date().toISOString() });
  log(`PRACTO SWEEP ${shuttingDown ? 'paused' : 'finished'} | doctors=${totals.doctors} establishments=${totals.establishments} pages=${totals.pages}`);
  log(`data root: ${DATA_ROOT}`);
}

if (require.main === module) {
  main().catch((err) => {
    log(`FATAL ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = {
  STATE_BY_CITY, main, loadCityUniverse, orderCities, STATE_FILE, STATS_FILE, LEAD_ROOT };
