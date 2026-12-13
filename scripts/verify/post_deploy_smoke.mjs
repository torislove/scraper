#!/usr/bin/env node
'use strict';

/**
 * scripts/verify/post_deploy_smoke.mjs
 * Post-deploy production verification for scraper.co.in + api.scraper.co.in.
 * Checks health, 100% paid-only config, Developer API pricing, SEO sitemap & OG card.
 */

const WEB_ORIGIN = (process.env.SMOKE_WEB_ORIGIN || 'https://scraper.co.in').replace(/\/+$/, '');
const API_ORIGIN = (process.env.SMOKE_API_ORIGIN || 'https://api.scraper.co.in').replace(/\/+$/, '');

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    console.log(`PASS | ${name} (${Date.now() - t0}ms)${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (err) {
    console.error(`FAIL | ${name} (${Date.now() - t0}ms) — ${err.message}`);
    return false;
  }
}

(async () => {
  const results = [];

  results.push(await check('API /api/health', async () => {
    const r = await fetch(`${API_ORIGIN}/api/health`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!j.ok) throw new Error('ok !== true');
    return `status=${j.status || 'ok'}`;
  }));

  results.push(await check('Paid-only site-config (freeQuota=0, pack_1_scrape)', async () => {
    const r = await fetch(`${API_ORIGIN}/api/public/site-config`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const fq = j?.config?.pricing?.freeQuota || j?.pricing?.freeQuota;
    if (Number(fq?.clientScrapes) !== 0 || Number(fq?.masterScrapes) !== 0) {
      throw new Error(`Expected freeQuota 0/0, got ${JSON.stringify(fq)}`);
    }
    const packs = j?.config?.pricing?.payPerScrapePacks || j?.pricing?.payPerScrapePacks || [];
    if (!packs.some((p) => p.id === 'pack_1_scrape')) throw new Error('pack_1_scrape missing');
    return 'freeQuota=0/0, pack_1_scrape=present';
  }));

  results.push(await check('Developer API /api/v1/pricing?country=IN', async () => {
    const r = await fetch(`${API_ORIGIN}/api/v1/pricing?country=IN`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!j.ok || !Array.isArray(j.plans) || j.plans.length < 4) throw new Error('Incomplete API plans');
    return `passes=${j.plans.length}, monthly=${(j.monthlyPlans || []).length}, packs=${(j.creditPacks || []).length}`;
  }));

  results.push(await check('SEO sitemap.xml & OG card', async () => {
    const [sm, og] = await Promise.all([
      fetch(`${WEB_ORIGIN}/sitemap.xml`, { signal: AbortSignal.timeout(10000) }),
      fetch(`${WEB_ORIGIN}/og-image.svg`, { signal: AbortSignal.timeout(10000) })
    ]);
    if (!sm.ok) throw new Error(`sitemap.xml HTTP ${sm.status}`);
    const xml = await sm.text();
    const count = (xml.match(/<loc>/g) || []).length;
    if (count < 150) throw new Error(`Expected >=150 sitemap URLs, got ${count}`);
    if (!og.ok) throw new Error(`og-image.svg HTTP ${og.status}`);
    return `sitemapUrls=${count}, ogCard=ok`;
  }));

  results.push(await check('Landing HTML zero stale "5 free" copy', async () => {
    const r = await fetch(`${WEB_ORIGIN}/`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = await r.text();
    if (/5 free Client/i.test(html)) throw new Error('Found stale "5 free Client" string in landing HTML');
    return 'clean paid-only metadata';
  }));

  if (results.some((ok) => !ok)) process.exit(1);
  console.log('\nALL POST-DEPLOY SMOKE CHECKS PASSED.');
})();
