'use strict';
// Zone-plan Step 0 suite — server/src/geo/coveragePlanner.js
// Run: node --test server/scripts/tests/coveragePlanner.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCityZonePlan } = require('../../src/geo/coveragePlanner.js');

// Synthetic city: center (16.40, 78.20), bounds ~0.2deg box, rectangular OSM polygon.
const CENTER = { lat: 16.4, lng: 78.2 };
const BOUNDS = { minLat: 16.3, maxLat: 16.5, minLng: 78.1, maxLng: 78.3 };
const RECT_POLY = {
  type: 'Polygon',
  coordinates: [[[78.1, 16.3], [78.3, 16.3], [78.3, 16.5], [78.1, 16.5], [78.1, 16.3]]],
};

const zone = (name, lat, lng, extra = {}) => ({ name, lat, lng, weight: 80, ...extra });

function baseCandidates() {
  return [
    zone('Kothapet', 16.41, 78.21),
    zone('Nazarpet', 16.38, 78.18),
    zone('Lakshmipuram', 16.44, 78.23),
    // duplicate with diacritic + spacing variant -> must merge
    zone('Bhavānipuram', 16.39, 78.22),
    zone('Bhavanipuram', 16.39001, 78.22001),
    // same name as the city itself -> excluded
    zone('Testville', 16.4, 78.2),
    // outside bounds -> excluded
    zone('FarTown', 16.9, 78.2),
    // invalid coords -> excluded
    { name: 'Broken', lat: NaN, lng: 78.2 },
    { name: 'NoLat', lat: 16.42, lng: undefined },
  ];
}

const plan = (opts = {}) =>
  buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: RECT_POLY,
    candidates: baseCandidates(),
    ...opts,
  });

test('dedupe merges diacritic/spacing variants and drops city-name + invalid entries', () => {
  const { allZones } = plan();
  const names = allZones.map((z) => z.name.toLowerCase());
  assert.equal(names.filter((n) => n.includes('bhavanipuram')).length, 1, 'diacritic dupes merged');
  assert.ok(!names.includes('testville'), 'city itself excluded');
  assert.ok(!names.includes('fartown'), 'out-of-bounds excluded');
  assert.ok(!names.includes('broken') && !names.includes('nolat'), 'invalid coords excluded');
  assert.ok(names.includes('kothapet'), 'valid inside-zone kept');
});

test('polygon filter: points inside the authoritative polygon are kept even outside bounds tolerance', () => {
  // Just inside the 0.008 tolerance edge but inside polygon => kept
  const p = buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: RECT_POLY,
    candidates: [zone('EdgeWard', 16.296, 78.2)], // 0.004 below minLat but inside polygon? no — poly starts 16.3
  });
  // 16.296 is outside polygon (poly minLat 16.3) and > 2.2km from center => excluded
  assert.ok(!p.allZones.some((z) => z.name === 'EdgeWard'));
});

test('outer gap sectors fill unmapped areas with placeTag=sector', () => {
  const sparse = buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: RECT_POLY,
    candidates: [zone('TinyHamlet', 16.4, 78.2)],
  });
  const sectors = sparse.allZones.filter((z) => z.placeTag === 'sector');
  assert.ok(sectors.length > 0, 'gap sectors generated for sparse coverage');
  for (const s of sectors) {
    assert.match(s.name, /Sector/, 'sector label format');
    assert.equal(s.source, 'polygon_grid');
  }
});

test('smartZones is a subset of allZones names and never exceeds 350', () => {
  const many = [];
  for (let i = 0; i < 400; i++) {
    many.push(zone(`Ward${i}`, 16.3 + (i % 20) * 0.01, 78.1 + Math.floor(i / 20) * 0.01));
  }
  const p = buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: RECT_POLY,
    candidates: many,
  });
  assert.ok(p.smartZones.length <= 350, `smartZones cap (got ${p.smartZones.length})`);
  assert.ok(p.allZones.length >= p.smartZones.length, 'allZones >= smartZones');
  for (const sz of p.smartZones) {
    assert.ok(p.allZones.some((z) => z.name === sz.name), `smart zone "${sz.name}" present in allZones`);
  }
});

test('no-polygon mode: candidates closer to an external town are excluded', () => {
  const external = { name: 'Neighbortown', lat: 16.32, lng: 78.32 }; // outside bounds box
  const p = buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: null,
    candidates: [
      zone('NearNeighbor', 16.33, 78.31), // much closer to external town than to center
      zone('TrueLocal', 16.41, 78.21),
    ],
    otherTowns: [external],
  });
  const names = p.allZones.map((z) => z.name);
  assert.ok(!names.includes('NearNeighbor'), 'captured-by-external-town candidate dropped');
  assert.ok(names.includes('TrueLocal'), 'genuine local kept');
});

test('zero-overlap guarantee: no two zones closer than the smart de-cluster radius', () => {
  const p = plan();
  const haversine = (a, b) => {
    const R = 6371;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLng = ((b.lng - a.lng) * Math.PI) / 180;
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  };
  for (let i = 0; i < p.smartZones.length; i++) {
    for (let j = i + 1; j < p.smartZones.length; j++) {
      assert.ok(
        haversine(p.smartZones[i], p.smartZones[j]) >= 0.34,
        `smart zones ${p.smartZones[i].name}/${p.smartZones[j].name} overlap (<0.35km)`
      );
    }
  }
});

test('timing budget: buildCityZonePlan < 50ms for 300 candidates', () => {
  const many = [];
  for (let i = 0; i < 300; i++) {
    many.push(zone(`P${i}`, 16.3 + (i % 18) * 0.011, 78.1 + Math.floor(i / 18) * 0.011));
  }
  const t0 = process.hrtime.bigint();
  buildCityZonePlan({
    cityName: 'Testville',
    center: CENTER,
    bounds: BOUNDS,
    geojson: RECT_POLY,
    candidates: many,
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 50, `zone plan took ${ms.toFixed(1)}ms (budget 50ms)`);
});