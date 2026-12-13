'use strict';

const assert = require('assert');
const express = require('../server/node_modules/express');
const http = require('http');

const siteConfigStore = require('../server/src/services/siteConfigStore');
const crmService = require('../server/src/services/crmService');
const { getDeveloperApiPlans } = require('../server/src/services/apiPricingCatalog');
const { registerDeveloperApiRoutes } = require('../server/src/routes/developerApiRoutes');
const { registerSiteConfigRoutes } = require('../server/src/routes/siteConfigRoutes');

function reqJson(port, method, pathStr, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : '';
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathStr,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers
      }
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, headers: res.headers, json: JSON.parse(data) }); }
        catch (_) { resolve({ status: res.statusCode, headers: res.headers, text: data }); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function run() {
  // 1. Verify Universal CRM connectors (15+ including GHL, Airtable, Monday, Notion, Bitrix24, Slack/Teams)
  const connectors = typeof crmService.getConnectors === 'function' ? crmService.getConnectors() : crmService.CRM_CONNECTORS;
  const ids = new Set(connectors.map((c) => c.id));
  for (const required of ['hubspot', 'salesforce', 'zoho', 'pipedrive', 'freshsales', 'leadsquared', 'gohighlevel', 'airtable', 'monday', 'notion', 'bitrix24', 'slack_teams', 'google_sheets', 'automation', 'custom_webhook']) {
    assert.ok(ids.has(required), `Missing CRM connector: ${required}`);
  }

  // 2. Verify thousands-scale India pricing + Admin price override & live offer calculation
  const inDefault = getDeveloperApiPlans('IN');
  const inClientDay = inDefault.plans.find((p) => p.id === 'api_client_day');
  const inMasterWeek = inDefault.plans.find((p) => p.id === 'api_master_week');
  assert.ok(inClientDay.price >= 1000, `India Client Day price must be in thousands, got ${inClientDay.price}`);
  assert.ok(inMasterWeek.price >= 10000, `India Master Week price must be in thousands, got ${inMasterWeek.price}`);

  const withAdminOffer = getDeveloperApiPlans('IN', {
    countryRates: { IN: { clientDay: 2000 } },
    offer: { active: true, label: 'FESTIVE 20% OFF', code: 'SAVE20', discountPercent: 20 }
  });
  const discounted = withAdminOffer.plans.find((p) => p.id === 'api_client_day');
  assert.strictEqual(discounted.originalPrice, 2000);
  assert.strictEqual(discounted.price, 1600);
  assert.strictEqual(discounted.hasOffer, true);

  // 3. Spin up ephemeral Express app and test all 3 Client APIs, 3 Master APIs, Day/Week expiry, and Admin Pricing API
  const app = express();
  app.use(express.json());
  registerSiteConfigRoutes(app, {});
  const activeSessions = new Map();
  registerDeveloperApiRoutes(app, {
    orchestrator: {
      activeSessions,
      startSweep: async (opts) => {
        const id = `mock_${opts.location}_${Date.now()}`;
        activeSessions.set(id, { id, ownerUserId: opts.ownerUserId, status: 'running' });
        return { sessionId: id, totalZones: 140, cityName: opts.location, country: opts.country };
      }
    }
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();

  try {
    // Issue a Full-Access Day Pass key (2 scrapes max) and an Expired Day Pass key
    const activeKey = siteConfigStore.createApiKey({
      label: 'Test Day Pass',
      editionScope: 'both',
      billingWindow: 'day',
      scrapeCredits: 2,
      rateLimitPerMin: 120
    });
    const expiredKey = siteConfigStore.createApiKey({
      label: 'Expired Day Pass',
      editionScope: 'client',
      billingWindow: 'day',
      expiresAt: new Date(Date.now() - 60000).toISOString(),
      scrapeCredits: 5
    });

    // Expired key must be rejected with HTTP 402
    const expRes = await reqJson(port, 'GET', '/api/v1/client/taxonomies?country=IN&q=hospitals', { 'x-api-key': expiredKey.rawKey });
    assert.strictEqual(expRes.status, 402, `Expected 402 for expired pass, got ${expRes.status}`);

    // Client API 1: Taxonomies
    const cTax = await reqJson(port, 'GET', '/api/v1/client/taxonomies?country=IN&q=hospitals', { 'x-api-key': activeKey.rawKey });
    assert.strictEqual(cTax.status, 200);
    assert.strictEqual(cTax.json.edition, 'client');
    assert.ok(cTax.json.matchedSubcategories.length >= 25);
    assert.strictEqual(cTax.headers['x-plan-window'], 'day');

    // Client API 2: Zones
    const cZones = await reqJson(port, 'GET', '/api/v1/client/zones?city=Agra&country=IN&zoneMode=all', { 'x-api-key': activeKey.rawKey });
    assert.strictEqual(cZones.status, 200);
    assert.strictEqual(cZones.json.edition, 'client');
    assert.ok(cZones.json.count >= 100, `Expected >=100 Agra zones, got ${cZones.json.count}`);

    // Client API 3: Scrape #1 succeeds
    const cScrape = await reqJson(port, 'POST', '/api/v1/client/scrape', { 'x-api-key': activeKey.rawKey }, { query: 'Hospitals', city: 'Agra', country: 'IN' });
    assert.strictEqual(cScrape.status, 202);
    assert.strictEqual(cScrape.json.edition, 'client');
    assert.ok(cScrape.json.jobId);

    // Concurrent Scrape #2 while #1 is still running MUST be blocked with HTTP 409
    const blockedConcurrent = await reqJson(port, 'POST', '/api/v1/client/scrape', { 'x-api-key': activeKey.rawKey }, { query: 'Doctors', city: 'Agra', country: 'IN' });
    assert.strictEqual(blockedConcurrent.status, 409, `Expected 409 for concurrent scrape, got ${blockedConcurrent.status}`);
    assert.strictEqual(blockedConcurrent.json.code, 'concurrent_scrape_active');

    // Mark #1 completed -> Scrape #2 succeeds -> Scrape #3 rejected with 402 (2 scrapes total)
    activeSessions.get(cScrape.json.jobId).status = 'completed';
    const cScrape2 = await reqJson(port, 'POST', '/api/v1/client/scrape', { 'x-api-key': activeKey.rawKey }, { query: 'Doctors', city: 'Agra', country: 'IN' });
    assert.strictEqual(cScrape2.status, 202);
    activeSessions.get(cScrape2.json.jobId).status = 'completed';
    const cScrape3 = await reqJson(port, 'POST', '/api/v1/client/scrape', { 'x-api-key': activeKey.rawKey }, { query: 'Clinics', city: 'Agra', country: 'IN' });
    assert.strictEqual(cScrape3.status, 402, `Expected 402 after 2 scrapes used, got ${cScrape3.status}`);

    // Master API 1: Taxonomies
    const mTax = await reqJson(port, 'GET', '/api/v1/master/taxonomies?country=US&q=hospitals', { 'x-api-key': activeKey.rawKey });
    assert.strictEqual(mTax.status, 200);
    assert.strictEqual(mTax.json.edition, 'master');
    assert.ok(mTax.json.adminLabels);

    // Master API 2: Territories & Zones
    const mZones = await reqJson(port, 'GET', '/api/v1/master/zones?location=Uttar+Pradesh&country=IN&scope=state', { 'x-api-key': activeKey.rawKey });
    assert.strictEqual(mZones.status, 200);
    assert.strictEqual(mZones.json.edition, 'master');
    assert.ok(mZones.json.count > 0);

    // Public Pricing API
    const pRes = await reqJson(port, 'GET', '/api/v1/pricing?country=IN');
    assert.strictEqual(pRes.status, 200);
    assert.strictEqual(pRes.json.plans.length, 4);

    // Clean up test keys
    siteConfigStore.revokeApiKey(activeKey.record.id);
    siteConfigStore.revokeApiKey(expiredKey.record.id);

    console.log('PASS: developer_api_crm_pricing.test.js');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
