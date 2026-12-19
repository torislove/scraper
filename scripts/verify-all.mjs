#!/usr/bin/env node
/**
 * scripts/verify-all.mjs
 * Complete local mirror of GitHub Actions CI (`verify.yml`).
 * Run `npm run verify:fast` before pushing to guarantee 100% green CI/CD.
 */
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROOT = process.cwd();
const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-verify-all-'));
const env = { ...process.env, STORAGE_ROOT: tmpStorage };

function runStep(label, cmd, cwd = ROOT) {
  const t0 = Date.now();
  process.stdout.write(`▶ ${label} ... `);
  try {
    execSync(cmd, { cwd, env, stdio: 'pipe' });
    console.log(`PASS (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    return true;
  } catch (err) {
    console.log(`FAIL (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    const out = `${err.stdout || ''}\n${err.stderr || ''}`.trim().split('\n').slice(-18).join('\n');
    if (out) console.error(out);
    return false;
  }
}

const NODE_CI_TESTS = [
  'scripts/verify/precision-benchmark.test.cjs',
  'tests/audit_remediation.test.js',
  'tests/rigorous_e2e_audit.test.js',
  'tests/omni_ai_normalizer.test.js',
  'tests/contract_phones.test.js',
  'tests/dual_track_precision.test.js',
  'tests/angel_investor_precision.test.js',
  'tests/store_cross_merge.test.js',
  'tests/enrichment_drain.test.js',
  'tests/pincode_and_virtual_quarantine.test.js',
  'tests/vault_prepump_soft_delete.test.js',
  'tests/local_dev_unlimited_e2e.test.js',
  'tests/site_config_popups_api.test.js',
  'tests/computer_store_purity.test.js',
  'tests/proprietary_gmap_bulk_engine.test.js',
  'tests/taxonomy_invariants.test.js',
  'tests/cache_replay.test.js',
  'tests/taxonomy_11_countries_purity.test.js',
  'tests/universal_all_categories_5countries_purity.test.js',
  'tests/geo_selfhost.test.js',
  'tests/geo_selfhost_live.test.js',
  'tests/five_market_engines.test.js',
  'scripts/verify/geo-disambiguation.test.cjs',
  'tests/all_india_geo_and_pincode.test.js',
  'tests/troy_multicity_on_prep_and_landing.test.js',
  'scripts/verify/taxonomy_audit.cjs',
  'tests/strict_pricing_quota.test.js',
  'tests/pricing_promos_5countries_admin.test.js',
  'tests/free_trial_exhaustion_and_device_lock.test.js',
  'tests/admin_vault_organic_push.test.js',
  'tests/google_sheets_auto_open.test.js',
  'tests/contacts_portal_api.test.js',
  'tests/failproof_resume_full_recovery.test.js',
  'tests/seo_pricing_coming_soon.test.js',
  'tests/all_zones_delhi_ram_worker.test.js',
  'tests/low_ram_512mb_high_speed.test.js',
  'tests/delhi_audit_phone_aggregator_csv_fix.test.js',
  'tests/justdial_social_full_zone.test.js',
  'tests/low_ram_all_categories_zones.test.js',
  'tests/instant_zones_atlas_dispatch.test.js',
  'tests/local_compute_uplink.test.js',
  'tests/zero_crash_512mb_and_infra.test.js',
  'tests/practo_taxonomy_and_zone_coverage.test.js',
  'tests/security_whitelabel_no_leak.test.js',
  'tests/instant_zone_save_and_resume.test.js',
  'tests/user_ram_thin_server_paid.test.js',
  'tests/instant_resume_and_deploy_persistence.test.js',
  'tests/taxonomy_all_umbrellas_master_gmap.test.js',
  'tests/five_country_geo_clipping_dedupe_csv.test.js',
  'tests/user_ram_2gb_uncapped_eta_server_thin.test.js',
  'tests/navigation_back_wal_zero_drop_resume.test.js',
  'tests/admin_google_strict_and_live_sync.test.js',
  'tests/http2_sse_502_backoff_and_compact_cap.test.js',
  'tests/intl_directories_and_batch_email_crawler.test.js',
  'tests/taxonomy_all_doctors_hospitals_products_purity.test.js',
  'tests/production_hardening_zone_leases_accuracy.test.js',
  'tests/ballari_search_zones_practo_jd_5countries.test.js',
  'tests/random_5country_client_master_e2e.test.js',
  'tests/education_india_statewide_and_5countries.test.js',
  'tests/all_major_categories_trending_search_sync.test.js',
  'server/scripts/tests/guntur_audit_universal_fixes.test.js',
  'server/scripts/tests/engine_health_and_router.test.js',
  'server/scripts/tests/final_hardening_cache_fold_score.test.js',
  'tests/strtree_h3_subcategories_no_extension.test.js',
  'tests/max_yield_engines_enrichment_csv.test.js',
  'tests/tenali_95_precision_fixes.test.js',
  'tests/multi_sidecar_pool_and_boot_profile.test.js',
  'tests/global_taxonomy_hospitals_vs_doctors_zones.test.js',
  'tests/csv_export_mobile_scroll_enrichment_share_e2e.test.js',
  'tests/client_city_radius_bars_restaurants_all_engines.test.js',
  'tests/clean_mumbai_polygon_h3_localhost_speed.test.js',
  'tests/max_speed_handshakes_full_city_details.test.js',
  'tests/zero_drop_all_subcategories_twin_cities_master.test.js',
  'tests/all_51_umbrellas_11_countries_taxonomy.test.js'
];

const failures = [];
const tStart = Date.now();

if (!runStep('Line budget (<= 500)', 'node scripts/check-lines.mjs')) failures.push('check-lines');
if (!runStep('@shared parity & zero indigo/violet', 'node scripts/check-parity.mjs')) failures.push('check-parity');
if (!runStep('Obsidian theme tokens', 'node scripts/check-theme-tokens.mjs')) failures.push('check-theme-tokens');
if (!runStep('Python sidecar unit tests (15 tests)', 'python -m unittest discover -s server/python -p "test_*.py" -v')) failures.push('python-tests');

let passedNode = 0;
for (const file of NODE_CI_TESTS) {
  if (runStep(file, `node "${file}"`)) passedNode++;
  else failures.push(file);
}
if (runStep('tests/global_country_policy_and_zero_leak.test.js', 'node --test tests/global_country_policy_and_zero_leak.test.js')) {
  passedNode++;
} else {
  failures.push('tests/global_country_policy_and_zero_leak.test.js');
}

if (!runStep('Client ESLint', 'npx eslint src/ --rule "no-undef: error" --rule "no-empty: off" --quiet', path.join(ROOT, 'client'))) failures.push('client-eslint');
if (!runStep('Master ESLint', 'npx eslint src/ --rule "no-undef: error" --rule "no-empty: off" --quiet', path.join(ROOT, 'master'))) failures.push('master-eslint');
if (!runStep('Client build', 'npm run build --prefix client')) failures.push('build-client');
if (!runStep('Master build', 'npm run build --prefix master')) failures.push('build-master');
if (!runStep('Admin build', 'npm run build --prefix admin')) failures.push('build-admin');

try { fs.rmSync(tmpStorage, { recursive: true, force: true }); } catch (_) {}

const elapsed = ((Date.now() - tStart) / 1000).toFixed(1);
console.log(`\n=== VERIFY COMPLETE (${elapsed}s) | Node CI Tests: ${passedNode}/${NODE_CI_TESTS.length + 1} | Failures: ${failures.length} ===`);
if (failures.length > 0) {
  console.error('Failed:', failures.join(', '));
  process.exit(1);
}
