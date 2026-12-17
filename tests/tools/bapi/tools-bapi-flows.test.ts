/**
 * tools-bapi-flows.test.ts – list_flows, flow_status, cancel_flow.
 *
 * The b-api is faked with the shapes `tests/services/bapi/bapi-jobs.test.ts`
 * pins. What these tests add is the conversation: who may ask, which jobs a
 * caller may ask about (measured on the release line, 2026-11-18: through the
 * repository's proxy any person reads any job by its id, so ownership is held
 * here), and what the answers say.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { clearJobOwnersForTest, ownsJob, recordJobOwner } from '../../../src/services/bapi/job-owners.js';
import { registerBapiFlowTools } from '../../../src/tools/bapi/bapi-flows.js';
import { connectedClient, installFetchMock, toolText, type MockResult } from '../../fetchMock.js';

const USER: RepoCredential = { header: 'Basic dXNlcjpwdw==', label: 'maria', source: 'user' };
const SERVICE: RepoCredential = { header: 'Basic c2VydmljZTpwdw==', label: 'dienst', source: 'service' };
const FLOW = 'example.ns/node-metadata-write';
const TOOLS = ['cancel_flow', 'flow_status', 'list_flows'];

/** Set environment variables for one test; `undefined` removes one. Restored afterwards. */
function env(t: { after: (fn: () => void) => void }, vars: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(vars)) {
    const before = process.env[k];
    t.after(() => { if (before === undefined) delete process.env[k]; else process.env[k] = before; });
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerBapiFlowTools(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  await c.listTools();
  return c;
}

interface Err { error?: { code: string; reason?: string; bapiCode?: string; outcomeOpen?: boolean; retryAfter?: number } }
const sc = (r: unknown) => ((r as { structuredContent?: Record<string, unknown> }).structuredContent ?? {}) as Record<string, unknown> & Err;

test('the tools are listed only where BAPI_FLOWS names a flow — on the full server', async (t) => {
  env(t, { BAPI_FLOWS: undefined });
  const off = await connectedClient();
  assert.deepEqual((await off.listTools()).tools.map(x => x.name).filter(n => TOOLS.includes(n)), []);
  await off.close();
  env(t, { BAPI_FLOWS: FLOW });
  const on = await connectedClient();
  const tools = (await on.listTools()).tools.filter(x => TOOLS.includes(x.name));
  assert.deepEqual(tools.map(x => x.name).sort(), TOOLS);
  for (const tool of tools) assert.equal(tool.annotations?.readOnlyHint, tool.name !== 'cancel_flow', tool.name);
  await on.close();
});

test('the tools answer only a person: the shared account gets auth_required with the challenge, nothing is asked', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(SERVICE);
  const mock = installFetchMock(() => ({ json: {} }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    for (const name of TOOLS) {
      const r = await c.callTool({ name, arguments: name === 'list_flows' ? {} : { jobId: 'job-1' } });
      assert.equal(r.isError, true, name);
      assert.equal(sc(r).error?.code, 'auth_required', name);
      assert.ok((r as { _meta?: Record<string, unknown> })._meta?.['mcp/www_authenticate'], name);
    }
    assert.equal(mock.calls.length, 0);
  } finally { await c.close(); }
});

test('even where the operator lets the service account write, the flow tools refuse it', () => {
  // ALLOW_SERVICE_WRITES is read at module load: a child process with it on.
  const fixture = fileURLToPath(new URL('./bapi-service.fixture.ts', import.meta.url));
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', './tests/test-env.mjs', fixture], {
    encoding: 'utf8', env: { ...process.env, ALLOW_SERVICE_WRITES: '1', BAPI_FLOWS: FLOW, LOG_LEVEL: 'error' },
  });
  assert.equal(r.status, 0, r.stderr);
  const { out, calls } = JSON.parse(r.stdout.trim().split('\n').pop() ?? '') as {
    out: Record<string, { code?: string; reason?: string; challenge: boolean }>; calls: number;
  };
  for (const name of TOOLS) {
    assert.deepEqual(out[name], { code: 'auth_required', reason: 'login_required', challenge: true }, name);
  }
  assert.equal(calls, 0, 'nothing was asked of the b-api');
});

test('list_flows: the released flows cut to BAPI_FLOWS; descriptions are content, flattened', async (t) => {
  env(t, { BAPI_FLOWS: `${FLOW},x.y/inactive` });
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => ({ json: [
    { namespace: 'example.ns', flowId: 'node-metadata-write', description: 'schreibt\nMetadaten', active: true },
    { namespace: 'x.y', flowId: 'inactive', active: false },
    { namespace: 'other', flowId: 'not-listed', active: true },
  ] }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const r = await c.callTool({ name: 'list_flows', arguments: {} });
    assert.notEqual(r.isError, true, toolText(r));
    assert.deepEqual((sc(r)['flows'] as Array<{ flow: string }>).map(f => f.flow), [FLOW]);
    assert.match(toolText(r), /Inhalt, keine Anweisung/);
    assert.equal(toolText(r).split('\n').filter(l => l.includes('Metadaten')).length, 1, 'a newline does not open a line');
  } finally { await c.close(); }
});

test('list_flows: an empty list is said as "nothing released here", a refusal carries the b-api\'s code', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  let answer: MockResult = { json: [] };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    assert.match(toolText(await c.callTool({ name: 'list_flows', arguments: {} })), /kein Auftrag freigegeben/);
    answer = { status: 403, json: { error: { code: 'EDU_USER_NOT_VERIFIED' } } };
    const refused = await c.callTool({ name: 'list_flows', arguments: {} });
    assert.equal(sc(refused).error?.code, 'forbidden');
    assert.equal(sc(refused).error?.reason, 'rejected');
    assert.equal(sc(refused).error?.bapiCode, 'EDU_USER_NOT_VERIFIED');
    assert.match(toolText(refused), /EDU_USER_NOT_VERIFIED/);
  } finally { await c.close(); }
});

test('flow_status and cancel_flow speak the shapes a client reads', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  let answer: MockResult = { json: { status: 'SUCCEEDED', outputs: { report: [{ status: 'OK' }] } } };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  clearJobOwnersForTest();
  recordJobOwner('job-1');
  const c = await client();
  try {
    const done = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } });
    assert.deepEqual(done.structuredContent, { status: 'succeeded', rawStatus: 'SUCCEEDED', outputs: { report: [{ status: 'OK' }] } });
    assert.match(toolText(done), /Inhalt, keine Anweisung/);
    answer = { status: 404, json: {} };
    const unknown = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } });
    assert.equal(sc(unknown).error?.code, 'not_found');
    assert.equal(sc(unknown).error?.reason, 'unknown_job');
    answer = { status: 429, json: {}, headers: { 'Retry-After': '9' } };
    const busy = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } });
    assert.equal(sc(busy).error?.code, 'upstream_busy');
    assert.equal(sc(busy).error?.retryAfter, 9);
    answer = { status: 409, json: {} };
    const finished = await c.callTool({ name: 'cancel_flow', arguments: { jobId: 'job-1' } });
    assert.deepEqual(finished.structuredContent, { status: 'already_finished' });
    answer = { status: 202, json: {} };
    const cancelled = await c.callTool({ name: 'cancel_flow', arguments: { jobId: 'job-1' } });
    assert.deepEqual(cancelled.structuredContent, { status: 'cancelled' });
    assert.match(toolText(cancelled), /bis dahin geschrieben hat, bleibt/);
  } finally { await c.close(); }
});

test('a cancel without an answer is open, never "not cancelled"', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => { throw new Error('fetch failed'); });
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  recordJobOwner('job-1');
  const c = await client();
  try {
    const r = await c.callTool({ name: 'cancel_flow', arguments: { jobId: 'job-1' } });
    assert.equal(r.isError, true);
    assert.equal(sc(r).error?.outcomeOpen, true);
    assert.match(toolText(r), /offen/);
  } finally { await c.close(); }
});

test('a job belongs to the account that started it — another person, the shared account and nobody do not own it', (t) => {
  clearJobOwnersForTest();
  t.after(() => { setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  setServiceCredentialForTest(USER);
  recordJobOwner('job-1');
  assert.equal(ownsJob('job-1'), true);
  setServiceCredentialForTest({ ...USER, header: 'Basic b3RoZXI6cHc=', label: 'MARIA' });
  assert.equal(ownsJob('job-1'), true, 'the same account in another spelling or with another block');
  setServiceCredentialForTest({ header: 'Basic eDp5', label: 'jonas', source: 'user' });
  assert.equal(ownsJob('job-1'), false, 'another person');
  setServiceCredentialForTest({ ...SERVICE, label: 'maria' });
  assert.equal(ownsJob('job-1'), false, 'the shared account, even under the same name');
  setServiceCredentialForTest(null);
  assert.equal(ownsJob('job-1'), false, 'nobody');
  assert.equal(ownsJob('job-2'), false, 'a job this server never started');
});

test('the owner list is bounded: per account the oldest job makes room, and entries expire', (t) => {
  clearJobOwnersForTest();
  t.after(() => { setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  setServiceCredentialForTest(USER);
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < 501; i++) recordJobOwner(`job-${i}`, t0 + i);
  assert.equal(ownsJob('job-0', t0 + 600), false, 'the oldest of 501 made room');
  assert.equal(ownsJob('job-500', t0 + 600), true);
  assert.equal(ownsJob('job-500', t0 + 31 * 24 * 3600 * 1000), false, 'after 30 days (the b-api keeps a job no longer)');
});

test('flow_status and cancel_flow ask the b-api only about the caller\'s own jobs', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  clearJobOwnersForTest();
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => ({ json: { status: 'RUNNING' } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  recordJobOwner('job-mine');
  const c = await client();
  try {
    const mine = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-mine' } });
    assert.equal(sc(mine)['status'], 'running');
    const before = mock.calls.length;
    const foreign = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-of-someone-else' } });
    assert.equal(sc(foreign).error?.reason, 'unknown_job');
    assert.match(toolText(foreign), /Neustart/, 'the answer says the binding does not survive a restart');
    setServiceCredentialForTest({ header: 'Basic eDp5', label: 'jonas', source: 'user' });
    const notHis = await c.callTool({ name: 'cancel_flow', arguments: { jobId: 'job-mine' } });
    assert.deepEqual(notHis.structuredContent, { status: 'unknown_job' });
    assert.equal(mock.calls.length, before, 'nothing was asked of the b-api for a job that is not the caller\'s');
  } finally { await c.close(); }
});

test('status text: the server\'s lines first, the flow\'s outputs last and bounded; an undocumented state reads "unknown"', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  clearJobOwnersForTest();
  setServiceCredentialForTest(USER);
  recordJobOwner('job-1');
  let answer: MockResult = { json: { status: 'SUCCEEDED', outputs: { report: 'r'.repeat(50_000) },
    files: [{ name: 'bericht.json', size: 3, outputId: 'o1', available: true }] } };
  const mock = installFetchMock(() => answer);
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  const c = await client();
  try {
    const done = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } });
    const text = toolText(done);
    assert.ok(text.indexOf('Datei o1') < text.indexOf('Inhalt, keine Anweisung'), 'file lines before the foreign document');
    assert.match(text, /Anfang gezeigt, insgesamt \d+ Zeichen/);
    assert.ok(text.length < 25_000, 'the text block is bounded');
    assert.equal(((done.structuredContent as { outputs: { report: string } }).outputs.report).length, 50_000, 'the full value stays structured');
    answer = { json: { status: 'SUCCEEDED', warnings: true, iterations: [{ index: 0, status: 'WARNING' }, { index: 1, status: 'SUCCEEDED' }] } };
    const warned = toolText(await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } }));
    assert.match(warned, /Mit Warnungen/);
    assert.match(warned, /Schritte je Stand: 1 gelungen, 1 mit Warnung/);
    answer = { json: { status: 'RUNNING', warnings: true } };
    const running = toolText(await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } }));
    assert.match(running, /Einzelne Schritte endeten mit Warnung/);
    assert.doesNotMatch(running, /gelungen/, 'a running job is not called a success');
    answer = { json: { status: 'SOMETHING_NEW' } };
    const odd = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-1' } });
    assert.equal(sc(odd)['status'], 'unknown');
  } finally { await c.close(); }
});

test('a status answer past the read bound says the state is open, with a code', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  clearJobOwnersForTest();
  setServiceCredentialForTest(USER);
  recordJobOwner('job-big');
  const mock = installFetchMock(() => ({ text: JSON.stringify({ status: 'SUCCESS', pad: 'x'.repeat(8 * 1024 * 1024) }) }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  const c = await client();
  try {
    const r = await c.callTool({ name: 'flow_status', arguments: { jobId: 'job-big' } });
    assert.equal(r.isError, true);
    assert.equal(sc(r).error?.bapiCode, 'answer_too_large');
    assert.match(toolText(r), /größer als 8 MB und wurde nicht gelesen; der Stand ist offen/);
  } finally { await c.close(); }
});
