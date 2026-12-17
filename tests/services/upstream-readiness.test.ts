/**
 * upstream-readiness.test.ts – "is the repository reachable?" answered cheaply.
 * One probe at most per 30 s however often it is asked, never two at once, and
 * a slow probe answers `slow` within 5 s instead of holding the caller for the
 * full upstream timeout.
 */

import { test, afterEach, mock as nodeMock } from 'node:test';
import assert from 'node:assert/strict';

import {
  READY_CACHE_MS, readiness, readinessAnswer, resetReadinessForTest, SLOW_MS,
  startReadinessProbe, stopReadinessProbe,
} from '../../src/services/upstream-readiness.js';
import { setServiceCredentialForTest } from '../../src/auth/credential.js';
import { installFetchMock } from '../fetchMock.js';

afterEach(() => resetReadinessForTest());

const okSearch = () => ({ json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } });

test('reachable → ok; asked again within 30 s → the cached answer, no second probe', async () => {
  const mock = installFetchMock(okSearch);
  try {
    const first = await readiness(1_000);
    assert.deepEqual([first.ok, first.upstream], [true, 'ok']);
    await readiness(1_000 + READY_CACHE_MS - 1);
    assert.equal(mock.calls.length, 1, 'one probe for both answers');
    await readiness(1_000 + READY_CACHE_MS + 1_000);
    assert.equal(mock.calls.length, 2, 'a stale answer is probed again');
  } finally { mock.restore(); }
});

test('the probe is the smallest real read: one search hit', async () => {
  const mock = installFetchMock(okSearch);
  try {
    await readiness(2_000);
    assert.match(mock.calls[0]!.url, /\/search\/v1\/queries\//);
    assert.match(mock.calls[0]!.url, /maxItems=1\b/);
  } finally { mock.restore(); }
});

test('two callers at once share one probe', async () => {
  const mock = installFetchMock(okSearch);
  try {
    const [a, b] = await Promise.all([readiness(5_000), readiness(5_000)]);
    assert.deepEqual([a.upstream, b.upstream], ['ok', 'ok']);
    assert.equal(mock.calls.length, 1);
  } finally { mock.restore(); }
});

test('a failing upstream → unreachable, not ok', async () => {
  const mock = installFetchMock(() => { throw new Error('ECONNREFUSED'); });
  try {
    const r = await readiness(9_000);
    assert.deepEqual([r.ok, r.upstream], [false, 'unreachable']);
  } finally { mock.restore(); }
});

test('an error status from the search is unreachable too', async () => {
  const mock = installFetchMock(() => ({ status: 503, text: 'busy' }));
  try {
    assert.equal((await readiness(12_000)).upstream, 'unreachable');
  } finally { mock.restore(); }
});

test('the bounds: 5 s until "slow", 30 s per answer', () => {
  assert.equal(SLOW_MS, 5_000);
  assert.equal(READY_CACHE_MS, 30_000);
});

test('a cached answer says how long it still stands', async () => {
  const mock = installFetchMock(okSearch);
  try {
    await readiness(50_000);
    const later = await readinessAnswer(50_000 + 10_000);
    // The stamp is `now` plus the probe's real run time, so a loaded machine adds a few ms.
    assert.ok(later.retryAfterMs >= READY_CACHE_MS - 10_000 && later.retryAfterMs < READY_CACHE_MS - 9_000,
      `retryAfterMs ${later.retryAfterMs}`);
  } finally { mock.restore(); }
});

test('the periodic probe asks on EVERY tick, not only when the 30 s answer has gone stale', async () => {
  const mock = installFetchMock(okSearch);
  nodeMock.timers.enable({ apis: ['setInterval'] });
  try {
    startReadinessProbe(10_000);
    await new Promise(r => setImmediate(r));
    assert.equal(mock.calls.length, 1, 'the warm-up probe at start');
    nodeMock.timers.tick(10_000);
    await new Promise(r => setImmediate(r));
    assert.equal(mock.calls.length, 2, 'a 10 s interval probes at 10 s, though the cache holds 30 s');
  } finally { stopReadinessProbe(); nodeMock.timers.reset(); mock.restore(); }
});

test('an interval of 0 starts no probe at all', async () => {
  const mock = installFetchMock(okSearch);
  try {
    startReadinessProbe(0);
    await new Promise(r => setImmediate(r));
    assert.equal(mock.calls.length, 0);
  } finally { stopReadinessProbe(); mock.restore(); }
});

test('the probe asks ANONYMOUSLY, also from the timer — a wrong service password is not an outage', async () => {
  setServiceCredentialForTest({ header: 'Basic c2VydmljZTpwdw==', label: 'service', source: 'service' });
  const mock = installFetchMock(okSearch);
  nodeMock.timers.enable({ apis: ['setInterval'] });
  try {
    startReadinessProbe(10_000);
    await new Promise(r => setImmediate(r));
    assert.equal(mock.calls.length, 1);
    assert.equal(new Headers(mock.calls[0]!.init?.headers as HeadersInit).get('authorization'), null,
      'no credential rides on the probe');
  } finally { stopReadinessProbe(); nodeMock.timers.reset(); mock.restore(); setServiceCredentialForTest(null); }
});

test('the cache counts from when the answer ARRIVED — a slow probe is not stale the moment it lands', async () => {
  const realNow = Date.now;
  const mock = installFetchMock(() => {
    const t0 = realNow();
    Date.now = () => t0 + 4_000; // the probe took 4 s
    return okSearch();
  });
  try {
    await readiness(100_000);
    Date.now = realNow;
    await readiness(100_000 + READY_CACHE_MS + 1_000);
    assert.equal(mock.calls.length, 1, 'answer arrived at +4 s, so +31 s is still inside its 30 s');
  } finally { Date.now = realNow; mock.restore(); }
});
