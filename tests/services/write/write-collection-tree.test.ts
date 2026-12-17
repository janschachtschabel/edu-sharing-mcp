/**
 * write-collection-tree.test.ts – the rules of `collection-tree.ts` that need
 * no tool: how the nested input is flattened into plan steps, and which steps
 * the preview's walk finds already there.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TREE_MAX_DEPTH, findExisting, flattenTree, type TreeInput, type TreeItem } from '../../../src/services/write/collection-tree.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

const node = (title: string, children?: TreeInput[]): TreeInput => ({ title, ...(children ? { children } : {}) });

test('flattenTree: breadth first, so a parent always precedes its children, keyed by title path', () => {
  const flat = flattenTree([node('Optik', [node('Licht', [node('Strahlen')]), node('Linsen')])]);
  assert.ok(flat.ok);
  assert.deepEqual(flat.items.map(i => [i.key, i.after]), [
    ['Optik', undefined], ['Optik/Licht', 'Optik'], ['Optik/Linsen', 'Optik'], ['Optik/Licht/Strahlen', 'Optik/Licht'],
  ]);
});

test('flattenTree: siblings that differ only in case or spacing are one collection and are refused', () => {
  const flat = flattenTree([node('Optik', [node('Licht'), node('  licht ')])]);
  assert.equal(flat.ok, false);
  if (!flat.ok) assert.match(flat.reasons.join('\n'), /zweimal/);
});

test('flattenTree: a path that occurs twice, and a blank title, are refused', () => {
  const twice = flattenTree([node('A/B'), node('A', [node('B')])]);
  assert.equal(twice.ok, false);
  const blank = flattenTree([node('   ')]);
  assert.equal(blank.ok, false);
});

test('flattenTree: a tree deeper than the bound is refused, whatever the schema let through', () => {
  let deepest: TreeInput = node('L0');
  for (let i = 1; i <= TREE_MAX_DEPTH; i++) deepest = node(`L${i}`, [deepest]);
  const flat = flattenTree([deepest]);
  assert.equal(flat.ok, false);
  if (!flat.ok) assert.match(flat.reasons.join('\n'), /mehr als 4 Ebenen/);
  let atBound: TreeInput = node('L0');
  for (let i = 1; i < TREE_MAX_DEPTH; i++) atBound = node(`L${i}`, [atBound]);
  assert.equal(flattenTree([atBound]).ok, true);
});

const child = (id: string, title: string) =>
  ({ ref: { id, repo: '-home-' }, type: 'ccm:map', aspects: ['ccm:collection'], properties: { 'cm:title': [title] } });

/** `/children` of each parent from a map; a parent in `broken` answers 503. */
function serve(tree: Record<string, unknown[]>, broken: string[] = []) {
  const asked: string[] = [];
  const mock = installFetchMock((url): MockResult => {
    const id = decodeURIComponent(/-home-\/([^/]+)\/children/.exec(url)?.[1] ?? '');
    asked.push(id);
    if (broken.includes(id)) return { status: 503, json: {} };
    return { json: { nodes: tree[id] ?? [] } };
  });
  return { mock, asked };
}

test('findExisting: looks only below collections that exist — a branch to be created has nothing below it', async () => {
  const s = serve({ root: [child('c1', 'Optik')], c1: [child('c2', 'Licht')] });
  try {
    const items: TreeItem[] = [
      { key: 'Optik', title: 'Optik' },
      { key: 'Optik/Licht', title: 'Licht', after: 'Optik' },
      { key: 'Mechanik', title: 'Mechanik' },
      { key: 'Mechanik/Kraft', title: 'Kraft', after: 'Mechanik' },
    ];
    const walk = await findExisting('root', items);
    assert.ok(walk.ok);
    assert.deepEqual([...walk.existing].sort(), [['Optik', 'c1'], ['Optik/Licht', 'c2']]);
    assert.deepEqual([...new Set(s.asked)].sort(), ['c1', 'root'], 'nothing was asked below "Mechanik", which does not exist');
  } finally { s.mock.restore(); }
});

test('findExisting: a listing that cannot be read names the collection — no "create" over a branch nobody looked into', async () => {
  const s = serve({ root: [child('c1', 'Optik')] }, ['c1']);
  try {
    const walk = await findExisting('root', [
      { key: 'Optik', title: 'Optik' }, { key: 'Optik/Licht', title: 'Licht', after: 'Optik' },
    ]);
    assert.deepEqual(walk, { ok: false, unreadable: 'c1' });
  } finally { s.mock.restore(); }
});
