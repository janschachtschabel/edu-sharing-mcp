/**
 * collection-tree-flat.test.ts – the flat walk under one collection, and the
 * three orders its children can come in.
 *
 * The mock proves what is SENT and how an answer is read; that the repository
 * honours the sort parameter was measured (stock `-default-`, 2026-12-08:
 * positions 41/42/43 come back ascending; WLO staging on release/v1.7.0).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ORDER_POSITION_PROPERTY, getChildCollectionsResult } from '../../src/repo/repo-node.js';
import type { EduNode } from '../../src/repo/repo-types.js';
import { positionOf, positionedFlag, positionsDecide, sortByPosition } from '../../src/services/collection-position.js';
import {
  FLAT_TREE_LISTINGS_MAX, FLAT_TREE_PARENTS_NAMED_MAX, FLAT_TREE_SKIP_MAX, NotACollectionError, listCollectionTree,
  type FlatTreeOptions,
} from '../../src/services/collection-tree-flat.js';
import { isCollectionNode } from '../../src/nodes/node-kind.js';
import { installFetchMock, type MockResult } from '../fetchMock.js';

const idOf = (url: string) => decodeURIComponent(new URL(url).pathname.match(/-home-\/([^/]+)\//)?.[1] ?? '');
const param = (url: string, name: string) => new URL(url).searchParams.get(name);
const params = (url: string, name: string) => new URL(url).searchParams.getAll(name);
const isFolders = (url: string) => param(url, 'filter') === 'folders';
const page = (nodes: unknown[], total = nodes.length): MockResult => ({ json: { nodes, pagination: { total, from: 0, count: nodes.length } } });
const branch = (id: string, title: string, position?: string): EduNode => ({
  ref: { id, repo: '-home-' }, type: 'ccm:map', aspects: ['ccm:collection'],
  properties: { 'cm:title': [title], ...(position !== undefined ? { [ORDER_POSITION_PROPERTY]: [position] } : {}) },
});
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => branch(`${prefix}-${i}`, `${prefix} ${i}`));

/** A repository holding `tree` (parent id → children, in STORED order). Records every folders listing it was asked for. */
function repository(tree: Record<string, EduNode[]>, overrides: (url: string) => MockResult | undefined = () => undefined) {
  const listings: string[] = [];
  const counts: string[] = [];
  const mock = installFetchMock((url): MockResult => {
    const over = overrides(url);
    if (over) return over;
    if (url.includes('/metadata')) return { json: { node: branch(idOf(url), `Titel ${idOf(url)}`) } };
    if (!url.includes('/children')) return { json: {} };
    if (!isFolders(url)) { counts.push(url); return page([], 7); }
    listings.push(url);
    const all = tree[idOf(url)] ?? [];
    const skip = Number(param(url, 'skipCount') ?? 0);
    return page(all.slice(skip, skip + Number(param(url, 'maxItems') ?? 100)), all.length);
  });
  return { mock, listings, counts };
}

const flat = (opts: Partial<FlatTreeOptions> = {}) =>
  listCollectionTree({ rootId: 'top', depth: 4, maxItems: 250, skipCount: 0, includeContentCounts: false, ...opts });

const SMALL = { top: [branch('b-z', 'Zeta'), branch('b-a', 'Alpha')], 'b-z': [branch('c-2', 'Zwei'), branch('c-1', 'Eins')] };

// ── the position rule ───────────────────────────────────────────────────────

test('positionOf: a plain integer within the safe range, and nothing else', () => {
  for (const [raw, want] of [['3', 3], [' 12 ', 12], ['-1', -1], ['1.5', undefined], ['0x10', undefined], ['1e3', undefined], ['', undefined],
    ['99999999999999999999', undefined]] as const) {
    assert.equal(positionOf(branch('x', 'x', raw)), want, raw);
  }
  assert.equal(positionOf(branch('x', 'x')), undefined);
});

test('sortByPosition: positioned children by NUMBER, equal positions and the unpositioned by title', () => {
  const sorted = sortByPosition([branch('a', 'Delta'), branch('b', 'Beta', '10'), branch('c', 'Alpha', '2'), branch('d', 'Gamma', '2'), branch('e', 'Aal')]);
  assert.deepEqual(sorted.map(n => n.ref!.id), ['c', 'd', 'b', 'e', 'a']);
});

test('sortByPosition: where positions order nothing, the whole list is by title — unpositioned children included', () => {
  // The shape measured on staging (Optik, 2026-12-08): four children on "1", two without.
  const sorted = sortByPosition([branch('g', 'Geometrische Optik', '1'), branch('f', 'Farben', '1'), branch('w', 'Wellenoptik', '1'),
    branch('m', 'Menschliches Auge', '1'), branch('kf', 'Kompendium_Fachinhalte'), branch('kl', 'Kompendium_Lehrpläne')]);
  assert.deepEqual(sorted.map(n => n.ref!.id), ['f', 'g', 'kf', 'kl', 'm', 'w']);
  assert.equal(positionedFlag(sorted, true), false);
});

test('positionsDecide / positionedFlag: two DIFFERENT positions order; "no" only over a listing read to its end', () => {
  assert.equal(positionsDecide([branch('a', 'A', '1'), branch('b', 'B', '1')]), false);
  assert.equal(positionsDecide([branch('a', 'A', '1'), branch('b', 'B', '2')]), true);
  assert.equal(positionedFlag([branch('a', 'A', '1'), branch('b', 'B', '2')], false), true);
  assert.equal(positionedFlag([branch('a', 'A', '1'), branch('b', 'B', '1')], true), false);
  assert.equal(positionedFlag([branch('a', 'A', '1'), branch('b', 'B', '1')], false), undefined);
  assert.equal(positionedFlag([branch('a', 'A')], true), undefined);
});

test('isCollectionNode: a ccm:map WITH the collection aspect — not a record, not a plain folder', () => {
  assert.equal(isCollectionNode(branch('a', 'A')), true);
  assert.equal(isCollectionNode({ ...branch('a', 'A'), aspects: [] }), false);
  assert.equal(isCollectionNode({ ...branch('a', 'A'), type: 'ccm:io' }), false);
});

test('the children listing asks for the stored order and the position only when told to', async () => {
  const { mock, listings } = repository({ p: [] });
  try {
    await getChildCollectionsResult('p', 10, 0, ['cm:title']);
    await getChildCollectionsResult('p', 10, 0, ['cm:title'], { stored: true, withPosition: true });
    assert.equal(param(listings[0]!, 'sortProperties'), null);
    assert.deepEqual(params(listings[0]!, 'propertyFilter'), ['cm:title']);
    assert.equal(param(listings[1]!, 'sortProperties'), ORDER_POSITION_PROPERTY);
    assert.equal(param(listings[1]!, 'sortAscending'), 'true');
    assert.deepEqual(params(listings[1]!, 'propertyFilter'), ['cm:title', ORDER_POSITION_PROPERTY]);
  } finally { mock.restore(); }
});

// ── the walk ────────────────────────────────────────────────────────────────

test('level by level, in stored order, with path, depth and parent — and no listing below the last level', async () => {
  const { mock, listings } = repository({ ...SMALL, 'c-2': [branch('d-1', 'Tief')], 'd-1': [branch('e-1', 'Zu tief')] });
  try {
    const tree = await flat();
    assert.deepEqual(tree.root, { nodeId: 'top', title: 'Titel top', childrenPositioned: false });
    assert.deepEqual(tree.items.map(i => [i.nodeId, i.depth, i.parentId, i.path.join('/')]), [
      ['b-z', 1, 'top', 'Titel top/Zeta'],
      ['b-a', 1, 'top', 'Titel top/Alpha'],
      ['c-2', 2, 'b-z', 'Titel top/Zeta/Zwei'],
      ['c-1', 2, 'b-z', 'Titel top/Zeta/Eins'],
      ['d-1', 3, 'c-2', 'Titel top/Zeta/Zwei/Tief'],
      ['e-1', 4, 'd-1', 'Titel top/Zeta/Zwei/Tief/Zu tief'],
    ]);
    assert.equal(tree.more, undefined);
    assert.ok(listings.every(u => param(u, 'sortProperties') === ORDER_POSITION_PROPERTY));
    assert.ok(!listings.some(u => idOf(u) === 'e-1'));
  } finally { mock.restore(); }
});

test('depth bounds the walk, and a full page ends it', async () => {
  const { mock, listings } = repository(SMALL);
  try {
    assert.deepEqual((await flat({ depth: 1 })).items.map(i => i.nodeId), ['b-z', 'b-a']);
    assert.deepEqual(listings.map(idOf), ['top']);
    listings.length = 0;
    await flat({ maxItems: 1 });
    assert.deepEqual(listings.map(idOf), ['top']);
  } finally { mock.restore(); }
});

test('pages are a partition, and "more" is there exactly while there is more', async () => {
  const { mock } = repository(SMALL);
  try {
    const seen: string[] = [];
    let skipCount = 0;
    for (let guard = 0; guard < 10; guard++) {
      const tree = await flat({ maxItems: 3, skipCount });
      seen.push(...tree.items.map(i => i.nodeId));
      if (!tree.more) break;
      skipCount = tree.more.nextSkipCount;
    }
    assert.deepEqual(seen, ['b-z', 'b-a', 'c-2', 'c-1']);
    assert.equal((await flat({ maxItems: 4 })).more, undefined);
  } finally { mock.restore(); }
});

test('a parent with more children than one listing page is read to its end', async () => {
  const { mock } = repository({ top: many('k', 130) });
  try {
    const tree = await flat({ depth: 1 });
    assert.equal(tree.count, 130);
    assert.equal(tree.items[129]!.nodeId, 'k-129');
  } finally { mock.restore(); }
});

test('a collection under two parents is listed once, under the first; a cycle ends', async () => {
  const shared = branch('s-1', 'Geteilt');
  const { mock } = repository({ top: [branch('b-1', 'Eins'), branch('b-2', 'Zwei')], 'b-1': [shared, branch('top', 'Zurück')], 'b-2': [shared] });
  try {
    const tree = await flat();
    assert.deepEqual(tree.items.map(i => i.nodeId), ['b-1', 'b-2', 's-1']);
    assert.equal(tree.items[2]!.parentId, 'b-1');
  } finally { mock.restore(); }
});

for (const [status, mark, flag, named] of [
  [503, 'childrenUnread', 'incomplete', 'unreadParents'], [403, 'childrenRefused', 'restricted', 'refusedParents'],
] as const) {
  test(`a branch listing answered ${status} marks the item and the answer (${flag}, ${named}) — never an empty branch`, async () => {
    const { mock } = repository(SMALL, url => (isFolders(url) && idOf(url) === 'b-z' ? { status, json: {} } : undefined));
    try {
      const tree = await flat();
      assert.equal(tree.items.find(i => i.nodeId === 'b-z')![mark], true);
      assert.equal(tree[flag], true);
      assert.deepEqual(tree[named], ['b-z']);
      assert.equal(tree[flag === 'incomplete' ? 'restricted' : 'incomplete'], undefined);
      assert.ok(tree.items.some(i => i.nodeId === 'b-a'));
    } finally { mock.restore(); }
  });
}

test('a start collection that cannot be read, is no collection, or cannot be listed throws — never an empty list', async () => {
  for (const [override, pattern] of [
    [(u: string) => (u.includes('/metadata') ? { status: 403, json: {} } : undefined), /HTTP 403/],
    [(u: string) => (u.includes('/metadata') ? { status: 503, json: {} } : undefined), /derzeit nicht abrufbar \(HTTP 503\)/],
    [(u: string) => (isFolders(u) ? { status: 404, json: {} } : undefined), /HTTP 404/],
    [(u: string) => (isFolders(u) ? { status: 500, json: {} } : undefined), /Unter-Sammlungen von top sind derzeit nicht abrufbar/],
  ] as const) {
    const { mock } = repository(SMALL, override);
    try { await assert.rejects(flat(), pattern); } finally { mock.restore(); }
  }
  for (const node of [{ ...branch('top', 'Ordner'), aspects: [] }, { ...branch('top', 'Datei'), type: 'ccm:io' }]) {
    const { mock } = repository(SMALL, u => (u.includes('/metadata') ? { json: { node } } : undefined));
    try { await assert.rejects(flat(), NotACollectionError); } finally { mock.restore(); }
  }
});

test('includeContentCounts counts the page\'s items only, with no item and one property; a refused count marks the item', async () => {
  const { mock, counts } = repository(SMALL, url => (!isFolders(url) && url.includes('/children') && idOf(url) === 'b-a' ? { status: 403, json: {} } : undefined));
  try {
    const tree = await flat({ maxItems: 2, includeContentCounts: true });
    assert.deepEqual(counts.map(idOf), ['b-z']);
    assert.equal(param(counts[0]!, 'maxItems'), '0');
    assert.deepEqual(params(counts[0]!, 'propertyFilter'), ['cm:name']);
    assert.equal(tree.items[0]!.contentCount, 7);
    assert.equal(tree.items[1]!.contentCount, undefined);
    assert.equal(tree.items[1]!.contentsRefused, true);
  } finally { mock.restore(); }
});

test('every `more` names an offset the tool accepts; at the bound it is skipLimitReached instead', async () => {
  const { mock } = repository({ top: many('k', 700) });
  try {
    assert.deepEqual((await flat({ depth: 1, maxItems: 100, skipCount: 450 })).more, { nextSkipCount: FLAT_TREE_SKIP_MAX });
    const atBound = await flat({ depth: 1, maxItems: 100, skipCount: FLAT_TREE_SKIP_MAX });
    assert.equal(atBound.more, undefined);
    assert.equal(atBound.skipLimitReached, true);
  } finally { mock.restore(); }
});

test('the walk is bounded in LISTINGS — past the bound it stops and says walkCapped', async () => {
  // 450 leaves: every one costs a listing and yields no item, so the page
  // (skip 200 + 250) is never full and only the bound can stop the walk.
  const { mock, listings } = repository({ top: many('l1', 450) });
  try {
    const result = await flat({ depth: 2, skipCount: 200 });
    assert.ok(listings.length <= FLAT_TREE_LISTINGS_MAX, String(listings.length));
    assert.equal(result.walkCapped, true);
  } finally { mock.restore(); }
});

test('order=position sorts each parent BEFORE it joins the level and flags it; order=title flags nothing', async () => {
  const tree = { top: [branch('b', 'Beta', '2'), branch('a', 'Alpha', '1'), branch('z', 'Zeta')], b: [branch('y', 'Y'), branch('x', 'X')] };
  const { mock, listings } = repository(tree);
  try {
    const byPosition = await flat({ order: 'position' });
    assert.deepEqual(byPosition.items.map(i => i.nodeId), ['a', 'b', 'z', 'x', 'y']);
    assert.equal(byPosition.root.childrenPositioned, true);
    assert.equal(byPosition.items[1]!.childrenPositioned, false);
    assert.ok(listings.every(u => params(u, 'propertyFilter').includes(ORDER_POSITION_PROPERTY)));

    listings.length = 0;
    const byTitle = await flat({ order: 'title' });
    assert.deepEqual(byTitle.items.map(i => i.nodeId), ['a', 'b', 'z', 'x', 'y']);
    assert.equal(byTitle.root.childrenPositioned, undefined);
    assert.ok(listings.every(u => !params(u, 'propertyFilter').includes(ORDER_POSITION_PROPERTY)));
  } finally { mock.restore(); }
});

test('the named parents are bounded, and the bound is said', async () => {
  const n = FLAT_TREE_PARENTS_NAMED_MAX + 5;
  const { mock } = repository({ top: many('p', n) }, url => (isFolders(url) && idOf(url).startsWith('p-') ? { status: 503, json: {} } : undefined));
  try {
    const tree = await flat({ depth: 2 });
    assert.equal(tree.unreadParents!.length, FLAT_TREE_PARENTS_NAMED_MAX);
    assert.equal(tree.unreadParentsTotal, n);
  } finally { mock.restore(); }
});
