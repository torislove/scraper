'use strict';

/**
 * server/scripts/tests/sidecar_post.test.js
 * Regression for the silent lead-loss bug in the TLS-sidecar transport: the
 * sidecar answers 503 {"error":"Sidecar busy"} when saturated, and the old
 * single-shot transport returned null for it. Engines read null as "no leads",
 * marked the zone complete and moved on — thousands of leads disappeared while
 * the sweep reported success. Saturation must be retried, real errors must not.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const responses = [];
let requestCount = 0;
const server = http.createServer((req, res) => {
  requestCount += 1;
  const next = responses.length > 0 ? responses.shift() : { status: 200, body: { leads: [] } };
  res.writeHead(next.status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(next.body));
});

const listening = new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
});

test.after(() => new Promise((resolve) => server.close(resolve)));

let clientPromise = null;
function getClient() {
  if (!clientPromise) {
    clientPromise = listening.then((url) => {
      process.env.TLS_SIDECAR_URL = url; // read at require time
      return require('../../src/engines/sidecarPost');
    });
  }
  return clientPromise;
}

test('503 "Sidecar busy" is retried and the real payload is returned', async () => {
  const client = await getClient();
  client.resetSidecarPostStats();
  responses.length = 0;
  responses.push({ status: 503, body: { error: 'Sidecar busy; retry shortly' } });
  responses.push({ status: 503, body: { error: 'Sidecar busy; retry shortly' } });
  responses.push({ status: 200, body: { success: true, leads: [{ name: 'Alpha Hospital' }] } });

  const out = await client.postSidecarJson('/scrape/gmap-batch', { queries: ['x'] }, 5000);
  assert.ok(out, 'retried call must resolve the payload instead of null');
  assert.equal(out.leads.length, 1, 'lead produced by the retried call must survive');
  const stats = client.getSidecarPostStats();
  assert.equal(stats.busy, 2, 'both busy responses must be counted');
  assert.equal(stats.busyRetries, 2);
  assert.equal(stats.busyExhausted, 0);
  assert.equal(stats.ok, 1);
});

test('persistent 503 is reported as shed work, not as an empty result', async () => {
  const client = await getClient();
  client.resetSidecarPostStats();
  responses.length = 0;
  for (let i = 0; i < 6; i += 1) responses.push({ status: 503, body: { error: 'Sidecar busy; retry shortly' } });

  const out = await client.postSidecarJson('/scrape/gmap', { query: 'y' }, 5000);
  assert.equal(out, null);
  const stats = client.getSidecarPostStats();
  assert.equal(stats.busyExhausted, 1, 'exhausted retries must be visible in stats');
  assert.equal(stats.busy > 0, true);
});

test('non-retryable errors fail fast without extra requests', async () => {
  const client = await getClient();
  client.resetSidecarPostStats();
  responses.length = 0;
  responses.push({ status: 404, body: { error: 'Unknown endpoint' } });
  const before = requestCount;

  const out = await client.postSidecarJson('/scrape/nope', {}, 5000);
  assert.equal(out, null);
  assert.equal(requestCount - before, 1, 'a 404 must not be retried');
});
