/**
 * request-id.test.ts – one id and one trace per inbound request: read from the
 * caller where it is well-formed, started here where it is not, carried by
 * every log line the request causes, and handed on to the repository — and to
 * nobody else.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  outgoingTraceHeaders, requestIdFrom, runWithRequestId, traceForRequest, traceFrom,
} from '../../src/server/request-id.js';
import { log } from '../../src/server/logger.js';
import { repoFetch } from '../../src/repo/repo-fetch.js';
import { REPOSITORY_URL } from '../../src/repo/repo-config.js';
import { installFetchMock } from '../fetchMock.js';

/** Capture the structured log lines written while `fn` runs. */
async function captureLog(fn: () => Promise<void> | void): Promise<Record<string, unknown>[]> {
  const real = process.stderr.write.bind(process.stderr);
  const lines: string[] = [];
  process.stderr.write = ((chunk: unknown) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { await fn(); } finally { process.stderr.write = real; }
  return lines.flatMap(l => l.split('\n').filter(Boolean))
    .flatMap(l => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });
}

const TRACE = '463ac35c9f6413ad48485a3953bb6124';
const SPAN = 'a2fb4a1d1a96d312';

test('requestIdFrom: a caller\'s plain token is kept, anything else replaced', () => {
  assert.equal(requestIdFrom('abc-12345'), 'abc-12345');
  assert.notEqual(requestIdFrom('short'), 'short', 'too short to tell requests apart');
  assert.notEqual(requestIdFrom(['abc-12345', 'b']), 'abc-12345', 'a repeated header is not a token');
  for (const hostile of ['a b c d e', '{"level":"error"}', 'x'.repeat(65)]) {
    assert.notEqual(requestIdFrom(hostile), hostile);
  }
  assert.match(requestIdFrom(undefined), /^[a-f0-9]{16}$/);
});

test('trace headers are read in both B3 spellings — and only when they are well-formed', () => {
  assert.deepEqual(traceFrom({ 'x-b3-traceid': TRACE, 'x-b3-spanid': SPAN, 'x-b3-sampled': '1', 'x-client-trace-id': 'chat-7f3a' }),
    { clientTraceId: 'chat-7f3a', b3: { traceId: TRACE, spanId: SPAN, sampled: '1' } });
  assert.deepEqual(traceFrom({ b3: `${TRACE}-${SPAN}-1` }), { b3: { traceId: TRACE, spanId: SPAN, sampled: '1' } });
  assert.deepEqual(traceFrom({ b3: `${TRACE.toUpperCase()}-${SPAN}` }), { b3: { traceId: TRACE, spanId: SPAN } }, 'case is normalised');
  // These go into every log line and on to the repository.
  assert.deepEqual(traceFrom({ 'x-b3-traceid': 'not-hex', 'x-b3-spanid': SPAN }), {});
  assert.deepEqual(traceFrom({ 'x-client-trace-id': 'a b\n{"level":"error"}' }), {});
  assert.deepEqual(traceFrom({ 'x-client-trace-id': ['a', 'b'] }), {}, 'a repeated header is not a token');
  assert.deepEqual(traceFrom({}), {});
});

test('a request without a trace gets one of its own; a caller\'s trace is never replaced', () => {
  const ids = { 'x-b3-traceid': 'a'.repeat(32), 'x-b3-spanid': 'b'.repeat(16) };
  const own = traceForRequest({ 'x-client-trace-id': 'chat-7f3a' });
  assert.match(own.b3?.traceId ?? '', /^[0-9a-f]{32}$/);
  assert.match(own.b3?.spanId ?? '', /^[0-9a-f]{16}$/);
  assert.equal(own.b3?.sampled, undefined, 'no sampling decision is made for anybody');
  assert.equal(own.clientTraceId, 'chat-7f3a');
  assert.notEqual(traceForRequest({}).b3?.traceId, own.b3?.traceId, 'a fresh one per request');
  assert.deepEqual(traceForRequest(ids), traceFrom(ids), 'the caller\'s trace stands');
  // B3's sampling-only form: a decision without ids is not lost.
  assert.equal(traceForRequest({ b3: '0' }).b3?.sampled, '0');
  assert.equal(traceForRequest({ 'x-b3-sampled': '1' }).b3?.sampled, '1');
  assert.equal(traceForRequest({ 'x-b3-sampled': 'yes' }).b3?.sampled, undefined);
  assert.equal(traceForRequest({ b3: 'abc-def', 'x-b3-sampled': '0' }).b3?.sampled, '0');
  assert.deepEqual(traceForRequest({ b3: '0', ...ids }).b3, { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), sampled: '0' });
  // A malformed single header beside well-formed X-B3-* is still the caller's trace.
  assert.equal(traceForRequest({ b3: 'abc-def', ...ids }).b3?.traceId, 'a'.repeat(32));
  // Debug: `d` in the single header, `X-B3-Flags: 1` in the multi form — in and out.
  assert.equal(traceForRequest({ 'x-b3-flags': '1', ...ids }).b3?.sampled, 'd');
  runWithRequestId('r2-abcdef', () => {
    const out = outgoingTraceHeaders();
    assert.equal(out['X-B3-Flags'], '1');
    assert.equal('X-B3-Sampled' in out, false, 'debug is a flag, not a sampling value');
  }, traceForRequest({ b3: 'd' }));
});

test('the log line of a request carries its id and trace; a line outside a request carries neither', async () => {
  const lines = await captureLog(() => {
    runWithRequestId('req-12345', () => log.info('x'), { clientTraceId: 'chat-7f3a', b3: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } });
    runWithRequestId('req-67890', () => log.info('y'));
    log.info('z');
  });
  const [withTrace, without, outside] = lines;
  assert.deepEqual([withTrace!['req'], withTrace!['trace_id'], withTrace!['span_id'], withTrace!['client_trace_id']],
    ['req-12345', 'a'.repeat(32), 'b'.repeat(16), 'chat-7f3a']);
  assert.equal(without!['req'], 'req-67890');
  assert.equal('trace_id' in without!, false, 'nothing is invented for a scope that names no trace');
  assert.equal('req' in outside!, false, 'startup, timer and stdio lines carry no id');
});

test('a field cannot overwrite the request id of its line', async () => {
  const [line] = await captureLog(() => runWithRequestId('req-12345', () => log.info('x', { req: 'forged', trace_id: 'forged' }),
    { b3: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }));
  assert.deepEqual([line!['req'], line!['trace_id']], ['req-12345', 'a'.repeat(32)]);
});

test('the trace is handed on to the REPOSITORY as a child span — and to nobody else', async () => {
  const mock = installFetchMock(() => ({ json: {} }));
  const sent = (i: number) => new Headers((mock.calls[i]!.init?.headers ?? {}) as HeadersInit);
  try {
    await runWithRequestId('req-12345', async () => {
      await repoFetch(`${REPOSITORY_URL}/rest/x`);
      await repoFetch('https://de.wikipedia.org/x');
    }, { clientTraceId: 'chat-7f3a', b3: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), sampled: '1' } });
    const repo = sent(0);
    assert.equal(repo.get('x-client-trace-id'), 'chat-7f3a');
    assert.equal(repo.get('x-b3-traceid'), 'a'.repeat(32), 'the same trace');
    assert.equal(repo.get('x-b3-parentspanid'), 'b'.repeat(16), 'the caller\'s span is the parent');
    assert.match(repo.get('x-b3-spanid') ?? '', /^[0-9a-f]{16}$/);
    assert.notEqual(repo.get('x-b3-spanid'), 'b'.repeat(16), 'a span of its own');
    assert.equal(repo.get('x-b3-sampled'), '1');
    const other = sent(1);
    assert.equal(other.get('x-client-trace-id'), null);
    assert.equal(other.get('x-b3-traceid'), null);

    await repoFetch(`${REPOSITORY_URL}/rest/y`);
    assert.equal(sent(2).get('x-b3-traceid'), null, 'outside a request nothing is sent');
    assert.deepEqual(outgoingTraceHeaders(), {});
  } finally { mock.restore(); }
});

test('a trace header the caller of repoFetch set itself is not overwritten', async () => {
  const mock = installFetchMock(() => ({ json: {} }));
  try {
    await runWithRequestId('req-12345', () => repoFetch(`${REPOSITORY_URL}/rest/x`, { headers: { 'X-B3-TraceId': 'c'.repeat(32) } }),
      { b3: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } });
    assert.equal(new Headers(mock.calls[0]!.init?.headers as HeadersInit).get('x-b3-traceid'), 'c'.repeat(32));
  } finally { mock.restore(); }
});
