'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-csv-share-e2e-'));
process.env.STORAGE_ROOT = TMP_ROOT;

const { classifyQuery, passesUniversalPurityGate } = require('../server/src/taxonomy/classifier');
const { sanitizePublicLead } = require('../server/src/services/leadSanitizer');
const { isSubEntityLead, foldCampusSubEntities } = require('../server/src/services/subEntityFolder');
const { isSharedDirectoryHost } = require('../server/src/taxonomy/safetyFilter');
const { resolveCleanClientZone } = require('../server/src/services/localityMapper');
const { createShare, resolvePublicShare } = require('../server/src/services/shareStore');

function readText(rel) {
  return fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
}

async function main() {
  // 1. 9.6+ Hospital Bleed Veto (block Medicals, General Stores, Lenskart, Hospital department, solo Dr./clinics)
  const hospSpec = classifyQuery('hospitals', 'IN');
  const shouldReject = [
    { name: 'Mallikarjuna Medicals', category: 'Medical Center', city: 'Guntur', country: 'IN' },
    { name: 'Mahalakshmi Venkteshwara Medical & General Stores', category: 'Medical Center', city: 'Guntur', country: 'IN' },
    { name: 'Durga Medical & General Stores', category: 'Medical Center', city: 'Guntur', country: 'IN' },
    { name: 'Lenskart', category: 'Eye care center', city: 'Guntur', country: 'IN', website: 'https://stores.lenskart.com/guntur' },
    { name: 'Dharma Hypertension And Diabetic Clinic', category: 'clinic', city: 'Guntur', country: 'IN' },
    { name: 'Dr Srujan Kumar’s clinic', category: 'Medical clinic', city: 'Guntur', country: 'IN' },
    { name: 'Dr M Padmaja -Gynecologist', category: 'Doctor', city: 'Guntur', country: 'IN' }
  ];
  for (const row of shouldReject) {
    assert.strictEqual(passesUniversalPurityGate(row, hospSpec), false, `Must reject hospital bleed: ${row.name} (${row.category})`);
  }

  const shouldKeep = [
    { name: 'Government General Hospital', category: 'Government hospital', city: 'Guntur', country: 'IN' },
    { name: 'Aswini Hospitals', category: 'Hospital', city: 'Guntur', country: 'IN' },
    { name: 'Dr. Agarwals Eye Hospital', category: 'Eye care center', city: 'Guntur', country: 'IN' },
    { name: 'Narayana Superspeciality Hospital', category: 'Private hospital', city: 'Guntur', country: 'IN' }
  ];
  for (const row of shouldKeep) {
    assert.strictEqual(passesUniversalPurityGate(row, hospSpec), true, `Must keep genuine hospital: ${row.name}`);
  }

  // 2. Hospital Department / Shared Phone Wing Folding
  const subDept = {
    id: 'h_dept', name: 'KIMS Hospital - Emergency Department', category: 'Hospital department',
    mobilePhone: '+91 98480 12345', lat: 16.3067, lng: 80.4365, email: 'emergency@kimshosp.in'
  };
  const parentHosp = {
    id: 'h_main', name: 'KIMS Multispeciality Hospital', category: 'Hospital',
    mobilePhone: '+91 98480 12345', lat: 16.3068, lng: 80.4366
  };
  assert.strictEqual(isSubEntityLead(subDept), true, 'Hospital department must fold as sub-entity');
  const folded = foldCampusSubEntities([subDept, parentHosp]);
  assert.strictEqual(folded.kept.length, 1);
  assert.strictEqual(folded.kept[0].name, 'KIMS Multispeciality Hospital');
  assert.strictEqual(folded.kept[0].email, 'emergency@kimshosp.in');

  // 3. Sanitizer polish: Category Title Case, integer Pincode (no .0), Pedakakani suburb preserved, Drive link blocked
  const cleanHosp = sanitizePublicLead({
    name: 'Aswini Hospitals',
    category: 'hospital',
    pincode: '522001.0',
    website: 'https://drive.google.com/drive/folders/1P5Zm0',
    city: 'Guntur',
    country: 'IN'
  });
  assert.strictEqual(cleanHosp.category, 'Hospital');
  assert.strictEqual(cleanHosp.pincode, '522001');
  assert.strictEqual(isSharedDirectoryHost('https://drive.google.com/drive/folders/1P5Zm0'), true);

  const suburbZone = resolveCleanClientZone(
    { zone: 'Guntur', city: 'Pedakakani', address: '2nd Floor, Autonagar, Pedakakani, Andhra Pradesh 522509', country: 'IN' },
    { cityName: 'Pedakakani', countryCode: 'IN' }
  );
  assert.notStrictEqual(suburbZone.zone.toLowerCase(), 'guntur', 'Suburb Pedakakani must not downgrade to bare metro Guntur');

  // 4. 35% Master Fleet vs 25% Client User-RAM Profile + Local Engine Profile
  const hwText = readText('shared/utils/hardwareProfile.js');
  assert.ok(hwText.includes('const ramBudgetPercent = isMaster ? 35 : 25;'), 'hardwareProfile must reserve 35% RAM on Master and 25% on Client');
  const localHw = require('../local-engine/hardwareProfile');
  const clientProf = localHw.getLocalSystemRamProfile({ isMaster: false });
  const masterProf = localHw.getLocalSystemRamProfile({ isMaster: true });
  assert.strictEqual(clientProf.allocatedRamPct, 25);
  assert.strictEqual(masterProf.allocatedRamPct, 35);
  assert.ok(masterProf.zoneConcurrency >= clientProf.zoneConcurrency);

  // 5. Branded Export CSV filename + x-user-id localhost support + no raw fld_ download filenames
  const foldersHookText = readText('shared/folders/useScrapedFolders.js');
  assert.ok(foldersHookText.includes('buildBrandedCsvFilename'), 'useScrapedFolders must build branded Scraper_ filenames');
  assert.ok(!foldersHookText.includes('link.download = `${folderId}_leads.csv`'), 'Must never leak raw folderId in CSV download filename');
  const foldersApiText = readText('shared/utils/foldersGeoApi.js');
  assert.ok(foldersApiText.includes('getLocalClientHeaders') && foldersApiText.includes('x-user-id'), 'foldersGeoApi must include x-user-id for localhost export auth');
  const workerClientText = readText('shared/utils/leadWorkerClient.js');
  assert.ok(workerClientText.includes('leads.length <= 750'), 'leadWorkerClient must use instant sync path <=750 rows to preserve download gesture');

  // 6. Mobile <= 1023px Vertical Scroll Unlock & Thin Chrome (zero overflow/contain traps)
  const clientCmdText = readText('client/src/v2/CommandCenter.jsx');
  const masterCmdText = readText('master/src/v2/CommandCenter.jsx');
  assert.ok(clientCmdText.includes('cc-leads-surface') && !clientCmdText.includes("style={{ padding: 12, flex: 1, minHeight: 0, overflow: 'hidden'"), 'Client CommandCenter must use responsive cc-leads-surface class');
  assert.ok(masterCmdText.includes('cc-leads-surface') && !masterCmdText.includes("style={{ padding: 12, flex: 1, minHeight: 0, overflow: 'hidden'"), 'Master CommandCenter must use responsive cc-leads-surface class');
  const obsidianCss = readText('shared/design/cockpitObsidian.css');
  assert.ok(obsidianCss.includes('overscroll-behavior: auto !important') && obsidianCss.includes('touch-action: pan-y !important'), 'cockpitObsidian mobile query must unlock vertical touch scroll');

  // 7. Share Contacts Anyone-with-Link (plus optional PIN) preserves 6 socials & works without invite blocker
  const linkShare = createShare({
    ownerUserId: 'local_dev_owner',
    title: 'Guntur Hospitals Verified',
    query: 'hospitals',
    city: 'Guntur',
    country: 'IN',
    accessMode: 'link',
    leads: [{
      id: 'l_1', name: 'Aswini Hospitals', city: 'Guntur', country: 'IN',
      mobilePhone: '+91 98480 11223', instagram: 'https://instagram.com/aswinihospitalsguntur',
      linkedin: 'https://linkedin.com/company/aswini-hospitals'
    }]
  });
  assert.ok(linkShare.token);
  const publicResolved = resolvePublicShare(linkShare.token, {});
  assert.strictEqual(publicResolved.ok, true, 'Anyone-with-Link share must open cleanly');
  assert.strictEqual(publicResolved.leads[0].instagram, 'https://instagram.com/aswinihospitalsguntur');
  assert.strictEqual(publicResolved.leads[0].linkedin, 'https://linkedin.com/company/aswini-hospitals');

  try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch (_) {}
  console.log('csv_export_mobile_scroll_enrichment_share_e2e: PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
