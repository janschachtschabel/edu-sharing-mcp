/**
 * metrics-route.test.ts – `GET /metrics` and the internal port.
 *
 * `/metrics` is OFF unless a token is configured and answers only to it: which
 * tools run how often is not a secret, but it is the operator's picture, not
 * the public's. The internal port serves `/health`, `/ready` and `/metrics` and
 * nothing else, for probes and a scraper the public proxy does not reach.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { createHttpRequestHandler, type HttpAppOptions } from '../../src/server/http-app.js';
import { createDistinctValueLimiter, createRateLimiter } from '../../src/server/rate-limit.js';
import { streamableHttpOptions } from '../../src/server/mcp-transport.js';
import { METRIC_PREFIX, resetMetricsForTest } from '../../src/server/metrics.js';
import { metricsTokenFrom, metricsTokenRejected } from '../../src/rest/metrics-route.js';
import {
  createInternalHandler, internalPortExposure, internalPortIsOpen, resolveInternalBind,
} from '../../src/rest/internal-port.js';
import { resetReadinessForTest } from '../../src/services/upstream-readiness.js';
import { installFetchMock } from '../fetchMock.js';

const TOKEN = 'metrics-token-of-sufficient-length';
const P = METRIC_PREFIX;
/** Captured before any test installs a mock, so a test that fakes the REPOSITORY can still reach this server. */
const localFetch = globalThis.fetch;

beforeEach(() => resetMetricsForTest());

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  const base: string = await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
  return { base, close: () => new Promise<void>((r) => { server.close(() => r()); }) };
}

const publicServer = (opts: Partial<HttpAppOptions> = {}) => listen(createHttpRequestHandler({
  rateLimiter: createRateLimiter(0), apiRateLimiter: createRateLimiter(0),
  authAbuseLimiter: createDistinctValueLimiter(0), maxBodyBytes: 1_048_576,
  trustProxy: false, streamOptions: streamableHttpOptions({}), ...opts,
}) as http.RequestListener);

const bearer = (t: string) => ({ headers: { Authorization: `Bearer ${t}` } });

test('/metrics does not exist without a token, and answers only to the token', async () => {
  const off = await publicServer();
  try { assert.equal((await fetch(`${off.base}/metrics`)).status, 404); } finally { await off.close(); }

  const on = await publicServer({ metricsToken: TOKEN });
  try {
    const none = await fetch(`${on.base}/metrics`);
    assert.equal(none.status, 401);
    assert.match(none.headers.get('www-authenticate') ?? '', /Bearer/);
    assert.equal((await fetch(`${on.base}/metrics`, bearer(`${TOKEN}x`))).status, 401);
    assert.equal((await fetch(`${on.base}/metrics`, { headers: { Authorization: `Basic ${TOKEN}` } })).status, 401);
    assert.equal((await fetch(`${on.base}/metrics`, { method: 'POST', ...bearer(TOKEN) })).status, 404, 'GET only');
    const ok = await fetch(`${on.base}/metrics`, bearer(TOKEN));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type') ?? '', /^text\/plain; version=0\.0\.4/);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    const text = await ok.text();
    assert.match(text, new RegExp(`^${P}build_info\\{version="[^"]+"\\} 1$`, 'm'));
    for (const name of ['process_uptime_seconds', 'process_start_time_seconds', 'process_cpu_user_seconds_total',
      'process_cpu_system_seconds_total', 'process_resident_memory_bytes', 'nodejs_heap_size_used_bytes',
      'nodejs_heap_size_total_bytes', 'nodejs_external_memory_bytes', 'nodejs_eventloop_lag_seconds',
      `${P}skill_registry_cache_entries`, `${P}confirm_tokens_held`, `${P}plans_held`, `${P}fulltext_held_bytes`]) {
      assert.match(text, new RegExp(`^${name} [0-9]+([.][0-9]+)?(e-?[0-9]+)?$`, 'm'), name);
      assert.match(text, new RegExp(`^# TYPE ${name} (gauge|counter)$`, 'm'), name);
    }
  } finally { await on.close(); }
});

test('a token too short to be a secret switches /metrics off rather than on', () => {
  assert.equal(metricsTokenFrom(undefined), undefined);
  assert.equal(metricsTokenFrom('   '), undefined);
  assert.equal(metricsTokenFrom('short'), undefined);
  assert.equal(metricsTokenRejected('short'), true);
  assert.equal(metricsTokenRejected(undefined), false);
  assert.equal(metricsTokenFrom(` ${TOKEN} `), TOKEN);
});

test('requests are counted by route class and status — a made-up path is no label', async () => {
  const s = await publicServer({ metricsToken: TOKEN });
  try {
    await (await fetch(`${s.base}/health`)).text();
    await (await fetch(`${s.base}/gibt-es-nicht`)).text();
    await (await fetch(`${s.base}/mcp`)).text();
    // The counter is written when the response closes; give the event a turn.
    await new Promise((r) => setTimeout(r, 20));
    const text = await (await fetch(`${s.base}/metrics`, bearer(TOKEN))).text();
    assert.match(text, new RegExp(`^${P}http_requests_total\\{route="health",status="200"\\} 1$`, 'm'), text);
    assert.match(text, new RegExp(`^${P}http_requests_total\\{route="other",status="404"\\} 1$`, 'm'));
    assert.match(text, new RegExp(`^${P}http_requests_total\\{route="mcp",status="405"\\} 1$`, 'm'));
    assert.match(text, new RegExp(`^${P}http_request_duration_seconds_count\\{route="health"\\} 1$`, 'm'));
    assert.doesNotMatch(text, /gibt-es-nicht/);
  } finally { await s.close(); }
});

test('INTERNAL_PATHS_PUBLIC off: /ready and /metrics leave the public port, /health stays', async () => {
  const s = await publicServer({ metricsToken: TOKEN, internalPathsPublic: false });
  try {
    assert.equal((await fetch(`${s.base}/health`)).status, 200);
    assert.equal((await fetch(`${s.base}/ready`)).status, 404);
    assert.equal((await fetch(`${s.base}/metrics`, bearer(TOKEN))).status, 404);
  } finally { await s.close(); }
});

test('the internal port answers its three paths and nothing else', async () => {
  resetReadinessForTest();
  const mock = installFetchMock(() => ({ json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } }));
  const s = await listen(createInternalHandler());
  try {
    const health = await localFetch(`${s.base}/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await localFetch(`${s.base}/ready`)).status, 200);
    const metrics = await localFetch(`${s.base}/metrics`);
    assert.equal(metrics.status, 200, 'no token configured: the network decides who reaches this port');
    assert.match(await metrics.text(), /process_uptime_seconds/);
    assert.equal((await localFetch(`${s.base}/mcp`, { method: 'POST' })).status, 404);
    assert.equal((await localFetch(`${s.base}/api/search?q=x`)).status, 404);
  } finally { await s.close(); mock.restore(); resetReadinessForTest(); }
});

test('the internal port asks for the token too when one is configured', async () => {
  const s = await listen(createInternalHandler({ metricsToken: TOKEN }));
  try {
    assert.equal((await fetch(`${s.base}/metrics`)).status, 401);
    assert.equal((await fetch(`${s.base}/metrics`, bearer(TOKEN))).status, 200);
  } finally { await s.close(); }
});

test('probes on the internal port are not counted as requests', async () => {
  const s = await listen(createInternalHandler());
  try {
    await (await fetch(`${s.base}/health`)).text();
    const text = await (await fetch(`${s.base}/metrics`)).text();
    assert.doesNotMatch(text, new RegExp(`${P}http_requests_total`));
  } finally { await s.close(); }
});

test('the internal port opens only on a port of its own', () => {
  assert.equal(internalPortIsOpen(3000, 0), false);
  assert.equal(internalPortIsOpen(3000, 3000), false, 'the same port answers the paths anyway');
  assert.equal(internalPortIsOpen(3000, 9090), true);
  assert.equal(resolveInternalBind('  '), undefined);
  assert.equal(resolveInternalBind(' 127.0.0.1 '), '127.0.0.1');
});

test('an internal port that serves /metrics to anyone is said at startup', () => {
  assert.match(internalPortExposure({}) ?? '', /every interface/);
  assert.match(internalPortExposure({ bindAddr: '0.0.0.0' }) ?? '', /0\.0\.0\.0/);
  assert.equal(internalPortExposure({ bindAddr: '127.0.0.1' }), null);
  assert.equal(internalPortExposure({ bindAddr: '[::1]' }), null);
  assert.equal(internalPortExposure({ metricsToken: TOKEN }), null);
});
