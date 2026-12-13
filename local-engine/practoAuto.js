'use strict';

/**
 * local-engine/practoAuto.js
 * Automatic, unattended Practo supervisor (localhost only).
 *
 * Loop:
 *   1. guard: never start a second sweep while one is alive (state heartbeat)
 *   2. run the resumable sweep  -> local-engine/practoSweep.js
 *   3. build the clean export   -> local-engine/practoExport.js
 *   4. cross-check real numbers -> local-engine/number_enricher.py (needs the
 *      Python TLS sidecar on :5003, and is skipped when the sidecar is down)
 *   5. sleep, then repeat (the sweep resumes from its checkpoint)
 *
 * The sweep already checkpoints every page, so a crash, reboot or Ctrl+C is
 * safe: the next pass continues at the exact uncompleted city/page.
 *
 * Usage:
 *   node local-engine/practoAuto.js
 *   node local-engine/practoAuto.js --interval=300 --upload=1
 *   node local-engine/practoAuto.js --once
 *
 * Env:
 *   PRACTO_AUTO_INTERVAL  seconds to wait between full passes (default 300)
 *   PRACTO_AUTO_UPLOAD    1 to stream clean leads to the live server
 *   PRACTO_AUTO_KINDS     doctors,hospitals,clinics (default: all)
 *   PRACTO_AUTO_VERIFY    1 (default) to run the real-number pass, 0 to skip
 *   PRACTO_PYTHON         python executable (default: python)
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA_ROOT = path.join(__dirname, 'data', 'practo');
const STATE_FILE = path.join(DATA_ROOT, 'sweepState.json');
const LOG_FILE = path.join(DATA_ROOT, 'auto.log');
const SWEEP = path.join(__dirname, 'practoSweep.js');
const EXPORT = path.join(__dirname, 'practoExport.js');
const VERIFY = path.join(__dirname, 'number_enricher.py');
const PYTHON = process.env.PRACTO_PYTHON || 'python';
const ACTIVE_WINDOW_MS = 180000; // a sweep writes the state file each page
const { getLocalSystemRamProfile } = require('./hardwareProfile');
const HEAP_MB = Math.max(2048, getLocalSystemRamProfile().heapTargetMb);

function arg(name, fallback = '') {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

function log(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  process.stdout.write(msg + '\n');
  try { fs.appendFileSync(LOG_FILE, msg + '\n'); } catch (_) {}
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function isSweepActive() {
  try {
    const st = fs.statSync(STATE_FILE);
    return Date.now() - st.mtimeMs < ACTIVE_WINDOW_MS;
  } catch (_) {
    return false;
  }
}

function runNode(script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--expose-gc`, `--max-old-space-size=${HEAP_MB}`, script, ...args], {
      cwd: ROOT,
      stdio: 'inherit',
      windowsHide: true,
      env: process.env
    });
    child.on('error', (err) => resolve({ code: -1, error: String(err.message || err) }));
    child.on('exit', (code) => resolve({ code: code === null ? -1 : code }));
  });
}

function runPython(script, args) {
  return new Promise((resolve) => {
    const child = spawn(PYTHON, [script, ...args], {
      cwd: ROOT,
      stdio: 'inherit',
      windowsHide: true,
      env: process.env
    });
    child.on('error', (err) => resolve({ code: -1, error: String(err.message || err) }));
    child.on('exit', (code) => resolve({ code: code === null ? -1 : code }));
  });
}

async function sidecarUp() {
  try {
    const res = await fetch(`${process.env.TLS_SIDECAR_URL || 'http://127.0.0.1:5003'}/health`, {
      signal: AbortSignal.timeout(4000)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

let stopping = false;
function onStop() { stopping = true; }
process.on('SIGINT', onStop);
process.on('SIGTERM', onStop);

async function main() {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  const intervalSec = Math.max(30, Number(arg('interval', process.env.PRACTO_AUTO_INTERVAL || 300)) || 300);
  const upload = arg('upload', process.env.PRACTO_AUTO_UPLOAD === '1' ? '1' : '0') === '1';
  const kinds = String(arg('kinds', process.env.PRACTO_AUTO_KINDS || 'doctors,hospitals,clinics'));
  const once = process.argv.includes('--once');
  const verify = arg('verify', process.env.PRACTO_AUTO_VERIFY === '0' ? '0' : '1') === '1';

  log(`PRACTO AUTO start | kinds=${kinds} upload=${upload ? 1 : 0} interval=${intervalSec}s once=${once} verify=${verify ? 1 : 0}`);

  for (;;) {
    if (stopping) break;

    // Do not double-run: another sweep may already be working (heartbeat).
    if (isSweepActive()) {
      log('an existing sweep is active (state heartbeat recent) — waiting');
      await wait(Math.min(60000, intervalSec * 1000));
      continue;
    }

    log('sweep pass start');
    const sweep = await runNode(SWEEP, [`--kinds=${kinds}`, `--upload=${upload ? 1 : 0}`]);
    log(`sweep pass exited code=${sweep.code}${sweep.error ? ` error=${sweep.error}` : ''}`);
    if (stopping) break;

    log('export start');
    const exp = await runNode(EXPORT, []);
    log(`export exited code=${exp.code}${exp.error ? ` error=${exp.error}` : ''}`);

    if (verify && exp.code === 0 && !stopping) {
      if (await sidecarUp()) {
        log('real-number pass start (python sidecar)');
        const ver = await runPython(VERIFY, ['--workers=4', '--concurrency=6']);
        log(`real-number pass exited code=${ver.code}${ver.error ? ` error=${ver.error}` : ''}`);
      } else {
        log('real-number pass skipped: python TLS sidecar not running on :5003');
      }
    }

    if (once) break;
    log(`waiting ${intervalSec}s before next pass`);
    await wait(intervalSec * 1000);
  }

  log('PRACTO AUTO stopped');
}

main().catch((err) => {
  log(`FATAL ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
