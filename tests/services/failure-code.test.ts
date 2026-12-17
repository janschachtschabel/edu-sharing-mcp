/**
 * failure-code.test.ts – one rule from an upstream failure to a code, the wait
 * a busy repository asked for, and whether a failed write may have happened.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUSY_RETRY_DEFAULT_S, failureCode, failureFields, failureStatus, isConnectionLost, isOutcomeOpen,
  retryAfterOf, writeFailureFields,
} from '../../src/services/failure-code.js';
import { isRefusal, retryAfterSuffix, upstreamErrorMessage, withNetworkCause, wroteNothing } from '../../src/repo/upstream-error.js';

const res = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, statusText: status === 503 ? 'Service Unavailable' : 'X', headers });

test('upstreamErrorMessage carries the status and a delta-seconds Retry-After, never an HTTP date', () => {
  assert.equal(upstreamErrorMessage('ngsearch', res(503, { 'retry-after': '12' })), 'ngsearch failed: 503 Service Unavailable retry-after=12');
  assert.equal(upstreamErrorMessage('ngsearch', res(503, { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' })), 'ngsearch failed: 503 Service Unavailable');
  assert.equal(retryAfterSuffix(res(500)), '');
});

test('the status is read from its position only, never from a quoted body or the wait', () => {
  assert.equal(failureStatus(new Error('ngsearch failed: 503 X retry-after=429')), 503);
  assert.equal(failureStatus(new Error('HTTP 403: at Impl.java:503')), 403);
  assert.equal(failureStatus(new Error('something at Impl.java:503')), null);
});

test('codes: busy, refusal, absence, timeout, the rest', () => {
  assert.equal(failureCode(new Error('ngsearch failed: 429 X')), 'upstream_busy');
  assert.equal(failureCode(new Error('ngsearch failed: 503 X')), 'upstream_busy');
  assert.equal(failureCode(new Error('HTTP 401')), 'forbidden');
  assert.equal(failureCode(new Error('HTTP 404')), 'not_found');
  assert.equal(failureCode(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
  assert.equal(failureCode(new Error('ngsearch failed: 500 X')), 'upstream_error');
});

test('retryAfter: the repository’s own wait, else the documented estimate, never below one second', () => {
  assert.equal(retryAfterOf(new Error('ngsearch failed: 503 X retry-after=12')), 12);
  assert.equal(retryAfterOf(new Error('ngsearch failed: 503 X')), BUSY_RETRY_DEFAULT_S);
  assert.equal(retryAfterOf(new Error('ngsearch failed: 503 X retry-after=0')), 1);
  assert.deepEqual(failureFields(new Error('ngsearch failed: 503 X retry-after=7')), { code: 'upstream_busy', retryAfter: 7 });
  assert.deepEqual(failureFields(new Error('HTTP 404')), { code: 'not_found' }, 'no wait beside any other code');
});

test('a lost connection is open, a connection never made is not', () => {
  const reset = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  assert.equal(isConnectionLost(reset), true);
  assert.equal(isConnectionLost(refused), false);
  assert.equal(isConnectionLost(new TypeError('terminated')), true);
  assert.equal(isOutcomeOpen(Object.assign(new Error('x'), { name: 'AbortError' })), true);
});

test('a failed write is closed only where nothing can have happened', () => {
  assert.deepEqual(writeFailureFields(new Error('HTTP 403: nope')), { code: 'forbidden', outcomeOpen: false });
  assert.deepEqual(writeFailureFields(new Error('HTTP 400: bad')), { code: 'upstream_error', outcomeOpen: false });
  assert.deepEqual(writeFailureFields(new Error('HTTP 500: boom')), { code: 'upstream_error', outcomeOpen: true });
  assert.deepEqual(writeFailureFields(new Error('HTTP 429')), { code: 'upstream_busy', retryAfter: BUSY_RETRY_DEFAULT_S, outcomeOpen: true });
  assert.deepEqual(writeFailureFields(Object.assign(new Error('x'), { name: 'TimeoutError' })), { code: 'timeout', outcomeOpen: true });
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  assert.deepEqual(writeFailureFields(refused), { code: 'upstream_error', outcomeOpen: false });
  assert.equal(writeFailureFields(new Error('no status at all')).outcomeOpen, true, 'unknown is the safe side');
});

test('wroteNothing and isRefusal', () => {
  assert.equal(wroteNothing(404), true);
  assert.equal(wroteNothing(429), false);
  assert.equal(wroteNothing(502), false);
  assert.equal(wroteNothing(0), false);
  assert.deepEqual([401, 403, 404, 429, 500].map(isRefusal), [true, true, true, false, false]);
});

test('a fetch failure that names its cause keeps its classification', () => {
  const named = (code: string) => withNetworkCause(Object.assign(new TypeError('fetch failed'), { cause: { code } }));
  assert.equal((named('UNABLE_TO_GET_ISSUER_CERT_LOCALLY') as Error).message, 'fetch failed (UNABLE_TO_GET_ISSUER_CERT_LOCALLY)');
  assert.equal(isConnectionLost(named('ECONNRESET')), true);
  assert.equal(isConnectionLost(named('ECONNREFUSED')), false);
  assert.deepEqual(writeFailureFields(named('UNABLE_TO_GET_ISSUER_CERT_LOCALLY')), { code: 'upstream_error', outcomeOpen: false });
  assert.equal(isConnectionLost(withNetworkCause(new TypeError('fetch failed'))), true, 'no cause: unchanged and open');
});

test('withNetworkCause names only a cause that looks like a code, and touches nothing else', () => {
  const odd = Object.assign(new TypeError('fetch failed'), { cause: { code: 'evil\ncode with spaces' } });
  assert.equal((withNetworkCause(odd) as Error).message, 'fetch failed');
  const other = new Error('ngsearch failed: 500 X');
  assert.equal(withNetworkCause(other), other);
  const named = withNetworkCause(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }));
  assert.ok(named instanceof TypeError);
  assert.deepEqual((named as { cause?: unknown }).cause, { code: 'ECONNRESET' }, 'the cause travels on');
});
