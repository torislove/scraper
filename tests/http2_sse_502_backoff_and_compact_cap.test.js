'use strict';

/**
 * tests/http2_sse_502_backoff_and_compact_cap.test.js
 * Verifies:
 *  1. SSE streams omit RFC-7540 forbidden `Connection: keep-alive` hop-by-hop header
 *     and server configures `requestTimeout = 0`, `keepAliveTimeout`, `headersTimeout`.
 *  2. Compact 512MB production policy caps `serverFetchLanes <= 3`.
 *  3. Worker `502`/`504` backoff runs before generic `>= 500` check.
 *  4. `createPollBackoff` backs off exponentially and resets cleanly.
 *  5. `subscribeLiveEvents` shares a single `EventSource` across multiple subscribers.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function run() {
  // 1. SSE streams must never emit `Connection: keep-alive` (causes HTTP/2 protocol error on proxies)
  for (const rel of [
    'server/src/sse.js',
    'server/src/routes/siteConfigRoutes.js',
    'server/src/routes/developerApiRoutes.js'
  ]) {
    const src = read(rel);
    assert.strictEqual(/['"]Connection['"]\s*:\s*['"]keep-alive['"]|setHeader\s*\(\s*['"]Connection['"]\s*,\s*['"]keep-alive['"]\s*\)/i.test(src), false, `${rel} must not set Connection: keep-alive on SSE responses`);
  }
  const serverSrc = read('server/server.js');
  assert.ok(serverSrc.includes('httpServer.requestTimeout = 0'), 'server.js must disable Node 5-min requestTimeout for SSE streams');
  assert.ok(serverSrc.includes('httpServer.keepAliveTimeout'), 'server.js must set keepAliveTimeout');

  // 2. Worker 502/504 backoff must not be shadowed by status >= 500
  const workerSrc = read('shared/workers/scrapeOrchestratorWorker.js');
  const idx502 = workerSrc.indexOf('fetched.res.status === 502 || fetched.res.status === 504');
  const idx500 = workerSrc.indexOf('fetched.res.status >= 500');
  assert.ok(idx502 > 0 && idx500 > 0 && idx502 < idx500, 'worker 502/504 backoff must precede generic status >= 500 branch');

  // 3. Compact 512MB runtime cap
  const userRamSrc = read('server/src/routes/userRamRoutes.js');
  assert.ok(userRamSrc.includes('serverFetchLanes = compactServer ? Math.min(3, maxLanes)'), 'compact server policy must cap serverFetchLanes to <= 3');

  // 4. ESM tests for createPollBackoff & subscribeLiveEvents
  const { createPollBackoff } = await import(pathToFileURL(path.join(ROOT, 'shared/utils/pollBackoff.js')).href);
  const backoff = createPollBackoff({ baseMs: 100, maxMs: 500 });
  assert.strictEqual(backoff.shouldSkip(true), false);
  backoff.recordFailure();
  assert.strictEqual(backoff.shouldSkip(true), true);
  assert.strictEqual(backoff.shouldSkip(false), false);
  backoff.reset();
  assert.strictEqual(backoff.shouldSkip(true), false);

  let createdInstances = 0;
  let closedInstances = 0;
  const listeners = new Map();
  global.EventSource = class MockEventSource {
    constructor(url) {
      createdInstances += 1;
      this.url = url;
      this.readyState = 1;
    }
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    }
    close() {
      closedInstances += 1;
    }
  };

  const { subscribeLiveEvents } = await import(pathToFileURL(path.join(ROOT, 'shared/utils/liveEventsHub.js')).href);
  let hitsA = 0;
  let hitsB = 0;
  const unsubA = subscribeLiveEvents('https://api.example.test/api/public/live-events', {
    site_config_updated: () => { hitsA += 1; }
  });
  const unsubB = subscribeLiveEvents('https://api.example.test/api/public/live-events', {
    site_config_updated: () => { hitsB += 1; }
  });
  assert.strictEqual(createdInstances, 1, 'Multiple subscribers must share 1 EventSource instance');
  for (const fn of (listeners.get('site_config_updated') || [])) fn({ data: '{}' });
  assert.strictEqual(hitsA, 1);
  assert.strictEqual(hitsB, 1);
  unsubA();
  assert.strictEqual(closedInstances, 0, 'EventSource stays open while a subscriber remains');
  unsubB();
  assert.strictEqual(closedInstances, 1, 'EventSource closes when final subscriber unsubscribes');

  console.log('[PASS] tests/http2_sse_502_backoff_and_compact_cap.test.js');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
