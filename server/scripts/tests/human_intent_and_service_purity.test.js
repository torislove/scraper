'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { normalizeScrapeIntent, normalizeCategory } = require('../../src/services/queryNormalizer');
const { resolveQuerySync } = require('../../src/taxonomy/universalBrain');
const { classifyQuery, passesUniversalPurityGate } = require('../../src/taxonomy/classifier');
const { detectIntentAndProduct } = require('../../src/taxonomy/intentDifferentiator');
const { suggest } = require('../../src/services/searchSuggest');
const { expandJdKeywords, parseJustdialRow } = require('../../src/engines/justdial');
const { resolveOsmTagFilter } = require('../../src/engines/osmPoi');
const { parseContactDataFromHtml } = require('../../src/engines/contactExtractor');
const { cardsToLeads } = require('../../src/engines/serp');
const {
  SPAM_ARTICLE_TITLE_RE,
  isValidBusinessEmail,
  sanitizeSocialUrl,
  isUnsafeLeadOrUrl
} = require('../../src/taxonomy/safetyFilter');

test('Typo and natural human task queries normalize cleanly across all trades', () => {
  for (const typo of ['elctricions', 'elctricians', 'electricion', 'electritian', 'electrishian']) {
    const res = normalizeScrapeIntent(typo, 'Hyderabad', 'IN');
    assert.equal(res.query.toLowerCase(), 'electricians', `Failed typo: ${typo}`);
  }
  assert.equal(normalizeCategory('plumer').value.toLowerCase(), 'plumbers');
  assert.equal(normalizeCategory('paintor').value.toLowerCase(), 'painters');
  assert.equal(normalizeCategory('carpentar').value.toLowerCase(), 'carpenters');
  assert.equal(normalizeCategory('weldor').value.toLowerCase(), 'welders');
  assert.equal(normalizeCategory('macanic').value.toLowerCase(), 'mechanics');

  // Natural problem/task queries resolve to the right service intent (5 markets)
  assert.equal(resolveQuerySync('wireman', 'IN')?.key, 'electricians');
  assert.equal(resolveQuerySync('short circuit repair', 'IN')?.key, 'electricians');
  assert.equal(resolveQuerySync('ceiling fan installation', 'IN')?.key, 'electricians');
  assert.equal(resolveQuerySync('sparkie', 'AU')?.key, 'electricians');
  assert.equal(resolveQuerySync('niceic electrician', 'GB')?.key, 'electricians');
  assert.equal(resolveQuerySync('dewa electrician', 'AE')?.key, 'electricians');

  assert.equal(resolveQuerySync('tap repair', 'IN')?.key, 'plumbers');
  assert.equal(resolveQuerySync('gas safe engineer', 'GB')?.key, 'plumbers');
  assert.equal(resolveQuerySync('house painter', 'US')?.key, 'painters');
  assert.equal(resolveQuerySync('chippy', 'AU')?.key, 'carpenters');
  assert.equal(resolveQuerySync('ms grill', 'IN')?.key, 'welders');
  assert.equal(resolveQuerySync('ac gas refill', 'IN')?.key, 'ac_repair');

  // Electricians default subvectors must NOT pull grid substations/transformers
  const elecSubs = resolveQuerySync('electricians', 'IN')?.subvectors || [];
  assert.equal(elecSubs.some((s) => /transformer|generator/i.test(s)), false);
});

test('Service vs Store separation across Electricians, Painters, Plumbers & Carpenters in 5 markets', () => {
  for (const cc of ['IN', 'US', 'GB', 'AU', 'AE']) {
    const painters = classifyQuery('painters', cc);
    assert.equal(painters.intentType, 'service', `painters must be service in ${cc}`);
    assert.equal(
      (painters.subvectors || []).some((s) => /paint\s*stores?|chemical\s*dealers?/i.test(s)),
      false,
      `painters leaked retail paint store in ${cc}`
    );

    const electricians = classifyQuery('electricians', cc);
    assert.equal(electricians.intentType, 'service');
    assert.equal(electricians.key, 'electrical_trades');

    const elecStores = classifyQuery('electrical shop', cc);
    assert.equal(elecStores.intentType, 'store', `electrical shop must be store in ${cc}`);

    const paintStores = classifyQuery('paint store', cc);
    assert.equal(paintStores.intentType, 'store', `paint store must be store in ${cc}`);
  }

  assert.equal(detectIntentAndProduct('painters', 'IN').intentType, 'service');
  assert.equal(detectIntentAndProduct('paint store', 'IN').intentType, 'store');
  assert.equal(detectIntentAndProduct('electrical contractor', 'US').intentType, 'service');
  assert.equal(detectIntentAndProduct('electrical goods', 'IN').intentType, 'store');
});

test('Hyderabad CSV regression: reject substations, auto-electricians, TV shops, dry cleaners & JustDial noise', () => {
  const spec = classifyQuery('Electricians & Electrical Contractors', 'IN');
  const badCsvLeads = [
    { name: 'TGSPDCL 33/11KV Asmangadh Sub-Station', category: 'Electrical substation' },
    { name: 'Aster Substations', category: 'Electric utility company' },
    { name: 'NeoChargeX Pvt. Ltd.', category: 'Electric vehicle charging station contractor' },
    { name: 'Modern Car Electrical Repair - Car Electrician', category: 'Auto electrical service' },
    { name: 'MARWA ZAM ZAM (All Bike Electrician Mechanical & Servicing Centre', category: 'Two Wheeler Repair Shop' },
    { name: 'AK Electronics - TV Service Center', category: 'Television repair service' },
    { name: 'Touch Electronics', category: 'Electronics repair shop' },
    { name: 'cp plus cctv camera service', category: 'Closed circuit television' },
    { name: 'M S ELECTRIC DRY CLEANERS', category: 'Dry cleaner' },
    { name: 'A to Z Electricial', category: 'Refrigerator Repair & Services' },
    { name: 'BEST MATHS & ELECTRICAL TUITION', category: 'Tutoring service' },
    { name: 'Chity Tent House', category: 'Electricians', matchedSubcategory: 'Electricians' },
    { name: 'National Stores', category: 'Electricians', matchedSubcategory: 'Electricians' },
    { name: "Reddy's Cement Works", category: 'Electricians', matchedSubcategory: 'Electricians' },
    { name: 'Hameed welding work', category: 'Electricians', matchedSubcategory: 'Electricians' },
    { name: 'Naidu Electrician', category: 'Electrical substation' }
  ];

  for (const row of badCsvLeads) {
    assert.equal(
      passesUniversalPurityGate({ ...row, query: 'Electricians' }, spec),
      false,
      `Expected bad CSV lead to be rejected: ${row.name} [${row.category}]`
    );
  }
});

test('Valid Electricians and multi-trade contractors pass cleanly', () => {
  const spec = classifyQuery('Electricians & Electrical Contractors', 'IN');
  const goodLeads = [
    { name: 'Kiran Electrician & Plumber', category: 'Electrician' },
    { name: 'Srinivas Plumbing & Electrical', category: 'Electrician' },
    { name: 'Sri Sai Electrical Works', category: 'Electrical installation service' },
    { name: 'Vijaya Motor Winding & Electricals', category: 'Electrical repair shop' },
    { name: 'Hyderabad Licensed Wiring Contractors', category: 'Electrical contractor' }
  ];

  for (const row of goodLeads) {
    assert.equal(
      passesUniversalPurityGate({ ...row, query: 'Electricians' }, spec),
      true,
      `Expected genuine electrician lead to pass: ${row.name} [${row.category}]`
    );
  }
});

test('Engine isolation: JustDial & OSM Overpass keep services separate from shops', () => {
  const jdElec = expandJdKeywords('Electrical Contractors', ['Electricians', 'House Wiring & Switchboard Repair']);
  assert.equal(jdElec.some((k) => /electrical\s*(?:shops?|goods|led)/i.test(k)), false);

  const jdShop = expandJdKeywords('Electrical Goods Dealers');
  assert.equal(jdShop.some((k) => /electrical\s*shops?/i.test(k)), true);

  // JustDial SSR/row guard rejects noisy echoed stores
  const jdTent = parseJustdialRow(['doc1', 'Chity Tent House', '', '', '', '', '', '', '', '', '', '', '', '', 'Electricians', '9848012345'], 'Hyderabad', 'Electricians');
  assert.equal(jdTent, null);

  const osmElec = resolveOsmTagFilter('Electricians', 'service');
  assert.equal(osmElec.some((c) => c.tags.includes('"electronics_repair"')), false);

  const osmPaint = resolveOsmTagFilter('Painters', 'service');
  assert.equal(osmPaint.some((c) => c.key === 'shop'), false);
});

test('SERP listicles, foreign-city leaks, font CSS emails & celebrity socials are blocked', () => {
  const badTitles = [
    'Popular 24 Hours Electricians in Malakpet, Hyderabad',
    'The 10 best Electricians in Ashoknagar, Hyderabad',
    'Top Electricians For Residence in Saleem Nagar Malakpet',
    'Top mechanical and electrical services for offices in purani haveli',
    'Electrical Products in Bazarghat',
    'goserviceszone.in'
  ];
  for (const t of badTitles) {
    assert.equal(SPAM_ARTICLE_TITLE_RE.test(t) || isUnsafeLeadOrUrl({ name: t }), true, `Missed spam title: ${t}`);
  }

  const serpParsed = cardsToLeads([
    {
      title: 'Top mechanical and electrical services for offices in purani haveli',
      rawUrl: 'https://www.apems.co.in/',
      snippet: 'Call apelectricalservicesmumbai@gmail.com in Hyderabad'
    },
    {
      title: 'Sri Ganesh Electrical Contractors',
      rawUrl: 'https://sriganeshelec.in',
      snippet: 'Licensed electrician in Hyderabad contact info@sriganeshelec.in apelectricalservicesmumbai@gmail.com +91 9848011223'
    }
  ], 'Electricians', 'Hyderabad', 'IN');
  assert.equal(serpParsed.length, 1);
  assert.equal(serpParsed[0].email, 'info@sriganeshelec.in');

  assert.equal(isValidBusinessEmail('impallari@gmail.com'), false);
  assert.equal(isValidBusinessEmail('team@latofonts.com'), false);
  assert.equal(isValidBusinessEmail('example@mail.com'), false);
  assert.equal(isValidBusinessEmail('xxx@qq.com'), false);

  const extracted = parseContactDataFromHtml(`
    <html>
      <head>
        <style>/* Lato font: impallari@gmail.com team@latofonts.com */</style>
        <script>const credit="https://instagram.com/bdthemes";</script>
      </head>
      <body>
        <a href="mailto:sales@realelectrician.in">sales@realelectrician.in</a>
        <a href="https://instagram.com/whatsapp">WhatsApp</a>
        <a href="https://instagram.com/realelectrician_hyd">Follow</a>
      </body>
    </html>
  `, 'IN');
  assert.deepEqual(extracted.emails, ['sales@realelectrician.in']);
  assert.equal(extracted.instagram, 'https://instagram.com/realelectrician_hyd');

  assert.equal(sanitizeSocialUrl('https://instagram.com/whatsapp', 'instagram'), '');
  assert.equal(sanitizeSocialUrl('https://instagram.com/bdthemes', 'instagram'), '');
  assert.equal(sanitizeSocialUrl('https://youtube.com/@sandeepseminars', 'youtube'), '');
});

test('/api/suggest exposes clear service-vs-store disambiguation on ambiguous queries', async () => {
  const res = await suggest({ q: 'electrical in Hyderabad', country: 'IN', skipGeo: true });
  const intents = res.suggestions.map((s) => s.intentType).filter(Boolean);
  assert.equal(intents.includes('service'), true);
  assert.equal(intents.includes('store'), true);
});
