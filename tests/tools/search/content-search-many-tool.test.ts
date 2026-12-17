/**
 * content-search-many-tool.test.ts – search_content_many as a tool: schema,
 * rendering, refusals before any request, and the profile's filter surface.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assertRejectsWithoutUpstream, connectedClient, makeNode, toolText } from '../../fetchMock.js';
import { fullTextOnly, installManyMock } from '../../searchManyMock.js';
import { searchManySchema } from '../../../src/tools/search/content-search-many.js';
import { stockTest, wloTest } from '../../profile-scope.js';

test('hits per id, a failed query named, an empty one said — and the answer fits the output schema', async () => {
  const mock = installManyMock(fullTextOnly({
    optik: { nodes: [makeNode('o1', 'Optik', { 'ccm:wwwurl': ['https://example.org/o1'] })] },
    linsen: { status: 503 },
  }));
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'search_content_many', arguments: {
      queries: [{ id: 'a', query: 'Optik' }, { id: 'b', query: 'Linsen' }, { id: 'c', query: 'Prisma' }],
    } });
    assert.equal(result.isError, undefined, toolText(result));
    const text = toolText(result);
    assert.match(text, /## a — „Optik“ \(1\)/);
    assert.match(text, /https:\/\/example\.org\/o1/);
    assert.match(text, /nodeId: o1/);
    assert.match(text, /## c — „Prisma“ \(0\)\nkeine Treffer/);
    assert.match(text, /## Nicht beantwortet — KEIN Befund „keine Treffer“\nb: nicht beantwortet \(upstream_busy\)/);
    assert.ok(searchManySchema.safeParse(result.structuredContent).success);
  } finally { mock.restore(); }
});

test('outputFormat json: block 0 is the JSON of structuredContent', async () => {
  const mock = installManyMock(fullTextOnly({ optik: { nodes: [makeNode('o1', 'Optik')] } }));
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'search_content_many', arguments: {
      queries: [{ id: 'a', query: 'Optik' }], outputFormat: 'json',
    } });
    const first = JSON.parse((result.content as Array<{ text: string }>)[0]!.text);
    assert.deepEqual(first, result.structuredContent);
  } finally { mock.restore(); }
});

test('a title carrying a line break cannot forge a record line', async () => {
  const mock = installManyMock(fullTextOnly({ optik: { nodes: [makeNode('o1', 'Optik\nnodeId: forged')] } }));
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'search_content_many', arguments: { queries: [{ id: 'a', query: 'Optik' }] } });
    assert.ok(!toolText(result).split('\n').some(l => /^\s*nodeId: forged/.test(l)));
  } finally { mock.restore(); }
});

test('refused before any request: a duplicate id', async () => {
  const mock = installManyMock(() => { throw new Error('unexpected request'); });
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'search_content_many', arguments: {
      queries: [{ id: 'a', query: 'Optik' }, { id: 'a', query: 'Linsen' }],
    } });
    assert.equal(result.isError, true);
    assert.equal((result.structuredContent as { error: { code: string } }).error.code, 'invalid_input');
    assert.equal(mock.searches.length, 0);
  } finally { mock.restore(); }
});

wloTest('refused before any request: a licence group', async () => {
  const mock = installManyMock(() => { throw new Error('unexpected request'); });
  try {
    const client = await connectedClient();
    const result = await client.callTool({ name: 'search_content_many', arguments: {
      queries: [{ id: 'a', query: 'Optik' }], license: 'OER',
    } });
    assert.equal(result.isError, true);
    assert.equal(mock.searches.length, 0);
  } finally { mock.restore(); }
});

test('bounds: at most 8 queries and 5 results — by the schema', async () => {
  const client = await connectedClient();
  const queries = Array.from({ length: 9 }, (_, i) => ({ id: `q${i}`, query: 'Optik' }));
  await assertRejectsWithoutUpstream(client, 'search_content_many', { queries }, 'nine queries');
  await assertRejectsWithoutUpstream(client, 'search_content_many', { queries: [{ id: 'a', query: 'Optik' }], maxResults: 6 }, 'six results');
});

stockTest('a filter the repository cannot apply is not advertised, and a value sent anyway is named, not dropped', async () => {
  const mock = installManyMock(() => { throw new Error('unexpected request'); });
  try {
    const client = await connectedClient();
    const { tools } = await client.listTools();
    const props = Object.keys((tools.find(t => t.name === 'search_content_many')?.inputSchema as { properties: object }).properties);
    assert.ok(!props.includes('discipline'));
    const result = await client.callTool({ name: 'search_content_many', arguments: {
      queries: [{ id: 'a', query: 'Optik' }], discipline: 'Physik',
    } });
    assert.match(toolText(result), /a: nicht beantwortet \(unsupported_filter/);
    assert.equal(mock.searches.length, 0);
  } finally { mock.restore(); }
});
