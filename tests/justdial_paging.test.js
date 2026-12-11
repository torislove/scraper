'use strict';

/**
 * tests/justdial_paging.test.js
 * All-area upgrade (Step 3): JustDial SSR paging loop unit tests.
 * Zero network — mobileFetch.tlsSidecarFetch / pacing primitives are stubbed.
 */

// JD_MAX_PAGES is read at require time -> set before requiring ssrFetch.
process.env.JD_MAX_PAGES = '5';
process.env.SCRAPER_EXT_RELAY_PILOT = '0'; // keep extension-relay path inert

const assert = require('assert');
const mobileFetch = require('../server/src/engines/justdial/mobileFetch');
const ssr = require('../server/src/engines/justdial/ssrFetch');

// Fast pacing + backoff for tests (same JD_BACKOFF_MS array reference ssrFetch captured).
const origBackoff = mobileFetch.JD_BACKOFF_MS.slice();
assert.deepStrictEqual(origBackoff, [1000, 2000, 4000], 'Backoff schedule must be 1s/2s/4s (max 3 retries)');
mobileFetch.jdJitterMs = () => 0;
mobileFetch.abortableSleep = () => Promise.resolve();
mobileFetch.JD_BACKOFF_MS.splice(0, mobileFetch.JD_BACKOFF_MS.length, 1); // 1ms test backoff

function ssrHtml(rows, total) {
  const nd = { props: { pageProps: { listData: { results: { data: rows }, totalNumberofResults: total } } } };
  return `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nd)}</script></head></html>`;
}
const row = (id) => [id, `Biz ${id}`];

(async () => {
  console.log('=== PAGING TEST 1: EMPTY PAGE BREAKS IMMEDIATELY ===');
  let calls = 0;
  mobileFetch.tlsSidecarFetch = async () => { calls++; return { text: ssrHtml([], 0), statusCode: 200 }; };
  let rows = await ssr.fetchJustdialDesktopSsrRows({ category: 'Photographers', city: 'Ahmedabad', maxPages: 30 });
  assert.strictEqual(calls, 1, 'Empty first page must stop after 1 fetch');
  assert.strictEqual(rows.length, 0);
  console.log('  -> PASSED\n');

  console.log('=== PAGING TEST 2: FULL PAGINATION + DUPLICATE-FINGERPRINT BREAK ===');
  calls = 0;
  mobileFetch.tlsSidecarFetch = async (url) => {
    calls++;
    const pg = Number(new URL(url).searchParams.get('page'));
    if (pg === 1) return { text: ssrHtml([row('d1'), row('d2')], 25), statusCode: 200 };
    return { text: ssrHtml([row('d3')], 25), statusCode: 200 }; // pages 2+ identical fingerprint
  };
  rows = await ssr.fetchJustdialDesktopSsrRows({ category: 'Photographers', city: 'Ahmedabad', maxPages: 30 });
  assert.strictEqual(calls, 3, 'Must fetch p1, p2, then break on p3 duplicate fingerprint');
  assert.strictEqual(rows.length, 3, 'Unique rows collected across pages');
  console.log('  -> PASSED\n');

  console.log('=== PAGING TEST 3: 429 TRIGGERS BACKOFF RETRY THEN SUCCEEDS ===');
  calls = 0;
  mobileFetch.tlsSidecarFetch = async () => {
    calls++;
    if (calls === 1) return { text: '', statusCode: 429 };
    return { text: ssrHtml([row('d9')], 10), statusCode: 200 };
  };
  rows = await ssr.fetchJustdialDesktopSsrRows({ category: 'Catering', city: 'Surat', maxPages: 1 });
  assert.strictEqual(calls, 2, '429 must be retried once, then succeed');
  assert.strictEqual(rows.length, 1);
  console.log('  -> PASSED\n');

  console.log('=== PAGING TEST 4: PERSISTENT 5xx EXHAUSTS BACKOFF AND ABORTS ===');
  calls = 0;
  mobileFetch.tlsSidecarFetch = async () => { calls++; return { text: '', statusCode: 503 }; };
  rows = await ssr.fetchJustdialDesktopSsrRows({ category: 'Catering', city: 'Surat', maxPages: 1 });
  assert.strictEqual(calls, 1 + mobileFetch.JD_BACKOFF_MS.length, 'Must attempt 1 + backoff-length times then give up');
  assert.strictEqual(rows.length, 0, 'Failed page yields no rows, sweep-safe');
  console.log('  -> PASSED\n');

  console.log('=== PAGING TEST 5: JD_MAX_PAGES ENV CAP ===');
  assert.strictEqual(ssr.JD_SSR_MAX_PAGE, 5, 'JD_MAX_PAGES must be honored at require time');
  calls = 0;
  mobileFetch.tlsSidecarFetch = async (url) => {
    calls++;
    const pg = Number(new URL(url).searchParams.get('page'));
    return { text: ssrHtml([row(`d${pg}`)], 1000), statusCode: 200 };
  };
  rows = await ssr.fetchJustdialDesktopSsrRows({ category: 'Catering', city: 'Surat', maxPages: 30 });
  assert.strictEqual(calls, 5, 'Pagination must cap at JD_MAX_PAGES even when more remain');
  assert.strictEqual(rows.length, 5);
  console.log('  -> PASSED\n');

  // Restore shared state for any downstream suites in the same process.
  mobileFetch.JD_BACKOFF_MS.splice(0, mobileFetch.JD_BACKOFF_MS.length, ...origBackoff);
  assert.deepStrictEqual(mobileFetch.JD_BACKOFF_MS, [1000, 2000, 4000]);
  console.log('ALL PAGING TESTS PASSED CLEANLY.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});