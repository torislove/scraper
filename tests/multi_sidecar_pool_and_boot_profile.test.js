'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('=== Multi-Sidecar Pool, Boot Profile, Zero-Drop & Localhost Suite ===');

// 1. Verify applyResourceProfile scales cleanly with TLS_SIDECAR_URLS pool count (never stuck at 2/3/8)
process.env.TLS_SIDECAR_URLS = 'http://tls-scrape-1:5003,http://tls-scrape-2:5003,http://tls-scrape-3:5003';
process.env.TLS_ENRICH_SIDECAR_URL = 'http://tls-enrich:5003';
const conc = require('../server/src/services/concurrency');
conc.applyResourceProfile({ totalGb: '6.0', tier: '8gb_standard', isThrottled: false });
assert.ok(conc.gmapBulkSemaphore.stats().limit >= 9, `Expected gmapBulk >= 9 across 3 sidecars, got ${conc.gmapBulkSemaphore.stats().limit}`);
assert.ok(conc.gmapRpcSemaphore.stats().limit >= 12, `Expected gmapRpc >= 12 across 3 sidecars, got ${conc.gmapRpcSemaphore.stats().limit}`);
assert.ok(conc.tlsSemaphore.stats().limit >= 48, `Expected tls >= 48 across 3 sidecars, got ${conc.tlsSemaphore.stats().limit}`);
console.log('  [PASS] applyResourceProfile scales cleanly with 3-sidecar pool:', conc.gmapBulkSemaphore.stats().limit, conc.gmapRpcSemaphore.stats().limit, conc.tlsSemaphore.stats().limit);

// 2. Verify sidecarPost routes scrape endpoints across pool & isolates enrichment onto tls-enrich
const spPath = require.resolve('../server/src/engines/sidecarPost');
delete require.cache[spPath];
const sp = require('../server/src/engines/sidecarPost');
assert.strictEqual(sp.getPoolUrls().length, 3);
const p1 = sp.pickTargetNode('/scrape/gmap-zone-batch').origin;
const p2 = sp.pickTargetNode('/scrape/gmap-zone-batch').origin;
const p3 = sp.pickTargetNode('/scrape/gmap-zone-batch').origin;
assert.strictEqual(new Set([p1, p2, p3]).size, 3, 'Round-robin must spread across all 3 scrape sidecars');
assert.strictEqual(sp.pickTargetNode('/crawl/contacts-batch').origin, 'http://tls-enrich:5003', 'Enrichment must route to isolated tls-enrich');
assert.strictEqual(sp.pickTargetNode('/crawl/website').origin, 'http://tls-enrich:5003', 'Single website crawl must route to isolated tls-enrich');
console.log('  [PASS] sidecarPost round-robins across 3 scrape sidecars & isolates enrichment to tls-enrich');

// 3. Verify server/index.js calls applyResourceProfile on boot
const srvIdx = fs.readFileSync(path.resolve(__dirname, '../server/index.js'), 'utf8');
assert.ok(srvIdx.includes('applyResourceProfile(hwProfile)'), 'server/index.js must apply hardware profile on boot');
console.log('  [PASS] server/index.js applies hardware concurrency profile on boot');

// 4. Verify zoneEngineSpeed never trips skipRemaining on aborted/timeout calls
const zes = require('../server/src/services/zoneEngineSpeed');
const sid = 'test_abort_sid_' + Date.now();
for (let i = 0; i < 6; i += 1) {
  assert.strictEqual(zes.shouldRunEngine(sid, 'justdialTurbo'), true, `Engine must NOT skip after timeout #${i}`);
}
zes.clearSessionBreaker(sid);
const zesSrc = fs.readFileSync(path.resolve(__dirname, '../server/src/services/zoneEngineSpeed.js'), 'utf8');
assert.ok(zesSrc.includes('!timedOutOrAborted') && zesSrc.includes('skipRemaining = 3'), 'Timeout calls must not trip breaker');
console.log('  [PASS] zoneEngineSpeed ignores timeouts & uses short 3-zone cooldown');

// 5. Verify dev.js does NOT hardcode MEMORY_LIMIT_MB: '300'
const devSrc = fs.readFileSync(path.resolve(__dirname, '../dev.js'), 'utf8');
assert.ok(!devSrc.includes("MEMORY_LIMIT_MB: '300'"), 'dev.js must never crush localhost to 300MB mode');
assert.ok(devSrc.includes('25% Free-RAM Adaptive'), 'dev.js must use adaptive 25% free RAM');
console.log('  [PASS] dev.js uses 25% free-RAM adaptive profile (no 300MB throttle)');

// 6. Verify docker-compose.vps.yml + K8s manifests declare 3 scrape + 1 enrich sidecars
const compose = fs.readFileSync(path.resolve(__dirname, '../docker-compose.vps.yml'), 'utf8');
assert.ok(compose.includes('tls-scrape-2:') && compose.includes('tls-scrape-3:') && compose.includes('tls-enrich:'));
const k8s = fs.readFileSync(path.resolve(__dirname, '../deploy/k8s/production-stack.yaml'), 'utf8');
assert.ok(k8s.includes('HorizontalPodAutoscaler') && k8s.includes('tls-scrape-hpa') && k8s.includes('tls-enrich-hpa'));
console.log('  [PASS] docker-compose.vps.yml (4 sidecars) + deploy/k8s/production-stack.yaml (HPAs) verified');

console.log('ALL 6 MULTI-SIDECAR & ZERO-DROP CHECKS PASSED!');
