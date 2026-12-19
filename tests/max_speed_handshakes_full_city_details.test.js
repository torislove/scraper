'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-speed-handshakes-'));
process.env.STORAGE_ROOT = TMP_ROOT;

const { shouldRunSocialDorks } = require('../server/src/engines/engineRouter');
const { sanitizeSocialUrl } = require('../server/src/taxonomy/safetyFilter');
const { serpSocialUrlMatchesBrand } = require('../server/src/services/leadEnricher');
const turboLeaseCoordinator = require('../server/src/services/turboLeaseCoordinator');
const { buildCsv30Sync } = require('../shared/utils/leadComputeWorker');
const { resolveUserHardwareProfile } = require('../shared/utils/hardwareProfile');

async function main() {
  // 1. Social dorks enabled for rich commercial verticals while filtering utility stubs
  assert.strictEqual(shouldRunSocialDorks('dental hospitals', { intentType: 'service' }), true);
  assert.strictEqual(shouldRunSocialDorks('engineering colleges', { intentType: 'service' }), true);
  assert.strictEqual(shouldRunSocialDorks('petrol station', { intentType: 'venue' }), false);

  // 2. TikTok & Threads sanitization + SERP phone/domain identity corroboration
  assert.strictEqual(sanitizeSocialUrl('https://www.tiktok.com/@apexsmile.clinic', 'tiktok'), 'https://www.tiktok.com/@apexsmile.clinic');
  assert.strictEqual(sanitizeSocialUrl('https://www.threads.net/@apexsmilemumbai', 'threads'), 'https://www.threads.net/@apexsmilemumbai');
  assert.strictEqual(
    serpSocialUrlMatchesBrand(
      'https://instagram.com/care_tenali',
      { name: 'Care Dental Implant Centre', city: 'Tenali', mobilePhone: '+91 98480 55112' },
      'Care Dental Implant Centre Call 9848055112 Instagram @care_tenali'
    ),
    true,
    'Exact phone match in SERP card must validate legitimate short brand social handle'
  );
  assert.strictEqual(
    serpSocialUrlMatchesBrand(
      'https://instagram.com/kamalaharris',
      { name: 'Kamala Dental Clinic', city: 'Tenali', mobilePhone: '+91 96524 82727' },
      'Kamala Harris music news'
    ),
    false,
    'Unrelated celebrity/noise handle must still be rejected'
  );

  // 3. Full business details & 8-social propagation in turboLeaseCoordinator + CSV export
  const clean = turboLeaseCoordinator.sanitizeExtractedContacts({
    emails: ['care@apexsmile.in'],
    website: 'https://apexsmile.in',
    instagram: 'https://instagram.com/apexsmilemumbai',
    facebook: 'https://facebook.com/apexsmileclinic',
    linkedin: 'https://linkedin.com/company/apex-smile-dental',
    youtube: 'https://youtube.com/@apexsmileofficial',
    twitter: 'https://x.com/apexsmilein',
    tiktok: 'https://www.tiktok.com/@apexsmile.clinic',
    threads: 'https://www.threads.net/@apexsmilemumbai',
    decisionMaker: { name: 'Dr. Aarav Mehta', title: 'Founder' },
    description: 'Comprehensive dental & implant centre.',
    openingHours: 'Mo-Sa 09:00-21:00',
    registrationId: '27AABCA1234D1Z5'
  });
  assert.strictEqual(clean.threads, 'https://www.threads.net/@apexsmilemumbai');
  assert.strictEqual(clean.decisionMaker.name, 'Dr. Aarav Mehta');
  assert.strictEqual(clean.openingHours, 'Mo-Sa 09:00-21:00');
  assert.strictEqual(clean.registrationId, '27AABCA1234D1Z5');

  const csv = buildCsv30Sync([{
    name: 'Apex Smile Studio',
    mobilePhone: '+91 98200 54321',
    isMobile: true,
    ...clean,
    city: 'Mumbai',
    country: 'IN'
  }], { title: 'Dental — Mumbai', query: 'dental clinics' });
  const [hdr, row] = csv.split('\r\n');
  assert.ok(hdr.includes('TikTok') && hdr.includes('Threads') && hdr.includes('Decision Maker') && hdr.includes('Opening Hours') && hdr.includes('Registration ID'));
  assert.ok(row.includes('@apexsmilemumbai') && row.includes('Dr. Aarav Mehta (Founder)') && row.includes('27AABCA1234D1Z5'));

  // 4. Chunked gmapBulk, zoneSnapshot re-hydration, Master hydration poll & 35% User-RAM
  const bulkSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/engines/gmapBulk/index.js'), 'utf8');
  assert.ok(bulkSrc.includes('const ZONES_PER_CALL = 3'), 'gmapBulk must stream 3-query chunks concurrently');
  const uramSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/routes/userRamRoutes.js'), 'utf8');
  assert.ok(uramSrc.includes('folderRow.zonesSnapshot[zoneIndex]') && uramSrc.includes('/api/scrape/master-hydrated'));
  const workerSrc = fs.readFileSync(path.resolve(__dirname, '../shared/workers/scrapeOrchestratorWorker.js'), 'utf8');
  assert.ok(workerSrc.includes('master-hydrated') && (workerSrc.includes('cfg.isMaster ? 24 : 20') || workerSrc.includes('cfg.isMaster ? 22 : 16')));

  // Client 25% vs Master 35% User-RAM hardware check
  const clientHw = resolveUserHardwareProfile({ localEngineAvailable: false, policyMaxLanes: 24, isMaster: false });
  const masterHw = resolveUserHardwareProfile({ localEngineAvailable: false, policyMaxLanes: 28, isMaster: true });
  assert.strictEqual(clientHw.ramBudgetPercent, 25);
  assert.strictEqual(masterHw.ramBudgetPercent, 35);

  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  console.log('[PASS] tests/max_speed_handshakes_full_city_details.test.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
