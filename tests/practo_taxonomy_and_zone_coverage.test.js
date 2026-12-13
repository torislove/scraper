'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  PRACTO_HOSPITAL_SLUGS,
  PRACTO_CLINIC_SLUGS,
  PRACTO_DOCTOR_SLUGS,
  resolvePractoSlugsForQuery,
  localitySlug
} = require('../server/src/engines/registries/practoTaxonomy');
const { parseEstablishmentPage, isEstablishmentNode } = require('../server/src/engines/registries/practoState');
const { minTranslateCooldownMs } = require('../server/src/engines/lanes');
const { prepareCategoryZoneDispatch } = require('../server/src/services/dispatchPlanner');
const { buildZoneExecutionPlan } = require('../server/src/orchestrator');

async function run() {
  // 1. dev.js must never auto-spawn practoAuto.js in the background
  const devSrc = fs.readFileSync(path.join(__dirname, '..', 'dev.js'), 'utf8');
  assert.strictEqual(devSrc.includes('practoAuto.js'), false, 'dev.js must not auto-spawn practoAuto.js');

  // 2. Practo taxonomy resolution for Hospitals, Clinics, Doctors & specific niches
  const hosp = resolvePractoSlugsForQuery('Hospitals');
  assert.strictEqual(hosp.isBroad, true);
  assert.ok(hosp.establishmentSlugs.length >= PRACTO_HOSPITAL_SLUGS.length + PRACTO_CLINIC_SLUGS.length - 1,
    `Expected all hospital+clinic slugs, got ${hosp.establishmentSlugs.length}`);
  assert.ok(hosp.doctorSlugs.length >= PRACTO_DOCTOR_SLUGS.length,
    `Expected all doctor slugs, got ${hosp.doctorSlugs.length}`);
  assert.ok(hosp.establishmentSlugs.includes('eye-hospitals'));
  assert.ok(hosp.establishmentSlugs.includes('multispeciality-hospitals'));
  assert.ok(hosp.establishmentSlugs.includes('diagnostic-centers'));

  const eye = resolvePractoSlugsForQuery('Eye Hospitals');
  assert.strictEqual(eye.isBroad, false);
  assert.ok(eye.establishmentSlugs.includes('eye-hospitals'));
  assert.ok(eye.doctorSlugs.includes('ophthalmologist'));

  assert.strictEqual(localitySlug('Dayal Bagh & Kamla Nagar'), 'dayal-bagh-and-kamla-nagar');

  // 3. Zero-drop Practo establishment parsing (captures hospitals WITH and WITHOUT vn_phone_number)
  const fakeState = {
    establishments: {
      city: {
        hospitals: {
          entities: {
            1: {
              id: 101,
              name: 'Agra District Hospital',
              practice_type: 'Multi-speciality Hospital',
              locality: 'Shahganj',
              city: 'Agra',
              address_line1: 'MG Road',
              telephone: '0562-2221111',
              specialities: [{ name: 'Cardiology' }, { name: 'Orthopedics' }],
              profile_url: '/agra/hospital/agra-district-hospital-shahganj'
            },
            2: {
              id: 102,
              name: 'Pushpanjali Hospital & Research Centre',
              practice_type: 'Hospital',
              locality: 'Dayal Bagh',
              city: 'Agra',
              vn_phone_number: { number: '05624001234', extension: '12' },
              speciality_text: 'Multi-speciality',
              profile_url: '/agra/hospital/pushpanjali-hospital-dayal-bagh'
            }
          }
        }
      }
    }
  };
  const fakeHtml = `<html><script>window.__REDUX_STATE__=${JSON.stringify(fakeState)}</script><h1>250 Hospitals in Agra</h1></html>`;
  const parsed = parseEstablishmentPage(fakeHtml, { city: 'Agra', category: 'hospitals' });
  assert.strictEqual(parsed.establishments.length, 2, 'Must capture establishments both with and without vn_phone_number');
  assert.strictEqual(parsed.total, 250);
  assert.ok(parsed.localities.includes('Shahganj') && parsed.localities.includes('Dayal Bagh'));
  assert.ok(parsed.establishments[0].specialities.includes('Cardiology'));
  assert.strictEqual(isEstablishmentNode({ name: 'Test Clinic', profile_url: '/agra/clinic/test' }), true);

  // 4. Lanes cooldown helper returns a finite non-negative number
  const coolMs = minTranslateCooldownMs();
  assert.ok(Number.isFinite(coolMs) && coolMs >= 0);

  // 5. buildZoneExecutionPlan preserves ALL subcategories on non-compact localhost, caps at 9 on compact 512MB cloud
  const all25 = Array.from({ length: 25 }, (_, i) => `Subcategory ${i + 1}`);
  const localPlan = buildZoneExecutionPlan({ zonesCount: 60, zoneIndex: 0, allQueries: all25, effectiveGb: 16 });
  assert.strictEqual(localPlan.gmapZoneQueries.length, 25, 'Localhost must run all 25 subcategories in every zone');
  assert.ok(localPlan.zoneDeadlineMs >= 25000, 'Zone deadline must scale with categoryChunks');

  const cloudPlan = buildZoneExecutionPlan({ zonesCount: 60, zoneIndex: 0, allQueries: all25, effectiveGb: 0.5 });
  assert.strictEqual(cloudPlan.gmapZoneQueries.length, 9, '512MB cloud container must stay capped at 9 queries');

  // 6. prepareCategoryZoneDispatch assigns all subcategories to every zone on localhost
  const dispatch = await prepareCategoryZoneDispatch({
    query: 'Hospitals',
    location: 'Agra',
    country: 'IN',
    maxZones: 5
  });
  assert.strictEqual(dispatch.ok, true);
  assert.ok(dispatch.queriesToRun.length >= 25, `Expected >=25 hospital subcategories, got ${dispatch.queriesToRun.length}`);
  assert.ok(dispatch.dispatchPackets.length > 0);
  const firstFlat = dispatch.dispatchPackets[0].categoryChunks.flat();
  const lastFlat = dispatch.dispatchPackets[dispatch.dispatchPackets.length - 1].categoryChunks.flat();
  assert.strictEqual(firstFlat.length, dispatch.queriesToRun.length, 'Zone 0 must receive all subcategories');
  assert.strictEqual(lastFlat.length, dispatch.queriesToRun.length, 'Every zone must receive all subcategories');

  console.log('PASS: practo_taxonomy_and_zone_coverage.test.js');
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
