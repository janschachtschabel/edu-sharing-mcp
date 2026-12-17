/**
 * tests/live/collection-structure.test.ts – what the repository does with the
 * requests of the collection-structure tools.
 *
 *   - S3: a NEW collection keeps subject, level and keywords written on the
 *     node route beside its description (`createCollection` with `extra`).
 *   - S1: the children listing ignores a set order unless asked with the sort
 *     parameter; asked that way, a child without a position follows those with
 *     one. This is the rule `getChildCollectionsResult({ stored: true })` and
 *     `list_collection_tree` rest on.
 *   - The batch tools' steps (filing and moving, removing, deleting empty
 *     collections, creating a tree) against real references and ordering.
 *
 * Throwaway data only; cleanup is part of the contract.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BASE_URL } from '../../src/repo/repo-config.js';
import { repoFetch } from '../../src/repo/repo-fetch.js';
import { getChildCollectionsResult, getNodeMetadata } from '../../src/repo/repo-node.js';
import { deleteCollection } from '../../src/services/write/collections.js';
import { listCollectionTree } from '../../src/services/collection-tree-flat.js';
import { resolveVocab, type VocabKey } from '../../src/vocabs/vocabs.js';
import { PROFILE, vocabTable, type Dimension } from '../../src/profile/profile.js';
import { isAlreadyFiled } from '../../src/services/write/create-filing.js';
import { filingStep, resolvePairs } from '../../src/services/write/filing-plan.js';
import { removeStep, resolveRemovals } from '../../src/services/write/remove-plan.js';
import { deleteEmptyStep, resolveDeletions } from '../../src/services/write/delete-empty-plan.js';
import { listOrderChildren, planOrder, readOrderable, setCollectionOrder } from '../../src/services/write/collection-order.js';
import { findExisting, flattenTree, treeStep, type TreeInput } from '../../src/services/write/collection-tree.js';
import { treeEndpointAvailable } from '../../src/services/repo-features.js';
import { deleteContentNode } from '../../src/services/write/nodes-lifecycle.js';
import type { ItemState } from '../../src/services/write/plan-runner.js';
import { requireLiveTarget, runStamp } from './guard.js';
import { makeCollection, withCleanup } from './cleanup.js';

// A create that is refused may still have created (500 for a create that landed
// is measured): `makeCollection` looks for the leftover before it fails.
const make = makeCollection;

/**
 * One stored value of a dimension, resolved through the ACTIVE profile's
 * vocabulary: the WLO tables and a stock snapshot hold different values for
 * the same subject, and an unresolved label would be written as nothing.
 * The first label the profile knows wins.
 */
function dimensionValue(name: Dimension, labels: readonly string[]): Record<string, string[]> {
  const table = vocabTable(name);
  const property = PROFILE.dimensions[name]?.property;
  assert.ok(table && property, `Profil ${PROFILE.id} hat kein Vokabular für ${name}`);
  for (const label of labels) {
    const value = resolveVocab(label, table as VocabKey);
    if (value) return { [property]: [value] };
  }
  assert.fail(`Profil ${PROFILE.id}: keines von ${labels.join(', ')} löst in ${name} auf`);
}

test('S3: a new collection keeps subject, level and keywords, and the read-back finds them', async () => {
  requireLiveTarget();
  const extra = {
    ...dimensionValue('discipline', ['Physik']),
    ...dimensionValue('educationalContext', ['Sekundarstufe I', 'Allgemeinbildende Schule']),
    'cclom:general_keyword': ['Lehrplan', `mcp-${runStamp}`],
  };
  const id = await make(null, `MCP-Struktur S3 ${runStamp}`, extra);
  await withCleanup(async () => {
    const node = await getNodeMetadata(id);
    assert.ok(node);
    for (const [property, values] of Object.entries(extra)) {
      assert.deepEqual(node.properties?.[property], values, property);
    }
  }, () => [[id, () => deleteCollection(id)]]);
});

test('S1: a set order is returned only when asked for; a child without a position follows; the flat list reads it', async () => {
  requireLiveTarget();
  const root = await make(null, `MCP-Struktur S1 ${runStamp}`);
  await withCleanup(async () => {
    const c = await make(root, 'C');
    const a = await make(root, 'A');
    const b = await make(root, 'B');
    const ids = async (stored: boolean) => (await getChildCollectionsResult(root, 50, 0, ['cm:title'], { stored })).nodes.map(n => n.ref?.id);
    assert.deepEqual(await ids(false), [c, a, b], 'ohne Parameter: Anlege-Reihenfolge');
    assert.deepEqual(await ids(true), [c, a, b], 'mit Parameter, ohne gesetzte Reihenfolge: ebenfalls');

    const res = await repoFetch(`${BASE_URL}/collection/v1/collections/-home-/${root}/order`, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify([b, c, a]),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await ids(false), [c, a, b], 'ohne Parameter bleibt es bei der Anlege-Reihenfolge');
    assert.deepEqual(await ids(true), [b, c, a]);

    const d = await make(root, 'D');
    assert.deepEqual(await ids(true), [b, c, a, d], 'ein Kind ohne Position steht dahinter');

    const flat = await listCollectionTree({ rootId: root, depth: 2, maxItems: 250, skipCount: 0, includeContentCounts: true });
    assert.deepEqual(flat.items.map(i => i.nodeId), [b, c, a, d]);
    assert.deepEqual(flat.items.map(i => i.contentCount), [0, 0, 0, 0]);
    assert.equal(flat.items[0]!.path.length, 2);
  }, () => [[root, () => deleteCollection(root)]]);
});

// ── package 3: order of contents, removing, moving, deleting empty ones ─────

/** A bare record in the caller's home — enough to be filed; deleted by the test. */
async function record(label: string): Promise<string> {
  const res = await repoFetch(`${BASE_URL}/node/v1/nodes/-home-/-userhome-/children?type=ccm%3Aio&renameIfExists=true`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ 'cm:name': [`mcp-${label}-${runStamp.replace(/[:.]/g, '-')}.txt`], 'cclom:title': [`MCP ${label} ${runStamp}`] }),
  });
  const id = ((await res.json()) as { node?: { ref?: { id?: string } } }).node?.ref?.id;
  assert.ok(id, `Datensatz ${label} nicht angelegt (HTTP ${res.status})`);
  return id;
}

test('P3: contents are ordered by their REFERENCE ids, a move files first and removes then, and only empty collections are deleted', async () => {
  requireLiveTarget();
  const root = await make(null, `MCP-Struktur P3 ${runStamp}`);
  const records: string[] = [];
  await withCleanup(async () => {
    const optik = await make(root, 'Optik');
    const mechanik = await make(root, 'Mechanik');
    const leer = await make(root, 'Leer');
    const leerKind = await make(leer, 'Leer darunter');
    for (const label of ['m1', 'm2', 'm3']) records.push(await record(label));
    const [m1, m2, m3] = records as [string, string, string];

    // Filing in a batch: the step of add_to_collections.
    const filing = await resolvePairs(records.map(nodeId => ({ nodeId, collectionId: optik })));
    assert.ok(filing.ok, JSON.stringify(filing));
    for (const item of filing.items) assert.equal((await filingStep(item, undefined)).status, 'added');

    // Order of the contents: originals are named, the references are sent.
    const have = await readOrderable(optik);
    assert.ok(have.ok);
    assert.equal(have.contents.length, 3);
    assert.ok(have.contents.every(c => c.materialId && c.materialId !== c.id), 'eine Sammlung hält Verweise mit eigener Kennung');
    const ordered = planOrder(have, [m3, m1, m2]);
    assert.ok(ordered.ok, JSON.stringify(ordered));
    assert.equal((await setCollectionOrder(optik, ordered.kind, ordered.children.map(c => c.id))).status, 'ok');
    const after = await readOrderable(optik);
    assert.ok(after.ok);
    assert.deepEqual(after.contents.map(c => c.materialId), [m3, m1, m2]);
    assert.equal(planOrder(after, [m3, m1, m2]).ok, false, 'dieselbe gesetzte Reihenfolge ist keine Änderung');

    // MOVE m1 from Optik to Mechanik.
    const move = await resolvePairs([{ nodeId: m1, collectionId: mechanik, removeFrom: optik }]);
    assert.ok(move.ok, JSON.stringify(move));
    assert.equal((await filingStep(move.items[0]!, undefined)).status, 'moved');
    const inOptik = await readOrderable(optik);
    const inMechanik = await readOrderable(mechanik);
    assert.ok(inOptik.ok && inMechanik.ok);
    assert.deepEqual(inOptik.contents.map(c => c.materialId), [m3, m2]);
    assert.deepEqual(inMechanik.contents.map(c => c.materialId), [m1]);
    // What the repository says about m1 afterwards — the usage endpoint was measured to answer 500
    // for a material after one of its references was deleted (2026-08-03).
    console.log('usage of the moved record after the move:', JSON.stringify(await isAlreadyFiled(m1, mechanik)));

    // Removing in a batch: one in, one not in.
    const removal = await resolveRemovals([{ nodeId: m2, collectionId: optik }, { nodeId: m2, collectionId: mechanik }]);
    assert.ok(removal.ok, JSON.stringify(removal));
    assert.deepEqual([...removal.absent], [`${m2}>${mechanik}`]);
    assert.equal((await removeStep(removal.items[0]!, undefined)).status, 'removed');
    assert.equal((await removeStep(removal.items[1]!, undefined)).status, 'absent');

    // Deleting: the empty chain goes, the two that hold a reference stay.
    const deletion = await resolveDeletions([leer, optik, leerKind, mechanik]);
    assert.ok(deletion.ok, JSON.stringify(deletion));
    assert.deepEqual([...deletion.notEmpty.keys()].sort(), [optik, mechanik].sort());
    const step = deleteEmptyStep();
    const outcome: Record<string, string> = {};
    for (const item of deletion.items) outcome[item.nodeId] = (await step(item, undefined)).status;
    assert.deepEqual(outcome, { [leerKind]: 'deleted', [leer]: 'deleted', [optik]: 'not_empty', [mechanik]: 'not_empty' });
    assert.equal(await getNodeMetadata(leer), null);
    assert.ok(await getNodeMetadata(optik));
  // Every delete runs, and the test's own failure is what gets reported (`cleanup.ts`).
  }, () => [[root, () => deleteCollection(root)], ...records.map(id => [id, () => deleteContentNode(id)] as const)]);
});

test('P3: a tree created in one plan stands in the order of its input', async () => {
  requireLiveTarget();
  const root = await make(null, `MCP-Struktur Baum ${runStamp}`);
  await withCleanup(async () => {
    const flat = flattenTree([{ title: 'Zeta' }, { title: 'Alpha', children: [{ title: 'Zwei' }, { title: 'Eins' }] }, { title: 'Mitte' }]);
    assert.ok(flat.ok);
    const stored = { items: flat.items, state: new Map<string, ItemState>(flat.items.map(i => [i.key, { status: 'pending' }])) };
    const step = treeStep(root, stored as never, 'merge');
    for (const item of flat.items) {
      stored.state.set(item.key, await step(item, item.after ? stored.state.get(item.after) : undefined));
    }
    assert.deepEqual([...stored.state.values()].map(s => [s.status, s.code]), flat.items.map(() => ['created', undefined]));
    const tree = await listCollectionTree({ rootId: root, depth: 2, maxItems: 250, skipCount: 0, includeContentCounts: false });
    assert.deepEqual(tree.items.map(i => i.title), ['Zeta', 'Alpha', 'Mitte', 'Zwei', 'Eins']);
    const level1 = await readOrderable(root);
    assert.ok(level1.ok && level1.collections.every(c => c.hasPosition), 'die Reihenfolge ist ausdrücklich gesetzt');
  }, () => [[root, () => deleteCollection(root)]]);
});

// ── the repository's tree endpoint (POST/GET …/collections/-home-/{parent}/tree) ──

const treePath = (id: string, query = '') => `${BASE_URL}/collection/v1/collections/-home-/${encodeURIComponent(id)}/tree${query}`;
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

interface WireNode { title: string; description?: string; type?: string; scope?: string; properties?: Record<string, string[]>; children?: WireNode[] }
interface WireEntry { collection: { ref: { id: string }; properties?: Record<string, string[]> }; children: WireEntry[] }

/** Whether the configured repository answers the tree endpoint at all (400 = there, 404 = not). */
async function hasTreeEndpoint(): Promise<boolean> {
  return (await repoFetch(treePath('-root-'), { headers: { Accept: 'application/json' } })).status === 400;
}

test('T1: order=true stores explicit positions; 250 nodes go through one request', async (t) => {
  requireLiveTarget();
  if (!(await hasTreeEndpoint())) { t.skip('the repository has no tree endpoint'); return; }
  const parent = await make(null, `MCP-Struktur Tree ${runStamp}`);
  await withCleanup(async () => {
    const titles = ['Zeta', 'Alpha', 'Mitte', 'Beta', 'Omega'];
    const post = (body: WireNode, query: string, timeoutMs = 120_000) => repoFetch(treePath(parent, query), {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const withChildren = (name: string): WireNode => ({ title: name, children: titles.map(title => ({ title })) });

    for (const order of [true, false]) {
      const res = await post(withChildren(`Order ${order}`), `?order=${order}`);
      assert.equal(res.status, 200, `order=${order}`);
      const entry = (await res.json()) as WireEntry;
      const listed = await listOrderChildren(entry.collection.ref.id, 'collections');
      assert.ok(Array.isArray(listed), String(listed));
      console.log(`T1 order=${order}: titles ${JSON.stringify(listed.map(c => c.title))}, hasPosition ${JSON.stringify(listed.map(c => c.hasPosition))}`);
      assert.deepEqual(listed.map(c => c.title), titles);
      assert.equal(listed.every(c => c.hasPosition), order, `order=${order}: positions stored`);
    }

    // 250 nodes: breadth first, 5 top collections, then as many levels as needed.
    let count = 0;
    const grow = (depth: number): WireNode[] => {
      const out: WireNode[] = [];
      const width = depth === 0 ? 5 : depth === 1 ? 7 : 6;
      for (let i = 0; i < width && count < 250; i++) {
        count += 1;
        out.push({ title: `N${count}`, description: `Knoten ${count}`, ...(depth < 3 ? { children: [] } : {}) });
      }
      if (depth < 3) for (const n of out) n.children = grow(depth + 1);
      return out;
    };
    const big: WireNode = { title: 'Gross', children: grow(0) };
    const total = 1 + count;
    const started = Date.now();
    const res = await post(big, '?order=true');
    const ms = Date.now() - started;
    console.log(`T1 big tree: ${total} nodes, HTTP ${res.status}, ${ms} ms`);
    assert.equal(res.status, 200);
    const entry = (await res.json()) as WireEntry;
    const read = await repoFetch(treePath(entry.collection.ref.id, '?maxDepth=4&maxItems=500'), { headers: { Accept: 'application/json' } });
    const tree = (await read.json()) as WireEntry;
    const countNodes = (e: WireEntry): number => 1 + e.children.reduce((n, c) => n + countNodes(c), 0);
    assert.equal(countNodes(tree), total);
  }, () => [[parent, () => deleteCollection(parent)]]);
});

/** The plan of `tree` run step by step, as the plan runner does; the states by path. */
async function runTree(parent: string, tree: TreeInput[]): Promise<Map<string, ItemState>> {
  const flat = flattenTree(tree);
  assert.ok(flat.ok);
  const walk = await findExisting(parent, flat.items);
  assert.ok(walk.ok);
  const state = new Map<string, ItemState>(flat.items.map(i => [i.key, walk.existing.has(i.key)
    ? { status: 'existing', nodeId: walk.existing.get(i.key) } : { status: 'pending' }]));
  const step = treeStep(parent, { items: flat.items, state } as never, 'merge');
  for (const item of flat.items) {
    if (state.get(item.key)!.status !== 'pending') continue;
    state.set(item.key, await step(item, item.after ? state.get(item.after) : undefined));
  }
  return state;
}

test('T5: a merge tree is created below an existing node, and every new node is as public as the parent it hangs under', async () => {
  requireLiveTarget();
  console.log(`T5: tree endpoint ${(await treeEndpointAvailable()) ? 'available — the subtree route runs' : 'missing — the node-by-node route runs'}`);
  // A parent that is public: the tree endpoint does not inherit the scope, so each node has to be sent it.
  const made = await repoFetch(`${BASE_URL}/collection/v1/collections/-home-/-root-/children`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: `MCP-Struktur Merge ${runStamp}`, properties: { 'cm:title': [`MCP-Struktur Merge ${runStamp}`] }, collection: { type: 'default', scope: 'EDU_ALL' } }),
  });
  assert.equal(made.status, 200, 'the public parent was not created');
  const parent = ((await made.json()) as { collection?: { ref?: { id?: string } } }).collection?.ref?.id;
  assert.ok(parent);
  await withCleanup(async () => {
    const optik = await make(parent, 'Optik');
    const states = await runTree(parent, [
      { title: 'Optik', children: [{ title: 'Linsen', description: 'Sammel- und Zerstreulinsen', children: [{ title: 'Konkav' }] }, { title: 'Auge' }] },
      { title: 'Akustik' },
    ]);
    assert.deepEqual([...states].map(([key, s]) => [key, s.status, s.code]), [
      ['Optik', 'existing', undefined], ['Akustik', 'created', undefined], ['Optik/Linsen', 'created', undefined],
      ['Optik/Auge', 'created', undefined], ['Optik/Linsen/Konkav', 'created', undefined],
    ]);
    assert.equal(states.get('Optik')!.nodeId, optik);
    const tree = await listCollectionTree({ rootId: parent, depth: 3, maxItems: 250, skipCount: 0, includeContentCounts: false });
    assert.deepEqual(tree.items.map(i => i.title).sort(), ['Akustik', 'Auge', 'Konkav', 'Linsen', 'Optik']);
    const level2 = await readOrderable(optik);
    assert.ok(level2.ok);
    assert.deepEqual(level2.collections.map(c => c.title), ['Linsen', 'Auge'], 'new subtrees stand behind what was there, in input order');

    // The grandchild is public-readable: its own scope and an anonymous read (no credential attached).
    const grandchild = states.get('Optik/Linsen/Konkav')!.nodeId!;
    const dto = await repoFetch(`${BASE_URL}/collection/v1/collections/-home-/${grandchild}`, { headers: { Accept: 'application/json' } });
    const scope = ((await dto.json()) as { collection?: { collection?: { scope?: string } } }).collection?.collection?.scope;
    assert.ok(scope === 'EDU_ALL', `scope of the grandchild: ${scope}`);
    const anonymous = await fetch(`${BASE_URL}/node/v1/nodes/-home-/${grandchild}/metadata`, { headers: { Accept: 'application/json' } });
    assert.equal(anonymous.status, 200, 'the grandchild is not readable without a login');
  }, () => [[parent, () => deleteCollection(parent)]]);
});
