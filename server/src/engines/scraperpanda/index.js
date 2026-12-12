'use strict';

/**
 * engines/scraperpanda/index.js
 * Container-safe HTTP/CDP interface for ScraperPanda, our own headless JS
 * renderer (optional). Gracefully degrades to empty string when no
 * ScraperPanda container sidecar is configured.
 */

const SCRAPERPANDA_CDP_URL = String(
  process.env.SCRAPERPANDA_CDP_URL || process.env.LIGHTPANDA_CDP_URL || ''
).trim();

if (!process.env.SCRAPERPANDA_CDP_URL && process.env.LIGHTPANDA_CDP_URL) {
  // Deprecated fallback: old env name kept for one release.
  console.warn('[scraperpanda] LIGHTPANDA_CDP_URL is deprecated; rename to SCRAPERPANDA_CDP_URL.');
}

async function isScraperpandaAvailable() {
  if (!SCRAPERPANDA_CDP_URL) return false;
  try {
    const res = await fetch(`${SCRAPERPANDA_CDP_URL.replace(/\/+$/, '')}/json/version`, { signal: AbortSignal.timeout(1000) });
    if (res.ok) {
      const data = await res.json();
      const browser = String(data?.Browser || '');
      // Accept our own ScraperPanda builds; older containers reporting
      // "Lightpanda" are also valid renderers (same CDP surface).
      return Boolean(browser) && !/chrome|edge/i.test(browser);
    }
  } catch (_) {}
  return false;
}

/**
 * Renders a JS-heavy URL via the configured ScraperPanda sidecar container.
 * @param {string} url
 * @param {object} options
 * @returns {Promise<string>} rendered HTML or ''
 */
async function renderPageScraperpanda(url, options = {}) {
  if (!SCRAPERPANDA_CDP_URL || !url) return '';
  const timeoutMs = options.timeout || 12000;
  try {
    const res = await fetch(`${SCRAPERPANDA_CDP_URL.replace(/\/+$/, '')}/fetch?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
    return res.ok ? await res.text() : '';
  } catch (_) {
    return '';
  }
}

module.exports = {
  isScraperpandaAvailable,
  renderPageScraperpanda
};
