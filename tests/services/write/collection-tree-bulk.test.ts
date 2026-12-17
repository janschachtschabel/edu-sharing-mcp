/**
 * collection-tree-bulk.test.ts – the parts of the tree endpoint route that need
 * no tool: the availability probe and what it caches, how a plan is cut into
 * subtrees, and the request body of one.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { flattenTree, type TreeInput } from '../../../src/services/write/collection-tree.js';
import {
  bulkBody, createGroup, groupItems, resolveGroup,
} from '../../../src/services/write/collection-tree-bulk.js';
import { _resetTreeEndpointProbe, treeEndpointAvailable } from '../../../src/services/repo-features.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';
import { collectionRepo } from '../../tools/curation/collection-repo.js';

const node = (title: string, children?: TreeInput[]): TreeInput => ({ title, ...(children ? { children } : {}) });
const items = (tree: TreeInput[]) => { const f = flattenTree(tree); assert.ok(f.ok); return f.items; };

/** Answers the probe with `statuses` in turn (the last one repeats) and counts the asks. */
async function probeWith(statuses: Array<number | 'throw'>, asks: number): Promise<{ answers: boolean[]; calls: number }> {
  _resetTreeEndpointProbe();
  let n = 0;
  const mock = installFetchMock((): MockResult => {
    const s = statuses[Math.min(n++, statuses.length - 1)]!;
    if (s === 'throw') throw new TypeError('fetch failed');
    return { status: s, json: {} };
  });
  try {
    const answers: boolean[] = [];
    for (let i = 0; i < asks; i++) answers.push(await treeEndpointAvailable());
    return { answers, calls: mock.calls.length };
  } finally { mock.restore(); _resetTreeEndpointProbe(); }
}

test('probe: 400 means the endpoint is there, and the answer is kept', async () => {
  assert.deepEqual(await probeWith([400], 3), { answers: [true, true, true], calls: 1 });
});

test('probe: 404 means it is not, and the answer is kept', async () => {
  assert.deepEqual(await probeWith([404], 3), { answers: [false, false, false], calls: 1 });
});

test('probe: a 500, a throw or any other answer says nothing — not available this time, asked again next time', async () => {
  for (const status of [500, 'throw', 200, 401] as const) {
    const out = await probeWith([status, 400], 2);
    assert.deepEqual(out, { answers: [false, true], calls: 2 }, String(status));
  }
});

test('groupItems: a group never spans an existing node; what hangs below one starts a group of its own', () => {
  const plan = items([node('A', [node('B', [node('C'), node('D')]), node('E')]), node('F')]);
  const groups = groupItems(plan, new Set(['A', 'A/B']));
  assert.deepEqual(groups.map(g => g.items.map(i => i.key)), [['F'], ['A/E'], ['A/B/C'], ['A/B/D']]);
  assert.deepEqual(groups.map(g => g.root.key).sort(), ['A/B/C', 'A/B/D', 'A/E', 'F']);
});

test('groupItems: a tree with nothing existing is one group per top-level node, parents before children, with its depth', () => {
  const plan = items([node('A', [node('B', [node('C')]), node('D')]), node('E')]);
  const groups = groupItems(plan, new Set());
  assert.deepEqual(groups.map(g => [g.root.key, g.items.map(i => i.key), g.depth]), [
    ['A', ['A', 'A/B', 'A/D', 'A/B/C'], 2], ['E', ['E'], 0],
  ]);
});

test('bulkBody: the scope, type and cm:title stand on EVERY node, and children keep the plan order', () => {
  const f = flattenTree([{ title: 'A', description: 'd', keywords: ['k'], children: [node('Z'), node('B', [node('Y')])] }]);
  assert.ok(f.ok);
  const [group] = groupItems(f.items, new Set());
  const body = bulkBody(group!, 'EDU_ALL');
  const flat: typeof body[] = [];
  const walk = (n: typeof body) => { flat.push(n); n.children.forEach(walk); };
  walk(body);
  assert.deepEqual(flat.map(n => n.title), ['A', 'Z', 'B', 'Y']);
  assert.ok(flat.every(n => n.scope === 'EDU_ALL' && n.type.length > 0 && n.properties['cm:title']![0] === n.title));
  assert.equal(body.description, 'd');
  assert.deepEqual(body.properties['cclom:general_keyword'], ['k']);
  assert.equal(flat[1]!.description, undefined, 'a node without a description sends none');
});

test('createGroup: a 4xx is refused, a 5xx is open, and neither reads anything back', async () => {
  for (const [status, kind] of [[400, 'refused'], [403, 'refused'], [429, 'open'], [500, 'open'], [503, 'open']] as const) {
    const repo = collectionRepo({ tree: true, intercept: q => (q.method === 'POST' ? { status, json: {} } : undefined) });
    repo.collection('root', 'Physik');
    try {
      const [group] = groupItems(items([node('A', [node('B')])]), new Set());
      const outcome = await createGroup('root', group!);
      assert.equal(outcome.kind, kind, String(status));
      assert.equal(repo.mock.calls.filter(c => /\/tree\?maxDepth/.test(c.url)).length, 0);
    } finally { repo.mock.restore(); }
  }
});

test('createGroup: an accepted answer without a usable body is open — the subtree may exist', async () => {
  const repo = collectionRepo({ tree: true, intercept: q => (q.method === 'POST' ? { text: 'maintenance' } : undefined) });
  repo.collection('root', 'Physik');
  try {
    const [group] = groupItems(items([node('A')]), new Set());
    assert.deepEqual(await createGroup('root', group!), { kind: 'open', code: 'upstream_error' });
  } finally { repo.mock.restore(); }
});

test('createGroup: a read-back that does not answer leaves every node unverified, with the ids it has', async () => {
  const repo = collectionRepo({ tree: true, intercept: q => (q.method === 'GET' && /\/t-\d+\/tree/.test(q.url) ? { status: 500, json: {} } : undefined) });
  repo.collection('root', 'Physik');
  try {
    const [group] = groupItems(items([node('A', [node('B')])]), new Set());
    const outcome = await createGroup('root', group!);
    assert.equal(outcome.kind, 'done');
    if (outcome.kind === 'done') assert.deepEqual([...outcome.states.values()].map(s => [s.status, s.code, Boolean(s.nodeId)]), [['unverified', 'unverified', true], ['unverified', 'unverified', true]]);
  } finally { repo.mock.restore(); }
});

test('resolveGroup: null when the read does not answer; an item the repository does not show is left out', async () => {
  const repo = collectionRepo({ tree: true });
  repo.collection('root', 'Physik');
  repo.collection('a', 'A', 'root').scope = 'MY';
  try {
    const [group] = groupItems(items([node('A', [node('B')])]), new Set());
    const states = await resolveGroup('a', group!, 'root');
    assert.ok(states);
    assert.deepEqual([...states.keys()], ['A'], 'B is not there');
  } finally { repo.mock.restore(); }
  const down = installFetchMock(() => ({ status: 500, json: {} }));
  try {
    const [group] = groupItems(items([node('A')]), new Set());
    assert.equal(await resolveGroup('a', group!, 'root'), null);
  } finally { down.restore(); }
});
