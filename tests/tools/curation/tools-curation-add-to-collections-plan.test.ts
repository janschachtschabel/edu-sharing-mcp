/**
 * tools-curation-add-to-collections-plan.test.ts – what a filing step says about
 * a write the repository did not confirm, moving (`removeFrom`) and proposing.
 *
 * Runs against `collectionRepo` (collection-repo.ts): a filing answered 5xx is
 * not a verdict and stays open, the usage lookup is consulted before anything
 * is sent again, a repeated filing answers 409, a collection the caller may only
 * read refuses a filing (403) and takes a proposal, and a proposal is confirmed
 * the only way a proposer can — by the same request being refused as a duplicate.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationAddManyTool } from '../../../src/tools/curation/curation-add-many.js';
import { registerCurationRemoveManyTool } from '../../../src/tools/curation/curation-remove-many.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { setPlanBudgetForTest } from '../../../src/services/write/plan-runner.js';
import { filingStep, type FilingItem } from '../../../src/services/write/filing-plan.js';
import { notPublicNote } from '../../../src/tools/curation/curation-public.js';
import { toolText } from '../../fetchMock.js';
import { collectionRepo, type RepoOptions } from './collection-repo.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const TOOL = 'add_to_collections';

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationAddManyTool(server, 'Bearer error="invalid_request"');
  registerCurationRemoveManyTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Entry { nodeId?: string; collectionId?: string; removeFrom?: string; status: string; code?: string; outcomeOpen?: boolean }
interface Answer {
  complete?: boolean; pairs?: Entry[]; continuationToken?: string;
  notPublic?: Array<{ nodeId: string; public: boolean }>;
  error?: { code: string; outcomeOpen?: boolean };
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

/** Optik with three records filed in it and an empty Mechanik. */
function optik(repo: ReturnType<typeof collectionRepo>) {
  repo.collection('optik', 'Optik');
  repo.collection('c', 'C wie Camera', 'optik');
  for (const id of ['m1', 'm2', 'm3']) { repo.record(id, `Material ${id}`); repo.file('optik', id); }
  repo.collection('mechanik', 'Mechanik');
}

/** Optik, with one record lying in it DIRECTLY — the original itself, no reference. */
function withDirect(repo: ReturnType<typeof collectionRepo>) {
  optik(repo);
  repo.direct('optik', 'd1', 'Direkt abgelegt');
}

function shelf(repo: ReturnType<typeof collectionRepo>) {
  repo.collection('optik', 'Optik');
  repo.record('m1', 'Arbeitsblatt Licht');
}

const isFiling = (q: { method: string; url: string }) => q.method === 'PUT' && /\/references\/[^/?]+$/.test(new URL(q.url).pathname);

/** m1 (public) and p1 (private); `own` the caller may write, `foreign` only read. */
function shared(repo: ReturnType<typeof collectionRepo>) {
  repo.collection('own', 'Meine Sammlung');
  repo.collection('foreign', 'Fachportal Optik');
  repo.nodes.get('foreign')!.readOnly = true;
  repo.record('m1', 'Arbeitsblatt');
  repo.record('p1', 'Mein Entwurf');
  repo.nodes.get('p1')!.private = true;
}

test('removeFrom: filed in the target FIRST, then taken out of the source — moved', async () => {
  const s = await scene(optik);
  try {
    const pairs = [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }, { nodeId: 'm2', collectionId: 'mechanik' }];
    const { preview, done } = await s.confirm(TOOL, { pairs });
    assert.match(itemLines(preview)[0]!, /→ „Mechanik“ \(mechanik\); danach heraus aus „Optik“ \(optik\)$/);
    assert.doesNotMatch(itemLines(preview)[1]!, /danach heraus/);
    assert.deepEqual(sc(done).pairs!.map(codeOf), ['moved', 'added']);
    assert.equal(sc(done).pairs![0]!.removeFrom, 'optik');
    assert.deepEqual(s.repo.order('mechanik', true), ['m1', 'm2']);
    assert.deepEqual(s.repo.order('optik', true), ['m2', 'm3']);
    const sequence = s.repo.writes.filter(w => w.path.includes('m1')).map(w => w.method);
    assert.deepEqual(sequence, ['PUT', 'DELETE']);
  } finally { await s.end(); }
});

test('removeFrom: the removal fails — the material is in BOTH, and the answer says so', async () => {
  const s = await scene(optik, { intercept: q => (q.method === 'DELETE' ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }] });
    assert.deepEqual(sc(done).pairs!.map(codeOf), ['added/not_removed']);
    assert.match(toolText(done), /liegt jetzt in BEIDEN Sammlungen/);
    assert.ok(s.repo.order('optik', true).includes('m1') && s.repo.order('mechanik', true).includes('m1'));
  } finally { await s.end(); }
});

test('removeFrom: a filing that failed removes NOTHING from the source', async () => {
  const s = await scene(optik, { intercept: q => (q.method === 'PUT' ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }] });
    assert.equal(sc(done).pairs![0]!.status, 'failed');
    assert.ok(!s.repo.writes.some(w => w.method === 'DELETE'));
    assert.ok(s.repo.order('optik', true).includes('m1'));
  } finally { await s.end(); }
});

test('removeFrom: source equal to target, a source that is no collection, and one filing with two sources are refused before any key', async () => {
  const s = await scene(optik);
  try {
    for (const pairs of [
      [{ nodeId: 'm1', collectionId: 'optik', removeFrom: 'optik' }],
      [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'm2' }],
      [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }, { nodeId: 'm1', collectionId: 'mechanik' }],
    ]) {
      const r = await s.call(TOOL, { pairs });
      assert.equal(r.isError, true, JSON.stringify(pairs));
      assert.equal(hasKey(r), false);
    }
    assert.equal(s.repo.writes.length, 0);
  } finally { await s.end(); }
});

test('removeFrom is part of the approval: the key without it is not this plan', async () => {
  const s = await scene(optik);
  try {
    const preview = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik' }] });
    const r = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }], confirmToken: tokenOf(preview) });
    assert.equal(r.isError, true);
    assert.equal(s.repo.writes.length, 0);
  } finally { await s.end(); }
});

test('removeFrom is part of the PLAN: a continuation that drops it is another plan', async () => {
  const s = await scene(optik);
  setPlanBudgetForTest(0);
  try {
    const pairs = ['m1', 'm2', 'm3'].map(nodeId => ({ nodeId, collectionId: 'mechanik', removeFrom: 'optik' }));
    pairs.push({ nodeId: 'm1', collectionId: 'c', removeFrom: 'optik' }, { nodeId: 'm2', collectionId: 'c', removeFrom: 'optik' });
    const first = sc((await s.confirm(TOOL, { pairs })).done);
    assert.equal(first.complete, false);
    const other = await s.call(TOOL, {
      pairs: pairs.map(({ nodeId, collectionId }) => ({ nodeId, collectionId })), continuationToken: first.continuationToken,
    });
    assert.equal(sc(other).error!.code, 'plan_mismatch');
  } finally { await s.end(); }
});

test('a record filed DIRECTLY in a collection is never "taken out": that would delete the material (measured)', async () => {
  const s = await scene(withDirect);
  try {
    // The batch: refused for this pair, the other pair still goes.
    const { done } = await s.confirm('remove_from_collections', { pairs: [{ nodeId: 'd1', collectionId: 'optik' }, { nodeId: 'm1', collectionId: 'optik' }] });
    const byId = Object.fromEntries(sc(done).pairs!.map(e => [e.nodeId, e]));
    assert.deepEqual([byId['d1']!.status, byId['d1']!.code, byId['d1']!.outcomeOpen], ['failed', 'is_original', false]);
    assert.equal(byId['m1']!.status, 'removed');
    assert.ok(s.repo.nodes.has('d1'), 'the material is still there');
    assert.ok(!s.repo.writes.some(w => w.method === 'DELETE' && w.path.endsWith('/d1')));
    // A move out of that collection: filed in the target, and it STAYS in the source.
    const move = await s.confirm(TOOL, { pairs: [{ nodeId: 'd1', collectionId: 'mechanik', removeFrom: 'optik' }] });
    assert.deepEqual(sc(move.done).pairs!.map(codeOf), ['added/source_is_original']);
    assert.ok(s.repo.nodes.has('d1'));
    assert.match(toolText(move.done), /würde das Material löschen/);
  } finally { await s.end(); }
});

test('removeFrom: a source that cannot be read ends the move as FILED and not removed — never as "nicht aufgenommen"', async () => {
  // The source's contents do not answer: the reference cannot be found, nothing can be sent.
  const s = await scene(optik, { intercept: q => (q.method === 'GET' && q.id === 'optik' && q.url.includes('/children') && !q.url.includes('filter=folders')
    ? { status: 503, json: {} } : undefined) });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }] };
    let a = sc((await s.confirm(TOOL, args)).done);
    for (let guard = 0; !a.complete && guard < 6; guard++) {
      a = sc(await s.call(TOOL, { ...args, continuationToken: a.continuationToken }));
    }
    const e = a.pairs![0]!;
    assert.deepEqual([a.complete, e.status, e.code], [true, 'added', 'not_removed']);
    assert.notEqual(e.outcomeOpen, true, 'nothing was ever sent to the source');
    assert.ok(s.repo.order('mechanik', true).includes('m1'));
    // Filed ONCE: the later calls did not file again.
    assert.equal(s.repo.writes.filter(w => w.method === 'PUT').length, 1);
  } finally { await s.end(); }
});

test('removeFrom: a removal whose answer was lost — the next call does not file again, and reports the move', async () => {
  let lost = false;
  const s = await scene(optik, { intercept: (q) => {
    if (q.method !== 'DELETE' || lost) return undefined;
    lost = true;
    s.repo.nodes.delete('ref-m1-optik'); // the removal lands; only its answer is lost
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  } });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.equal(first.complete, false);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: first.continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['moved']);
    assert.equal(s.repo.writes.filter(w => w.method === 'PUT').length, 1);
  } finally { await s.end(); }
});

test('add_to_collections: a filing the repository answers 409 (it is there) is "already", not a failure', async () => {
  // The usage lookup does not answer, so the tool files — and the repository says "there already".
  const s = await scene((repo) => { optik(repo); repo.file('mechanik', 'm1'); },
    { intercept: q => (q.url.includes('/usage/') ? { status: 500, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik' }] });
    assert.deepEqual(sc(done).pairs!.map(codeOf), ['already']);
  } finally { await s.end(); }
});

test('a filing answered 5xx stays OPEN — the next call looks, and files only if it is not there', async () => {
  let failures = 1;
  const s = await scene(shelf, { intercept: q => (isFiling(q) && failures-- > 0 ? { status: 502, json: {} } : undefined) });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/upstream_error']);
    assert.equal(first.complete, false);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: first.continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['added']);
  } finally { await s.end(); }
});

test('a filing answered 5xx that LANDED is not sent a second time', async () => {
  const s = await scene(shelf, { intercept: (q) => {
    if (!isFiling(q) || s.repo.nodes.has('ref-m1-optik')) return undefined;
    s.repo.file('optik', 'm1');
    return { status: 502, json: {} };
  } });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/upstream_error']);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: first.continuationToken }));
    // OUR filing, found by the look: `added` — "lag schon in der Sammlung" was said over what this plan did.
    assert.deepEqual(second.pairs!.map(codeOf), ['added']);
    assert.equal(s.repo.writes.filter(w => w.method === 'PUT').length, 1, 'one filing request, not two');
  } finally { await s.end(); }
});

test('a filing answered 5xx that landed, found through the repository\'s own 409 (the look does not answer): added too', async () => {
  const s = await scene(shelf, { intercept: (q) => {
    if (q.method === 'GET' && q.url.includes('/usage/v1/')) return { status: 503, json: {} };
    if (!isFiling(q) || s.repo.nodes.has('ref-m1-optik')) return undefined;
    s.repo.file('optik', 'm1');
    return { status: 502, json: {} };
  } });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/upstream_error']);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: first.continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['added']);
  } finally { await s.end(); }
});

test('what lay in the collection BEFORE the plan sent anything stays `already` — by the look and by the 409', async () => {
  for (const lookAnswers of [true, false]) {
    const s = await scene((repo) => { shelf(repo); repo.file('optik', 'm1'); },
      { intercept: q => (!lookAnswers && q.method === 'GET' && q.url.includes('/usage/v1/') ? { status: 503, json: {} } : undefined) });
    try {
      const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] });
      assert.deepEqual(sc(done).pairs!.map(codeOf), ['already'], `look answers: ${lookAnswers}`);
    } finally { await s.end(); }
  }
});

test('a MOVE whose filing was refused is the filing\'s failure — never `not_removed`, and nothing leaves the source', async () => {
  const s = await scene((repo) => { shelf(repo); repo.collection('mechanik', 'Mechanik'); repo.file('optik', 'm1'); },
    { intercept: q => (isFiling(q) ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'mechanik', removeFrom: 'optik' }] });
    const e = sc(done).pairs![0]!;
    assert.deepEqual([e.status, e.code, e.outcomeOpen], ['failed', 'forbidden', false]);
    assert.doesNotMatch(toolText(done), /BEIDEN/);
    assert.ok(!s.repo.writes.some(w => w.method === 'DELETE'), 'nothing was taken out of the source');
  } finally { await s.end(); }
});

test('a filing REFUSED (403) is failed and NOT open: nothing was written', async () => {
  const s = await scene(shelf, { intercept: q => (isFiling(q) ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] });
    const e = sc(done).pairs![0]!;
    assert.deepEqual([e.status, e.code, e.outcomeOpen], ['failed', 'forbidden', false]);
    assert.match(toolText(done), /nicht aufgenommen/);
  } finally { await s.end(); }
});

test('a busy repository (503) on a filing leaves the step open too', async () => {
  let failures = 1;
  const s = await scene(shelf, { intercept: q => (isFiling(q) && failures-- > 0 ? { status: 503, json: {} } : undefined) });
  try {
    const first = sc((await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'optik' }] })).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/upstream_busy']);
  } finally { await s.end(); }
});

test('a filing whose request provably never left is not remembered as sent; one that was reset is', async () => {
  const failing = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
  for (const [code, sent, status] of [['ECONNREFUSED', false, 'failed'], ['ECONNRESET', true, 'pending']] as const) {
    const s = await scene(shelf, { intercept: (q) => { if (isFiling(q)) throw failing(code); return undefined; } });
    try {
      const item: FilingItem = { key: 'm1>optik', requestedId: 'm1', filedId: 'm1', materialTitle: 'Arbeitsblatt Licht',
        collection: { nodeId: 'optik', title: 'Optik' } };
      const state = await filingStep(item, undefined);
      assert.equal(state.status, status, code);
      assert.equal(Boolean(item.filingSent), sent, `${code}: a later "already there" is ${sent ? 'ours' : 'not ours'}`);
    } finally { await s.end(); }
  }
});

test('add_to_collections: per pair — filed where the caller may write, proposed where not; a move into a read-only target is refused', async () => {
  const s = await scene(shared);
  try {
    const pairs = [{ nodeId: 'm1', collectionId: 'own' }, { nodeId: 'm1', collectionId: 'foreign' }];
    const { preview, done } = await s.confirm(TOOL, { pairs });
    const lines = itemLines(preview);
    assert.doesNotMatch(lines[0]!, /VORSCHLAG/);
    assert.match(lines[1]!, /→ als VORSCHLAG an „Fachportal Optik“ \(foreign\) — dort darf diese Anmeldung nicht schreiben/);
    assert.match(toolText(preview), /1 gehen als VORSCHLAG/);
    assert.deepEqual(sc(done).pairs!.map(codeOf), ['added', 'proposed']);
    assert.match(toolText(done), /VORGESCHLAGEN — liegt noch nicht in der Sammlung/);
    assert.deepEqual(s.repo.order('foreign', true), []);

    const move = await s.call(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'foreign', removeFrom: 'own' }] });
    assert.equal(move.isError, true);
    assert.match(toolText(move), /ein Vorschlag ist keine Aufnahme/);
    assert.deepEqual(s.repo.order('own', true), ['m1']);
  } finally { await s.end(); }
});

test('add_to_collections: a proposal whose answer was lost is OURS on the next call — not "already proposed"', async () => {
  let lost = false;
  const s = await scene(shared, { intercept: (q) => {
    if (q.method !== 'PUT' || !q.url.includes('asProposal') || lost) return undefined;
    lost = true;
    s.repo.proposals.push({ id: 'prop-m1-foreign', collection: 'foreign', material: 'm1', status: 'PENDING' });
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  } });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'foreign' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/timeout']);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: (first as { continuationToken?: string }).continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['proposed']);
    assert.equal(s.repo.proposals.length, 1);
  } finally { await s.end(); }
});

test('a material that is not public is said BEFORE the key — as a sentence and as data — and filed all the same', async () => {
  const s = await scene(shared);
  try {
    const single = await s.confirm(TOOL, { pairs: [{ nodeId: 'p1', collectionId: 'own' }] });
    assert.ok(toolText(single.preview).includes(notPublicNote(1, 1)));
    assert.deepEqual(sc(single.preview).notPublic, [{ nodeId: 'p1', public: false }]);
    // The structured part carries the very key the text prints.
    assert.equal((sc(single.preview) as { confirmToken?: string }).confirmToken, tokenOf(single.preview));
    assert.ok((sc(single.preview) as { expiresAt?: string }).expiresAt);
    assert.ok(toolText(single.preview).includes(notPublicNote(1, 1)));
    assert.equal(single.done.isError, undefined, toolText(single.done));

    const pairs = [{ nodeId: 'p1', collectionId: 'foreign' }, { nodeId: 'm1', collectionId: 'foreign' }];
    const many = await s.call(TOOL, { pairs });
    assert.ok(toolText(many).includes(notPublicNote(1, 2)));
    assert.deepEqual(sc(many).notPublic, [{ nodeId: 'p1', public: false }]);
    assert.match(itemLines(many)[0]!, /— noch nicht öffentlich$/);
    assert.doesNotMatch(itemLines(many)[1]!, /öffentlich/);
  } finally { await s.end(); }
});

test('not public is asked of what is FILED: a reference to a private original is named, in the batch', async () => {
  const s = await scene((repo) => { shared(repo); repo.collection('third', 'Dritte'); repo.file('third', 'p1', 'ref-p1'); });
  try {
    const many = await s.call(TOOL, { pairs: [{ nodeId: 'ref-p1', collectionId: 'own' }] });
    assert.ok(toolText(many).includes(notPublicNote(1, 1)), toolText(many));
    assert.deepEqual(sc(many).notPublic, [{ nodeId: 'ref-p1', public: false }]);
  } finally { await s.end(); }
});

test('a proposal that could not be sent (5xx) stays open and is retried; a refusal ends it as not open', async () => {
  let s = await scene(shared, { intercept: (() => { let n = 0; return (q: { method: string; url: string }) => (q.method === 'PUT' && q.url.includes('asProposal') && n++ === 0 ? { status: 502, json: {} } : undefined); })() });
  try {
    const args = { pairs: [{ nodeId: 'm1', collectionId: 'foreign' }] };
    const first = sc((await s.confirm(TOOL, args)).done);
    assert.deepEqual(first.pairs!.map(codeOf), ['pending/upstream_error']);
    const second = sc(await s.call(TOOL, { ...args, continuationToken: (first as { continuationToken?: string }).continuationToken }));
    assert.deepEqual(second.pairs!.map(codeOf), ['proposed']);
  } finally { await s.end(); }
  s = await scene(shared, { intercept: q => (q.method === 'PUT' && q.url.includes('asProposal') ? { status: 403, json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'foreign' }] });
    const e = sc(done).pairs![0]!;
    assert.deepEqual([e.status, e.code, e.outcomeOpen], ['failed', 'forbidden', false]);
  } finally { await s.end(); }
});

test('a proposal the repository does not refuse as a duplicate afterwards is NOT confirmed', async () => {
  const s = await scene(shared, { intercept: q => (q.method === 'PUT' && q.url.includes('asProposal') ? { json: {} } : undefined) });
  try {
    const { done } = await s.confirm(TOOL, { pairs: [{ nodeId: 'm1', collectionId: 'foreign' }] });
    const e = sc(done).pairs![0]!;
    assert.deepEqual([e.status, e.outcomeOpen], ['unverified', true]);
    assert.match(toolText(done), /offen — nicht bestätigt/);
  } finally { await s.end(); }
});
