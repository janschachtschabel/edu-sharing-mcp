/**
 * The top level without a configured root: the repository's level-0 listing.
 *
 * This file must NOT import `root-collection-env.ts` — it exercises the unset
 * case, and `node --test` gives each file its own process.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ROOT_COLLECTION_ID, getTopLevelCollections } from '../../src/repo/repo-api.js';
import { connectedClient, installFetchMock, makeNode, toolText } from '../fetchMock.js';

const LEVEL0 = '/collection/v1/collections/-home-/-root-/children/collections';

function skipOf(url: string): number {
  return Number(new URL(url).searchParams.get('skipCount') ?? '0');
}

test('the suite runs this file with no root collection configured', () => {
  assert.equal(ROOT_COLLECTION_ID, undefined);
});

test('unset root: the level-0 listing of public collections is read, with our projection', async () => {
  const mock = installFetchMock((url) => {
    assert.ok(url.includes(LEVEL0), `unexpected url: ${url}`);
    return { json: { collections: [makeNode('c-1', 'Mathematik')], pagination: { total: 1, from: 0, count: 1 } } };
  });
  try {
    const r = await getTopLevelCollections(50);
    assert.equal(r.reachable, true);
    assert.deepEqual(r.nodes.map(n => n.ref?.id), ['c-1']);
    const params = new URL(mock.calls[0]!.url).searchParams;
    assert.equal(params.get('scope'), 'EDU_ALL');
    assert.equal(params.get('fetchCounts'), 'false');
    assert.ok(params.getAll('propertyFilter').includes('ccm:page_config_ref'),
      'the projection must carry the topic-page marker');
  } finally {
    mock.restore();
  }
});

test('a short page advances by what was RETURNED, so nothing is skipped and repeats collapse', async () => {
  // The repository filters after paging: a page can hold fewer entries than
  // requested while more follow. Advancing by the requested size would skip.
  const mock = installFetchMock((url) => {
    const skip = skipOf(url);
    if (skip === 0) return { json: { collections: [makeNode('a', 'A'), makeNode('b', 'B')], pagination: { total: 4 } } };
    if (skip === 2) return { json: { collections: [makeNode('b', 'B'), makeNode('c', 'C')], pagination: { total: 4 } } };
    if (skip === 4) return { json: { collections: [], pagination: { total: 4 } } };
    throw new Error(`unexpected skipCount ${skip}`);
  });
  try {
    const r = await getTopLevelCollections(50);
    assert.deepEqual(r.nodes.map(n => n.ref?.id), ['a', 'b', 'c']);
    assert.deepEqual(mock.calls.map(c => skipOf(c.url)), [0, 2]);
  } finally {
    mock.restore();
  }
});

test('a failed first page is unreachable, not an empty top level', async () => {
  const mock = installFetchMock(() => ({ status: 503, json: {} }));
  try {
    const r = await getTopLevelCollections(50);
    assert.deepEqual({ ...r, detail: undefined }, { nodes: [], reachable: false, status: 503, detail: undefined });
    assert.match(r.detail ?? '', /^getLevel0Collections failed: 503\b/, 'the detail a thrower needs: status in the failure format');
  } finally {
    mock.restore();
  }
});

test('a failed later page keeps what was read', async () => {
  const mock = installFetchMock((url) => (skipOf(url) === 0
    ? { json: { collections: [makeNode('a', 'A')], pagination: { total: 3 } } }
    : { status: 500, json: {} }));
  try {
    const r = await getTopLevelCollections(50);
    assert.equal(r.reachable, true);
    assert.deepEqual(r.nodes.map(n => n.ref?.id), ['a']);
  } finally {
    mock.restore();
  }
});

test('search_collections without parentNodeId lists the level-0 collections', async () => {
  const mock = installFetchMock((url) => (url.includes(LEVEL0)
    ? { json: { collections: [makeNode('c-1', 'Mathematik')], pagination: { total: 1 } } }
    : { json: { nodes: [] } }));
  const client = await connectedClient();
  try {
    const result = await client.callTool({ name: 'search_collections', arguments: { query: '' } });
    assert.ok(!result.isError, toolText(result as never));
    assert.match(toolText(result as never), /Mathematik/);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('health_check without a configured root reports no root id and checks none', async () => {
  const mock = installFetchMock((url) => {
    assert.ok(url.includes('/_about'), `only the about endpoint may be asked: ${url}`);
    return { json: {} };
  });
  const client = await connectedClient();
  try {
    const payload = JSON.parse(toolText((await client.callTool({ name: 'health_check', arguments: {} })) as never));
    assert.equal(payload.ok, true);
    assert.equal(payload.rootNodeId, null);
    assert.equal(payload.rootSource, 'level0');
    assert.equal(payload.rootResolved, null);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('unset root: browse_collection_tree without arguments starts at the level-0 collections', async () => {
  // A stock edu-sharing groups nothing under one parent, so the tree's top
  // level is the public level-0 listing — before, the call failed for want of a
  // nodeId on exactly the instances that have no root to name.
  const mock = installFetchMock((url) => {
    if (url.includes(LEVEL0)) {
      return { json: { collections: [makeNode('c-1', 'Mathematik'), makeNode('c-2', 'Biologie')],
        pagination: { total: 2, from: 0, count: 2 } } };
    }
    return { json: { nodes: [] } };
  });
  const client = await connectedClient();
  try {
    const result = await client.callTool({
      name: 'browse_collection_tree',
      arguments: { outputFormat: 'json' },
    });
    assert.notEqual((result as any).isError, true, toolText(result as any));
    const payload = JSON.parse(toolText(result as any));
    assert.equal(payload.parent, '');
    assert.deepEqual(payload.results.map((n: { nodeId: string }) => n.nodeId), ['c-2', 'c-1']);
  } finally {
    await client.close();
    mock.restore();
  }
});
