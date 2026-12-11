#!/usr/bin/env node
'use strict';

/**
 * scripts/justdial-area-dryrun.js
 * All-area upgrade (Step 3): zero-store-write dry run of the checkpointed
 * JustDial all-area sweeper for one city + category.
 *
 * Usage:
 *   node scripts/justdial-area-dryrun.js --city=Ahmedabad --category=Photographers
 *   node scripts/justdial-area-dryrun.js --city=Ahmedabad --category=Photographers --areas=Navrangpura,Maninagar,Bopal
 *
 * Reports: raw vs unique lead counts (streaming dedup), peak RSS, elapsed ms,
 * per-area progress, area errors. Uses a TEMP checkpoint file so the real
 * sweep state is never touched. SSR paging needs the TLS sidecar on :5003.
 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const { JustdialAreaSweeper, clearCheckpoint } = require('../local-engine/justdialSweep');
const jdEngine = require('../server/src/engines/justdial');

function arg(name, dflt = '') {
  const pfx = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pfx));
  return hit ? hit.slice(pfx.length) : dflt;
}

const city = arg('city', 'Ahmedabad');
const country = arg('country', 'IN').toUpperCase();
const category = arg('category', 'Photographers');
const areasArg = arg('areas', '');
const maxAreas = Math.max(0, Number(arg('max-areas', '0')) || 0);

let peakRss = 0;
const trackRss = () => { peakRss = Math.max(peakRss, process.memoryUsage().rss); };

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-dryrun-'));
  const cpFile = path.join(tmpDir, 'checkpoint.json');
  clearCheckpoint(cpFile);

  // Count RAW leads as the engine emits them (pre-dedup) by wrapping the engine.
  let rawCount = 0;
  const origScrape = jdEngine.scrapeJustdialSingleZone;
  jdEngine.scrapeJustdialSingleZone = (opts) => origScrape({
    ...opts,
    onLead: (lead) => {
      rawCount += 1;
      trackRss();
      if (opts.onLead) return opts.onLead(lead);
    }
  });

  const unique = [];
  const t0 = Date.now();
  const sweeper = new JustdialAreaSweeper({
    query: category,
    city,
    country,
    maxAreasPerCity: maxAreas,
    areaNames: areasArg ? areasArg.split(',').map((s) => s.trim()).filter(Boolean) : null,
    checkpointFile: cpFile,
    onLead: (lead) => { unique.push(lead); trackRss(); }
  });

  sweeper.on('progress', (p) => {
    console.log(`[dryrun] area ${p.completedAreas}/${p.totalAreas} ${p.currentArea || ''} unique=${p.leadsEmitted}`);
  });
  sweeper.on('areaError', (e) => console.warn(`[dryrun] area error @${e.zone}: ${e.message}`));

  const out = await sweeper.run();
  jdEngine.scrapeJustdialSingleZone = origScrape;
  trackRss();
  const elapsedMs = Date.now() - t0;

  console.log('\n=== JUSTDIAL AREA DRY RUN REPORT ===');
  console.log(`city:          ${city} (${country})`);
  console.log(`category:      ${category}`);
  console.log(`status:        ${out.status} (${out.stopReason})`);
  console.log(`areas swept:   ${out.completedAreas}/${out.totalAreas}`);
  console.log(`raw leads:     ${rawCount}`);
  console.log(`unique leads:  ${unique.length}  (dedup dropped ${rawCount - unique.length})`);
  console.log(`elapsed:       ${elapsedMs} ms`);
  console.log(`peak RSS:      ${(peakRss / (1024 * 1024)).toFixed(1)} MB`);
  if (out.areaErrors?.length) {
    console.log(`area errors:   ${out.areaErrors.length}`);
    for (const e of out.areaErrors.slice(0, 5)) console.log(`  - ${e.zone}: ${e.message}`);
  }
  if (unique.length === 0 && !out.areaErrors?.length) {
    console.log('\nNOTE: 0 leads with no area errors — the TLS sidecar (127.0.0.1:5003) is likely down.');
    console.log('      Start it via `node dev.js` (server auto-spawns) or: python server/python/tls_engine.py');
  }
  console.log('\nsample unique leads:');
  for (const l of unique.slice(0, 10)) {
    console.log(`  - ${l.name} | ${l.area || ''} | ${l.mobilePhone || l.phone || ''}`);
  }

  clearCheckpoint(cpFile);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(out.ok ? 0 : 1);
})().catch((err) => {
  console.error('[dryrun] fatal:', err);
  process.exit(1);
});