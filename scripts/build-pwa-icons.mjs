#!/usr/bin/env node
/**
 * scripts/build-pwa-icons.mjs
 * Generates crisp antialiased 192x192, 512x512 (any & maskable), and 180x180 Apple touch PNG icons
 * using the exact existing 24k Gold Map-Pin "S" logo artwork centered on a pure white (#FFFFFF) canvas.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];

function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Chrome/Edge executable not found for PNG icon generation');
}

function buildHtml(size, { maskable = false } = {}) {
  // Maskable & Apple icons keep safe inset inside the white canvas; standard icons use balanced 10% breathing room.
  const transform = maskable
    ? 'translate(10.88, 10.88) scale(0.66)'
    : 'translate(6.4, 6.4) scale(0.8)';

  return `<!doctype html><html><body style="margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:#ffffff;display:grid;place-items:center;">
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
    <defs>
      <linearGradient id="goldPinBody" x1="15%" y1="0%" x2="85%" y2="100%">
        <stop offset="0%" stop-color="#FDE68A" />
        <stop offset="25%" stop-color="#F59E0B" />
        <stop offset="65%" stop-color="#D97706" />
        <stop offset="100%" stop-color="#92400E" />
      </linearGradient>
      <linearGradient id="goldSheen" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.85" />
        <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0" />
      </linearGradient>
      <radialGradient id="goldVignette" cx="62%" cy="40%" r="70%">
        <stop offset="58%" stop-color="#78350F" stop-opacity="0" />
        <stop offset="100%" stop-color="#78350F" stop-opacity="0.32" />
      </radialGradient>
      <filter id="goldPinShadow" x="-28%" y="-22%" width="156%" height="156%" filterUnits="userSpaceOnUse">
        <feDropShadow dx="0" dy="2.8" stdDeviation="3.2" flood-color="#78350F" flood-opacity="0.45" />
        <feDropShadow dx="0" dy="1" stdDeviation="1.1" flood-color="#451A03" flood-opacity="0.35" />
      </filter>
      <clipPath id="goldPinClip">
        <path d="M32 4.4C19.5 4.4 9.3 14.6 9.3 27.1C9.3 39 20.3 49.4 32 60.6C43.7 49.4 54.7 39 54.7 27.1C54.7 14.6 44.5 4.4 32 4.4Z" />
      </clipPath>
    </defs>
    <rect width="64" height="64" fill="#FFFFFF" />
    <g transform="${transform}">
      <path
        d="M32 4.4C19.5 4.4 9.3 14.6 9.3 27.1C9.3 39 20.3 49.4 32 60.6C43.7 49.4 54.7 39 54.7 27.1C54.7 14.6 44.5 4.4 32 4.4Z"
        fill="url(#goldPinBody)"
        stroke="#78350F"
        stroke-width="1.3"
        filter="url(#goldPinShadow)"
      />
      <g clip-path="url(#goldPinClip)">
        <ellipse cx="22.5" cy="12.5" rx="14" ry="8" fill="url(#goldSheen)" opacity="0.75" />
        <path d="M12.4 27.5C12.6 19.4 17.6 12.8 25.4 10.2" fill="none" stroke="#FEF3C7" stroke-width="1.7" stroke-linecap="round" opacity="0.65" />
        <rect x="0" y="0" width="64" height="64" fill="url(#goldVignette)" />
      </g>
      <path
        d="M39.8 19.4C38.4 16.8 35.6 15.6 32 15.6C27.1 15.6 23.8 18 23.8 21.4C23.8 25 27 26.4 32 27.4C37 28.4 40.4 29.9 40.4 33.4C40.4 37 36.9 39.4 32 39.4C28.1 39.4 25.1 38 23.6 35.4"
        fill="none"
        stroke="#FFFFFF"
        stroke-width="5.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </g>
  </svg></body></html>`;
}

async function renderPng(browser, html, width, height, outPath) {
  const tmpHtml = path.join(os.tmpdir(), `pwa_icon_${Date.now()}_${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');
  try {
    await execFileAsync(browser, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--default-background-color=ffffffff',
      '--force-device-scale-factor=1',
      `--window-size=${width},${height}`,
      `--screenshot=${outPath}`,
      `file:///${tmpHtml.replace(/\\/g, '/')}`
    ], { timeout: 20000 });
  } finally {
    try { fs.unlinkSync(tmpHtml); } catch (_) {}
  }
}

function buildOgHtml(svgPath) {
  const rawSvg = fs.readFileSync(svgPath, 'utf8');
  return `<!doctype html><html><body style="margin:0;padding:0;width:1200px;height:630px;overflow:hidden;background:#ffffff;display:grid;place-items:center;">${rawSvg}</body></html>`;
}

async function main() {
  const browser = findBrowser();
  const specs = [
    { file: 'icon-192.png', size: 192, maskable: false },
    { file: 'icon-512.png', size: 512, maskable: false },
    { file: 'icon-maskable-512.png', size: 512, maskable: true },
    { file: 'apple-touch-icon-180.png', size: 180, maskable: true }
  ];

  for (const edition of ['client', 'master']) {
    const outDir = path.join(ROOT, edition, 'public', 'icons');
    fs.mkdirSync(outDir, { recursive: true });
    for (const s of specs) {
      const outPath = path.join(outDir, s.file);
      await renderPng(browser, buildHtml(s.size, { maskable: s.maskable }), s.size, s.size, outPath);
      const bytes = fs.statSync(outPath).size;
      console.log(`[pwa-icons] Generated ${path.relative(ROOT, outPath)} (${bytes} bytes)`);
    }
    const ogSvg = path.join(ROOT, edition, 'public', 'og-image.svg');
    const ogPng = path.join(ROOT, edition, 'public', 'og-image.png');
    await renderPng(browser, buildOgHtml(ogSvg), 1200, 630, ogPng);
    console.log(`[pwa-icons] Generated ${path.relative(ROOT, ogPng)} (${fs.statSync(ogPng).size} bytes)`);
  }
}

main().catch((err) => {
  console.error('[pwa-icons] Failed:', err.message);
  process.exit(1);
});
