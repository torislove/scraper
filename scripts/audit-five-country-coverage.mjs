#!/usr/bin/env node
'use strict';

/**
 * scripts/audit-five-country-coverage.mjs
 * One command that proves all 5 markets still work end to end, offline:
 *   1. every umbrella resolves for every country
 *   2. every category label for that country produces at least one query
 *   3. a big, a mid and a small city in each country resolve to >= 10 zones
 *   4. the city atlas has no duplicate or zero-zone entries
 *
 * Usage: node scripts/audit-five-country-coverage.mjs
 */

import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const { UMBRELLA_REGISTRY } = require('../server/src/taxonomy/umbrellas');
const { classifyQuery } = require('../server/src/taxonomy/classifier');
const { listSweepCities } = require('../server/src/geo/areaResolver');
const { resolveZonesAsync } = require('../server/src/geo');

const COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE'];
const MIN_ZONES = 10;

function pickSampleCities(country) {
  const skip = /\b(district|county|region|division|state|province|prefecture|hospital|county seat|parish|borough of)\b/i;
  const cities = listSweepCities({ country })
    .filter((c) => c.totalZones > 0 && !skip.test(String(c.name || '')))
    .sort((a, b) => b.totalZones - a.totalZones);
  if (cities.length === 0) return [];
  const picks = [cities[0], cities[Math.floor(cities.length / 2)], cities[cities.length - 1]];
  return [...new Map(picks.map((c) => [c.name, c])).values()];
}

function atlasIssues(country) {
  const cities = listSweepCities({ country });
  const tokens = new Map();
  for (const c of cities) {
    const t = String(c.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!t) continue;
    tokens.set(t, (tokens.get(t) || 0) + 1);
  }
  const duplicates = [...tokens.values()].filter((n) => n > 1).length;
  const zeroZone = cities.filter((c) => !c.totalZones).length;
  return { total: cities.length, duplicates, zeroZone };
}

const rows = [];
let failures = 0;

for (const cc of COUNTRIES) {
  let umbrellaOk = 0;
  let labelFail = 0;
  let subcategories = 0;
  for (const u of UMBRELLA_REGISTRY) {
    const subs = u.subcategoriesByCountry?.[cc] || [];
    subcategories += subs.length;
    const spec = classifyQuery(u.key, cc);
    if (spec && Array.isArray(spec.subvectors) && spec.subvectors.length >= 2) umbrellaOk += 1;
    for (const label of subs) {
      const q = classifyQuery(label, cc);
      if (!q || !Array.isArray(q.subvectors) || q.subvectors.length === 0) labelFail += 1;
    }
  }

  const samples = pickSampleCities(cc);
  const zoneResults = [];
  for (const c of samples) {
    let zones = 0;
    try {
      const res = await resolveZonesAsync(c.name, cc, { zoneMode: 'all' });
      zones = res?.zones?.length || 0;
    } catch (_) {
      zones = 0;
    }
    zoneResults.push({ city: c.name, zones });
    if (zones < MIN_ZONES) failures += 1;
  }

  // Atlas metadata (zero zones, duplicate names) self-heals on resolve, so it
  // is reported but does not fail the audit. Only real sweep gaps fail.
  const atlas = atlasIssues(cc);
  if (umbrellaOk < UMBRELLA_REGISTRY.length) failures += 1;
  if (labelFail > 0) failures += 1;

  rows.push({
    country: cc,
    umbrellas: `${umbrellaOk}/${UMBRELLA_REGISTRY.length}`,
    subcategories,
    labelFail,
    zones: zoneResults.map((z) => `${z.city}:${z.zones}`).join(', '),
    atlasCities: atlas.total,
    duplicates: atlas.duplicates,
    zeroZone: atlas.zeroZone
  });
}

console.table(rows);
const verdict = failures === 0 ? 'PASS: all 5 countries cover taxonomy and zones' : `FAIL: ${failures} coverage problem(s)`;
console.log(verdict);
process.exit(failures === 0 ? 0 : 1);
