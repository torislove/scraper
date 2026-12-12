#!/usr/bin/env node
'use strict';

/**
 * scripts/run-tests.mjs
 * Unified test harness (zero framework deps — node:test only).
 *
 * Discovers and runs:
 *   - server/scripts/tests/*.test.js   (server unit suites)
 *   - shared test files                (shared pure logic / dictionaries)
 *   - client/src test files            (client pure logic)
 *   - master/src test files            (master pure logic)
 *   - local-engine tests               (localhost worker unit suites)
 *
 * Usage:
 *   node scripts/run-tests.mjs            # run all discovered suites
 *   node scripts/run-tests.mjs geo        # filter by substring (file path)
 *   node scripts/run-tests.mjs --list     # list discovered suites only
 *
 * Output contract (per docs/PLAN_ZONE_PRECISION.md MANDATORY TESTING RULES):
 *   - TIMING table: ms per test file + total wall time
 *   - ERROR REPORT: failed files print their failing test names + assertion detail
 *   - Exit code 1 if any suite fails (errors must be resolved before commit)
 */

import { spawn } from 'node:child_process';
import { readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const listOnly = argv.includes('--list');
const filter = argv.filter((a) => !a.startsWith('--')).map((f) => f.toLowerCase());

const SCAN_ROOTS = ['server/scripts/tests', 'shared', 'client/src', 'master/src', 'local-engine/tests', 'tests'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'coverage', '.vite']);

function discover(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry) || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) discover(full, acc);
    else if (/\.test\.(js|mjs)$/.test(entry)) acc.push(full);
  }
  return acc;
}

const suites = SCAN_ROOTS.flatMap((r) => discover(path.join(ROOT, r)))
  .map((f) => f.replace(/\\/g, '/'))
  .sort();
const selected = filter.length
  ? suites.filter((f) => filter.some((needle) => f.toLowerCase().includes(needle)))
  : suites;

const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

if (listOnly) {
  console.log(`[run-tests] discovered ${suites.length} suite(s):`);
  for (const f of suites) console.log(`  - ${rel(f)}`);
  process.exit(0);
}

if (selected.length === 0) {
  console.error('[run-tests] no suites matched. Discovered:');
  for (const f of suites) console.error(`  - ${rel(f)}`);
  process.exit(filter.length ? 1 : 0);
}

function runSuite(file) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(
      process.execPath,
      ['--test', '--test-reporter=tap', file],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ file, code, ms: Date.now() - t0, out }));
  });
}

function errorReport(out) {
  const lines = out.split(/\r?\n/);
  const picks = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^not ok |AssertionError|Error:|expected|actual|✖/.test(ln)) {
      picks.push(ln.trim());
      // include up to 3 following diagnostic lines (expected/actual values)
      for (let j = 1; j <= 3 && i + j < lines.length; j++) {
        const nxt = lines[i + j];
        if (/expected|actual|operator|stack|\s+at\s/.test(nxt)) picks.push(nxt.trim());
        else break;
      }
    }
  }
  return Array.from(new Set(picks)).slice(0, 30);
}

console.log(`[run-tests] running ${selected.length} suite(s) via node:test\n`);
const totalT0 = Date.now();
const results = [];
for (const file of selected) {
  // sequential: clean per-file timing, deterministic output
  // eslint-disable-next-line no-await-in-loop
  const r = await runSuite(file);
  results.push(r);
  const status = r.code === 0 ? 'PASS' : 'FAIL';
  console.log(`  ${status}  ${String(r.ms).padStart(6)}ms  ${rel(file)}`);
}

const totalMs = Date.now() - totalT0;
const failed = results.filter((r) => r.code !== 0);

console.log('\n=== TIMING ===');
for (const r of results) {
  console.log(`  ${String(r.ms).padStart(6)}ms  ${r.code === 0 ? 'pass' : 'FAIL'}  ${rel(r.file)}`);
}
console.log(`  ${String(totalMs).padStart(6)}ms  TOTAL (${results.length} suites, ${failed.length} failed)`);

if (failed.length) {
  console.log('\n=== ERROR REPORT ===');
  for (const r of failed) {
    console.log(`\n--- ${rel(r.file)} (exit ${r.code}) ---`);
    for (const line of errorReport(r.out)) console.log(`  ${line}`);
  }
  console.log('\n[run-tests] RED — resolve all errors before committing.');
  process.exit(1);
}

console.log('\n[run-tests] GREEN — all suites passed.');
process.exit(0);