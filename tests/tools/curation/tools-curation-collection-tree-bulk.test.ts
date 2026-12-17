/**
 * tools-curation-collection-tree-bulk.test.ts – create_collection_tree on a
 * repository that has the tree endpoint: one atomic request per subtree of new
 * collections, the same answers as the node-by-node route, and that route
 * untouched where the endpoint is missing.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationTreeTools } from '../../../src/tools/curation/curation-tree.js';
import { _resetTreeEndpointProbe } from '../../../src/services/repo-features.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { setPlanBudgetForTest } from '../../../src/services/write/plan-runner.js';
import { toolText } from '../../fetchMock.js';
import { collectionRepo, type RepoOptions } from './collection-repo.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationTreeTools(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Entry { nodeId?: string; path?: string; status: string; code?: string; outcomeOpen?: boolean }
interface Answer { complete?: boolean; nodes?: Entry[]; continuationToken?: string }
const sc = (r: unknown) => (r as { structuredContent: Answer }).structuredContent;
const codeOf = (e: Entry) => (e.code ? `${e.status}/${e.code}` : e.status);

function tokenOf(r: unknown): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(toolText(r));
  assert.ok(m, `no key in the reply:\n${toolText(r)}`);
  return m[1]!;
}

async function scene(build: (repo: ReturnType<typeof collectionRepo>) => void, opts: RepoOptions = { tree: true }) {
  _resetTreeEndpointProbe();
  setServiceCredentialForTest(MARIA);
  const repo = collectionRepo(opts);
  build(repo);
  const c = await client();
  const call = (args: Record<string, unknown>) => c.callTool({ name: 'create_collection_tree', arguments: args });
  const confirm = async (args: Record<string, unknown>) => {
    const preview = await call(args);
    assert.notEqual(preview.isError, true, toolText(preview));
    return call({ ...args, confirmToken: tokenOf(preview) });
  };
  const end = async () => { setPlanBudgetForTest(null); _resetTreeEndpointProbe(); await c.close(); repo.mock.restore(); setServiceCredentialForTest(null); };
  return { repo, call, confirm, end };
}

type Repo = ReturnType<typeof collectionRepo>;
const root = (repo: Repo) => { repo.collection('root', 'Physik'); };
const treePosts = (repo: Repo) => repo.writes.filter(w => w.method === 'POST' && w.path.endsWith('/tree'));
const childPosts = (repo: Repo) => repo.writes.filter(w => w.method === 'POST' && w.path.endsWith('/children'));
const titleOf = (repo: Repo) => (id: string) => repo.nodes.get(id)!.title;
const TREE = { parentCollectionId: 'root', tree: [{ title: 'Optik', children: [{ title: 'Linsen' }, { title: 'Auge' }] }] };

test('bulk: a new tree is ONE request, in the input order, and every node reads back as created', async () => {
  const s = await scene(root);
  try {
    const done = sc(await s.confirm(TREE));
    assert.deepEqual(done.nodes!.map(n => n.status), ['created', 'created', 'created']);
    assert.equal(done.complete, true);
    assert.equal(treePosts(s.repo).length, 1);
    assert.equal(childPosts(s.repo).length, 0, 'no collection was created on its own');
    assert.ok(treePosts(s.repo)[0]!.path.endsWith('/root/tree'));
    const optik = done.nodes![0]!.nodeId!;
    assert.deepEqual(s.repo.order(optik).map(titleOf(s.repo)), ['Linsen', 'Auge']);
    assert.ok(![...s.repo.nodes.values()].some(n => n.parent === optik && n.position === undefined), 'positions are stored');
  } finally { await s.end(); }
});

test('bulk: every node of the request carries type, scope of the parent, cm:title and its validated properties', async () => {
  const s = await scene((repo) => { repo.collection('root', 'Physik').scope = 'EDU_ALL'; });
  try {
    const tree = [{ title: 'Optik', description: 'Licht', keywords: ['k'], children: [{ title: 'Linsen', children: [{ title: 'Konkav' }] }] }];
    await s.confirm({ parentCollectionId: 'root', tree });
    const body = treePosts(s.repo)[0]!.body as { title: string; scope: string; type: string; properties: Record<string, string[]>; children: unknown[] };
    const nodes: Array<typeof body> = [];
    const walk = (n: typeof body) => { nodes.push(n); (n.children as typeof nodes).forEach(walk); };
    walk(body);
    assert.deepEqual(nodes.map(n => n.title), ['Optik', 'Linsen', 'Konkav']);
    assert.ok(nodes.every(n => n.scope === 'EDU_ALL' && n.type && n.properties['cm:title']![0] === n.title), JSON.stringify(nodes));
    assert.deepEqual(body.properties['cclom:general_keyword'], ['k']);
    assert.ok([...s.repo.nodes.values()].filter(n => n.id.startsWith('t-')).every(n => n.scope === 'EDU_ALL'));
  } finally { await s.end(); }
});

test('bulk: a merge tree sends one request per subtree of new collections, one after another under the same parent', async () => {
  const s = await scene((repo) => { root(repo); repo.collection('optik', 'Optik', 'root'); });
  try {
    const tree = [{ title: 'Optik', children: [{ title: 'Linsen', children: [{ title: 'Konkav' }] }, { title: 'Auge' }] }, { title: 'Akustik' }];
    const done = sc(await s.confirm({ parentCollectionId: 'root', tree }));
    assert.deepEqual(done.nodes!.map(codeOf), ['existing', 'created', 'created', 'created', 'created']);
    const posts = treePosts(s.repo).map(w => `${w.path.split('/').slice(-2)[0]}:${(w.body as { title: string }).title}`);
    assert.deepEqual([...posts].sort(), ['optik:Auge', 'optik:Linsen', 'root:Akustik']);
    assert.ok(posts.indexOf('optik:Linsen') < posts.indexOf('optik:Auge'), 'under one parent: in plan order');
    // The level beside the collections that were there is ordered here, the one inside a subtree by the request.
    assert.deepEqual(s.repo.order('optik').map(titleOf(s.repo)), ['Linsen', 'Auge']);
  } finally { await s.end(); }
});

test('bulk: a refused subtree (400) fails as a whole and not open; a sibling subtree is left alone', async () => {
  const s = await scene(root, { tree: true, intercept: q => (q.method === 'POST' && new URL(q.url).pathname.endsWith('/tree') && (q.body as { title?: string }).title === 'A' ? { status: 400, json: {} } : undefined) });
  try {
    const done = sc(await s.confirm({ parentCollectionId: 'root', tree: [{ title: 'A', children: [{ title: 'A1' }] }, { title: 'B' }] }));
    const [a, b, a1] = done.nodes!;
    assert.deepEqual([a!.status, a!.outcomeOpen], ['failed', false]);
    assert.deepEqual([a1!.status, a1!.code], ['failed', 'parent_failed']);
    assert.equal(b!.status, 'created');
    assert.equal([...s.repo.nodes.values()].filter(n => n.title === 'A' || n.title === 'A1').length, 0, 'nothing of the refused subtree exists');
  } finally { await s.end(); }
});

test('bulk: an answer that never came leaves the root open; the next call finds it, reads the subtree once and sends nothing again', async () => {
  const ref: { repo?: Repo } = {};
  let lost = true;
  const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const s = await scene(root, {
    tree: true,
    intercept: (q) => {
      if (q.method !== 'POST' || !new URL(q.url).pathname.endsWith('/root/tree') || !lost) return undefined;
      lost = false;
      // The work lands; only the answer is lost.
      ref.repo!.collection('t-lost', 'Optik', 'root').scope = 'MY';
      ref.repo!.collection('t-lost-1', 'Linsen', 't-lost').scope = 'MY';
      ref.repo!.collection('t-lost-2', 'Auge', 't-lost').scope = 'MY';
      throw timeout();
    },
  });
  ref.repo = s.repo;
  try {
    const first = sc(await s.confirm(TREE));
    assert.deepEqual(first.nodes!.map(codeOf), ['pending/timeout', 'pending', 'pending']);
    const second = sc(await s.call({ ...TREE, continuationToken: first.continuationToken }));
    assert.deepEqual(second.nodes!.map(n => [n.status, n.nodeId]), [['created', 't-lost'], ['created', 't-lost-1'], ['created', 't-lost-2']]);
    assert.equal(treePosts(s.repo).length, 1, 'the subtree was not sent again');
    const reads = s.repo.mock.calls.filter(c => (c.init?.method ?? 'GET') === 'GET' && /\/t?[^/]*\/tree\?maxDepth/.test(c.url));
    assert.equal(reads.length, 1, 'one read resolves the whole subtree');
    assert.equal([...s.repo.nodes.values()].filter(n => n.title === 'Optik').length, 1);
  } finally { await s.end(); }
});

test('bulk: a property the repository dropped while answering 200 makes exactly that node unverified', async () => {
  const s = await scene(root, { tree: true, treeDrops: ['cclom:general_keyword'] });
  try {
    const tree = [{ title: 'Optik', children: [{ title: 'Linsen', keywords: ['a'] }, { title: 'Auge' }] }];
    const done = sc(await s.confirm({ parentCollectionId: 'root', tree }));
    assert.deepEqual(done.nodes!.map(codeOf), ['created', 'unverified/not_visible', 'created']);
  } finally { await s.end(); }
});

test('bulk: a scope the repository did not store makes the node unverified', async () => {
  const s = await scene((repo) => { repo.collection('root', 'Physik').scope = 'EDU_ALL'; }, { tree: true, treeIgnoresScope: true });
  try {
    const done = sc(await s.confirm(TREE));
    assert.deepEqual(done.nodes!.map(codeOf), ['unverified/not_visible', 'unverified/not_visible', 'unverified/not_visible']);
  } finally { await s.end(); }
});

test('bulk: where the endpoint is missing (404 on the probe) every collection is created on its own, and the probe is asked once', async () => {
  const s = await scene(root, {
    tree: false, intercept: q => (q.method === 'GET' && q.url.endsWith('/-root-/tree') ? { status: 404, json: {} } : undefined),
  });
  try {
    const done = sc(await s.confirm(TREE));
    assert.deepEqual(done.nodes!.map(n => n.status), ['created', 'created', 'created']);
    assert.equal(treePosts(s.repo).length, 0);
    assert.equal(childPosts(s.repo).length, 3);
    assert.equal(s.repo.mock.calls.filter(c => c.url.endsWith('/-root-/tree')).length, 1);
  } finally { await s.end(); }
});

test('bulk: a call that stops after the root step leaves the rest to the next call, which READS the subtree and posts nothing', async () => {
  const s = await scene(root);
  try {
    setPlanBudgetForTest(0);
    const first = sc(await s.confirm(TREE));
    assert.deepEqual(first.nodes!.map(n => n.status), ['created', 'pending', 'pending']);
    const second = sc(await s.call({ ...TREE, continuationToken: first.continuationToken }));
    assert.deepEqual(second.nodes!.map(n => n.status), ['created', 'created', 'created']);
    assert.equal(second.complete, true);
    assert.equal(treePosts(s.repo).length, 1);
    assert.equal(childPosts(s.repo).length, 0);
    assert.equal(second.nodes![1]!.nodeId, [...s.repo.nodes.values()].find(n => n.title === 'Linsen')!.id);
  } finally { await s.end(); }
});

test('bulk: a root that appeared since the preview is taken as it is, and what hangs below it is created one at a time', async () => {
  const ref: { repo?: Repo } = {};
  let listings = 0;
  const s = await scene(root, {
    tree: true,
    // The collection appears after the confirmation's own look (the second listing of "root"), before the run's (the third).
    intercept: (q) => {
      if (q.method === 'GET' && /\/root\/children/.test(q.url) && q.url.includes('filter=folders') && ++listings === 3) {
        ref.repo!.collection('late', 'Optik', 'root').scope = 'MY';
      }
      return undefined;
    },
  });
  ref.repo = s.repo;
  try {
    const done = sc(await s.confirm(TREE));
    assert.deepEqual(done.nodes!.map(codeOf), ['existing', 'created', 'created']);
    assert.equal(treePosts(s.repo).length, 0, 'nothing below a collection that is not ours is sent as a subtree');
    assert.equal(childPosts(s.repo).length, 2);
  } finally { await s.end(); }
});

test('bulk: an item of a created subtree that the read-back does not show stays open and is never created a second time', async () => {
  const s = await scene(root);
  try {
    setPlanBudgetForTest(0);
    const first = sc(await s.confirm(TREE));
    assert.deepEqual(first.nodes!.map(n => n.status), ['created', 'pending', 'pending']);
    // The subtree was created whole; the read of the next call cannot match one of its nodes.
    [...s.repo.nodes.values()].find(n => n.title === 'Linsen')!.title = 'Linsen (umbenannt)';
    setPlanBudgetForTest(null);
    const second = sc(await s.call({ ...TREE, continuationToken: first.continuationToken }));
    assert.equal(childPosts(s.repo).length, 0, 'a node of an atomic subtree must not be created again');
    assert.equal(treePosts(s.repo).length, 1);
    assert.deepEqual(second.nodes!.map(n => n.status), ['created', 'pending', 'created']);
  } finally { await s.end(); }
});
