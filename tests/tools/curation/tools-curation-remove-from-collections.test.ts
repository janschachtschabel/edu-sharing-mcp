/**
 * tools-curation-remove-from-collections.test.ts – many materials out of
 * collections under ONE approval.
 *
 * Runs against `collectionRepo` (collection-repo.ts), which behaves the way the
 * repository was measured to: a DELETE with an original's id answers 200 and
 * removes nothing, a record filed directly in a collection is deleted by the
 * DELETE of its own id, the usage lookup answers 500 for a while after a removal.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationRemoveManyTool } from '../../../src/tools/curation/curation-remove-many.js';
import { registerCurationAddManyTool } from '../../../src/tools/curation/curation-add-many.js';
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
  registerCurationRemoveManyTool(server, challenge);
  registerCurationAddManyTool(server, challenge);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Entry { nodeId?: string; collectionId?: string; status: string; code?: string; outcomeOpen?: boolean }
interface Answer {
  complete?: boolean; pairs?: Entry[]; continuationToken?: string;
  error?: { code: string; outcomeOpen?: boolean; refused?: unknown[] };
}
const sc = (r: unknown) => (r as { structuredContent: Answer }).structuredContent;

/** The confirmation key out of a preview's text. */
function tokenOf(r: unknown): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(toolText(r));
  assert.ok(m, `no key in the reply:\n${toolText(r)}`);
  return m[1]!;
}
/** The lines a preview lists, one per step. */
const itemLines = (r: unknown): string[] => toolText(r).split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2));
/** A reply that offers no key. */
const hasKey = (r: unknown) => /confirmToken/.test(toolText(r));
const codeOf = (e: Entry) => (e.code ? `${e.status}/${e.code}` : e.status);
const TOOL = 'remove_from_collections';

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
    const token = tokenOf(preview);
    assert.ok(token, `a preview with a key was expected: ${toolText(preview)}`);
    return { preview, done: await call(name, { ...args, confirmToken: token }) };
  };
  const end = async () => { setPlanBudgetForTest(null); await c.close(); repo.mock.restore(); setServiceCredentialForTest(null); };
  return { repo, call, confirm, end };
}

/** Optik with three sub-collections and three records filed in it, and an empty Mechanik. */
function optik(repo: ReturnType<typeof collectionRepo>) {
  repo.collection('optik', 'Optik');
  repo.collection('c', 'C wie Camera', 'optik');
  repo.collection('a', 'A wie Auge', 'optik');
  repo.collection('b', 'B wie Brille', 'optik');
  for (const id of ['m1', 'm2', 'm3']) { repo.record(id, `Material ${id}`); repo.file('optik', id); }
  repo.collection('mechanik', 'Mechanik');
}

/** Optik, with one record lying in it DIRECTLY — the original itself, no reference. */
function withDirect(repo: ReturnType<typeof collectionRepo>) {
  optik(repo);
  repo.direct('optik', 'd1', 'Direkt abgelegt');
}

test('one approval takes every pair out — by the reference, whichever id was named', async () => {
  const s = await scene(optik);
  try {
    const pairs = [{ nodeId: 'm1', collectionId: 'optik' }, { nodeId: 'ref-m2-optik', collectionId: 'optik' }, { nodeId: 'm3', collectionId: 'mechanik' }];
    const { preview, done } = await s.confirm(TOOL, { pairs });
    assert.match(itemLines(preview)[2]!, /ist dort nicht enthalten, kein Schritt/);
    assert.deepEqual(sc(done).pairs!.map(codeOf), ['removed', 'removed', 'absent']);
    assert.deepEqual(s.repo.order('optik', true), ['m3']);
    // The materials themselves are still there.
    assert.ok(s.repo.nodes.has('m1') && s.repo.nodes.has('m2'));
    const deletes = s.repo.writes.filter(w => w.method === 'DELETE').map(w => w.path.split('/').pop());
    assert.deepEqual(deletes.sort(), ['ref-m1-optik', 'ref-m2-optik']);
  } finally { await s.end(); }
});

test('nothing to take out is an answer without a key, and an unusable id refuses the call', async () => {
  const s = await scene(optik);
  try {
    const none = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik' }] });
    assert.equal(none.isError, undefined, toolText(none));
    assert.deepEqual([hasKey(none), sc(none).complete, sc(none).pairs!.map(codeOf)], [false, true, ['absent']]);
    const bad = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'm2' }, { nodeId: 'nope', collectionId: 'optik' }] });
    assert.equal(sc(bad).error!.code, 'rejected');
    assert.equal(sc(bad).error!.refused!.length, 2);
    assert.equal(s.repo.writes.length, 0);
  } finally { await s.end(); }
});

test('a refusal is failed and not open; an aborted removal that landed is OURS on the next call', async () => {
  let s = await scene(optik, { intercept: q => (q.method === 'DELETE' ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] });
    const e = sc(done).pairs![0]!;
    assert.deepEqual([e.status, e.code, e.outcomeOpen], ['failed', 'forbidden', false]);
    assert.match(toolText(done), /nicht herausgenommen \(forbidden\)/);
  } finally { await s.end(); }
  let aborted = false;
  s = await scene(optik, { intercept: (q) => {
    if (q.method !== 'DELETE' || aborted) return undefined;
    aborted = true;
    // The removal happens; only its answer is lost.
    s.repo.nodes.delete('ref-m1-optik');
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  } });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/timeout']);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: first.continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['removed']);
  } finally { await s.end(); }
});

test('a record filed DIRECTLY in a collection is never "taken out": that would delete the material (measured)', async () => {
  const s = await scene(withDirect);
  try {
    // The batch: refused for this pair, the other pair still goes.
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'd1', collectionId: 'optik' }, { nodeId: 'm1', collectionId: 'optik' }] });
    const byId = Object.fromEntries(sc(done).pairs!.map(e => [e.nodeId, e]));
    assert.deepEqual([byId['d1']!.status, byId['d1']!.code, byId['d1']!.outcomeOpen], ['failed', 'is_original', false]);
    assert.equal(byId['m1']!.status, 'removed');
    assert.ok(s.repo.nodes.has('d1'), 'the material is still there');
    assert.ok(!s.repo.writes.some(w => w.method === 'DELETE' && w.path.endsWith('/d1')));
  } finally { await s.end(); }
});

test('a reference and its original named for one collection are ONE step', async () => {
  const s = await scene(optik);
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }, { nodeId: 'ref-m1-optik', collectionId: 'optik' }] });
    assert.equal(sc(done).pairs!.length, 1);
    assert.equal(s.repo.writes.filter(w => w.method === 'DELETE').length, 1);
  } finally { await s.end(); }
});

test('a collection whose contents cannot be read is not_checked, nothing is sent — never taken for "not in there"', async () => {
  const s = await scene(optik, { intercept: q => (q.method === 'GET' && q.id === 'optik' && q.url.includes('/children') && !q.url.includes('filter=folders')
    ? { status: 503, json: {} } : undefined) });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] };
    const preview = await s.call(TOOL, args);
    // The preview cannot say whether it is in there: it still offers the step.
    assert.notEqual(preview.isError, true, toolText(preview));
    assert.match(itemLines(preview)[0]!, /„Material m1“/);
    assert.doesNotMatch(itemLines(preview)[0]!, /nicht enthalten/);
    let a = sc(await s.call(TOOL, { ...args, confirmToken: tokenOf(preview) }));
    for (let guard = 0; !a.complete && guard < 6; guard++) {
      a = sc(await s.call(TOOL, { ...args, continuationToken: a.continuationToken }));
    }
    assert.equal(s.repo.writes.filter(w => w.method === 'DELETE').length, 0, 'nothing was sent blind');
    assert.ok(s.repo.order('optik', true).includes('m1'));
  } finally { await s.end(); }
});

test('the key is bound to the pairs: another list is not this plan', async () => {
  const s = await scene(optik);
  try {
    const preview = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] });
    const r = await s.call(TOOL, { pairs: [{ nodeId: 'm2', collectionId: 'optik' }], confirmToken: tokenOf(preview) });
    assert.equal(r.isError, true);
    assert.equal(s.repo.writes.length, 0);
    // The same material out of ANOTHER collection is not this plan either.
    s.repo.file('mechanik', 'm1');
    const again = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] });
    const other = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik' }], confirmToken: tokenOf(again) });
    assert.equal(other.isError, true);
    assert.equal(s.repo.writes.length, 0);
  } finally { await s.end(); }
});

test('bounds: at most 200 pairs, at least one', async () => {
  setServiceCredentialForTest(MARIA);
  const c = await client();
  try {
    await assertRejectsWithoutUpstream(c, TOOL, { pairs: Array.from({ length: 201 }, (_, i) => ({ nodeId: `n${i}`, collectionId: 'C1' })) }, '201 pairs');
    await assertRejectsWithoutUpstream(c, TOOL, { pairs: [] }, 'no pair');
  } finally { await c.close(); setServiceCredentialForTest(null); }
});

test('without a login the tool refuses and reaches no repository', async () => {
  setServiceCredentialForTest(null);
  const c = await client();
  try {
    await assertRejectsWithoutUpstream(c, TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] }, 'no login');
  } finally { await c.close(); }
});
