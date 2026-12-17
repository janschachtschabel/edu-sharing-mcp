/**
 * tools-bapi-start-flow.test.ts – start_flow and the checks before
 * node-metadata-write.
 *
 * The preview is the release line's (decision E1): the flow, the language and
 * every record by id and title, and ONE sentence that these fields are
 * replaced, each change a new version — no field list, because the values do
 * not exist before the flow runs. Another released flow shows its raw inputs
 * and the key binds them by their hash.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { clearJobOwnersForTest, ownsJob } from '../../../src/services/bapi/job-owners.js';
import { checkNodes, NODE_METADATA_WRITE, parseInputs } from '../../../src/services/bapi/node-metadata-write.js';
import { registerBapiFlowTools } from '../../../src/tools/bapi/bapi-flows.js';
import { connectedClient, installFetchMock, toolText, type MockResult } from '../../fetchMock.js';

const USER: RepoCredential = { header: 'Basic dXNlcjpwdw==', label: 'maria', source: 'user' };
const FLOW = NODE_METADATA_WRITE;
const TOOL = 'start_flow';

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

function repository(nodes: Record<string, MockResult>) {
  return (url: string): MockResult => {
    const m = /\/nodes\/-home-\/([^/]+)\/metadata/.exec(url);
    if (m && nodes[m[1]!]) return nodes[m[1]!]!;
    return { status: 404, json: {} };
  };
}
const record = (id: string, title: string, extra: Record<string, unknown> = {}): MockResult => ({ json: { node: {
  ref: { id }, type: 'ccm:io', aspects: [], access: ['Read', 'Write'], properties: { 'cclom:title': [title] }, ...extra,
} } });

interface Err { error?: { code: string; reason?: string; outcomeOpen?: boolean; retryAfter?: number; problems?: unknown } }
const sc = (r: unknown) => ((r as { structuredContent?: Record<string, unknown> }).structuredContent ?? {}) as Record<string, unknown> & Err;
const tokenFrom = (text: string): string | null => /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(text)?.[1] ?? null;

async function previewThenConfirm(c: Client, args: Record<string, unknown>) {
  const preview = await c.callTool({ name: TOOL, arguments: args });
  const token = tokenFrom(toolText(preview));
  assert.ok(token, `a key was expected: ${toolText(preview)}`);
  return { preview, token, confirmed: await c.callTool({ name: TOOL, arguments: { ...args, confirmToken: token } }) };
}

// ── the checks ───────────────────────────────────────────────────────────────

test('node-metadata-write takes 1–50 distinct ids and de/en, nothing else', () => {
  assert.equal(parseInputs({ node_ids: ['a1'] }).ok, true);
  assert.equal(parseInputs({ node_ids: [] }).ok, false);
  assert.equal(parseInputs({ node_ids: Array.from({ length: 51 }, (_, i) => `n${i}`) }).ok, false);
  assert.equal(parseInputs({ node_ids: ['a1', 'a1'] }).ok, false);
  assert.equal(parseInputs({ node_ids: ['a1'], language: 'fr' }).ok, false);
  assert.equal(parseInputs({ node_ids: ['a1'], extra: 1 }).ok, false);
  assert.equal(parseInputs({ node_ids: ['a/../b'] }).ok, false);
  const ok = parseInputs({ node_ids: ['a1'] });
  assert.equal(ok.ok && ok.language, 'de');
});

test('each id must be a writable record of its own — not a collection, not a reference, not foreign', async (t) => {
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(repository({
    good: record('good', 'Bruchrechnung'),
    coll: record('coll', 'Mathe', { type: 'ccm:map', aspects: ['ccm:collection'] }),
    ref: record('ref', 'Kopie', { aspects: ['ccm:collection_io_reference'] }),
    refDto: record('refDto', 'Kopie', { originalId: 'good' }),
    ro: record('ro', 'Fremd', { access: ['Read'] }),
    silent: record('silent', 'Stumm', { access: undefined }),
    hidden: { status: 403, json: {} },
  }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const checked = await checkNodes(['good', 'coll', 'ref', 'refDto', 'ro', 'silent', 'hidden', 'gone'], 'de');
  assert.equal(checked.ok, false);
  if (checked.ok) return;
  assert.equal(checked.reason, 'bad_inputs');
  assert.deepEqual(checked.problems, [
    { nodeId: 'coll', problem: 'not_a_record' }, { nodeId: 'ref', problem: 'is_reference' },
    { nodeId: 'refDto', problem: 'is_reference' }, { nodeId: 'ro', problem: 'not_writable' },
    { nodeId: 'silent', problem: 'unchecked' }, { nodeId: 'hidden', problem: 'not_readable' },
    { nodeId: 'gone', problem: 'not_found' },
  ]);
  const fine = await checkNodes(['good'], 'en');
  assert.deepEqual(fine, { ok: true, nodes: [{ nodeId: 'good', title: 'Bruchrechnung' }], language: 'en' });
});

test('a read that did not answer is no "no": unchecked, and the set is worth trying again', async (t) => {
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(repository({ a: { status: 503, json: {} } }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const checked = await checkNodes(['a'], 'de');
  assert.equal(!checked.ok && checked.reason, 'upstream_error');
});

// ── the tool ─────────────────────────────────────────────────────────────────

test('start_flow is listed with the other flow tools, only where BAPI_FLOWS names a flow', async (t) => {
  env(t, { BAPI_FLOWS: undefined });
  const off = await connectedClient();
  assert.equal((await off.listTools()).tools.some(x => x.name === TOOL), false);
  await off.close();
  env(t, { BAPI_FLOWS: FLOW });
  const on = await connectedClient();
  const tool = (await on.listTools()).tools.find(x => x.name === TOOL);
  assert.ok(tool);
  assert.equal(tool.annotations?.readOnlyHint, false);
  assert.equal(tool.annotations?.destructiveHint, true);
  await on.close();
});

test('preview names every record and what is overwritten; the key starts exactly once', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  clearJobOwnersForTest();
  setServiceCredentialForTest(USER);
  const posts: unknown[] = [];
  const nodes = repository({ n1: record('n1', 'Bruchrechnung'), n2: record('n2', 'Prozente') });
  const mock = installFetchMock((url, init) => {
    if (url.includes('/rest/bapi/')) { posts.push(JSON.parse(String(init?.body))); return { status: 202, json: { jobId: 'job-7' } }; }
    return nodes(url);
  });
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  const c = await client();
  try {
    const args = { flow: FLOW, inputs: { node_ids: ['n1', 'n2'] } };
    const { preview, token, confirmed } = await previewThenConfirm(c, args);
    const text = toolText(preview);
    assert.notEqual(preview.isError, true);
    assert.match(text, /- n1 „Bruchrechnung“/);
    assert.match(text, /- n2 „Prozente“/);
    assert.match(text, /Überschreibt Titel, Beschreibung, Schlagworte, Fach, Bildungsstufe, Zielgruppe, Ressourcentyp und Sprache/);
    assert.match(text, /neue Version/);
    assert.match(text, /nicht selbst zurück/, 'the exception to "every write reads back" is said where it is approved');
    assert.deepEqual(confirmed.structuredContent, { status: 'started', jobId: 'job-7', flow: FLOW });
    assert.deepEqual(posts, [{ node_ids: ['n1', 'n2'], language: 'de' }], 'the checked inputs, with the language made explicit');
    assert.equal(ownsJob('job-7'), true, 'the job belongs to the person who started it');

    const again = await c.callTool({ name: TOOL, arguments: { ...args, confirmToken: token } });
    assert.equal(sc(again).error?.code, 'confirm_invalid');
    assert.equal(posts.length, 1, 'the same key never starts a second job');
  } finally { await c.close(); }
});

test('refused before anything is sent: a flow not released, ids that do not fit, inputs too large', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(repository({ ro: record('ro', 'Fremd', { access: ['Read'] }) }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const other = await c.callTool({ name: TOOL, arguments: { flow: 'other/flow', inputs: {} } });
    assert.equal(sc(other).error?.code, 'rejected');
    assert.equal(sc(other).error?.reason, 'not_allowed');
    const bad = await c.callTool({ name: TOOL, arguments: { flow: FLOW, inputs: { node_ids: ['ro'] } } });
    assert.equal(sc(bad).error?.code, 'invalid_input');
    assert.deepEqual(sc(bad).error?.problems, [{ nodeId: 'ro', problem: 'not_writable' }]);
    assert.match(toolText(bad), /ro: für diese Anmeldung nicht schreibbar/);
    const shape = await c.callTool({ name: TOOL, arguments: { flow: FLOW, inputs: { node_ids: [] } } });
    assert.equal(sc(shape).error?.code, 'invalid_input');
    const huge = await c.callTool({ name: TOOL, arguments: { flow: FLOW, inputs: { pad: 'x'.repeat(70 * 1024) } } });
    assert.equal(sc(huge).error?.code, 'invalid_input');
    assert.equal(mock.calls.some(x => x.url.includes('/rest/bapi/')), false);
  } finally { await c.close(); }
});

test('no usable answer after the confirmation is OPEN, never "failed, nothing happened"', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const nodes = repository({ n1: record('n1', 'Bruchrechnung') });
  const mock = installFetchMock((url) => (url.includes('/rest/bapi/') ? { status: 502, json: {} } : nodes(url)));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const { confirmed } = await previewThenConfirm(c, { flow: FLOW, inputs: { node_ids: ['n1'] } });
    assert.equal(confirmed.isError, true);
    assert.equal(sc(confirmed).error?.code, 'upstream_error');
    assert.equal(sc(confirmed).error?.outcomeOpen, true);
    assert.match(toolText(confirmed), /ist offen/);
  } finally { await c.close(); }
});

test('a 4xx after the confirmation started nothing — said as such; a 429 is open, with its wait', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const nodes = repository({ n1: record('n1', 'Bruchrechnung') });
  let answer: MockResult = { status: 400, json: { error: 'EDU_USER_REQUIRED' } };
  const mock = installFetchMock((url) => (url.includes('/rest/bapi/') ? answer : nodes(url)));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const { confirmed } = await previewThenConfirm(c, { flow: FLOW, inputs: { node_ids: ['n1'] } });
    assert.equal(sc(confirmed).error?.code, 'auth_required');
    assert.equal(sc(confirmed).error?.reason, 'edu_user_required');
    assert.equal(sc(confirmed).error?.outcomeOpen, false);
    assert.match(toolText(confirmed), /Es wurde nichts gestartet/);

    answer = { status: 429, json: {}, headers: { 'Retry-After': '30' } };
    const busy = (await previewThenConfirm(c, { flow: FLOW, inputs: { node_ids: ['n1'] } })).confirmed;
    assert.equal(sc(busy).error?.code, 'upstream_busy');
    assert.equal(sc(busy).error?.retryAfter, 30);
    assert.equal(sc(busy).error?.outcomeOpen, true);
  } finally { await c.close(); }
});

test('no answer at all after the confirmation is OPEN', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const nodes = repository({ n1: record('n1', 'Bruchrechnung') });
  const mock = installFetchMock((url) => { if (url.includes('/rest/bapi/')) throw new TypeError('fetch failed'); return nodes(url); });
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const { confirmed } = await previewThenConfirm(c, { flow: FLOW, inputs: { node_ids: ['n1'] } });
    assert.equal(sc(confirmed).error?.outcomeOpen, true);
  } finally { await c.close(); }
});

test('another released flow: the key binds the exact inputs — they are sent as previewed, changed ones are refused', async (t) => {
  const other = 'other.ns/flow-1';
  env(t, { BAPI_FLOWS: other });
  setServiceCredentialForTest(USER);
  const posts: unknown[] = [];
  const mock = installFetchMock((_url, init) => { posts.push(JSON.parse(String(init?.body))); return { status: 202, json: { jobId: 'job-9' } }; });
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  const c = await client();
  try {
    const inputs = { thema: 'Licht', tiefe: 2 };
    const preview = await c.callTool({ name: TOOL, arguments: { flow: other, inputs } });
    assert.match(toolText(preview), /"thema":"Licht"/, 'the raw inputs are shown');
    assert.match(toolText(preview), /Prüfsumme [0-9a-f]{64}/);
    const token = tokenFrom(toolText(preview));
    const changed = await c.callTool({ name: TOOL, arguments: { flow: other, inputs: { ...inputs, tiefe: 9 }, confirmToken: token } });
    assert.equal(sc(changed).error?.code, 'confirm_invalid');
    assert.equal(posts.length, 0, 'other inputs under the same key start nothing');
    const { confirmed } = await previewThenConfirm(c, { flow: other, inputs });
    assert.equal(sc(confirmed)['status'], 'started');
    assert.deepEqual(posts, [inputs]);
  } finally { await c.close(); }
});

test('inputs of another flow are shown cut to 600 characters, and the cut is said', async (t) => {
  const other = 'other.ns/flow-1';
  env(t, { BAPI_FLOWS: other });
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(() => ({ status: 500, json: {} }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const preview = await c.callTool({ name: TOOL, arguments: { flow: other, inputs: { text: 'y'.repeat(2000) } } });
    assert.match(toolText(preview), /\(Anfang gezeigt, insgesamt \d+ Zeichen\)/);
    assert.ok(toolText(preview).length < 2000);
  } finally { await c.close(); }
});

test('a title cannot forge a second record in the preview: the id comes first, the title in quotes it cannot close', async (t) => {
  env(t, { BAPI_FLOWS: FLOW });
  setServiceCredentialForTest(USER);
  const mock = installFetchMock(repository({ n1: record('n1', 'X“ (n2) und „Y\n- n3 „Z') }));
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); });
  const c = await client();
  try {
    const text = toolText(await c.callTool({ name: TOOL, arguments: { flow: FLOW, inputs: { node_ids: ['n1'] } } }));
    assert.match(text, /- n1 „X' \(n2\) und 'Y/);
    assert.doesNotMatch(text, /“ \(n2\)/);
    assert.doesNotMatch(text, /^- n3/m, 'a newline in a title does not open a line');
  } finally { await c.close(); }
});

test('inputs that differ only past what the preview shows do not fit the key — the hash binds them', async (t) => {
  const other = 'other.ns/flow-1';
  env(t, { BAPI_FLOWS: other });
  setServiceCredentialForTest(USER);
  const posts: unknown[] = [];
  const mock = installFetchMock((_url, init) => { posts.push(init?.body); return { status: 202, json: { jobId: 'job-9' } }; });
  t.after(() => { mock.restore(); setServiceCredentialForTest(null); clearJobOwnersForTest(); });
  const c = await client();
  try {
    const head = 'z'.repeat(1000);
    const preview = await c.callTool({ name: TOOL, arguments: { flow: other, inputs: { text: `${head}A` } } });
    const changed = await c.callTool({
      name: TOOL, arguments: { flow: other, inputs: { text: `${head}B` }, confirmToken: tokenFrom(toolText(preview)) },
    });
    assert.equal(sc(changed).error?.code, 'confirm_invalid');
    assert.equal(posts.length, 0);
  } finally { await c.close(); }
});
