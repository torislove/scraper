#!/usr/bin/env node
/**
 * client/scripts/ping-indexnow.mjs
 * Submits freshly built canonical URLs from client/dist/sitemap.xml to IndexNow (Bing / DuckDuckGo / Yandex).
 * Usage: node client/scripts/ping-indexnow.mjs [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(SCRIPT_DIR, '..');
const SITEMAP_PATH = path.join(CLIENT_ROOT, 'dist', 'sitemap.xml');
const INDEXNOW_KEY = '9f4c2a8b1d6e4f039b7c12a5d8e4017b';
const HOST = 'scraper.co.in';
const KEY_LOCATION = `https://${HOST}/${INDEXNOW_KEY}.txt`;
const DRY_RUN = process.argv.includes('--dry-run');

function extractUrls(xml) {
  return [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()).filter(Boolean);
}

async function main() {
  if (!fs.existsSync(SITEMAP_PATH)) {
    throw new Error(`Sitemap not found at ${SITEMAP_PATH}. Run client build first.`);
  }
  const urls = extractUrls(fs.readFileSync(SITEMAP_PATH, 'utf8'));
  const payload = {
    host: HOST,
    key: INDEXNOW_KEY,
    keyLocation: KEY_LOCATION,
    urlList: urls.slice(0, 10000)
  };

  if (DRY_RUN) {
    console.log(`[indexnow] Dry run ready: ${payload.urlList.length} URLs, keyLocation=${KEY_LOCATION}`);
    return;
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`IndexNow HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  console.log(`[indexnow] Submitted ${payload.urlList.length} URLs cleanly (HTTP ${res.status}).`);
}

main().catch((err) => {
  console.error('[indexnow] Failed:', err.message);
  process.exit(1);
});
