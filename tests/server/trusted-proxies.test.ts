/**
 * trusted-proxies.test.ts – `TRUSTED_PROXY_CIDRS`: behind the b-api every call
 * comes from the b-api, so one address budget would hold all its callers.
 * `X-Forwarded-For` names the caller — but only a proxy we trust may say so.
 * `TRUST_PROXY` alone trusts whoever connects; this trusts the networks named.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { parseTrustedProxies, trustedProxyWarnings } from '../../src/server/trusted-proxies.js';
import { clientKey, createDistinctValueLimiter, createRateLimiter } from '../../src/server/rate-limit.js';
import { createHttpRequestHandler } from '../../src/server/http-app.js';
import { streamableHttpOptions } from '../../src/server/mcp-transport.js';

const BAPI = parseTrustedProxies('10.0.0.0/8, fd00::/8, 192.0.2.7').trusts!;

test('the networks: CIDRs and single addresses, IPv4 and IPv6, an IPv4-mapped peer as its IPv4', () => {
  for (const a of ['10.1.2.3', '::ffff:10.1.2.3', 'fd12::1', '[fd12::1]', '192.0.2.7']) assert.equal(BAPI(a), true, a);
  for (const a of ['11.0.0.1', '192.0.2.8', 'fe80::1', 'garbage', '', '10.1.2.3:443', 'fd12::1%eth0']) {
    assert.equal(BAPI(a), false, a);
  }
});

test('unset or empty trusts nobody; entries that are no network are named, the rest kept', () => {
  for (const raw of [undefined, '', ' , ']) {
    const p = parseTrustedProxies(raw);
    assert.equal(p.trusts, undefined, String(raw));
    assert.deepEqual(p.rejected, []);
  }
  const p = parseTrustedProxies('10.0.0.0/33, nonsense, 10.0.0.0/, 1.2.3.4/8x, fe80::1%eth0/64, 172.16.0.0/12');
  assert.deepEqual(p.rejected, ['10.0.0.0/33', 'nonsense', '10.0.0.0/', '1.2.3.4/8x', 'fe80::1%eth0/64']);
  assert.equal(p.networks, 1);
  assert.equal(parseTrustedProxies('10.0.0.0/8, 10.0.0.0/8, FD00::/8, fd00::/8').networks, 2, 'named twice counts once');
  assert.equal(p.trusts!('172.20.1.1'), true);
});

test('a network that holds every address is said: it trusts every caller\'s X-Forwarded-For', () => {
  for (const raw of ['0.0.0.0/0', '::/0', '10.0.0.0/8, 0.0.0.0/0']) assert.equal(parseTrustedProxies(raw).everyone, true, raw);
  assert.equal(parseTrustedProxies('10.0.0.0/8').everyone, false);
});

test('the start names what is wrong with the setting, never silently', () => {
  assert.deepEqual(trustedProxyWarnings(parseTrustedProxies('10.0.0.0/8')), []);
  assert.deepEqual(trustedProxyWarnings(parseTrustedProxies(undefined)), []);
  const bad = trustedProxyWarnings(parseTrustedProxies('10.0.0.0/8, kaputt'));
  assert.equal(bad.length, 1);
  assert.match(bad[0]!.message, /TRUSTED_PROXY_CIDRS/);
  assert.deepEqual(bad[0]!.fields, { entries: ['kaputt'] });
  assert.ok(trustedProxyWarnings(parseTrustedProxies('0.0.0.0/0')).some((w) => /every address/.test(w.message)));
  assert.ok(
    trustedProxyWarnings(parseTrustedProxies('kaputt')).some((w) => /no network/.test(w.message)),
    'set, but nothing usable: the operator meant something and gets nothing',
  );
});

test('clientKey: X-Forwarded-For only from a trusted peer', () => {
  assert.equal(clientKey('6.6.6.6', '203.0.113.50', false, BAPI), '203.0.113.50', 'a stranger names whatever it likes');
  assert.equal(clientKey('6.6.6.6, 203.0.113.9', '10.0.0.5', false, BAPI), '203.0.113.9',
    'from the b-api: the hop it wrote; further left is the caller\'s own claim');
  assert.equal(clientKey(undefined, '10.0.0.5', false, BAPI), '10.0.0.5', 'nothing forwarded: the peer');
  assert.equal(clientKey('6.6.6.6, 203.0.113.9', '::ffff:10.0.0.5', false, BAPI), '203.0.113.9', 'IPv4-mapped peer');
});

test('clientKey: trusted hops are passed, up to the first that is not ours', () => {
  assert.equal(clientKey('6.6.6.6, 203.0.113.9, 10.0.0.7', '10.0.0.5', false, BAPI), '203.0.113.9', 'a mesh hop of ours');
  // Through our own ingress (TRUST_PROXY): it appends the b-api, which is trusted — so the hop before it.
  assert.equal(clientKey('6.6.6.6, 203.0.113.9, 10.0.0.5', '10.9.9.9', true, BAPI), '203.0.113.9', 'second from the right');
  assert.equal(clientKey('6.6.6.6, 203.0.113.9', '10.9.9.9', true, BAPI), '203.0.113.9', 'a direct client through our ingress');
  assert.equal(clientKey('10.0.0.1, 10.0.0.2', '10.0.0.5', false, BAPI), '10.0.0.1', 'only ours: the last one named');
});

test('clientKey: a hop past a trusted peer that is no plain address is not taken — the trusted one stays', () => {
  // A port, a zone id or a word would each open a bucket of its own. Stopping
  // at the trusted address is the conservative side: one bucket.
  for (const hop of ['10.0.0.2:555', '203.0.113.9:443', '203.0.113.9%eth0', 'unknown', '_hidden']) {
    assert.equal(clientKey(`6.6.6.6, ${hop}`, '10.0.0.5', false, BAPI), '10.0.0.5', JSON.stringify(hop));
  }
  assert.equal(clientKey('6.6.6.6, [2001:db8::9]', '10.0.0.5', false, BAPI), '2001:db8:0:0::/64', 'a bracketed IPv6 hop is an address, counted by its /64');
  assert.equal(clientKey(['6.6.6.6', '203.0.113.9'], '10.0.0.5', false, BAPI), '203.0.113.9', 'a repeated header');
});

test('clientKey: without trusted networks nothing changes', () => {
  assert.equal(clientKey('6.6.6.6, 203.0.113.9', '10.0.0.5', false), '10.0.0.5');
  assert.equal(clientKey('6.6.6.6, 203.0.113.9', '10.0.0.5', true), '203.0.113.9');
  assert.equal(clientKey(undefined, undefined, false), 'unknown');
});

test('behind the b-api each caller gets its own budget; a stranger\'s X-Forwarded-For buys none', async (t) => {
  const serve = async (trusted: string | undefined) => {
    const server = http.createServer(createHttpRequestHandler({
      rateLimiter: createRateLimiter(0),
      apiRateLimiter: createRateLimiter(1),
      authAbuseLimiter: createDistinctValueLimiter(0),
      maxBodyBytes: 1_048_576,
      trustProxy: false,
      ...(trusted ? { trustedProxies: parseTrustedProxies(trusted).trusts! } : {}),
      streamOptions: streamableHttpOptions({}),
    }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    t.after(() => new Promise<void>((r) => server.close(() => r())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return (xff: string) => fetch(`${base}/api/nichts-hier`, { headers: { 'X-Forwarded-For': xff } })
      .then(async (r) => { await r.text(); return r.status; });
  };
  const bapi = await serve('127.0.0.1/32');
  assert.notEqual(await bapi('198.51.100.1'), 429);
  assert.notEqual(await bapi('198.51.100.2'), 429, 'another caller, its own bucket');
  assert.equal(await bapi('198.51.100.1'), 429, 'the first one again: its bucket is spent');
  const unset = await serve(undefined);
  assert.notEqual(await unset('198.51.100.1'), 429);
  assert.equal(await unset('198.51.100.2'), 429, 'no networks named: one address, one bucket');
  const stranger = await serve('10.0.0.0/8');
  assert.notEqual(await stranger('198.51.100.1'), 429);
  assert.equal(await stranger('198.51.100.2'), 429, 'networks named, the peer (127.0.0.1) outside them: one bucket');
});
