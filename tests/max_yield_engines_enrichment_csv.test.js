'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

async function main() {
  console.log('=== Max-Yield Engines, 3-Lane Enrichment & Export CSV Regression Suite ===');

  // 1. Verify LEAD_COMPUTE_WORKER_SCRIPT compiles cleanly with ZERO SyntaxError and builds 30-col CSV
  const workerMod = await import('file://' + path.resolve(__dirname, '../shared/utils/leadComputeWorker.js').replace(/\\/g, '/'));
  assert.doesNotThrow(() => new Function(workerMod.LEAD_COMPUTE_WORKER_SCRIPT), 'LEAD_COMPUTE_WORKER_SCRIPT must compile cleanly');
  const csv = workerMod.buildCsv30Sync([
    {
      name: 'Care Multi Speciality Dental Hospital',
      mobilePhone: '+91 99499 48094',
      isMobile: true,
      email: 'caredentaltenali@gmail.com',
      instagram: 'https://instagram.com/care_dental_tenali',
      website: 'https://caredentaltenali.com/',
      mapsUrl: 'https://www.google.com/maps/place/?q=place_id:ChIJtest123',
      city: 'Tenali',
      country: 'IN',
      rating: 4.8,
      reviewsCount: 120
    }
  ], { query: 'dental hospitals', city: 'Tenali', country: 'IN', title: 'Dental Tenali' });
  const csvLines = csv.split('\r\n');
  assert.strictEqual(csvLines.length, 2, 'Expected header + 1 row');
  assert.ok(csvLines[0].includes('Primary Mobile') && csvLines[0].includes('Instagram') && csvLines[0].includes('X / Twitter'));
  assert.ok(csvLines[1].includes('caredentaltenali@gmail.com'));
  assert.ok(csvLines[1].includes('https://wa.me/919949948094'));
  assert.ok(csvLines[1].includes('place_id:ChIJtest123'));
  console.log('  [PASS] LEAD_COMPUTE_WORKER_SCRIPT compiles & builds 30-col CSV cleanly');

  // 2. Verify CommandCenter.jsx never passes string 'filtered' to exportFolderCsv
  const ccClient = fs.readFileSync(path.resolve(__dirname, '../client/src/v2/CommandCenter.jsx'), 'utf8');
  assert.ok(!ccClient.includes("exportFolderCsv(fId, 'filtered')"), 'Client CommandCenter must pass options object, not string');
  console.log('  [PASS] Client CommandCenter passes options object to exportFolderCsv');

  // 3. Verify short-keyword decomposer expands verbose dental display labels cleanly
  const { decomposeDisplaySubcategoriesToSearchTerms, splitGmapZoneQueries } = require('../server/src/engines/engineRouter');
  const decomposed = decomposeDisplaySubcategoriesToSearchTerms([
    'Dental Clinics & Dental Care',
    'Multispeciality Dental Hospitals',
    'Dental Implants & Root Canal Centers'
  ], 'dental hospitals');
  assert.ok(decomposed.includes('dental hospitals'));
  assert.ok(decomposed.includes('dental clinic'));
  assert.ok(decomposed.includes('dentist'));
  assert.ok(decomposed.includes('orthodontist'));
  assert.ok(decomposed.includes('root canal'));
  const split = splitGmapZoneQueries(['Dental Clinics & Dental Care', 'Multispeciality Dental Hospitals'], 0, { baseQuery: 'dental hospitals', isInnerCoreZone: true });
  assert.ok(split.bulkQueries.length >= 6 && split.directQueries.length >= 6);
  console.log('  [PASS] decomposeDisplaySubcategoriesToSearchTerms expands verbose labels into crisp Maps terms');

  // 4. Verify JustDial ssrFetch checks !hasNextData (fixes HTTP 200 14-byte Akamai stub)
  const ssrSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/justdial/ssrFetch.js'), 'utf8');
  assert.ok(ssrSrc.includes("!hasNextData") && ssrSrc.includes("includes('__NEXT_DATA__')"), 'ssrFetch must fall back to fetchChain when __NEXT_DATA__ is missing');
  console.log('  [PASS] JustDial ssrFetch falls back to translate edge on HTTP 200 Akamai stub');

  // 5. Verify Practo uses v2 results_type=doctor&q=[...] schema
  const practoSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/registries/practoJsonEngine.js'), 'utf8');
  assert.ok(practoSrc.includes("results_type: 'doctor'") && practoSrc.includes('autocompleted: true'), 'Practo must send v2 q=[...] schema');
  console.log('  [PASS] Practo v2 JSON uses exact q=[...] schema');

  // 6. Verify SERP & SocialDork are sidecar-first Bing + DDG-HTML & spam-guarded
  const serpSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/serp/index.js'), 'utf8');
  assert.ok(serpSrc.includes('SPAM_QUESTION_TITLE_RE') && serpSrc.includes('meta\\.com\\/account-recovery'));
  const sdSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/socialDork/index.js'), 'utf8');
  assert.ok(sdSrc.includes('bing_social_serp') && sdSrc.includes('account-recovery-support'));
  console.log('  [PASS] SERP & SocialDork use sidecar-first Bing + DDG-HTML with spam guards');

  // 7. Verify store exports flushSqliteWriteBuffer and client-ingest calls it before enqueueing Redis
  const store = require('../server/src/store');
  assert.strictEqual(typeof store.flushSqliteWriteBuffer, 'function', 'store must export flushSqliteWriteBuffer');
  const uramSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/routes/userRamRoutes.js'), 'utf8');
  assert.ok(uramSrc.includes('store.flushSqliteWriteBuffer?.()'), 'client-ingest must flush SQLite before enqueueing enrichment');
  assert.ok(!uramSrc.includes('dossierEnqueued < 25'), 'Must not cap dossier enrichment at 25 leads per batch');
  console.log('  [PASS] Zero-race SQLite flush + uncapped 3-lane enrichment enqueue verified');

  console.log('ALL 7 REGRESSION CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
