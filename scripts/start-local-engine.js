'use strict';

/**
 * scripts/start-local-engine.js
 * Spawns the isolated local-engine/ System-RAM compute worker (port 5055) with
 * dynamic 6 GB to 10 GB V8 Heap (--max-old-space-size). Strictly localhost only.
 */

const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { computeLocalHeapMb } = require('../local-engine/hardwareProfile');
const { freePorts } = require('./free-port');

function getJson(url, timeoutMs = 1200) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(buf)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

async function reportEngineSelfTest(port, deadlineMs = 15000) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    try {
      const data = await getJson(`http://127.0.0.1:${port}/health`);
      if (data && data.engines) {
        const line = Object.entries(data.engines)
          .map(([name, r]) => `${name}=${r.status}`)
          .join(' ');
        console.log(`[start-local-engine] Engine self-test: ${line}`);
        return;
      }
    } catch (_) { /* worker still booting */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.warn('[start-local-engine] Engine self-test not available within timeout');
}

async function main() {
  const port = Number(process.env.LOCAL_ENGINE_PORT || 5055);
  await freePorts([port]);
  const heapMb = computeLocalHeapMb();
  const entry = path.resolve(__dirname, '../local-engine/index.js');

  console.log(`[start-local-engine] Launching isolated System-RAM worker on :${port} with ${(heapMb / 1024).toFixed(0)} GB V8 Heap...`);
  const child = spawn(process.execPath, ['--expose-gc', `--max-old-space-size=${heapMb}`, entry], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      LOCAL_ENGINE_PORT: String(port),
      LOCAL_ENGINE_HEAP_MB: String(heapMb),
      LOCAL_TURBO_RAM: '1'
    }
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  // Step 4: surface the worker's engine self-test in the startup output.
  reportEngineSelfTest(port).catch(() => {});
}

main().catch((err) => {
  console.error('[start-local-engine] Error:', err);
  process.exit(1);
});
