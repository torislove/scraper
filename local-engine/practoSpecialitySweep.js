'use strict';

/**
 * local-engine/practoSpecialitySweep.js
 * Extra doctor yield from Practo's SPECIALITY listing pages.
 *
 * The main sweep (practoSweep.js) walks the generic city doctor list. Practo
 * also publishes one listing per speciality: /bangalore/dentist (835 doctors),
 * /bangalore/gynecologist, ... Those pages are paginated separately and a deep
 * page there can hold a doctor the generic list never shows.
 *
 * This pass:
 *   - takes the 40 real speciality slugs from practoEngine.PRACTO_SPECIALTIES
 *   - reads the SSR listing pages of one city, page by page
 *   - skips every id already seen in <city>-doctors.jsonl
 *   - appends only new doctors to <city>-specialities.jsonl
 *   - checkpoints after every page, so Ctrl+C resumes at the exact page
 *
 * It writes to its own file. It never changes an existing lead file.
 *
 * Usage:
 *   node local-engine/practoSpecialitySweep.js --city=agra
 *   node local-engine/practoSpecialitySweep.js --city=bangalore --pages=20
 *   node local-engine/practoSpecialitySweep.js --city=pune --slugs=dentist,gynecologist
 *   node local-engine/practoSpecialitySweep.js --all --pages=30
 */

const fs = require('fs');
const path = require('path');

const { fetchChain } = require('../server/src/engines/lanes');
const { buildPractoLead, citySlug } = require('../server/src/engines/registries/practoJsonEngine');
const { PRACTO_SPECIALTIES, parseListingCards } = require('../server/src/engines/registries/practoEngine');
const { STATE_BY_CITY } = require('./practoSweep');

const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const LEAD_ROOT = path.join(DATA_ROOT, 'leads');
const STATE_FILE = path.join(DATA_ROOT, 'specialityState.json');
const LOG_FILE = path.join(DATA_ROOT, 'speciality.log');

const SKIP_SLUGS = new Set(['doctors', 'clinics', 'hospitals']);

function arg(name, fallback = '') {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  process.stdout.write(msg + '\n');
  try { fs.appendFileSync(LOG_FILE, msg + '\n'); } catch (_) {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function writeJson(file, obj) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function stateFolder(state) {
  return path.join(LEAD_ROOT, String(state || 'Other').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase() || 'other');
}

function seenIds(file) {
  const seen = new Set();
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const id = obj.id || obj.sourceId;
        if (id) seen.add(id);
      } catch (_) {}
    }
  } catch (_) {}
  return seen;
}

function cityState(slug) {
  const st = readJson(path.join(DATA_ROOT, 'sweepState.json'), { cities: {} });
  return (st.cities && st.cities[slug] && st.cities[slug].state) || '';
}

function stateOfCity(slug) {
  // 1. state recorded by practoSweep, 2. known city table, 3. last resort.
  const fromSweep = cityState(slug);
  if (fromSweep) return fromSweep;
  if (STATE_BY_CITY[slug]) return STATE_BY_CITY[slug];
  const st = readJson(path.join(DATA_ROOT, 'specialityState.json'), { cities: {} });
  return (st.cities && st.cities[slug] && st.cities[slug].state) || 'Other';
}

async function sweepCity(city, slugs, { pages = 0, maxEmpty = 2 } = {}) {
  const slug = citySlug(city);
  const state = stateOfCity(slug);
  const dir = stateFolder(state);
  fs.mkdirSync(dir, { recursive: true });

  const doctorFile = path.join(dir, `${slug}-doctors.jsonl`);
  const outFile = path.join(dir, `${slug}-specialities.jsonl`);
  const seen = seenIds(doctorFile);
  for (const id of seenIds(outFile)) seen.add(id);

  const store = readJson(STATE_FILE, { cities: {} });
  store.cities = store.cities || {};
  const cs = store.cities[slug] || { state, slugs: {}, added: 0 };
  cs.state = state;
  store.cities[slug] = cs;

  const stream = fs.createWriteStream(outFile, { flags: 'a' });
  let addedTotal = 0;
  let pagesRead = 0;

  for (const speciality of slugs) {
    const sp = cs.slugs[speciality] || { page: 1, added: 0, done: false };
    cs.slugs[speciality] = sp;
    if (sp.done) continue;

    let empty = 0;
    for (let page = sp.page; ; page += 1) {
      if (pages > 0 && page > pages) break;
      const url = page === 1
        ? `https://www.practo.com/${slug}/${speciality}`
        : `https://www.practo.com/${slug}/${speciality}?page=${page}`;

      let res = await fetchChain(url, { kind: 'html', timeout: 60000, skipDirect: true });
      if (!res.ok || !res.body) {
        await sleep(3000);
        res = await fetchChain(url, { kind: 'html', timeout: 60000, skipDirect: true });
      }
      if (!res.ok || !res.body) {
        log(`  ${slug}/${speciality} p${page} FETCH FAILED -> resumable`);
        break;
      }

      let cards = [];
      try { cards = parseListingCards(res.body, { city: slug, category: speciality }) || []; } catch (_) {}
      if (!cards.length) {
        empty += 1;
        if (empty >= maxEmpty) {
          sp.done = true;
          log(`  ${slug}/${speciality} complete at page ${page} (${sp.added} new)`);
          break;
        }
        await sleep(1200);
        continue;
      }
      empty = 0;

      let added = 0;
      for (const card of cards) {
        const lead = buildPractoLead({ ...card, city: slug, state, entityType: 'individual' });
        if (!lead || seen.has(lead.id)) continue;
        // Audit fields: the same doctor may also sit in the city list.
        lead.sourceKind = 'speciality_list';
        lead.kind = 'doctor';
        lead.specialityPage = speciality;
        lead.specialities = [...new Set([...(lead.specialities || []), speciality])];
        seen.add(lead.id);
        stream.write(`${JSON.stringify(lead)}\n`);
        added += 1;
        addedTotal += 1;
      }
      sp.added += added;
      sp.page = page + 1;
      pagesRead += 1;
      cs.added = (cs.added || 0) + added;
      log(`  ${slug}/${speciality} p${page} cards=${cards.length} new=${added} cityNew=${cs.added}`);

      if (added === 0 && page > 3) {
        // Two pages with zero new doctors means this speciality list is already
        // inside the generic city list from here on.
        empty += 1;
        if (empty >= 2) { sp.done = true; break; }
      }
      writeJson(STATE_FILE, store);
    }
    writeJson(STATE_FILE, store);
  }

  await new Promise((res) => stream.end(res));
  store.cities[slug].done = slugs.every((s) => cs.slugs[s] && cs.slugs[s].done);
  writeJson(STATE_FILE, store);
  return { city: slug, state, addedTotal, pagesRead, outFile };
}

async function main() {
  const all = process.argv.includes('--all');
  const cityArg = arg('city', '');
  const slugsArg = arg('slugs', '');
  const pages = Number(arg('pages', '0')) || 0;

  const slugs = (slugsArg
    ? slugsArg.split(',')
    : PRACTO_SPECIALTIES
  ).map((s) => String(s).trim()).filter((s) => s && !SKIP_SLUGS.has(s));

  if (!slugs.length) {
    console.log('no speciality slugs selected');
    return;
  }

  let cities = [];
  if (cityArg) {
    cities = [cityArg];
  } else if (all) {
    const st = readJson(path.join(DATA_ROOT, 'sweepState.json'), { cities: {} });
    cities = Object.keys(st.cities || {});
  }
  if (!cities.length) {
    console.log('give --city=<slug> or --all');
    return;
  }

  log(`PRACTO SPECIALITY sweep start | cities=${cities.length} specialities=${slugs.length} pages=${pages || 'all'}`);
  for (const city of cities) {
    const res = await sweepCity(city, slugs, { pages });
    log(`city ${res.city} (${res.state}) newDoctors=${res.addedTotal} pages=${res.pagesRead} file=${res.outFile}`);
  }
  log('PRACTO SPECIALITY sweep done');
}

if (require.main === module) {
  main().catch((err) => {
    log(`FATAL ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { sweepCity, PRACTO_SPECIALTIES };
