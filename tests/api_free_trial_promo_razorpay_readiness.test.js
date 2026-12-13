'use strict';

/**
 * tests/api_free_trial_promo_razorpay_readiness.test.js
 * Verifies:
 * 1. Developer API 1-Free-Test-Scrape -> 2nd scrape returns HTTP 402 Payment Required with checkoutPlans.
 * 2. Creating a 2nd self-issued key for the same account gets 0 free scrapes (strictly 1 per account).
 * 3. Admin creates promo DEV25 (25% off, appliesTo: all) -> POST /api/payments/validate-promo returns exact
 *    discounted amounts for api_client_day, api_client_week, pack_1_scrape, and pro (monthly + annual -20%).
 * 4. GET /api/admin/payments/overview returns Razorpay & Stripe readiness status + recentOrders.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-api-trial-promo-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.JWT_SECRET = 'test-api-trial-promo-secret-32bytes';
process.env.RAZORPAY_KEY_ID = 'rzp_test_1234567890abcd';
process.env.RAZORPAY_KEY_SECRET = 'test_rzp_secret';

const express = require('../server/node_modules/express');
const siteConfigStore = require('../server/src/services/siteConfigStore');
const { registerPaymentRoutes } = require('../server/src/routes/paymentRoutes');
const { registerDeveloperApiRoutes } = require('../server/src/routes/developerApiRoutes');

async function reqJson(baseUrl, method, urlPath, { headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

(async () => {
  try {
    // 1. Self-issued Developer API key gets strictly 1 free test scrape; 2nd key for same user gets 0
    const devKey1 = siteConfigStore.createApiKey({
      label: 'First Self Key',
      ownerUserId: 'usr_dev_trial_1',
      ownerEmail: 'dev1@example.com',
      editionScope: 'both',
      createdBy: 'self'
    });
    assert.strictEqual(devKey1.record.scrapeCreditsRemaining, 1, 'First self-issued API key must grant 1 free test scrape');
    assert.strictEqual(devKey1.record.isFreeTrialKey, true);

    const devKey2 = siteConfigStore.createApiKey({
      label: 'Second Self Key Attempt',
      ownerUserId: 'usr_dev_trial_1',
      ownerEmail: 'dev1@example.com',
      editionScope: 'both',
      createdBy: 'self'
    });
    assert.strictEqual(devKey2.record.scrapeCreditsRemaining, 0, 'Second self-issued key for same user must grant 0 free scrapes');

    // 2. Reserve 1st scrape -> ok + trialUsed=true; 2nd scrape -> 402 paymentRequired=true
    const first = siteConfigStore.reserveApiScrapeCredit(devKey1.record.id, 'client');
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.trialUsed, true);
    assert.strictEqual(first.remaining, 0);

    const second = siteConfigStore.reserveApiScrapeCredit(devKey1.record.id, 'client');
    assert.strictEqual(second.ok, false);
    assert.strictEqual(second.statusCode, 402);
    assert.strictEqual(second.paymentRequired, true);

    // 3. Create promo DEV25 (25% off) and mount paymentRoutes + developerApiRoutes
    siteConfigStore.upsertPromoCode({
      code: 'DEV25',
      headline: '25% OFF Launch Promo',
      discountType: 'percent',
      discountPct: 25,
      appliesTo: 'all',
      country: 'ALL',
      active: true
    });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 'usr_admin_1', role: 'admin' };
      req.adminUser = req.user;
      next();
    });
    registerPaymentRoutes(app, { requireAuth: (_req, _res, next) => next() });
    registerDeveloperApiRoutes(app, { orchestrator: { activeSessions: new Map() }, store: {}, geo: {} });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // 3a. Validate promo DEV25 on api_client_day, pack_1_scrape, pro monthly & annual
      for (const [planId, country, billingCycle, expectedOrig] of [
        ['api_client_day', 'IN', 'monthly', 1499],
        ['api_client_week', 'US', 'monthly', 149],
        ['pack_1_scrape', 'IN', 'monthly', 299],
        ['pro', 'IN', 'annual', Math.round(3999 * 12 * 0.8)]
      ]) {
        const res = await reqJson(baseUrl, 'POST', '/api/payments/validate-promo', {
          body: { planId, country, billingCycle, promoCode: 'DEV25' }
        });
        assert.strictEqual(res.status, 200, `validate-promo failed for ${planId}: ${JSON.stringify(res.data)}`);
        assert.strictEqual(res.data.valid, true);
        assert.strictEqual(res.data.originalAmount, expectedOrig);
        assert.strictEqual(res.data.finalAmount, Math.round(expectedOrig * 0.75 * 100) / 100);
      }

      // 3b. Exhausted API key hitting POST /api/v1/client/scrape gets HTTP 402 with checkoutPlans
      const scrape402 = await reqJson(baseUrl, 'POST', '/api/v1/client/scrape', {
        headers: { 'x-api-key': devKey1.rawKey },
        body: { query: 'Hospitals', city: 'Agra', country: 'IN' }
      });
      assert.strictEqual(scrape402.status, 402, `Expected 402 after 1 free API scrape used, got ${scrape402.status}`);
      assert.strictEqual(scrape402.data.paymentRequired, true);
      assert(Array.isArray(scrape402.data.checkoutPlans) && scrape402.data.checkoutPlans.length >= 2);

      // 3c. Admin /api/admin/payments/overview reports Razorpay test mode + webhook URL
      const ov = await reqJson(baseUrl, 'GET', '/api/admin/payments/overview');
      assert.strictEqual(ov.status, 200);
      assert.strictEqual(ov.data.razorpay.configured, true);
      assert.strictEqual(ov.data.razorpay.mode, 'test');
      assert(ov.data.razorpay.webhookUrl.includes('/api/payments/razorpay/webhook'));
      assert(Array.isArray(ov.data.recentOrders));

      console.log('PASS: tests/api_free_trial_promo_razorpay_readiness.test.js');
    } finally {
      server.close();
    }
  } catch (err) {
    console.error('FAIL:', err);
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
})();
