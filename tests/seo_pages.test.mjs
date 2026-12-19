import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COUNTRIES } from '../shared/data/countries.js';
import {
  COMPARE_PAGES,
  PILLAR_PAGES,
  USE_CASE_PAGES,
  SEO_PAGES,
  getComparePage,
  getPillarPage,
  getUseCasePage,
  getSeoPage,
  getSeoPagesForCountry,
  resolveSeoLocationGuide
} from '../shared/data/seoPages.js';
import { buildDefaultJsonLd, buildPageMetadata } from '../shared/seo/pageMetadata.js';
import { getActiveSocialChannels } from '../shared/data/socialLinks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('SEO category-location pages expand across all eleven supported markets', () => {
  const allowed = new Set(['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG']);
  assert.ok(SEO_PAGES.length >= 1400, `Expected >= 1400 SEO pages across 11 countries, got ${SEO_PAGES.length}`);
  assert.ok(SEO_PAGES.every((page) => allowed.has(page.countryCode)));
  assert.deepEqual(new Set(SEO_PAGES.map((page) => page.countryCode)), allowed);
});

test('curated and dynamic guide paths resolve safely across 11 countries while invalid markets return null', () => {
  const page = getSeoPage('IN', 'andhra-pradesh', 'guntur', 'dental-clinics');
  assert.equal(page?.path, '/leads/in/andhra-pradesh/guntur/dental-clinics');
  assert.equal(page?.category, 'Dental Clinics');
  assert.equal(page?.city, 'Guntur');
  assert.equal(page?.state, 'Andhra Pradesh');
  const caPage = getSeoPage('CA', 'ontario', 'toronto', 'dental-clinics');
  assert.equal(caPage?.countryCode, 'CA');
  assert.equal(getSeoPage('XX', 'ontario', 'toronto', 'dentists'), null);

  const dyn = resolveSeoLocationGuide({
    countryCode: 'IN',
    stateSlug: 'telangana',
    citySlug: 'warangal',
    categorySlug: 'eye-hospitals'
  });
  assert.equal(dyn?.path, '/leads/in/telangana/warangal/eye-hospitals');
  assert.equal(dyn?.city, 'Warangal');
  assert.equal(dyn?.category, 'Eye Hospitals');
  assert.equal(dyn?.isDynamic, true);

  assert.equal(resolveSeoLocationGuide({ countryCode: 'XX', stateSlug: 'ontario', citySlug: 'toronto', categorySlug: 'dentists' }), null);
});

test('every published guide has complete page metadata and a supported country', () => {
  for (const country of COUNTRIES) {
    const pages = getSeoPagesForCountry(country.code);
    assert.ok(pages.length > 0, `${country.code} should have curated guides`);
    for (const page of pages) {
      assert.ok(page.title.includes(page.category));
      assert.ok(page.description.includes(page.city));
      assert.match(page.path, new RegExp(`^/leads/${country.code.toLowerCase()}/`));
      assert.ok(page.state);
    }
  }
});

test('all 8 competitor comparison pages and 5 flagship pillar pages are registered', () => {
  assert.equal(COMPARE_PAGES.length, 8);
  assert.equal(PILLAR_PAGES.length, 5);
  for (const slug of [
    'outscraper-alternative',
    'apify-alternative',
    'apollo-alternative',
    'phantombuster-alternative',
    'instant-data-scraper-alternative',
    'octoparse-alternative',
    'bright-data-alternative',
    'justdial-extractor-alternative'
  ]) {
    const found = getComparePage(slug);
    assert.ok(found, `Missing compare page ${slug}`);
    assert.ok(Array.isArray(found.matrixRows) && found.matrixRows.length >= 5);
    assert.ok(Array.isArray(found.faqs) && found.faqs.length >= 3);
  }
  assert.equal(getComparePage('justdial-scraper-alternative')?.slug, 'justdial-extractor-alternative');

  for (const slug of [
    'google-maps-scraper',
    'whatsapp-business-finder',
    'web-scraper',
    'lead-scraper',
    'justdial-scraper'
  ]) {
    assert.ok(getPillarPage(slug), `Missing pillar page ${slug}`);
  }

  assert.equal(USE_CASE_PAGES.length, 4);
  for (const slug of [
    'digital-marketing-agencies',
    'freelancers-and-web-developers',
    'b2b-sales-and-distributors',
    'real-estate-and-loan-agents'
  ]) {
    assert.ok(getUseCasePage(slug), `Missing use case page ${slug}`);
  }
});

test('JSON-LD schema emits 11-country ContactPoint, FAQPage, and BreadcrumbList cleanly', () => {
  const meta = buildPageMetadata({ path: '/contact' });
  const ld = buildDefaultJsonLd(meta, null, {
    breadcrumbs: [{ name: 'Scraper', path: '/' }, { name: 'Contact', path: '/contact' }],
    faqs: [{ q: 'Test question?', a: 'Test answer.' }]
  });
  const org = ld['@graph'].find((n) => n['@type'] === 'Organization');
  assert.deepEqual(org?.contactPoint?.[0]?.areaServed, ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'DE', 'FR', 'IE', 'NZ', 'SG']);
  assert.ok(ld['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));
  assert.ok(ld['@graph'].some((n) => n['@type'] === 'FAQPage'));
});

test('white-background favicons and 1-free-scrape popup host are properly configured', () => {
  for (const rel of ['client/public/favicon.svg', 'master/public/favicon.svg', 'admin/public/favicon.svg']) {
    const svg = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(svg.includes('<rect width="64" height="64" fill="#FFFFFF" />'), `${rel} must use #FFFFFF background`);
    assert.ok(svg.includes('id="goldPinBody"') && svg.includes('M39.8 19.4'), `${rel} must preserve exact map-pin S artwork`);
  }
  const popupHost = fs.readFileSync(path.join(ROOT, 'shared/popups/AdminSitePopupHost.jsx'), 'utf8');
  assert.ok(popupHost.includes('Try 1 Free Live Scrape') && popupHost.includes('TRIAL_DISMISS_KEY'), 'AdminSitePopupHost must render 1-free-scrape popup');

  for (const rel of [
    'client/public/og-image.png',
    'master/public/og-image.png',
    'client/public/llms.txt',
    'client/public/llms-full.txt',
    'client/public/9f4c2a8b1d6e4f039b7c12a5d8e4017b.txt',
    'client/scripts/ping-indexnow.mjs',
    'shared/components/OutscraperCostCalculator.jsx'
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing SEO growth asset ${rel}`);
  }
  const indexHtml = fs.readFileSync(path.join(ROOT, 'client/index.html'), 'utf8');
  assert.ok(indexHtml.includes('https://scraper.co.in/og-image.png'), 'client/index.html must reference PNG OG image');

  const activeSocials = getActiveSocialChannels();
  assert.ok(activeSocials.some((c) => c.id === 'youtube' && c.url === 'https://www.youtube.com/@user-tx1pp8gs3c'));
  assert.ok(activeSocials.every((c) => Boolean(c.url)), 'Unconfigured social slots must not emit empty links');
  const orgNode = buildDefaultJsonLd(buildPageMetadata({ path: '/' }))['@graph'].find((n) => n['@type'] === 'Organization');
  assert.ok(Array.isArray(orgNode?.sameAs) && orgNode.sameAs.includes('https://www.youtube.com/@user-tx1pp8gs3c'));
  const footerSrc = fs.readFileSync(path.join(ROOT, 'shared/landing/LegalFooter.jsx'), 'utf8');
  assert.ok(footerSrc.includes('SocialLinksBar'), 'LegalFooter must mount SocialLinksBar');
});
