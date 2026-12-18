/**
 * scripts/package-extension.mjs
 * Packages Chrome MV3 & Firefox MV3 Companion Extension builds into dist/extensions/
 * (both unpacked directories for immediate Load Unpacked and store-ready .zip archives).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'deploy', 'extensions', 'scraper-turbo-mv3');
const OUT_ROOT = path.join(ROOT, 'dist', 'extensions');

const SHARED_FILES = [
  'background.js',
  'contentBridge.js',
  'nativeAdapter.js',
  'native-host.example.json',
  'popup.html',
  'popup.js'
];

const TARGETS = [
  {
    name: 'scraper-turbo-chrome-mv3',
    manifest: 'manifest.chrome.json',
    extraFiles: ['offscreen.html', 'offscreen.js']
  },
  {
    name: 'scraper-turbo-firefox-mv3',
    manifest: 'manifest.firefox.json',
    extraFiles: []
  }
];

fs.mkdirSync(OUT_ROOT, { recursive: true });

for (const target of TARGETS) {
  const outDir = path.join(OUT_ROOT, target.name);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  fs.copyFileSync(path.join(SRC_DIR, target.manifest), path.join(outDir, 'manifest.json'));
  for (const file of [...SHARED_FILES, ...target.extraFiles]) {
    fs.copyFileSync(path.join(SRC_DIR, file), path.join(outDir, file));
  }

  const zipPath = path.join(OUT_ROOT, `${target.name}.zip`);
  fs.rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zipPath}' -Force`
    ], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-rq', zipPath, '.'], { cwd: outDir, stdio: 'inherit' });
  }
  console.log(`[package-extension] Built ${outDir} + ${zipPath}`);
}
