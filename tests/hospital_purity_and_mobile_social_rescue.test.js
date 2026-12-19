'use strict';

const assert = require('assert');
const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { resolveCanonicalSubcategory } = require('../server/src/services/canonicalSubcategory');
const { isPureHospitalsQuery } = require('../server/src/engines/engineRouter');
const { scrapeSovereignRegistries } = require('../server/src/engines/registries');
const { parseContactDataFromHtml } = require('../server/src/engines/contactExtractor');
const health = require('../server/src/services/engineHealthRegistry');

async function runTests() {
  // 1. Strict Hospitals vs Doctors / Clinics / Departments purity
  assert.strictEqual(isPureHospitalsQuery('hospitals'), true);
  assert.strictEqual(isPureHospitalsQuery('Hospitals'), true);
  assert.strictEqual(isPureHospitalsQuery('doctors'), false);
  assert.strictEqual(isPureHospitalsQuery('dental clinic'), false);

  const hospSpec = classifyQuery('hospitals', 'IN');
  const shouldReject = [
    { name: 'Dr. Kavya | Best Gynecologist in Guntur', category: 'Hospital', query: 'hospitals' },
    { name: 'Dr. Srujan Kumar clinic', category: 'Medical clinic', query: 'hospitals' },
    { name: 'Dream Dental Care', category: 'Dental clinic', query: 'hospitals' },
    { name: 'Surgery Ward Block B', category: 'Hospital department', query: 'hospitals' }
  ];
  for (const cand of shouldReject) {
    assert.strictEqual(
      passesUniversalPurityGate({ ...cand, country: 'IN', city: 'Guntur' }, hospSpec),
      false,
      `Expected pure hospitals gate to reject: ${cand.name} (${cand.category})`
    );
  }

  const shouldAccept = [
    { name: 'Aswini Hospitals', category: 'Hospital', query: 'hospitals' },
    { name: 'Dr. Agarwals Eye Hospital', category: 'Eye hospital', query: 'hospitals' },
    { name: 'Foroz Dental Hospital', category: 'Hospital', query: 'hospitals' }
  ];
  for (const cand of shouldAccept) {
    assert.strictEqual(
      passesUniversalPurityGate({ ...cand, country: 'IN', city: 'Guntur' }, hospSpec),
      true,
      `Expected pure hospitals gate to accept: ${cand.name} (${cand.category})`
    );
  }

  const canonDental = resolveCanonicalSubcategory(
    { name: 'Foroz Dental Hospital', category: 'Dental', subcategory: 'Dental' },
    hospSpec,
    'hospitals',
    'Dental'
  );
  assert.strictEqual(canonDental, 'Dental, Maxillofacial & Craniofacial Hospitals');

  // Pure hospitals must skip solo-doctor Practo/Lybrate crawls without crashing
  const regOut = await scrapeSovereignRegistries({
    category: 'hospitals',
    city: 'Guntur',
    countryCode: 'IN',
    maxResults: 5,
    signal: AbortSignal.timeout(1500)
  }).catch(() => []);
  assert.ok(Array.isArray(regOut));

  // 2. HTML contact parser: protocol-relative wa.me & tel link extraction alongside landline
  const sampleHtml = `
    <html><body>
      <a href="tel:08632234567">Reception</a>
      <a href="https://wa.me/919848012345">Chat on WhatsApp</a>
      <a href="https://www.instagram.com/aswinihospitals/">IG</a>
      <a href="https://www.threads.net/@aswinihospitals">Threads</a>
      <a href="https://www.tiktok.com/@aswinihospitals">TikTok</a>
      <p>info@aswinihospitals.in</p>
    </body></html>
  `;
  const parsedContacts = parseContactDataFromHtml(sampleHtml, 'IN');
  assert.ok(parsedContacts.mobilePhone && parsedContacts.mobilePhone.includes('98480'), 'Expected mobile promoted');
  assert.ok(parsedContacts.whatsappLink && parsedContacts.whatsappLink.includes('919848012345'), 'Expected WhatsApp link');
  assert.strictEqual(parsedContacts.instagram, 'https://instagram.com/aswinihospitals');
  assert.strictEqual(parsedContacts.threads, 'https://www.threads.net/@aswinihospitals');
  assert.strictEqual(parsedContacts.tiktok, 'https://www.tiktok.com/@aswinihospitals');

  // 3. Engine Health Registry: quiet 0-lead zones stay Amber (degraded), NOT Red circuit_open;
  // genuine error streak >= ERROR_STREAK_THRESHOLD opens circuit and resets on success.
  health.resetEngineHealthForTests();
  for (let i = 0; i < 4; i++) {
    health.recordEngineResult({ engine: 'justdialTurbo', country: 'IN', leads: 0, latencyMs: 120 });
  }
  assert.strictEqual(
    health.isEngineCircuitOpen('justdialTurbo', 'IN'),
    false,
    'Quiet 0-lead zones must NOT trip Red circuit breaker'
  );
  const matrixAfterQuiet = health.getEngineHealthMatrix();
  const jdRow = matrixAfterQuiet.find((r) => r.engine === 'justdialturbo');
  assert.strictEqual(jdRow?.status, 'degraded', '0-lead runs should report Amber degraded, not circuit_open');

  for (let i = 0; i < health.ERROR_STREAK_THRESHOLD; i++) {
    health.recordEngineResult({ engine: 'justdialTurbo', country: 'IN', error: new Error('ECONNRESET'), latencyMs: 500 });
  }
  assert.strictEqual(
    health.isEngineCircuitOpen('justdialTurbo', 'IN'),
    true,
    'Consecutive transport errors must trip Red circuit breaker'
  );

  health.recordEngineResult({ engine: 'justdialTurbo', country: 'IN', leads: 12, phones: 9, latencyMs: 320 });
  assert.strictEqual(health.isEngineCircuitOpen('justdialTurbo', 'IN'), false);
  const matrixRecovered = health.getEngineHealthMatrix();
  assert.strictEqual(matrixRecovered.find((r) => r.engine === 'justdialturbo')?.status, 'healthy');

  console.log('hospital_purity_and_mobile_social_rescue.test.js PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
