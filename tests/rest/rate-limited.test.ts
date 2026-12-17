/**
 * rate-limited.test.ts – every 429 this server writes has one shape: the rest
 * of the limiter's window as `Retry-After`, and the same wait plus a code in
 * the body — JSON-RPC on `/mcp`, whose clients parse every answer as JSON-RPC,
 * plain `{error, code, retryAfter}` on the REST surfaces. Each refusal is
 * counted by its code.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { createHttpRequestHandler, type HttpAppOptions } from '../../src/server/http-app.js';
import { createDistinctValueLimiter, createRateLimiter } from '../../src/server/rate-limit.js';
import { streamableHttpOptions } from '../../src/server/mcp-transport.js';
import { METRIC_PREFIX, renderMetrics, resetMetricsForTest } from '../../src/server/metrics.js';
import { germanRetryMessage } from '../../src/rest/rate-limited.js';

beforeEach(() => resetMetricsForTest());

async function serving(opts: Partial<HttpAppOptions>) {
  const server = http.createServer(createHttpRequestHandler({
    rateLimiter: createRateLimiter(0), apiRateLimiter: createRateLimiter(0),
    authAbuseLimiter: createDistinctValueLimiter(0), maxBodyBytes: 1_048_576,
    trustProxy: false, streamOptions: streamableHttpOptions({}), ...opts,
  }) as http.RequestListener);
  const base: string = await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
  return { base, close: () => new Promise<void>((r) => { server.close(() => r()); }) };
}

const post = (base: string, headers: Record<string, string> = {}) => fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});

test('the limiters name the rest of their window, never less than 1 s', () => {
  const rate = createRateLimiter(1, 60_000);
  rate.check('a', 1_000);
  assert.equal(rate.retryAfterSeconds('a', 1_000), 60);
  assert.equal(rate.retryAfterSeconds('a', 46_000), 15);
  assert.equal(rate.retryAfterSeconds('a', 60_999), 1);
  assert.equal(rate.retryAfterSeconds('nobody', 0), 1);

  const distinct = createDistinctValueLimiter(1, 600_000);
  distinct.check('k', 'x', 0);
  assert.equal(distinct.retryAfterSeconds('k', 0), 600);
  assert.equal(distinct.retryAfterSeconds('k', 599_500), 1);
});

test('/mcp over its budget: a JSON-RPC error carrying code and wait, the header the same wait', async () => {
  const s = await serving({ rateLimiter: createRateLimiter(1) });
  try {
    await (await post(s.base)).text();
    const r = await post(s.base);
    assert.equal(r.status, 429);
    const wait = Number(r.headers.get('retry-after'));
    assert.ok(wait >= 1 && wait <= 60, String(wait));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const body = await r.json() as { jsonrpc: string; id: null; error: { code: number; message: string; data: { code: string; retryAfter: number } } };
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.id, null);
    assert.equal(body.error.code, -32029);
    assert.deepEqual(body.error.data, { code: 'rate_limited', retryAfter: wait });
    assert.match(body.error.message, new RegExp(`${wait}s`));
  } finally { await s.close(); }
});

test('/api over its budget: plain REST {error, code, retryAfter}', async () => {
  const s = await serving({ apiRateLimiter: createRateLimiter(1) });
  try {
    await (await fetch(`${s.base}/api/nope`)).text();
    const r = await fetch(`${s.base}/api/nope`);
    assert.equal(r.status, 429);
    const wait = Number(r.headers.get('retry-after'));
    const body = await r.json() as Record<string, unknown>;
    assert.deepEqual([body['code'], body['retryAfter']], ['rate_limited', wait]);
    assert.equal(typeof body['error'], 'string');
  } finally { await s.close(); }
});

test('/mcp with too many distinct logins: JSON-RPC too, code too_many_logins, the long window', async () => {
  const s = await serving({ authAbuseLimiter: createDistinctValueLimiter(1, 600_000) });
  const basic = (u: string) => ({ Authorization: `Basic ${Buffer.from(`${u}:pw`).toString('base64')}` });
  try {
    await (await post(s.base, basic('anna'))).text();
    const r = await post(s.base, basic('bert'));
    assert.equal(r.status, 429);
    assert.equal(r.headers.get('retry-after'), '600');
    const body = await r.json() as { error: { data: { code: string; retryAfter: number } } };
    assert.deepEqual(body.error.data, { code: 'too_many_logins', retryAfter: 600 });
  } finally { await s.close(); }
});

test('every refusal is counted by its code — the bucket key is no label', async () => {
  const s = await serving({ rateLimiter: createRateLimiter(1), apiRateLimiter: createRateLimiter(1) });
  try {
    for (let i = 0; i < 3; i++) await (await post(s.base)).text();
    for (let i = 0; i < 2; i++) await (await fetch(`${s.base}/api/nope`)).text();
  } finally { await s.close(); }
  const text = renderMetrics();
  assert.match(text, new RegExp(`^${METRIC_PREFIX}rate_limited_total\\{limiter="rate_limited"\\} 3$`, 'm'), text);
  assert.doesNotMatch(text, /127\.0\.0\.1/);
});

test('the German wait reads as a sentence', () => {
  assert.equal(germanRetryMessage(1), 'Zu viele Anfragen. Bitte in einer Sekunde erneut versuchen.');
  assert.equal(germanRetryMessage(42), 'Zu viele Anfragen. Bitte in 42 Sekunden erneut versuchen.');
});
