/**
 * bapi-jobs.test.ts – the b-api's job surface, reached through the
 * repository's proxy (`{repository}/rest/bapi/**`) as the signed-in person.
 *
 * The wire shapes pinned here were measured on staging on 2026-11-17 on the
 * release line and follow the b-api team's description of the job surface:
 * 202 with `jobId`, the status words, 404 for an unknown or foreign job, 409
 * for a finished one, 429 with `Retry-After`. A test against a fake proves
 * what we SEND; `tests/live/bapi-flows.test.ts` measures what 12.0 answers.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import {
  allowedFlows, cancelFlow, droppedFlowNames, failureFrom, flowStatus, isJobPath, listFlows, mapJobStatus,
  MAX_ANSWER_BYTES, startFlow,
} from '../../../src/services/bapi/jobs.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

const USER: RepoCredential = { header: 'Basic dXNlcjpwdw==', label: 'maria', source: 'user' };
const SERVICE: RepoCredential = { header: 'Basic c2VydmljZTpwdw==', label: 'dienst', source: 'service' };
const FLOW = 'example.ns/node-metadata-write';

const headersOf = (init?: RequestInit) => new Headers(init?.headers);

/** Set environment variables for one test; `undefined` removes one. Restored afterwards. */
function env(t: { after: (fn: () => void) => void }, vars: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(vars)) {
    const before = process.env[k];
    t.after(() => { if (before === undefined) delete process.env[k]; else process.env[k] = before; });
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

test('only the four calls of the job surface are ever made — method and path together', () => {
  const ok: Array<['GET' | 'POST' | 'DELETE', string]> = [
    ['GET', '/api/v1/jobs/flows'], ['POST', `/api/v1/jobs/flows/${FLOW}`], ['GET', '/api/v1/jobs/abc-123?details=true'],
    ['GET', '/api/v1/jobs/abc-123'], ['DELETE', '/api/v1/jobs/abc-123'],
  ];
  for (const [m, p] of ok) assert.equal(isJobPath(m, p), true, `${m} ${p}`);
  const wrongMethod: Array<['GET' | 'POST' | 'DELETE', string]> = [
    ['DELETE', '/api/v1/jobs/flows'], ['POST', '/api/v1/jobs/flows'], ['GET', `/api/v1/jobs/flows/${FLOW}`],
    ['DELETE', `/api/v1/jobs/flows/${FLOW}`], ['POST', '/api/v1/jobs/abc-123'], ['DELETE', '/api/v1/jobs/abc-123?details=true'],
  ];
  for (const [m, p] of wrongMethod) assert.equal(isJobPath(m, p), false, `${m} ${p}`);
  for (const bad of ['/api/v1/llm/openai/models', '/api/v1/jobs/flows/a/b/c', '/api/v1/jobs/x/files/y', '/api/v1/jobs/..',
    '/api/v1/jobs/.', '/api/v1/jobs/a..b', '/api/v1/jobs/flows/../x', '/api/v1/jobs/flows/a/..', '/api/v1/jobs/flows/./x',
    '/api/v1/edu-sharing/repo/node/v1/nodes/-home-/x/metadata', '/api/v1/jobs/a%2Fb', '/api/v1/jobs/']) {
    for (const m of ['GET', 'POST', 'DELETE'] as const) assert.equal(isJobPath(m, bad), false, `${m} ${bad}`);
  }
});

test('BAPI_FLOWS: comma-separated names; anything else is ignored, and unset or empty is none', (t) => {
  env(t, { BAPI_FLOWS: ` ${FLOW} , kaputt, a/b/c, other.ns/flow-1 ` });
  assert.deepEqual([...allowedFlows()], [FLOW, 'other.ns/flow-1']);
  assert.equal(droppedFlowNames(), 2, 'what is dropped is counted, for the start-up warning');
  for (const off of [undefined, '', '  ', 'none']) {
    env(t, { BAPI_FLOWS: off });
    assert.deepEqual([...allowedFlows()], [], `${JSON.stringify(off)}: no flow named in code, none by default`);
  }
});

test('the status words map to five states; one the b-api does not document is "unknown", never "running"', () => {
  for (const s of ['QUEUED', 'RUNNING', 'CREATED', 'PAUSED', 'RESTARTED', 'RETRYING', 'KILLING']) assert.equal(mapJobStatus(s), 'running', s);
  for (const s of ['SUCCEEDED', 'SUCCESS', 'WARNING']) assert.equal(mapJobStatus(s), 'succeeded', s);
  assert.equal(mapJobStatus('FAILED'), 'failed');
  assert.equal(mapJobStatus('CANCELLED'), 'cancelled');
  assert.equal(mapJobStatus('KILLED'), 'cancelled');
  assert.equal(mapJobStatus('SOMETHING_NEW'), 'unknown');
});

test('refusals of the b-api become reasons, with its own code and the wait', () => {
  assert.deepEqual(failureFrom({ status: 429, body: {}, retryAfter: 17 }, 'unknown_job'),
    { ok: false, status: 429, reason: 'rate_limited', retryAfter: 17 });
  assert.equal(failureFrom({ status: 400, body: { error: 'EDU_USER_REQUIRED' } }, 'unknown_job').reason, 'edu_user_required');
  assert.equal(failureFrom({ status: 400, body: { message: 'x' } }, 'unknown_job').reason, 'bad_inputs');
  const forbidden = failureFrom({ status: 403, body: { error: { code: 'LEGACY_HEADERS' } } }, 'unknown_job');
  assert.equal(forbidden.reason, 'rejected');
  assert.equal(forbidden.code, 'LEGACY_HEADERS');
  assert.equal(failureFrom({ status: 401, body: null }, 'unknown_job').reason, 'rejected');
  assert.equal(failureFrom({ status: 404, body: null }, 'unknown_job').reason, 'unknown_job');
  assert.equal(failureFrom({ status: 404, body: null }, 'not_allowed').reason, 'not_allowed');
  assert.equal(failureFrom({ status: 502, body: null }, 'unknown_job').reason, 'upstream_error');
});

test('a start goes to the repository\'s proxy as the person: her login, DisableGuest, nothing claimed', async (t) => {
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => ({ status: 202, json: { jobId: 'job-1' } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const started = await startFlow(FLOW, { node_ids: ['n1'], language: 'de' });
  assert.deepEqual(started, { ok: true, jobId: 'job-1' });
  assert.equal(mock.calls.length, 1);
  const { url, init } = mock.calls[0]!;
  assert.match(url, new RegExp(`/rest/bapi/api/v1/jobs/flows/${FLOW.replace('.', '\\.')}$`));
  assert.equal(init?.method, 'POST');
  assert.deepEqual(JSON.parse(String(init?.body)), { node_ids: ['n1'], language: 'de' });
  const h = headersOf(init);
  assert.equal(h.get('authorization'), USER.header, 'the person\'s own login, on the repository host');
  assert.equal(h.get('disableguest'), 'true', 'a dead login must not continue as the guest');
  assert.equal(h.get('x-api-key'), null);
  assert.equal([...h.keys()].some(k => k.startsWith('x-edu-')), false);
});

test('without a personal login nothing is called: not the shared account, not anonymously', async (t) => {
  const mock = installFetchMock(() => ({ status: 202, json: { jobId: 'job-1' } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  for (const cred of [SERVICE, null]) {
    setServiceCredentialForTest(cred);
    assert.deepEqual(await startFlow(FLOW, {}), { ok: false, reason: 'login_required' });
    assert.deepEqual(await listFlows(), { ok: false, reason: 'login_required' });
    assert.deepEqual(await flowStatus('job-1'), { ok: false, reason: 'login_required' });
    assert.deepEqual(await cancelFlow('job-1'), { ok: false, reason: 'login_required' });
  }
  assert.equal(mock.calls.length, 0);
});

test('a start the b-api did not clearly accept or refuse is OPEN, a 4xx started nothing', async (t) => {
  setServiceCredentialForTest(USER);
  let answer: MockResult = { status: 500, json: {} };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const r500 = await startFlow(FLOW, {});
  assert.equal(!r500.ok && 'open' in r500 && r500.open, true, '5xx: a job may run');
  answer = { status: 202, json: {} };
  const noId = await startFlow(FLOW, {});
  assert.equal(!noId.ok && 'open' in noId && noId.open, true, 'accepted without an id: a job may run');
  answer = { status: 400, json: { error: 'EDU_USER_REQUIRED' } };
  const r400 = await startFlow(FLOW, {});
  assert.equal(!r400.ok && r400.reason, 'edu_user_required');
  assert.equal(!r400.ok && 'open' in r400, false, 'a 4xx is no open outcome');
  answer = { status: 429, json: {}, headers: { 'Retry-After': '30' } };
  const r429 = await startFlow(FLOW, {});
  assert.equal(!r429.ok && r429.retryAfter, 30);
  assert.equal(!r429.ok && r429.reason, 'rate_limited');
  assert.equal(!r429.ok && 'open' in r429 && r429.open, true, 'busy is no verdict (wroteNothing): a job may run');
});

test('status: mapped state, outputs only when finished and bounded, files without their download link', async (t) => {
  setServiceCredentialForTest(USER);
  let answer: MockResult = { json: { status: 'RUNNING' } };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const running = await flowStatus('job-1');
  assert.equal(running.ok && running.state, 'running');
  assert.match(mock.calls[0]!.url, /\/rest\/bapi\/api\/v1\/jobs\/job-1\?details=true$/);
  answer = { json: { status: 'SUCCEEDED', warnings: false, outputs: { report: [{ nodeId: 'n1', status: 'OK' }] },
    files: [{ name: 'a.json', size: 3, outputId: 'o1', available: true, downloadUrl: 'https://x/secret' }] } };
  const done = await flowStatus('job-1');
  assert.ok(done.ok);
  if (!done.ok) return;
  assert.deepEqual(done.outputs, { report: [{ nodeId: 'n1', status: 'OK' }] });
  assert.deepEqual(done.files, [{ outputId: 'o1', name: 'a.json', size: 3, available: true }]);
  assert.equal(JSON.stringify(done).includes('downloadUrl'), false);
  answer = { json: { status: 'SUCCEEDED', outputs: { report: 'x'.repeat(1024 * 1024 + 10) } } };
  const big = await flowStatus('job-1');
  assert.equal(big.ok && big.truncated, true);
  assert.equal(big.ok && 'outputs' in big, false);
  answer = { json: { status: 'RUNNING', outputs: { partial: 1 } } };
  const early = await flowStatus('job-1');
  assert.equal(early.ok && 'outputs' in early, false, 'no outputs before success');
  answer = { status: 404, json: { error: 'Job not found' } };
  const unknown = await flowStatus('job-1');
  assert.equal(!unknown.ok && unknown.reason, 'unknown_job');
});

test('status of a flow with loops: progress counts and per-iteration states, numbers and codes only', async (t) => {
  // b-api documentation 2026-11-18: `progress` {started, running, succeeded,
  // warning, failed}; with `details=true` also `iterations` [{index, status,
  // error.code}], at most 200 (then a sample; the total is progress.started).
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => ({ json: { status: 'RUNNING', warnings: true,
    progress: { started: 4, running: 1, succeeded: 1, warning: 0, failed: 1, extra: 'x' },
    iterations: [
      { index: 0, status: 'SUCCEEDED', value: 'never passed on' },
      { index: 1, status: 'FAILED', error: { code: 'WRITE_FAILED', message: 'not passed on either' } },
      { index: 2, status: 'RUNNING' },
      { index: 'x', status: 'SUCCEEDED' },
      { index: 3, status: 'WARNING' },
    ] } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const s = await flowStatus('job-1');
  assert.ok(s.ok);
  if (!s.ok) return;
  assert.deepEqual(s.progress, { started: 4, running: 1, succeeded: 1, warning: 0, failed: 1 });
  // Numbers per state only — no index, no value, no code (team's plan, 18.11.).
  assert.deepEqual(s.iterations, { running: 1, succeeded: 2, warning: 1, failed: 1, cancelled: 0 });
  assert.equal('iterationsSampled' in s, false, 'every started iteration is in the list');
  assert.equal(JSON.stringify(s).includes('never passed on'), false);
  assert.equal(JSON.stringify(s).includes('WRITE_FAILED'), false);
});

test('a sampled iteration list (over 200) says so', async (t) => {
  setServiceCredentialForTest(USER);
  const iterations = Array.from({ length: 200 }, (_, i) => ({ index: i, status: 'SUCCEEDED' }));
  const mock = installFetchMock(() => ({ json: { status: 'RUNNING', progress: { started: 450, running: 250, succeeded: 200, warning: 0, failed: 0 }, iterations } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const s = await flowStatus('job-1');
  assert.equal(s.ok && s.iterationsSampled, true);
});

test('cancel: 2xx cancelled, 409 already finished, 404 unknown (or another person\'s)', async (t) => {
  setServiceCredentialForTest(USER);
  let status = 202;
  const mock = installFetchMock(() => ({ status, json: {} }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  assert.deepEqual(await cancelFlow('job-1'), { ok: true, outcome: 'cancelled' });
  assert.equal(mock.calls[0]!.init?.method, 'DELETE');
  status = 409;
  assert.deepEqual(await cancelFlow('job-1'), { ok: true, outcome: 'already_finished' });
  status = 404;
  assert.deepEqual(await cancelFlow('job-1'), { ok: true, outcome: 'unknown_job' });
});

test('the flow list is cut to BAPI_FLOWS and to active flows', async (t) => {
  setServiceCredentialForTest(USER);
  env(t, { BAPI_FLOWS: `${FLOW},x.y/inactive` });
  const mock = installFetchMock(() => ({ json: [
    { namespace: 'example.ns', flowId: 'node-metadata-write', description: 'schreibt', inputSchema: { type: 'object' }, active: true },
    { namespace: 'x.y', flowId: 'inactive', active: false },
    { namespace: 'other', flowId: 'not-listed', active: true },
  ] }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const l = await listFlows();
  assert.ok(l.ok);
  assert.deepEqual(l.ok && l.flows.map(f => f.flow), [FLOW]);
});

test('a status answer past the read bound is not read whole — the state is "not readable", said with a code', async (t) => {
  setServiceCredentialForTest(USER);
  env(t, { BAPI_FLOWS: FLOW });
    // A body past the bound: the answer is cut and never parsed.
  const big = JSON.stringify({ status: 'SUCCESS', outputs: { report: 'x'.repeat(MAX_ANSWER_BYTES) } });
  const mock = installFetchMock(() => ({ text: big, headers: { 'content-type': 'application/json' } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const s = await flowStatus('job-big');
  assert.equal(s.ok, false);
  assert.equal(!s.ok && s.reason, 'upstream_error');
  assert.equal(!s.ok && s.code, 'answer_too_large');
});

/** A Response whose body arrives in the given chunks; `cancelled` says whether the reader gave up. */
function chunked(chunks: Uint8Array[], status = 200): { response: Response; cancelled: () => boolean } {
  let i = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) { if (i < chunks.length) c.enqueue(chunks[i++]!); else c.close(); },
    cancel() { cancelled = true; },
  });
  return { response: new Response(body, { status, headers: { 'content-type': 'application/json' } }), cancelled: () => cancelled };
}

/** A JSON status body of exactly `size` bytes. */
function statusOfSize(size: number): string {
  const head = '{"status":"RUNNING","pad":"';
  return `${head}${'x'.repeat(size - head.length - 2)}"}`;
}

test('the read bound: exactly at it is read; one byte past it is not — and the stream is let go', async (t) => {
  setServiceCredentialForTest(USER);
    const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; setServiceCredentialForTest(null); });
  const at = Buffer.from(statusOfSize(MAX_ANSWER_BYTES));
  assert.equal(at.byteLength, MAX_ANSWER_BYTES);
  globalThis.fetch = (async () => chunked([at.subarray(0, 1000), at.subarray(1000)]).response) as typeof fetch;
  const ok = await flowStatus('job-edge');
  assert.equal(ok.ok && ok.state, 'running', 'exactly at the bound is still read');
  const past = Buffer.from(statusOfSize(MAX_ANSWER_BYTES + 1));
  const big = chunked([past.subarray(0, MAX_ANSWER_BYTES), past.subarray(MAX_ANSWER_BYTES), Buffer.from('never read')]);
  globalThis.fetch = (async () => big.response) as typeof fetch;
  const cut = await flowStatus('job-edge');
  assert.equal(!cut.ok && cut.code, 'answer_too_large');
  assert.equal(big.cancelled(), true, 'the rest of the body is not read');
});

test('a character split across chunks arrives whole', async (t) => {
  setServiceCredentialForTest(USER);
    const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; setServiceCredentialForTest(null); });
  const bytes = Buffer.from(JSON.stringify({ status: 'SUCCESS', outputs: { price: '5 €' } }));
  const at = bytes.indexOf(0xe2);
  globalThis.fetch = (async () => chunked([bytes.subarray(0, at + 1), bytes.subarray(at + 1)]).response) as typeof fetch;
  const s = await flowStatus('job-euro');
  assert.deepEqual(s.ok && s.outputs, { price: '5 €' });
});

test('past the read bound: a known HTTP status keeps its meaning; list and start say the bound', async (t) => {
  setServiceCredentialForTest(USER);
  env(t, { BAPI_FLOWS: FLOW });
    const huge = 'x'.repeat(MAX_ANSWER_BYTES + 10);
  let answer: MockResult = { status: 429, text: huge, headers: { 'retry-after': '7' } };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const busy = await flowStatus('job-busy');
  assert.equal(!busy.ok && busy.reason, 'rate_limited', 'a 429 stays a 429 however long its body');
  assert.equal(!busy.ok && busy.retryAfter, 7);
  answer = { text: huge };
  const list = await listFlows();
  assert.equal(!list.ok && list.code, 'answer_too_large');
  answer = { status: 202, text: huge };
  const start = await startFlow(FLOW, { node_ids: ['n1'] });
  assert.equal(!start.ok && 'open' in start && start.open, true, 'accepted without a readable jobId: open');
  assert.equal(!start.ok && start.code, 'answer_too_large');
  answer = { status: 429, text: huge, headers: { 'retry-after': '3' } };
  const busyStart = await startFlow(FLOW, { node_ids: ['n1'] });
  assert.equal(!busyStart.ok && busyStart.reason, 'rate_limited', 'a busy start stays busy');
  assert.equal(!busyStart.ok && busyStart.code, undefined, 'and is not called too large');
});

test('a flow list that is not a list says nothing about what is released', async (t) => {
  setServiceCredentialForTest(USER);
  env(t, { BAPI_FLOWS: FLOW });
  const mock = installFetchMock(() => ({ json: { flows: 'kaputt' } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const l = await listFlows();
  assert.equal(!l.ok && l.reason, 'upstream_error');
});

test('start-up: a misspelt BAPI_FLOWS is said, with a count and never the list', async (t) => {
  const { log } = await import('../../../src/server/logger.js');
  const { logFlowConfig } = await import('../../../src/services/bapi/jobs.js');
  const seen: Array<{ msg: string; meta?: Record<string, unknown> }> = [];
  t.mock.method(log, 'warn', (msg: string, meta?: Record<string, unknown>) => { seen.push({ msg, meta }); });
  t.mock.method(log, 'info', () => undefined);
  logFlowConfig(`${FLOW}, geheim-kaputt`);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.meta?.['dropped'], 1);
  assert.doesNotMatch(JSON.stringify(seen), /geheim-kaputt/);
  logFlowConfig(FLOW);
  assert.equal(seen.length, 1, 'a clean list warns about nothing');
});
