'use strict';
// Phase 2 regression tests — server/src/services/queryNormalizer.js
// Run: node --test server/scripts/tests/queryNormalizer.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeCategory,
  normalizeLocation,
  normalizeScrapeIntent,
  damerauLevenshtein,
  disambiguateEntity,
} = require('../../src/services/queryNormalizer.js');

const intent = (q, loc = '', cc = '') => normalizeScrapeIntent(q, loc, cc);

test('IN transliteration/short aliases map to canonical cities', () => {
  assert.equal(intent('plumbers in bombay', '', 'IN').location, 'Mumbai');
  assert.equal(intent('hotels in calcutta', '', 'IN').location, 'Kolkata');
  assert.equal(intent('lawyers in madras', '', 'IN').location, 'Chennai');
  assert.equal(intent('dentists in cochin', '', 'IN').location, 'Kochi');
  assert.equal(intent('hospitals in bnglr', '', 'IN').location, 'Bengaluru');
});

test('AE emirate spellings resolve', () => {
  assert.equal(intent('hotels in rasalkhaimah', '', 'AE').location, 'Ras Al Khaimah');
  assert.equal(intent('salons in ummualquwain', '', 'AE').location, 'Umm Al Quwain');
  assert.equal(intent('restaurants in ajman', '', 'AE').location, 'Ajman');
  assert.equal(intent('clinics in fujairah', '', 'AE').location, 'Fujairah');
});

test('US city typos correct', () => {
  assert.equal(intent('plumbers in newyrok', '', 'US').location, 'New York');
  assert.equal(intent('hotels in chicgo', '', 'US').location, 'Chicago');
  assert.equal(intent('restaurants in losangeles', '', 'US').location, 'Los Angeles');
  assert.equal(intent('plumbers in dals', '', 'US').location, 'Dallas');
  assert.equal(intent('hotels in houstn', '', 'US').location, 'Houston');
});

test('GB city typos correct', () => {
  assert.equal(intent('plumbers in londn', '', 'GB').location, 'London');
  assert.equal(intent('hotels in manchesterr', '', 'GB').location, 'Manchester');
  assert.equal(intent('restaurants in birmingam', '', 'GB').location, 'Birmingham');
  assert.equal(intent('dental centre in edinburg', '', 'GB').location, 'Edinburgh');
});

test('"city, state" keeps the CITY as location (state stripped or capitalized)', () => {
  const bare = intent('dallas, tx', '', 'US');
  assert.equal(bare.location, 'Dallas');
  assert.equal(bare.query, '');
  const withCat = intent('plumbers, dallas, tx', '', 'US');
  assert.equal(withCat.query, 'plumbers');
  assert.equal(withCat.location, 'Dallas');
  const stateName = intent('plumbers in austin, texas', '', 'US');
  assert.equal(stateName.location, 'Austin, Texas');
});

test('leading-city extraction: "<city> <category>" splits correctly', () => {
  const cases = [
    ['hyderbad hospitals', 'IN', 'Hyderabad', 'hospitals'],
    ['tirupathi hotels', 'IN', 'Tirupati', 'hotels'],
    ['birmingam restaurants', 'GB', 'Birmingham', 'restaurants'],
    ['losangeles dentists', 'US', 'Los Angeles', 'dentists'],
    ['houstn hotels', 'US', 'Houston', 'hotels'],
    ['richmond estate agents', 'GB', 'Richmond', 'estate agents'],
  ];
  for (const [q, cc, loc, query] of cases) {
    const r = intent(q, '', cc);
    assert.equal(r.location, loc, `loc for "${q}"`);
    assert.equal(r.query, query, `query for "${q}"`);
  }
});

test('centre/center spelling preserved and normalized', () => {
  const r = intent('car centre in birmingam', '', 'GB');
  assert.equal(r.location, 'Birmingham');
  assert.match(r.query, /cent/);
});

test('clean queries pass through without false corrections', () => {
  const clean = [
    ['plumbers in guntur', 'IN', 'Guntur'],
    ['restaurants in miami', 'US', 'Miami'],
    ['plumbers in glasgow', 'GB', 'Glasgow'],
    ['hotels in adelaide', 'AU', 'Adelaide'],
  ];
  for (const [q, cc, loc] of clean) {
    const r = intent(q, '', cc);
    assert.equal(r.location, loc, `loc for "${q}"`);
    assert.equal(r.correctedLocation, false, `no false correction for "${q}"`);
  }
});

test('normalizeLocation capitalizes state suffix segments', () => {
  assert.equal(normalizeLocation('austin, texas').value, 'Austin, Texas');
  assert.equal(normalizeLocation('dallas, tx').value, 'Dallas, Texas');
  assert.equal(normalizeLocation('mumbai').value, 'Mumbai');
});

test('damerauLevenshtein basic distances', () => {
  assert.equal(damerauLevenshtein('kitten', 'sitting'), 3);
  assert.equal(damerauLevenshtein('abc', 'abc'), 0);
  assert.equal(damerauLevenshtein('ab', 'ba'), 1); // transposition = 1
});

test('disambiguateEntity classifies individual vs establishment queries', () => {
  const ind = disambiguateEntity('dentists in springfield');
  assert.equal(ind.isIndividual, true);
  assert.equal(ind.isEstablishment, false);
  assert.equal(ind.vertical, 'medical');
  const est = disambiguateEntity('hospitals in mumbai');
  assert.equal(est.isEstablishment, true);
  assert.equal(est.vertical, 'medical');
  const empty = disambiguateEntity('');
  assert.equal(empty.entityType, 'establishment');
  assert.equal(empty.vertical, 'general');
});

test('normalizeCategory fixes common category typos', () => {
  assert.equal(normalizeCategory('plumbar').value, 'plumber');
  assert.equal(normalizeCategory('plumbers').value, 'plumbers');
  assert.equal(normalizeCategory('plumbers').changed, false);
});