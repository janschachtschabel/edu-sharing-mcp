/**
 * missing-parts.test.ts – a bundling answer names the parts that did not come
 * back, with a code, instead of handing out an empty list that reads as
 * "there is nothing". The rest of the answer still arrives.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, makeNode, toolText, type MockResult } from '../fetchMock.js';
import { clearShortCaches } from '../../src/server/short-cache.js';
import { stopSkillRegistryCache } from '../../src/services/skill-registry-cache.js';

type Missing = Array<{ part: string; code: string; retryAfter?: number }>;

async function call(name: string, args: Record<string, unknown>, handler: (url: string) => MockResult) {
  const mock = installFetchMock(handler);
  const client = await connectedClient();
  try {
    const r = await client.callTool({ name, arguments: args });
    return { r, sc: r.structuredContent as Record<string, unknown> & { missing?: Missing }, text: toolText(r) };
  } finally { await client.close(); mock.restore(); }
}

beforeEach(() => { clearShortCaches(); stopSkillRegistryCache(); });

const isCollectionSearch = (url: string) => (url.includes('/search/v1/queries/') && url.includes('/collections?'))
  || url.includes('/collection/v1/collections/-home-/search');

test('search_all: a collections search that did not answer is missing, not "Keine Sammlungen gefunden"', async () => {
  const { r, sc, text } = await call('search_all', { query: 'Optik', include: ['content', 'collections'] }, (url) => {
    if (isCollectionSearch(url)) return { status: 503, json: {} };
    return { json: { nodes: [makeNode('m1', 'Optik-Material')], pagination: { total: 1, from: 0, count: 1 } } };
  });
  assert.equal(r.isError, undefined, text);
  assert.deepEqual(sc.missing, [{ part: 'collections', code: 'upstream_error' }]);
  assert.doesNotMatch(text, /Keine Sammlungen gefunden/);
  assert.match(text, /Nicht geladen: collections \(upstream_error\)/);
  assert.equal((sc['content'] as { count: number }).count, 1, 'the content bucket still came');
});

test('search_all: every leg answered — no missing field at all', async () => {
  const { sc } = await call('search_all', { query: 'Optik', include: ['content', 'collections'] },
    () => ({ json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } }));
  assert.equal(sc.missing, undefined);
});

test('get_related_content: an unreadable sibling listing is a missing part with its code', async () => {
  const seed = makeNode('seed', 'Linsen', { 'virtual:primaryparent_nodeid': ['parent'] });
  const { sc } = await call('get_related_content', { nodeId: 'seed', includeSiblings: true }, (url) => {
    if (url.includes('/nodes/-home-/seed/metadata')) return { json: { node: seed } };
    if (url.includes('/parent/children')) return { status: 503, json: {}, headers: { 'retry-after': '5' } };
    return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  assert.deepEqual(sc.missing, [{ part: 'siblings', code: 'upstream_busy', retryAfter: 5 }]);
});

test('get_related_content: an unreadable seed is named as the missing part', async () => {
  const { sc } = await call('get_related_content', { nodeId: 'seed' }, () => ({ status: 403, json: {} }));
  assert.deepEqual(sc.missing, [{ part: 'seed', code: 'forbidden' }]);
});

test('get_node_details: a node that did not load is a missing part; a refused one is not "absent"', async () => {
  const absent = await call('get_node_details', { nodeId: 'n1' }, () => ({ status: 404, json: {} }));
  assert.deepEqual(absent.sc.missing, [{ part: 'node', code: 'not_found' }]);
  const refused = await call('get_node_details', { nodeId: 'n1' }, () => ({ status: 403, json: {} }));
  assert.deepEqual(refused.sc.missing, [{ part: 'node', code: 'forbidden' }]);
});

test('get_node_details: in JSON mode a missing node answers JSON text equal to the structured content; markdown stays prose', async () => {
  const json = await call('get_node_details', { nodeId: 'n1', outputFormat: 'json' }, () => ({ status: 404, json: {} }));
  assert.deepEqual(JSON.parse(json.text), json.sc);
  assert.deepEqual(json.sc, { total: 0, count: 0, results: [], missing: [{ part: 'node', code: 'not_found' }] });
  const md = await call('get_node_details', { nodeId: 'n1' }, () => ({ status: 404, json: {} }));
  assert.throws(() => JSON.parse(md.text));
});

test('get_nodes_details: each id that did not load says why', async () => {
  const { text } = await call('get_nodes_details', { nodeIds: ['ok', 'gone', 'locked'] }, (url) => {
    if (url.includes('/gone/')) return { status: 404, json: {} };
    if (url.includes('/locked/')) return { status: 403, json: {} };
    return { json: { node: makeNode('ok', 'Da') } };
  });
  const payload = JSON.parse(text) as { failed: string[]; missing: Missing };
  assert.deepEqual(payload.failed, ['gone', 'locked']);
  assert.deepEqual(payload.missing, [{ part: 'gone', code: 'not_found' }, { part: 'locked', code: 'forbidden' }]);
});

const isPortalListing = (url: string) => url.includes('/-root-/children/collections');

test('search_topic_pages: an unreachable portal listing is missing, not "Keine Themenseiten"', async () => {
  const { r, sc, text } = await call('search_topic_pages', { query: 'Optik' }, (url) => {
    if (isPortalListing(url)) return { status: 503, json: {}, headers: { 'retry-after': '7' } };
    return { json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  assert.equal(r.isError, undefined, text);
  assert.deepEqual(sc.missing, [{ part: 'portals', code: 'upstream_busy', retryAfter: 7 }]);
  assert.match(text, /Nicht geladen: portals \(upstream_busy\)/);
  assert.doesNotMatch(text, /Keine Themenseiten für/);
});

test('search_topic_pages: every leg answered and nothing matched — the plain miss, no missing field', async () => {
  const { sc, text } = await call('search_topic_pages', { query: 'Optik' },
    () => ({ json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } }));
  assert.equal(sc.missing, undefined);
  assert.match(text, /Keine Themenseiten für/);
});

test('get_topic_page_content by query: an unreachable portal listing is missing, not reason "no_match" alone', async () => {
  const { r, sc, text } = await call('get_topic_page_content', { query: 'Optik', outputFormat: 'json' }, (url) => {
    if (isPortalListing(url)) return { status: 500, json: {} };
    return { json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  assert.equal(r.isError, undefined, text);
  assert.deepEqual(sc.missing, [{ part: 'portals', code: 'upstream_error' }]);
  assert.deepEqual((JSON.parse(text) as { missing?: Missing }).missing, sc.missing, 'block 0 carries it too');
});

test('search_all: an unreachable portal listing makes the topicPages bucket missing, with its wait', async () => {
  const { sc } = await call('search_all', { query: 'Optik', include: ['content', 'topicPages'] }, (url) => {
    if (isPortalListing(url)) return { status: 429, json: {}, headers: { 'retry-after': '3' } };
    return { json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  assert.deepEqual(sc.missing, [{ part: 'topicPages', code: 'upstream_busy', retryAfter: 3 }]);
});

const portal = makeNode('p1', 'Optik', { 'ccm:page_config_ref': ['workspace://SpacesStore/cfg1'] });

test('search_topic_pages: a matched portal whose page could not be read is a missing candidate', async () => {
  const { sc, text } = await call('search_topic_pages', { query: 'Optik' }, (url) => {
    if (isPortalListing(url)) return { json: { collections: [portal], pagination: { total: 1 } } };
    if (url.includes('/nodes/-home-/p1/metadata')) return { status: 503, json: {}, headers: { 'retry-after': '4' } };
    return { json: { nodes: [], collections: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  assert.deepEqual(sc.missing, [{ part: 'candidates', code: 'upstream_busy', retryAfter: 10 }]);
  assert.doesNotMatch(text, /Keine Themenseiten für/);
});

test('search_topic_pages by collectionId: an outage is a coded error, a 404 the plain miss', async () => {
  const outage = await call('search_topic_pages', { collectionId: 'p1' }, () => ({ status: 503, json: {} }));
  assert.equal((outage.r.structuredContent as { error?: { code?: string } }).error?.code, 'upstream_busy');
  const gone = await call('search_topic_pages', { collectionId: 'p1' }, () => ({ status: 404, json: {} }));
  assert.equal(gone.r.isError, undefined);
  assert.match(gone.text, /Keine Themenseiten/);
});
