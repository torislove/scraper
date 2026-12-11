'use strict';

/**
 * server/scripts/zoneCoverageAudit.mjs
 * Zone-plan Step 2 (ad-hoc, not shipped): audits bundled atlas zone coverage.
 * Flags three data-quality classes:
 *   1. THIN      — entries with fewer than MIN_ZONES zones (candidate gaps)
 *   2. DEGENERATE— zero-area bounds (HQ point only); runtime coverage guard
 *                  expands these, but the atlas itself should be fixed
 *   3. SPRAWL    — district bounds spanning > MAX_SPRAWL_KM2. Root cause found
 *                  by inspection: one or more member zones (usually the "(HQ)"
 *                  or a same-named borough/town) mis-geocoded to a place in the
 *                  WRONG COUNTRY (e.g. Kent's "Medway (Borough)" -> Medway, MA;
 *                  Cornwall HQ -> Pennsylvania; Williamson Co HQ -> Arizona).
 *                  The bad point inflates the bbox; the rest of the zones are
 *                  correct. Surfaced here for atlas geocode repair (follow-up).
 *
 * Run: node server/scripts/zoneCoverageAudit.mjs [MIN_ZONES]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ATLAS_DIR = path.resolve(__dirname, '../data/atlas');
const MIN_ZONES = Number(process.argv[2] || 8);
const MAX_SPRAWL_KM2 = 500000;

function haversineKm(a, b, c, d) {
  const R = 6371;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(c - a);
  const dLng = toRad(d - b);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function boundsKm2(b) {
  if (!b || !Number.isFinite(b.minLat)) return 0;
  const h = haversineKm(b.minLat, b.minLng, b.minLat, b.maxLng);
  const v = haversineKm(b.minLat, b.minLng, b.maxLat, b.minLng);
  return h * v;
}

function loadAtlas(cc) {
  const gz = path.join(ATLAS_DIR, `${cc}_zones.json.gz`);
  const json = path.join(ATLAS_DIR, `${cc}_zones.json`);
  let text = '';
  if (fs.existsSync(gz)) text = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8');
  else if (fs.existsSync(json)) text = fs.readFileSync(json, 'utf8');
  if (!text) return null;
  const parsed = JSON.parse(text);
  return parsed?.entries || parsed || {};
}

const files = fs.readdirSync(ATLAS_DIR).filter((f) => f.endsWith('_zones.json.gz')).map((f) => f.slice(0, 2));
const totals = { thin: 0, degenerate: 0, sprawl: 0 };

for (const cc of files) {
  const entries = loadAtlas(cc);
  if (!entries) { console.log(`${cc}: NO ATLAS`); continue; }
  const thin = [];
  const degenerate = [];
  const sprawl = [];

  for (const [key, e] of Object.entries(entries)) {
    const scope = String(key).split(':')[1] || 'city';
    const zones = Array.isArray(e.zones) ? e.zones.length : 0;
    const b = e.bounds;
    const degenerateBounds = b && b.minLat === b.maxLat && b.minLng === b.maxLng;

    if (zones < MIN_ZONES) thin.push({ key, name: e.locationName || key, zones });
    if (degenerateBounds) degenerate.push({ key, name: e.locationName || key, zones });
    if (scope === 'district' && boundsKm2(b) > MAX_SPRAWL_KM2) {
      sprawl.push({ key, name: e.locationName || key, km2: Math.round(boundsKm2(b)) });
    }
  }

  totals.thin += thin.length;
  totals.degenerate += degenerate.length;
  totals.sprawl += sprawl.length;

  console.log(`\n=== ${cc} — ${Object.keys(entries).length} entries ===`);
  console.log(`  thin(<${MIN_ZONES}): ${thin.length} | degenerate-bounds: ${degenerate.length} | sprawl-districts: ${sprawl.length}`);
  if (degenerate.length) {
    console.log(`  ⚠ degenerate (HQ point only, runtime guard expands):`);
    for (const x of degenerate.slice(0, 10)) console.log(`      - ${x.key} (${x.name})`);
    if (degenerate.length > 10) console.log(`      ... and ${degenerate.length - 10} more`);
  }
  if (sprawl.length) {
    console.log(`  ⚠ sprawl district bounds (> ${MAX_SPRAWL_KM2} km2 — likely corrupt merge):`);
    for (const x of sprawl.slice(0, 10)) console.log(`      - ${x.key} (${x.name}): ~${x.km2} km2`);
    if (sprawl.length > 10) console.log(`      ... and ${sprawl.length - 10} more`);
  }
}

console.log(`\nTotals: thin=${totals.thin} degenerate=${totals.degenerate} sprawl=${totals.sprawl}`);
process.exit(0);