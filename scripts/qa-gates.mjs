#!/usr/bin/env node
'use strict';

/**
 * scripts/qa-gates.mjs
 * Wraps the full pre-commit QA gate chain (docs/PLAN_ZONE_PRECISION.md):
 *   1. node scripts/check-lines.mjs    (<= 500 lines in shared/, client/src/, master/src/)
 *   2. node scripts/check-parity.mjs   (@shared modules + no indigo/violet classes)
 *   3. npm run build --prefix client
 *   4. npm run build --prefix master
 *   5. npm run build --prefix admin
 *
 * Fail-fast: stops at the first red gate. Exit 0 only when all are green.
 * Usage: node scripts/qa-gates.mjs [--skip-builds]
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skipBuilds = process.argv.includes('--skip-builds');

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(label, cmd, args, cwd = ROOT, useShell = false) {
  process.stdout.write(`\n[qa-gates] ▶ ${label}\n`);
  const t0 = Date.now();
  const r = useShell
    ? spawnSync(cmd, { cwd, stdio: 'inherit', shell: true })
    : spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: false });
  const ms = Date.now() - t0;
  if (r.status !== 0) {
    console.error(`[qa-gates] ✖ ${label} FAILED (exit ${r.status}, ${ms}ms)`);
    process.exit(r.status ?? 1);
  }
  console.log(`[qa-gates] ✔ ${label} OK (${ms}ms)`);
}

run('check-lines', process.execPath, [path.join(ROOT, 'scripts', 'check-lines.mjs')]);
run('check-parity', process.execPath, [path.join(ROOT, 'scripts', 'check-parity.mjs')]);

if (!skipBuilds) {
  run('build client', `${NPM} run build`, [], path.join(ROOT, 'client'), true);
  run('build master', `${NPM} run build`, [], path.join(ROOT, 'master'), true);
  run('build admin', `${NPM} run build`, [], path.join(ROOT, 'admin'), true);
} else {
  console.log('[qa-gates] ⚠ builds skipped (--skip-builds)');
}

console.log('\n[qa-gates] ALL GATES GREEN ✔');
process.exit(0);