'use strict';

/**
 * scripts/practo-deep-sweep.js
 * Exhaustive India doctor / clinic / hospital sweep (Practo + Lybrate).
 *
 * Usage:
 *   node scripts/practo-deep-sweep.js --city="Bengaluru" --category="dentist"
 *   node scripts/practo-deep-sweep.js --city="Bengaluru" --all-specialties
 *   node scripts/practo-deep-sweep.js --all-cities                 # resumes automatically
 *   node scripts/practo-deep-sweep.js --all-cities --reset          # start over
 *
 * Resume: the all-cities sweep checkpoints the exact city index it finished in
 * cache/practo_sweep_state.json, so an interrupted run continues where it
 * stopped instead of re-scraping completed cities.
 *
 * Practo HTML listing pages are edge-blocked (Akamai 403) on datacenter/VPN
 * networks. Set PRACTO_PROXY_URL=http://user:pass@host:port with an Indian
 * residential exit to restore full HTML extraction. When blocked, the engine
 * automatically falls back to search-index profile discovery.
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
}
const hasFlag = (name) => args.includes(`--${name}`);

const city = arg('city', 'Bengaluru');
const category = arg('category', 'dentist');
const safeCity = city.toLowerCase().replace(/\s+/g, '-');
const outFile = arg('out', path.join(process.cwd(), `leads-${safeCity}.jsonl`));
const limitCities = Number(arg('limit-cities', '0')) || 0;
const STATE_FILE = arg('state', path.join(__dirname, '..', 'cache', 'practo_sweep_state.json'));

const { scrapePractoDoctors, sweepPractoCity, sweepPractoAllCities, practoStatus } = require('../server/src/engines/registries/practoEngine');
const { scrapeLybrateDoctors, sweepLybrateCity } = require('../server/src/engines/registries/lybrateEngine');

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (_) {
    return {};
  }
}

function writeState(patch) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const next = { ...readState(), ...patch, updatedAt: new Date().toISOString() };
    fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  } catch (_) { /* a checkpoint failure must never stop a sweep */ }
}

const stream = fs.createWriteStream(outFile, { flags: 'a' });
let count = 0;
const onLead = (lead) => {
  stream.write(`${JSON.stringify(lead)}\n`);
  count += 1;
  if (count % 25 === 0) console.log(`  … ${count} leads`);
};

(async () => {
  console.log(`Practo status: ${JSON.stringify(practoStatus())}`);

  if (hasFlag('all-cities')) {
    const state = readState();
    const startIndex = hasFlag('reset') ? 0 : Number(state.cityIndex || 0);
    console.log(`Sweeping every Practo city (deep)${startIndex ? ` — resuming at index ${startIndex}` : ''}…`);
    await sweepPractoAllCities({
      limitCities,
      startIndex,
      onLead,
      onCityDone: (index, citySlug, found) => {
        writeState({ cityIndex: index + 1, lastCity: citySlug, lastCityLeads: found, outFile });
        console.log(`  [city ${index + 1}] ${citySlug}: +${found}`);
      }
    });
    writeState({ cityIndex: 0, completedAt: new Date().toISOString() });
  } else if (hasFlag('all-specialties')) {
    const stateKey = `specialtyIndex:${safeCity}`;
    const startSpecialtyIndex = hasFlag('reset') ? 0 : Number(readState()[stateKey] || 0);
    console.log(`Sweeping ${city}: every specialty (Practo + Lybrate)${startSpecialtyIndex ? ` — resuming at specialty ${startSpecialtyIndex}` : ''}…`);
    await sweepPractoCity({
      city,
      onLead,
      startSpecialtyIndex,
      onSpecialtyDone: (index, slug, found) => {
        writeState({ [stateKey]: index + 1, lastSpecialty: slug });
        console.log(`  [specialty ${index + 1}] ${slug}: +${found}`);
      }
    });
    await sweepLybrateCity({ city, onLead });
    writeState({ [stateKey]: 0, completedAt: new Date().toISOString() });
  } else {
    console.log(`Sweeping ${city} / ${category} (Practo + Lybrate, all pages)…`);
    await scrapePractoDoctors({ city, category, maxPages: 80, deep: true, onLead });
    await scrapeLybrateDoctors({ city, category, onLead });
  }

  stream.end();
  console.log(`\nDone. ${count} leads → ${outFile}`);
  console.log(`Practo status: ${JSON.stringify(practoStatus())}`);
})().catch((err) => {
  console.error('Sweep failed:', err);
  process.exitCode = 1;
});
