'use strict';

/**
 * tests/user_ram_thin_server_paid.test.js
 * Verifies:
 * 1. HTML entity & double-encoded ampersand decoding in contract.js + queryNormalizer.js
 * 2. Stateless HMAC jobToken signing, verification, and tamper rejection
 * 3. 100% PAID enforcement + pack_1_scrape (1-Scrape Pay-Per-Scrape pack) checkout & activation
 * 4. Thin stateless server endpoints:
 *    - POST /api/scrape/job-init (paid credit check, folder + zonesSnapshot + jobToken)
 *    - POST /api/scrape/zone-fetch (jobToken gate -> 403 on missing/tampered)
 *    - POST /api/scrape/client-ingest (> 100 leads -> HTTP 413; valid batch -> instant save + out-of-order completedZoneIndices)
 *    - GET /api/folders/:id/resume-plan (0 extra credits + exact remainingZoneIndices + fresh jobToken)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scraper-userram-paid-'));
process.env.STORAGE_ROOT = tmpRoot;
process.env.ENFORCE_LOCAL_QUOTA = '1';
process.env.JWT_SECRET = 'test-secret-user-ram-paid-suite-32bytes';

const express = require('../server/node_modules/express');
const { decodeHtmlEntities, normalizeLead } = require('../server/src/engines/contract');
const { normalizeScrapeIntent, expandCompoundSearchPhrases } = require('../server/src/services/queryNormalizer');
const { signJobToken, verifyJobToken } = require('../server/src/services/jobToken');
const siteConfigStore = require('../server/src/services/siteConfigStore');
const searchUsage = require('../server/src/services/searchUsage');
const { resolvePlanOrderAmount } = require('../server/src/routes/paymentRoutes');
const { registerUserRamRoutes } = require('../server/src/routes/userRamRoutes');
const { registerFolderRoutes } = require('../server/src/routes/folderRoutes');

async function reqJson(baseUrl, method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

(async () => {
  try {
    // 1. HTML entity & double-encoded ampersand decoding
    assert.strictEqual(decodeHtmlEntities('Doctors %26amp%3B Clinics'), 'Doctors & Clinics');
    assert.strictEqual(decodeHtmlEntities('A &amp; B &quot;Care&quot; &#x27;Center&#x27;'), 'A & B "Care" \'Center\'');
    const normIntent = normalizeScrapeIntent({ query: 'Hospitals %26amp%3B Clinics', location: 'Agra', country: 'IN' });
    assert(!normIntent.query.includes('&amp;') && !normIntent.query.includes('%26amp%3B'), 'queryNormalizer must decode &amp;');
    const expanded = expandCompoundSearchPhrases('Doctors %26amp%3B Clinics');
    assert(expanded.some((s) => s.toLowerCase().includes('doctors')), 'compound expansion should preserve clean clauses');
    const normLead = normalizeLead({
      name: 'Apollo &amp; Care Hospital',
      address: 'MG Road &amp; Civil Lines, Agra',
      city: 'Agra',
      country: 'IN',
      phone: '+91 9810012345'
    }, 'practo');
    assert.strictEqual(normLead.name, 'Apollo & Care Hospital');
    assert(!normLead.address.includes('&amp;'), 'address must decode HTML entities');

    // 2. HMAC jobToken sign/verify/tamper
    const tok = signJobToken({ userId: 'u_test_1', sessionId: 's_1', folderId: 'f_1', city: 'Agra', country: 'IN' });
    const verified = verifyJobToken(tok, { userId: 'u_test_1', sessionId: 's_1' });
    assert.strictEqual(verified.ok, true);
    assert.strictEqual(verifyJobToken(`${tok}x`, { userId: 'u_test_1', sessionId: 's_1' }).ok, false);
    assert.strictEqual(verifyJobToken(tok, { userId: 'u_other', sessionId: 's_1' }).ok, false);

    // 3. 100% PAID + pack_1_scrape pricing & activation
    const cfg = siteConfigStore.getSiteConfig();
    assert.strictEqual(cfg.pricing.freeQuota.clientScrapes, 0, 'Production free client scrapes must be 0');
    assert.strictEqual(cfg.pricing.freeQuota.masterScrapes, 0, 'Production free master scrapes must be 0');
    const pack1 = (cfg.pricing.payPerScrapePacks || []).find((p) => p.id === 'pack_1_scrape');
    assert(pack1, 'pack_1_scrape must exist in siteConfigStore');
    const orderIn = resolvePlanOrderAmount('pack_1_scrape', 'IN');
    assert.strictEqual(orderIn.currency, 'INR');
    assert.strictEqual(orderIn.amountMajor, 299);
    const orderUs = resolvePlanOrderAmount('pack_1_scrape', 'US');
    assert.strictEqual(orderUs.currency, 'USD');
    assert.strictEqual(orderUs.amountMajor, 7);

    // 4. Mount thin stateless server routes
    let activeUser = { id: 'usr_paid_e2e', uid: 'usr_paid_e2e', email: 'buyer@example.com', plan: 'starter', role: 'user' };
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use((req, _res, next) => { req.user = activeUser; next(); });
    registerUserRamRoutes(app);
    registerFolderRoutes(app);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // 4a. Unpaid starter user is blocked (402) on job-init
      const blocked = await reqJson(baseUrl, 'POST', '/api/scrape/job-init', {
        query: 'Hospitals',
        location: 'Agra',
        country: 'IN'
      });
      assert(blocked.status === 402 || blocked.status === 403, `Expected 402/403 for unpaid starter user, got ${blocked.status}`);
      assert.strictEqual(blocked.data.upgradeRequired, true, 'Unpaid starter user must receive upgradeRequired: true');

      // 4b. Activate pack_1_scrape (1 scrape credit) -> job-init succeeds
      searchUsage.activatePaidPlan(activeUser.id, 'pack_1_scrape');
      activeUser = { ...activeUser, plan: 'pack_1_scrape' };
      const initRes = await reqJson(baseUrl, 'POST', '/api/scrape/job-init', {
        query: 'Hospitals %26amp%3B Clinics',
        location: 'Agra',
        country: 'IN'
      });
      assert(initRes.status === 200 || initRes.status === 201, `Expected 200/201 on job-init, got ${initRes.status}: ${JSON.stringify(initRes.data)}`);
      assert(initRes.data.jobToken, 'job-init must return signed jobToken');
      assert(initRes.data.folderId, 'job-init must return folderId');
      assert(initRes.data.totalZones >= 10, `Expected Agra zones >= 10, got ${initRes.data.totalZones}`);
      assert(!initRes.data.query.includes('&amp;'), 'job-init query must be decoded');

      // 4c. Second job-init with 0 remaining credits must be blocked (402)
      const secondBlocked = await reqJson(baseUrl, 'POST', '/api/scrape/job-init', {
        query: 'Dentists',
        location: 'Agra',
        country: 'IN'
      });
      assert(secondBlocked.status === 402 || secondBlocked.status === 403, `Second scrape after 1-scrape pack exhausted must return 402/403, got ${secondBlocked.status}`);

      // 4d. zone-fetch rejects missing/invalid jobToken with 403
      const badFetch = await reqJson(baseUrl, 'POST', '/api/scrape/zone-fetch', {
        jobToken: 'invalid.token',
        sessionId: initRes.data.sessionId,
        zoneIndex: 0,
        zone: initRes.data.zones[0],
        queries: ['Hospitals'],
        city: 'Agra',
        country: 'IN'
      });
      assert.strictEqual(badFetch.status, 403, 'zone-fetch must reject invalid jobToken with 403');

      // 4e. client-ingest rejects > 100 leads with HTTP 413
      const tooMany = Array.from({ length: 101 }, (_, i) => ({ name: `Hospital ${i}`, city: 'Agra', country: 'IN' }));
      const overRes = await reqJson(baseUrl, 'POST', '/api/scrape/client-ingest', {
        jobToken: initRes.data.jobToken,
        sessionId: initRes.data.sessionId,
        folderId: initRes.data.folderId,
        query: initRes.data.query,
        city: 'Agra',
        country: 'IN',
        leads: tooMany
      });
      assert.strictEqual(overRes.status, 413, `Expected HTTP 413 for >100 leads, got ${overRes.status}`);

      // 4f. Valid client-ingest saves leads immediately & records out-of-order completedZoneIndices [0, 3]
      const ingestRes = await reqJson(baseUrl, 'POST', '/api/scrape/client-ingest', {
        jobToken: initRes.data.jobToken,
        sessionId: initRes.data.sessionId,
        folderId: initRes.data.folderId,
        query: initRes.data.query,
        city: 'Agra',
        country: 'IN',
        completedZoneIndices: [0, 3],
        leads: [
          {
            name: 'Agra Heart &amp; Care Hospital',
            category: 'Hospital',
            phone: '+91 9811122233',
            address: 'Sanjay Place, Agra, Uttar Pradesh 282002',
            city: 'Agra',
            country: 'IN',
            source: 'practo'
          }
        ]
      });
      assert.strictEqual(ingestRes.status, 200, `Expected 200 on client-ingest, got ${ingestRes.status}`);
      assert.strictEqual(ingestRes.data.ingested, 1);
      assert.deepStrictEqual(ingestRes.data.completedZoneIndices, [0, 3]);

      // 4g. GET /api/folders/:id/resume-plan costs 0 extra credits and returns exact remainingZoneIndices
      const resumeRes = await reqJson(baseUrl, 'GET', `/api/folders/${encodeURIComponent(initRes.data.folderId)}/resume-plan`);
      assert.strictEqual(resumeRes.status, 200, `Expected 200 on resume-plan, got ${resumeRes.status}: ${JSON.stringify(resumeRes.data)}`);
      assert(resumeRes.data.jobToken, 'resume-plan must issue fresh jobToken');
      assert.strictEqual(resumeRes.data.freeResume, true);
      assert.deepStrictEqual(resumeRes.data.completedZoneIndices, [0, 3]);
      assert(!resumeRes.data.remainingZoneIndices.includes(0) && !resumeRes.data.remainingZoneIndices.includes(3), 'completed zones must be excluded from remainingZoneIndices');
      assert.strictEqual(resumeRes.data.remainingZoneIndices.length, initRes.data.totalZones - 2);
      assert(resumeRes.data.existingLeadsCount >= 1, 'existing saved leads must be preserved');

      console.log('PASS: tests/user_ram_thin_server_paid.test.js');
    } finally {
      server.close();
    }
  } catch (err) {
    console.error('FAIL:', err);
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
})();
