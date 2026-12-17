/**
 * bapi-delegation.test.ts – a call that reaches this server through the b-api's
 * generic proxy carries the b-api's delegation token (`Bearer bdt_…` in
 * `Authorization`, or the token in `X-Bapi-Delegation`). That token belongs to
 * the b-api, for calls back to the b-api; this server makes none with it. It is
 * no login here: it must not earn a 401 (every call through the b-api would
 * fail), must never reach the repository, and must not let the caller borrow
 * the shared service account — a call through the b-api without a person reads
 * as the repository's guest (MCP concept 2026-12-09, decision 7).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  arrivedThroughBapi,
  isDelegationToken,
  ownAuthorization,
} from '../../src/auth/bapi-delegation.js';
import { setServiceCredentialForTest } from '../../src/auth/credential.js';
import { createHttpRequestHandler } from '../../src/server/http-app.js';
import { createDistinctValueLimiter, createRateLimiter } from '../../src/server/rate-limit.js';
import { streamableHttpOptions } from '../../src/server/mcp-transport.js';

test('a delegation token is recognised in its Bearer form only', () => {
  for (const v of ['Bearer bdt_abc', 'bearer   bdt_x', '  Bearer bdt_']) assert.equal(isDelegationToken(v), true, v);
  for (const v of [undefined, '', 'Bearer wlo2.abc', 'Basic YTpi', 'bdt_abc', 'Bearer xbdt_abc']) {
    assert.equal(isDelegationToken(v), false, String(v));
  }
});

test('ownAuthorization: the caller\'s own login, never the b-api\'s token', () => {
  assert.equal(ownAuthorization({ authorization: 'Basic YTpi' }), 'Basic YTpi');
  assert.equal(ownAuthorization({ authorization: 'Bearer bdt_abc' }), undefined, 'the b-api\'s token is no login');
  assert.equal(ownAuthorization({}), undefined);
  assert.equal(
    ownAuthorization({ authorization: 'Basic YTpi', 'x-bapi-delegation': 'bdt_abc' }), 'Basic YTpi',
    'a person\'s own login beside the delegation header stays theirs',
  );
});

test('arrivedThroughBapi: either place the b-api puts its token', () => {
  assert.equal(arrivedThroughBapi({ authorization: 'Bearer bdt_abc' }), true);
  assert.equal(arrivedThroughBapi({ 'x-bapi-delegation': 'bdt_abc' }), true);
  assert.equal(arrivedThroughBapi({ 'x-bapi-delegation': 'Bearer bdt_abc' }), true);
  assert.equal(arrivedThroughBapi({ authorization: 'Basic YTpi' }), false);
  assert.equal(arrivedThroughBapi({ 'x-bapi-delegation': 'something-else' }), false);
  assert.equal(arrivedThroughBapi({}), false);
});

const SERVICE = { header: 'Basic ZGllbnN0OngK', label: 'dienst', source: 'service' as const };

/** Calls `auth_status` on a real server and records every Authorization header sent upstream. */
async function authStatusVia(t: { after: (fn: () => Promise<void> | void) => void }, headers: Record<string, string>) {
  const server = http.createServer(createHttpRequestHandler({
    rateLimiter: createRateLimiter(0),
    apiRateLimiter: createRateLimiter(0),
    authAbuseLimiter: createDistinctValueLimiter(0),
    maxBodyBytes: 1_048_576,
    trustProxy: false,
    streamOptions: streamableHttpOptions({}),
  }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  const upstream: (string | null)[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String((input as { url?: string })?.url ?? input);
    if (url.startsWith(base)) return realFetch(input as string, init);
    upstream.push(new Headers(init?.headers ?? {}).get('authorization'));
    return new Response(JSON.stringify({ person: { authorityName: 'esguest' } }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  setServiceCredentialForTest(SERVICE);
  t.after(async () => {
    setServiceCredentialForTest(null);
    globalThis.fetch = realFetch;
    await new Promise<void>((r) => server.close(() => r()));
  });
  const r = await realFetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'auth_status', arguments: {} } }),
  });
  const text = await r.text();
  return { status: r.status, text, upstream };
}

test('Bearer bdt_… is no login: 200, read as guest, nothing of it upstream', async (t) => {
  const { status, text, upstream } = await authStatusVia(t, { Authorization: 'Bearer bdt_secret-token' });
  assert.equal(status, 200, 'no 401 for the b-api\'s own token');
  assert.match(text, /"mode":"anonymous"/, 'not the shared service account');
  assert.ok(upstream.length > 0, 'the identity probe did run');
  for (const a of upstream) assert.equal(a, null, 'no credential reached the repository');
  assert.doesNotMatch(text, /bdt_secret-token/, 'the token is never echoed');
});

test('X-Bapi-Delegation without a login of its own reads as guest, not as the service account', async (t) => {
  const { status, text, upstream } = await authStatusVia(t, { 'X-Bapi-Delegation': 'bdt_secret-token' });
  assert.equal(status, 200);
  assert.match(text, /"mode":"anonymous"/);
  for (const a of upstream) assert.equal(a, null);
});

test('a person\'s own login through the b-api is used as theirs', async (t) => {
  const own = `Basic ${Buffer.from('person:pw').toString('base64')}`;
  const { status, upstream } = await authStatusVia(t, { 'X-Bapi-Delegation': 'bdt_secret-token', Authorization: own });
  assert.equal(status, 200);
  assert.ok(upstream.includes(own), 'the person\'s own login reaches the repository');
  assert.ok(!upstream.includes(SERVICE.header), 'never the service account');
});
