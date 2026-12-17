/**
 * collection-arg.test.ts – the `collection` argument on the tools that work on
 * ONE collection: a resolved name is said first and carried as
 * `resolvedCollection`; an unresolved one ends the call with
 * `ambiguous_collection` before the tool runs; an id skips the lookup.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, makeNode, toolText, type MockResult } from '../../fetchMock.js';
import { clearShortCaches } from '../../../src/server/short-cache.js';
import { stockTest, wloTest } from '../../profile-scope.js';

const isSearch = (url: string) => (url.includes('/search/v1/queries/') && url.includes('/collections?'))
  || url.includes('/collection/v1/collections/-home-/search');

function coll(id: string, title: string) {
  return { ...makeNode(id, title, { 'cm:title': [title] }), type: 'ccm:map', aspects: ['ccm:collection'] };
}

/** A repository with the given collections; every collection is empty. */
function repository(colls: Array<{ id: string; title: string }>) {
  const byId = new Map(colls.map(c => [c.id, c]));
  return installFetchMock((url): MockResult => {
    if (url.includes('/search/v1/queries/') && url.includes('/collections?')) return { json: { nodes: colls.map(c => coll(c.id, c.title)) } };
    if (url.includes('/collection/v1/collections/-home-/search')) return { json: { collections: [] } };
    if (url.includes('/-root-/children/collections')) return { json: { collections: [], pagination: { total: 0 } } };
    const id = /\/nodes\/-home-\/([^/?]+)\//.exec(url)?.[1] ?? '';
    const c = byId.get(id);
    if (url.includes('/parents')) return { json: { nodes: [coll(id, c?.title ?? id), coll('p-physik', 'Physik')] } };
    if (url.includes('/metadata')) return c ? { json: { node: coll(c.id, c.title) } } : { status: 404, json: {} };
    return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
}

beforeEach(() => clearShortCaches());

test('list_collection_tree by name: the collection is said first and carried as resolvedCollection', async () => {
  const mock = repository([{ id: 'c-optik', title: 'Optik' }]);
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'list_collection_tree', arguments: { collection: 'optik' } });
    assert.equal(result.isError, undefined, toolText(result));
    assert.match(toolText(result).split('\n')[0]!, /^Sammlung: c-optik · unter Physik — „Optik“$/);
    assert.deepEqual((result.structuredContent as { resolvedCollection?: unknown }).resolvedCollection,
      { nodeId: 'c-optik', title: 'Optik', path: ['Physik'] }, 'declared in the output schema, so it survives validation');
    assert.ok(mock.calls.some(c => c.url.includes('/nodes/-home-/c-optik/children')), 'the tool ran on the resolved id');
  } finally { mock.restore(); }
});

test('two namesakes: ambiguous_collection with candidates, and the tool does not run', async () => {
  const mock = repository([{ id: 'c-1', title: 'Optik' }, { id: 'c-2', title: 'Optik' }]);
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'get_collection_contents', arguments: { collection: 'Optik' } });
    assert.equal(result.isError, true);
    const text = toolText(result);
    assert.match(text, /Mehrere Sammlungen tragen den Titel „Optik“/);
    assert.match(text, /c-1/);
    assert.match(text, /c-2/);
    assert.ok(!mock.calls.some(c => /\/nodes\/-home-\/c-[12]\/children/.test(c.url)), 'no collection was listed on a guess');
  } finally { mock.restore(); }
});

test('a JSON caller gets the refusal as its first block, with the reason as a field', async () => {
  const mock = repository([]);
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'list_collection_tree', arguments: { collection: 'Optik', outputFormat: 'json' } });
    assert.equal(result.isError, true);
    const first = JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as { error: { code: string; reason: string } };
    assert.equal(first.error.code, 'ambiguous_collection');
    assert.equal(first.error.reason, 'none');
  } finally { mock.restore(); }
});

test('with an id the name is ignored and nothing is searched', async () => {
  const mock = repository([{ id: 'c-optik', title: 'Optik' }]);
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'list_collection_tree', arguments: { nodeId: 'c-optik', collection: 'Irgendwas' } });
    assert.equal(result.isError, undefined, toolText(result));
    assert.equal(mock.calls.filter(c => isSearch(c.url)).length, 0);
    assert.equal((result.structuredContent as { resolvedCollection?: unknown }).resolvedCollection, undefined);
  } finally { mock.restore(); }
});

test('neither an id nor a name: invalid_input, before any request', async () => {
  const mock = repository([]);
  try {
    const client = await connectedClient();
    for (const [name, idParam] of [['list_collection_tree', 'nodeId'], ['get_collection_overview', 'collectionId'],
      ['get_collection_contents', 'nodeId'], ['search_within_collection', 'nodeId']] as const) {
      const result = await client.callTool({ name, arguments: {} });
      assert.equal(result.isError, true, name);
      assert.match(toolText(result), new RegExp(`Bitte ${idParam} oder collection angeben`), name);
    }
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});

test('every tool that works on one collection advertises `collection`', async () => {
  const client = await connectedClient();
  const { tools } = await client.listTools();
  const names = ['browse_collection_tree', 'get_collection_contents', 'search_within_collection', 'list_collection_tree', 'get_collection_overview'];
  for (const name of names) {
    const props = Object.keys((tools.find(t => t.name === name)?.inputSchema as { properties: object }).properties);
    assert.ok(props.includes('collection'), name);
  }
});

wloTest('the narrowing subject is offered where the profile filters subjects — under its own name beside a content filter', async () => {
  const client = await connectedClient();
  const { tools } = await client.listTools();
  const props = (name: string) => Object.keys((tools.find(t => t.name === name)?.inputSchema as { properties: object }).properties);
  assert.ok(props('list_collection_tree').includes('discipline'));
  assert.ok(props('search_within_collection').includes('collectionDiscipline'));
  assert.ok(props('get_collection_text').includes('collection'));
});

stockTest('where the profile cannot filter subjects, no narrowing subject is advertised', async () => {
  const client = await connectedClient();
  const { tools } = await client.listTools();
  const props = (name: string) => Object.keys((tools.find(t => t.name === name)?.inputSchema as { properties: object }).properties);
  assert.ok(!props('list_collection_tree').includes('discipline'));
  assert.ok(!props('search_within_collection').includes('collectionDiscipline'));
});
