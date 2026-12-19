'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { calculateProfile } = require('../server/src/services/hardwareSafety');
const {
  createCloudSweepGate,
  applyResourceProfile,
  gmapBulkSemaphore,
  gmapRpcSemaphore,
  tlsSemaphore,
  osmSemaphore,
  serpSemaphore,
  justdialSemaphore
} = require('../server/src/services/concurrency');
const { extractDeepBusinessContacts } = require('../server/src/engines/contactExtractor');

const ROOT = path.resolve(__dirname, '..');

async function run() {
  // 1. 512MB profile must stay serialized (zoneConcurrency=1, gmapBulkConcurrency=1) and applyResourceProfile must respect caps
  const prof512 = calculateProfile({
    totalBytes: 512 * 1024 * 1024,
    freeBytes: 240 * 1024 * 1024,
    rssBytes: 220 * 1024 * 1024,
    cpuCores: 2,
    memoryLimitBytes: 512 * 1024 * 1024
  });
  assert.strictEqual(prof512.zoneConcurrency, 1, '512MB profile must serialize zones to 1');
  assert.strictEqual(prof512.gmapBulkConcurrency, 1, '512MB profile must cap gmapBulkConcurrency to 1');
  applyResourceProfile(prof512);
  assert.strictEqual(gmapBulkSemaphore.stats().limit, 1, 'gmapBulkSemaphore must stay 1 on 512MB');
  assert(gmapRpcSemaphore.stats().limit <= 2, 'gmapRpcSemaphore must stay <= 2 on 512MB');
  assert(tlsSemaphore.stats().limit <= 6, 'tlsSemaphore must stay <= 6 on 512MB');
  assert(osmSemaphore.stats().limit <= 2, 'osmSemaphore must stay <= 2 on 512MB');
  assert(serpSemaphore.stats().limit <= 4, 'serpSemaphore must stay <= 4 on 512MB');
  assert(justdialSemaphore.stats().limit <= 4, 'justdialSemaphore must stay <= 4 on 512MB');

  // 2. Global Cloud Sweep Gate FIFO admission + abort safety
  const gate = createCloudSweepGate();
  assert.strictEqual(gate.resolveLimitForProfile({ totalGb: '0.5' }), 1, '512MB must allow 1 active cloud sweep');
  assert.strictEqual(gate.resolveLimitForProfile({ totalGb: '2.0' }), 2, '2GB must allow 2 active cloud sweeps');
  gate.setLimit(1);

  const s1 = await gate.acquire();
  assert.strictEqual(s1.acquired, true);
  assert.strictEqual(s1.queued, false);

  const positions = [];
  const ac2 = new AbortController();
  const s2Promise = gate.acquire({
    signal: ac2.signal,
    onPosition: (pos) => positions.push(pos)
  });
  const s3Positions = [];
  const s3Promise = gate.acquire({
    onPosition: (pos) => s3Positions.push(pos)
  });
  assert.deepStrictEqual(positions, [1], 'Second queued run must see queue position 1');
  assert.deepStrictEqual(s3Positions, [2], 'Third queued run must see initial queue position 2');

  ac2.abort();
  const s2Res = await s2Promise;
  assert.strictEqual(s2Res.acquired, false);
  assert.strictEqual(s2Res.aborted, true);
  assert.deepStrictEqual(s3Positions, [2, 1], 'Aborted #2 must promote #3 to position 1');

  s1.release();
  const s3Res = await s3Promise;
  assert.strictEqual(s3Res.acquired, true);
  s3Res.release();
  assert.strictEqual(gate.stats().active, 0);

  // 3. contactExtractor stays loadable for the guarded JS-render fallback
  assert.strictEqual(typeof extractDeepBusinessContacts, 'function');

  // 4. Infrastructure alignment: Dockerfile.server, Dockerfiles, Docker Compose, K8s, Python TLS pooling
  const dfServer = fs.readFileSync(path.join(ROOT, 'Dockerfile.server'), 'utf8');
  assert(dfServer.includes('HEAP_MB=$((CGROUP_MB * 40 / 100))'), 'Dockerfile.server must cap 512MB V8 heap at 40% (~204MB)');
  assert(dfServer.includes('NO_AUTOSPAWN_SIDECAR'), 'Dockerfile.server must export NO_AUTOSPAWN_SIDECAR=1 when supervising :5003');

  const dfClient = fs.readFileSync(path.join(ROOT, 'Dockerfile.client'), 'utf8');
  const dfAdmin = fs.readFileSync(path.join(ROOT, 'Dockerfile.admin'), 'utf8');
  assert(dfClient.includes('/workspace/node_modules'), 'Dockerfile.client must symlink node_modules for @shared imports');
  assert(dfAdmin.includes('/workspace/node_modules'), 'Dockerfile.admin must symlink node_modules for @shared imports');

  const composeProd = fs.readFileSync(path.join(ROOT, 'docker-compose.prod.yaml'), 'utf8');
  assert(composeProd.includes('NO_AUTOSPAWN_SIDECAR=1'), 'docker-compose.prod.yaml must disable redundant sidecar autospawn');
  assert(composeProd.includes('--max-old-space-size=512'), 'docker-compose.prod.yaml must reserve Go/OS headroom');

  const k8sCfg = fs.readFileSync(path.join(ROOT, 'k8s/configmap.yaml'), 'utf8');
  const k8sSecrets = fs.readFileSync(path.join(ROOT, 'k8s/secrets.yaml'), 'utf8');
  const k8sIngress = fs.readFileSync(path.join(ROOT, 'k8s/ingress.yaml'), 'utf8');
  const k8sServer = fs.readFileSync(path.join(ROOT, 'k8s/server-deployment.yaml'), 'utf8');
  const k8sSandbox = fs.readFileSync(path.join(ROOT, 'k8s/sandboxes/sandbox-template.yaml'), 'utf8');
  assert(k8sCfg.includes('NO_AUTOSPAWN_SIDECAR: "1"'), 'k8s/configmap.yaml must prevent :5003 port collision');
  assert(k8sSecrets.includes('ADMIN_EMAIL') && k8sSecrets.includes('ADMIN_PASSWORD'), 'k8s/secrets.yaml must include admin bootstrap creds');
  assert(k8sIngress.includes('host: scraper.co.in') && k8sIngress.includes('host: contacts.scraper.co.in'), 'k8s/ingress.yaml must route scraper.co.in and contacts.scraper.co.in');
  assert(!k8sServer.includes('ghcr.io/scraper-coin/'), 'k8s/server-deployment.yaml must use active GHCR owner');
  assert(!k8sSandbox.includes('ghcr.io/scraper-coin/') && k8sSandbox.includes('NO_AUTOSPAWN_SIDECAR'), 'k8s sandbox template must align GHCR owner & sidecar guard');

  const tlsPy = fs.readFileSync(path.join(ROOT, 'server/python/tls_engine.py'), 'utf8');
  const gmapPy = fs.readFileSync(path.join(ROOT, 'server/python/gmap_rpc.py'), 'utf8');
  const handshakePy = fs.readFileSync(path.join(ROOT, 'server/python/tls_handshake.py'), 'utf8');
  const distPy = fs.readFileSync(path.join(ROOT, 'server/python/distiller.py'), 'utf8');
  assert(
    handshakePy.includes('def get_primp_client') && tlsPy.includes('from tls_handshake import') && gmapPy.includes('from tls_handshake import'),
    'Python TLS engines must pool primp.Client instances per thread via shared tls_handshake'
  );
  assert(distPy.includes('def _get_duckdb'), 'distiller.py must lazy-load duckdb to save boot RAM');

  console.log('ALL zero_crash_512mb_and_infra tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
