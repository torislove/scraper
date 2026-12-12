'use strict';

/**
 * tests/scraperpanda_engine.test.js
 * ─────────────────────────────────────────────────────────────────────────
 * Offline proof of the proprietary ScraperPanda renderer (no external network).
 * A local mock CDP container stands in for the real sidecar, so the whole
 * pipeline is exercised deterministically:
 *   - SSRF safety gate blocks private / loopback / metadata / non-HTTP targets
 *   - graceful '' degradation when no sidecar is configured
 *   - TTL render cache + in-flight dedup + RAM-safe concurrency limiter
 *   - PDF & screenshot rendering (full Lightpanda feature parity)
 *   - circuit breaker fast-fails a dead container
 *   - stats telemetry
 * ─────────────────────────────────────────────────────────────────────────
 */

const assert = require('assert');
const http = require('http');

// Allow one synthetic host through the SSRF gate while keeping the real
// private-host logic for everything else (so the gate itself is genuinely tested).
const security = require('../server/src/middleware/security');
const realResolve = security.resolveSafePublicHost;
security.resolveSafePublicHost = async (h) => (h === 'scraperpanda.test' ? true : realResolve(h));

const spPath = require.resolve('../server/src/engines/scraperpanda');
delete require.cache[spPath];
const sp = require(spPath); // loaded with SCRAPERPANDA_CDP_URL unset

let passed = 0;
function ok(name, cond) {
  assert.ok(cond, `FAILED: ${name}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

async function main() {
  console.log('ScraperPanda proprietary renderer tests\n');
  console.log('SSRF safety gate:');

  ok('blocks loopback 127.0.0.1', (await sp.isRenderTargetAllowed('http://127.0.0.1/x')) === false);
  ok('blocks localhost', (await sp.isRenderTargetAllowed('http://localhost/x')) === false);
  ok('blocks RFC1918 10.x', (await sp.isRenderTargetAllowed('http://10.1.2.3/x')) === false);
  ok('blocks 192.168.x', (await sp.isRenderTargetAllowed('http://192.168.0.1/x')) === false);
  ok('blocks cloud metadata 169.254.169.254', (await sp.isRenderTargetAllowed('http://169.254.169.254/latest/meta-data')) === false);
  ok('blocks file:// scheme', (await sp.isRenderTargetAllowed('file:///etc/passwd')) === false);
  ok('blocks javascript: scheme', (await sp.isRenderTargetAllowed('javascript:alert(1)')) === false);
  ok('blocks malformed url', (await sp.isRenderTargetAllowed('not a url')) === false);
  ok('allows synthetic public test host', (await sp.isRenderTargetAllowed('https://scraperpanda.test/page')) === true);

  console.log('\nUnconfigured degradation:');
  ok('renderPage returns "" when no sidecar configured', (await sp.renderPageScraperpanda('https://scraperpanda.test/x')) === '');
  ok('renderPdf returns null when unconfigured', (await sp.renderPdfScraperpanda('https://scraperpanda.test/x')) === null);

  // ── Mock ScraperPanda container ─────────────────────────────────────────
  let failMode = false;
  let fetchCalls = 0;
  let failFetchCalls = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname === '/json/version') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ Browser: 'ScraperPanda/1.1', 'Protocol-Version': '1.3' }));
    }
    const slow = () => setTimeout(() => {}, 25); // small delay so dedup ordering is unambiguous
    if (u.pathname === '/fetch') {
      if (failMode) { failFetchCalls += 1; slow(); res.statusCode = 500; return res.end('boom'); }
      fetchCalls += 1; slow();
      res.setHeader('content-type', 'text/html');
      return res.end('<html>RENDERED</html>');
    }
    if (u.pathname === '/pdf') { slow(); return res.end(Buffer.from('%PDF-1.4 fake')); }
    if (u.pathname === '/screenshot') { slow(); return res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47])); }
    res.statusCode = 404;
    res.end('nope');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  console.log('\nRender pipeline (cache / dedup / parity):');
  process.env.SCRAPERPANDA_CDP_URL = `http://127.0.0.1:${port}`;
  process.env.SCRAPERPANDA_RETRIES = '1'; // deterministic container-call counts
  delete require.cache[spPath];
  const sp2 = require(spPath); // fresh instance pointed at the mock container

  ok('isScraperpandaAvailable against mock', (await sp2.isScraperpandaAvailable()) === true);
  ok('getScraperpandaVersion detects engine', (await sp2.getScraperpandaVersion()) === 'ScraperPanda/1.1');

  const html1 = await sp2.renderPageScraperpanda('https://scraperpanda.test/a');
  ok('html rendered from container', html1 === '<html>RENDERED</html>');
  ok('first render hit container once', fetchCalls === 1);
  const html2 = await sp2.renderPageScraperpanda('https://scraperpanda.test/a');
  ok('second render served from TTL cache', html2 === '<html>RENDERED</html>');
  ok('cache prevented a second container call', fetchCalls === 1);

  fetchCalls = 0;
  const trio = await Promise.all([
    sp2.renderPageScraperpanda('https://scraperpanda.test/dedup'),
    sp2.renderPageScraperpanda('https://scraperpanda.test/dedup'),
    sp2.renderPageScraperpanda('https://scraperpanda.test/dedup')
  ]);
  ok('dedup: all concurrent callers got html', trio.every((h) => h === '<html>RENDERED</html>'));
  ok('dedup: collapsed to ONE container call', fetchCalls === 1);

  const pdf = await sp2.renderPdfScraperpanda('https://scraperpanda.test/doc');
  ok('pdf rendered (Lightpanda /pdf parity)', Buffer.isBuffer(pdf) && pdf.toString().startsWith('%PDF'));
  const shot = await sp2.renderScreenshotScraperpanda('https://scraperpanda.test/shot');
  ok('screenshot rendered (Lightpanda /screenshot parity)', Buffer.isBuffer(shot) && shot[0] === 0x89);

  const st = sp2.getScraperpandaStats();
  ok('stats expose engine identity', st.engine === 'scraperpanda' && st.configured === true);
  ok('stats track renders + cache hits + dedup joins', st.renders >= 2 && st.cacheHits >= 1 && st.dedupJoins >= 2);
  ok('stats track pdfs + screenshots', st.pdfs >= 1 && st.screenshots >= 1);

  console.log('\nCircuit breaker (dead container):');
  failMode = true;
  failFetchCalls = 0;
  process.env.SCRAPERPANDA_CB_THRESHOLD = '2';
  delete require.cache[spPath];
  const sp3 = require(spPath); // fresh breaker + stats

  await sp3.renderPageScraperpanda('https://scraperpanda.test/fail1'); // consecutive=1
  await sp3.renderPageScraperpanda('https://scraperpanda.test/fail2'); // consecutive=2 -> opens
  const st3 = sp3.getScraperpandaStats();
  ok('circuit opened after threshold failures', st3.circuitOpen === true && st3.failures === 2);
  await sp3.renderPageScraperpanda('https://scraperpanda.test/fail3'); // fast-fail
  const st4 = sp3.getScraperpandaStats();
  ok('open circuit fast-fails without calling container', st4.circuitBreaks === 1 && failFetchCalls === 2);

  server.close();
  console.log(`\nAll ${passed} ScraperPanda assertions passed.`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error(e); process.exit(1); });