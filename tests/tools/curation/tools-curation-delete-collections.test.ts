/**
 * tools-curation-delete-collections.test.ts – delete_collections: many collections
 * under ONE approval, but only EMPTY ones.
 *
 * Runs against `collectionRepo` (collection-repo.ts), which behaves the way the
 * repository was measured to.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationDeleteEmptyTool } from '../../../src/tools/curation/curation-delete-empty.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { setPlanBudgetForTest } from '../../../src/services/write/plan-runner.js';
import { assertRejectsWithoutUpstream, toolText } from '../../fetchMock.js';
import { collectionRepo, type RepoOptions } from './collection-repo.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  const challenge = 'Bearer error="invalid_request"';
  registerCurationDeleteEmptyTool(server, challenge);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Entry { nodeId?: string; path?: string; status: string; code?: string; outcomeOpen?: boolean }
interface Answer {
  complete?: boolean; items?: Entry[]; nodes?: Entry[]; continuationToken?: string;
  error?: { code: string; outcomeOpen?: boolean; refused?: unknown[] };
}
const sc = (r: unknown) => (r as { structuredContent: Answer }).structuredContent;
const codeOf = (e: Entry) => (e.code ? `${e.status}/${e.code}` : e.status);

/** The confirmation key out of a preview's text. */
function tokenOf(r: unknown): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(toolText(r));
  assert.ok(m, `no key in the reply:\n${toolText(r)}`);
  return m[1]!;
}
const hasKey = (r: unknown) => /confirmToken/.test(toolText(r));
/** The lines a preview lists, one per step. */
const itemLines = (r: unknown): string[] => toolText(r).split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2));

/** A scenario: the repository, a client, and "preview then confirm". */
async function scene(build: (repo: ReturnType<typeof collectionRepo>) => void, opts: RepoOptions = {}) {
  setServiceCredentialForTest(MARIA);
  const repo = collectionRepo(opts);
  build(repo);
  const c = await client();
  const call = (name: string, args: Record<string, unknown>) => c.callTool({ name, arguments: args });
  const confirm = async (name: string, args: Record<string, unknown>) => {
    const preview = await call(name, args);
    assert.notEqual(preview.isError, true, toolText(preview));
    assert.ok(hasKey(preview), `a preview with a key was expected: ${toolText(preview)}`);
    return { preview, done: await call(name, { ...args, confirmToken: tokenOf(preview) }) };
  };
  const end = async () => { setPlanBudgetForTest(null); await c.close(); repo.mock.restore(); setServiceCredentialForTest(null); };
  return { repo, call, confirm, end };
}

// ── delete_collections ──────────────────────────────────────────────────

/** A wrong tree under `root`: w1 > w2 > w3, all empty; `full` holds a record; `half` holds an unnamed sub-collection. */
function wrongTree(repo: ReturnType<typeof collectionRepo>) {
  repo.collection('root', 'Physik');
  repo.collection('w1', 'Falsch 1', 'root');
  repo.collection('w2', 'Falsch 2', 'w1');
  repo.collection('w3', 'Falsch 3', 'w2');
  repo.collection('full', 'Mit Inhalt', 'root');
  repo.record('m1', 'Material'); repo.file('full', 'm1');
  repo.collection('half', 'Mit Unterordner', 'root');
  repo.collection('other', 'Nicht genannt', 'half');
  repo.folder('f1', 'Ablage');
}

test('delete_collections: a chain of empty collections goes children-first; what holds something stays as not_empty', async () => {
  const s = await scene(wrongTree);
  try {
    const { preview, done } = await s.confirm('delete_collections', { nodeIds: ['w1', 'full', 'w2', 'half', 'w3'] });
    const lines = itemLines(preview);
    assert.match(lines.find(l => l.startsWith('full '))!, /bleibt — enthält 1 Inhalt$/);
    assert.match(lines.find(l => l.startsWith('half '))!, /bleibt — enthält 1 Untersammlung, die nicht genannt ist$/);
    assert.match(lines.find(l => l.startsWith('w1 '))!, /sobald ihre mitgenannten Untersammlungen gelöscht sind/);
    assert.match(lines.find(l => l.startsWith('w3 '))!, /leer, wird gelöscht$/);
    const status = Object.fromEntries(sc(done).items!.map(e => [e.nodeId, codeOf(e)]));
    assert.deepEqual(status, { w3: 'deleted', w2: 'deleted', w1: 'deleted', full: 'not_empty', half: 'not_empty' });
    assert.deepEqual(s.repo.writes.filter(w => w.method === 'DELETE').map(w => w.path.split('/').pop()), ['w3', 'w2', 'w1']);
    assert.ok(s.repo.nodes.has('full') && s.repo.nodes.has('half') && s.repo.nodes.has('other') && s.repo.nodes.has('m1'));
  } finally { await s.end(); }
});

test('delete_collections: the order of the nodeIds does not matter to the key', async () => {
  const s = await scene(wrongTree);
  try {
    const preview = await s.call('delete_collections', { nodeIds: ['w1', 'w2', 'w3'] });
    const token = hasKey(preview) ? tokenOf(preview) : undefined;
    assert.ok(token, toolText(preview));
    const done = await s.call('delete_collections', { nodeIds: ['w3', 'w1', 'w2'], confirmToken: token });
    assert.notEqual(done.isError, true, toolText(done));
    assert.deepEqual(Object.fromEntries(sc(done).items!.map(e => [e.nodeId, codeOf(e)])), { w3: 'deleted', w2: 'deleted', w1: 'deleted' });
  } finally { await s.end(); }
  // Unrelated collections too: nothing orders them but the request.
  const t = await scene(wrongTree);
  try {
    const preview = await t.call('delete_collections', { nodeIds: ['w3', 'full'] });
    const token = hasKey(preview) ? tokenOf(preview) : undefined;
    assert.ok(token, toolText(preview));
    const done = await t.call('delete_collections', { nodeIds: ['full', 'w3'], confirmToken: token });
    assert.notEqual(done.isError, true, toolText(done));
  } finally { await t.end(); }
});

test('delete_collections: a parent whose child is NOT named stays, even if that child is empty', async () => {
  const s = await scene(wrongTree);
  try {
    const { done } = await s.confirm('delete_collections', { nodeIds: ['w1', 'w3'] });
    const status = Object.fromEntries(sc(done).items!.map(e => [e.nodeId, codeOf(e)]));
    assert.deepEqual(status, { w3: 'deleted', w1: 'not_empty' });
    assert.ok(s.repo.nodes.has('w1') && s.repo.nodes.has('w2'));
  } finally { await s.end(); }
});

test('delete_collections: a collection that gained a member after the approval stays', async () => {
  const s = await scene(wrongTree);
  setPlanBudgetForTest(0);
  try {
    // Five independent empty collections: the fifth is left for the next call.
    for (const id of ['e1', 'e2', 'e3', 'e4', 'e5']) s.repo.collection(id, `Leer ${id}`, 'root');
    const args = { nodeIds: ['e1', 'e2', 'e3', 'e4', 'e5'] };
    const first = sc((await s.confirm('delete_collections', args)).done);
    assert.equal(first.complete, false);
    s.repo.file('e5', 'm1');
    const second = sc(await s.call('delete_collections', { ...args, continuationToken: first.continuationToken }));
    assert.equal(second.items!.find(e => e.nodeId === 'e5')!.status, 'not_empty');
    assert.ok(s.repo.nodes.has('e5'));
  } finally { await s.end(); }
});

test('delete_collections: nothing empty is an answer without a key; a record, a folder and an unknown id refuse the call', async () => {
  const s = await scene(wrongTree);
  try {
    const none = await s.call('delete_collections', { nodeIds: ['full', 'half'] });
    assert.equal(none.isError, undefined, toolText(none));
    assert.deepEqual([hasKey(none), sc(none).items!.map(codeOf)], [false, ['not_empty', 'not_empty']]);
    const bad = await s.call('delete_collections', { nodeIds: ['w3', 'm1', 'f1', 'nope'] });
    assert.equal(sc(bad).error!.code, 'rejected');
    assert.equal(sc(bad).error!.refused!.length, 3);
    assert.equal(s.repo.writes.length, 0);
  } finally { await s.end(); }
});

test('delete_collections: contents that cannot be read are never taken for "empty"', async () => {
  const s = await scene(wrongTree, { intercept: q => (q.method === 'GET' && q.id === 'w3' && q.url.includes('/children') ? { status: 503, json: {} } : undefined) });
  try {
    const { preview, done } = await s.confirm('delete_collections', { nodeIds: ['w3'] });
    assert.match(itemLines(preview)[0]!, /WENN sie beim Löschen leer ist/);
    assert.deepEqual(sc(done).items!.map(codeOf), ['pending/not_checked']);
    assert.ok(s.repo.nodes.has('w3'));
    assert.ok(!s.repo.writes.some(w => w.method === 'DELETE'));
  } finally { await s.end(); }
});

test('delete_collections: more than 200 ids are refused by the schema', async () => {
  setServiceCredentialForTest(MARIA);
  const c = await client();
  try {
    await assertRejectsWithoutUpstream(c, 'delete_collections', { nodeIds: Array.from({ length: 201 }, (_, i) => `n${i}`) }, '201 ids');
  } finally { await c.close(); setServiceCredentialForTest(null); }
});


test('delete_collections: a 5xx on a delete that LANDED is our delete; a refusal is failed and not open', async () => {
  let s = await scene(wrongTree, { intercept: (q) => {
    if (q.method !== 'DELETE' || !q.url.endsWith('/w3')) return undefined;
    s.repo.nodes.delete('w3');
    return { status: 502, json: {} };
  } });
  try {
    const args = { nodeIds: ['w3'] };
    const first = sc((await s.confirm('delete_collections', args)).done);
    assert.deepEqual(first.items!.map(codeOf), ['pending/upstream_error']);
    const second = sc(await s.call('delete_collections', { ...args, continuationToken: first.continuationToken }));
    assert.deepEqual(second.items!.map(codeOf), ['deleted']);
  } finally { await s.end(); }
  s = await scene(wrongTree, { intercept: q => (q.method === 'DELETE' ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm('delete_collections', { nodeIds: ['w3'] });
    const e = sc(done).items![0]!;
    assert.deepEqual([e.status, e.code, e.outcomeOpen], ['failed', 'forbidden', false]);
    assert.match(toolText(done), /nicht gelöscht \(forbidden\)/);
  } finally { await s.end(); }
});

test('delete_collections: a parent waits for a named child whose delete is still open — it is not kept for good', async () => {
  let aborted = false;
  const s = await scene(wrongTree, { intercept: (q) => {
    if (q.method !== 'DELETE' || !q.url.endsWith('/w3') || aborted) return undefined;
    aborted = true; // the first delete of w3 never answers and does NOT land
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  } });
  try {
    const args = { nodeIds: ['w1', 'w2', 'w3'] };
    let a = sc((await s.confirm('delete_collections', args)).done);
    assert.deepEqual(Object.fromEntries(a.items!.map(e => [e.nodeId, codeOf(e)])),
      { w3: 'pending/timeout', w2: 'pending/child_pending', w1: 'pending/child_pending' });
    for (let guard = 0; !a.complete && guard < 6; guard++) a = sc(await s.call('delete_collections', { ...args, continuationToken: a.continuationToken }));
    assert.deepEqual(a.items!.map(e => e.status), ['deleted', 'deleted', 'deleted']);
  } finally { await s.end(); }
});

test('delete_collections: a record lying directly in a collection makes it not empty; a long chain goes in order across calls', async () => {
  const s = await scene((repo) => {
    repo.collection('root', 'Physik');
    repo.collection('holds', 'Hält ein Original', 'root');
    repo.direct('holds', 'd1', 'Direkt');
    let parent = 'root';
    for (let i = 1; i <= 6; i++) { repo.collection(`k${i}`, `Kette ${i}`, parent); parent = `k${i}`; }
  });
  setPlanBudgetForTest(0);
  try {
    const args = { nodeIds: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'holds'] };
    const started = await s.confirm('delete_collections', args);
    assert.match(itemLines(started.preview).find(l => l.startsWith('k1 '))!, /sobald ihre mitgenannten Untersammlungen gelöscht sind/);
    assert.match(itemLines(started.preview).find(l => l.startsWith('k6 '))!, /leer, wird gelöscht$/);
    let a = sc(started.done);
    for (let guard = 0; !a.complete && guard < 8; guard++) a = sc(await s.call('delete_collections', { ...args, continuationToken: a.continuationToken }));
    const status = Object.fromEntries(a.items!.map(e => [e.nodeId, e.status]));
    assert.deepEqual(status, { k6: 'deleted', k5: 'deleted', k4: 'deleted', k3: 'deleted', k2: 'deleted', k1: 'deleted', holds: 'not_empty' });
    assert.deepEqual(s.repo.writes.filter(w => w.method === 'DELETE').map(w => w.path.split('/').pop()), ['k6', 'k5', 'k4', 'k3', 'k2', 'k1']);
    assert.ok(s.repo.nodes.has('d1'));
  } finally { await s.end(); }
});

