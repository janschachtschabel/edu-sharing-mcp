/**
 * tools-curation-collection-tree-outcomes.test.ts – what create_collection_tree
 * says about a create the repository did not confirm, and the order its new
 * sub-collections get.
 *
 * The rule, the same for every planned step: after an approval a 4xx wrote
 * nothing (`outcomeOpen: false`); anything else is not known and is LOOKED AT
 * again by the next call before anything is sent again. A create was measured
 * to answer 500 and exist, and a proxy answers 502 while the work lands.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationTreeTools } from '../../../src/tools/curation/curation-tree.js';
import { MAX_OPEN_TRIES } from '../../../src/services/write/plan-runner.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { setPlanBudgetForTest } from '../../../src/services/write/plan-runner.js';
import { toolText } from '../../fetchMock.js';
import { collectionRepo, type RepoOptions } from './collection-repo.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  const challenge = 'Bearer error="invalid_request"';
  registerCurationTreeTools(server, challenge);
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

// ── the order of a created tree ─────────────────────────────────────────────


test('create_collection_tree: new sub-collections stand in the order of the input, behind the ones that were there', async () => {
  const s = await scene((repo) => {
    repo.collection('root', 'Physik');
    repo.collection('old-2', 'Zwei (alt)', 'root');
    repo.collection('old-1', 'Eins (alt)', 'root');
  });
  try {
    const tree = [{ title: 'Optik', children: [{ title: 'Linsen' }, { title: 'Auge' }, { title: 'Farben' }] }, { title: 'Eins (alt)' }, { title: 'Akustik' }];
    const { preview, done } = await s.confirm('create_collection_tree', { parentCollectionId: 'root', tree });
    assert.match(toolText(preview), /in der hier genannten Reihenfolge hinter den schon vorhandenen/);
    assert.ok(sc(done).nodes!.every(n => !n.code), JSON.stringify(sc(done).nodes));
    const title = (id: string) => s.repo.nodes.get(id)!.title;
    assert.deepEqual(s.repo.order('root').map(title), ['Zwei (alt)', 'Eins (alt)', 'Optik', 'Akustik']);
    const optikId = sc(done).nodes!.find(n => n.path === 'Optik')!.nodeId!;
    assert.deepEqual(s.repo.order(optikId).map(title), ['Linsen', 'Auge', 'Farben']);
    // Explicit: every child of both levels carries a position.
    for (const parent of ['root', optikId]) {
      assert.ok([...s.repo.nodes.values()].filter(n => n.parent === parent).every(n => n.position !== undefined), parent);
    }
  } finally { await s.end(); }
});

test('create_collection_tree: an order that could not be set never undoes a create — the step says order_not_set', async () => {
  const s = await scene(repo => { repo.collection('root', 'Physik'); },
    { intercept: q => (q.method === 'POST' && q.url.endsWith('/order') ? { status: 500, json: {} } : undefined) });
  try {
    const { done } = await s.confirm('create_collection_tree', { parentCollectionId: 'root', tree: [{ title: 'A' }, { title: 'B' }] });
    const nodes = sc(done).nodes!;
    assert.deepEqual(nodes.map(n => n.status), ['created', 'created']);
    assert.deepEqual(nodes.map(n => n.code), [undefined, 'order_not_set']);
    assert.equal([...s.repo.nodes.values()].filter(n => n.parent === 'root').length, 2);
    assert.match(toolText(done), /die Reihenfolge dieser Ebene ließ sich nicht setzen/);
  } finally { await s.end(); }
});

test('create_collection_tree: a single new child and a tree that creates nothing send no order', async () => {
  const s = await scene((repo) => { repo.collection('root', 'Physik'); repo.collection('old', 'Optik', 'root'); });
  try {
    await s.confirm('create_collection_tree', { parentCollectionId: 'root', tree: [{ title: 'Optik', children: [{ title: 'Linsen' }] }] });
    assert.ok(!s.repo.writes.some(w => w.path.endsWith('/order')));
  } finally { await s.end(); }
});


test('create_collection_tree: the level is ordered even when its LAST step failed', async () => {
  const s = await scene(repo => { repo.collection('root', 'Physik'); },
    { intercept: q => (q.method === 'POST' && q.url.endsWith('/root/children') && (q.body as { title?: string }).title === 'C' ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm('create_collection_tree', { parentCollectionId: 'root', tree: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] });
    assert.deepEqual(sc(done).nodes!.map(n => n.status), ['created', 'created', 'failed']);
    assert.equal(s.repo.writes.filter(w => w.path.endsWith('/order')).length, 1);
    assert.ok([...s.repo.nodes.values()].filter(n => n.parent === 'root').every(n => n.position !== undefined));
  } finally { await s.end(); }
});


// ── the create step ─────────────────────────────────────────────────────────

const isCreate = (q: { method: string; url: string }) => q.method === 'POST' && /\/collections\/-home-\/[^/]+\/children$/.test(new URL(q.url).pathname);
const TREE = { parentCollectionId: 'root', tree: [{ title: 'Optik', children: [{ title: 'Linsen' }] }] };
const root = (repo: ReturnType<typeof collectionRepo>) => { repo.collection('root', 'Physik'); };
const titled = (repo: ReturnType<typeof collectionRepo>, title: string) => [...repo.nodes.values()].filter(n => n.kind === 'collection' && n.title === title);
const again = (s: Awaited<ReturnType<typeof scene>>, before: Answer) =>
  s.call('create_collection_tree', { ...TREE, continuationToken: before.continuationToken });

test('a tree create answered 500 that lands LATER: the step stays open, its child waits, the next call finds it — one request', async () => {
  let failures = 1;
  const s = await scene(root, { intercept: q => (isCreate(q) && failures-- > 0 ? { status: 500, json: {} } : undefined) });
  try {
    const first = sc((await s.confirm('create_collection_tree', TREE)).done);
    assert.deepEqual(first.nodes!.map(codeOf), ['pending/upstream_error', 'pending'], 'open, and the child WAITS');
    assert.equal(first.complete, false);
    // The create the 500 was answered for lands after all.
    s.repo.collection('landed', 'Optik', 'root');
    const second = sc(await again(s, first));
    assert.equal(second.nodes![0]!.nodeId, 'landed');
    assert.notEqual(second.nodes![0]!.status, 'failed');
    assert.equal(second.nodes![1]!.status, 'created');
    assert.equal(titled(s.repo, 'Optik').length, 1, 'no second Optik');
    assert.equal(s.repo.writes.filter(w => w.method === 'POST' && w.path.endsWith('/root/children')).length, 1, 'the create was not sent again');
  } finally { await s.end(); }
});

test('a tree create answered 500 that did NOT land: the next call looks, then creates — once', async () => {
  let failures = 1;
  const s = await scene(root, { intercept: q => (isCreate(q) && failures-- > 0 ? { status: 500, json: {} } : undefined) });
  try {
    const first = sc((await s.confirm('create_collection_tree', TREE)).done);
    assert.deepEqual(first.nodes!.map(codeOf), ['pending/upstream_error', 'pending']);
    const second = sc(await again(s, first));
    assert.deepEqual(second.nodes!.map(n => n.status), ['created', 'created']);
    assert.equal(titled(s.repo, 'Optik').length, 1);
  } finally { await s.end(); }
});

test('a busy repository (429) on a tree create leaves the step open, coded upstream_busy', async () => {
  let failures = 1;
  const s = await scene(root, { intercept: q => (isCreate(q) && failures-- > 0 ? { status: 429, json: {} } : undefined) });
  try {
    const first = sc((await s.confirm('create_collection_tree', TREE)).done);
    assert.deepEqual(first.nodes!.map(codeOf), ['pending/upstream_busy', 'pending']);
  } finally { await s.end(); }
});

test('a tree create REFUSED (403) is failed and NOT open — and its child fails with it', async () => {
  const s = await scene(root, { intercept: q => (isCreate(q) ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm('create_collection_tree', TREE);
    const [parent, child] = sc(done).nodes!;
    assert.deepEqual([parent!.status, parent!.code, parent!.outcomeOpen], ['failed', 'forbidden', false]);
    assert.deepEqual([child!.status, child!.code], ['failed', 'parent_failed']);
    assert.equal(sc(done).complete, true);
  } finally { await s.end(); }
});

test('a tree create that keeps answering 500 ends after MAX_OPEN_TRIES — failed AND open, never "nicht angelegt"', async () => {
  const s = await scene(root, { intercept: q => (isCreate(q) ? { status: 500, json: {} } : undefined) });
  try {
    let answer = await s.confirm('create_collection_tree', TREE).then(r => r.done);
    for (let i = 1; i < MAX_OPEN_TRIES; i++) {
      assert.equal(sc(answer).complete, false, `call ${i}: still open`);
      answer = await again(s, sc(answer));
    }
    const [parent] = sc(answer).nodes!;
    assert.deepEqual([parent!.status, parent!.outcomeOpen], ['failed', true]);
    assert.equal(sc(answer).complete, true);
    assert.match(toolText(answer), /Optik: offen — Ausgang unbekannt/);
  } finally { await s.end(); }
});

