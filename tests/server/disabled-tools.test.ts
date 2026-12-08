import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseDisabledTools, matchesDisabledTools } from '../../src/server/disabled-tools.js';

test('names match exactly and case-insensitively, prefixes with a trailing *', () => {
  const rule = parseDisabledTools('delete_*, Get_Wikipedia_Summary');
  assert.equal(matchesDisabledTools(rule, 'delete_content'), true);
  assert.equal(matchesDisabledTools(rule, 'get_wikipedia_summary'), true);
  assert.equal(matchesDisabledTools(rule, 'search_all'), false);
  assert.equal(matchesDisabledTools(rule, 'undelete_content'), false, 'a prefix matches at the start only');
});

test('a bare * and an empty value disable nothing', () => {
  for (const raw of [undefined, '', '*', ' , ']) {
    assert.equal(matchesDisabledTools(parseDisabledTools(raw), 'search_all'), false);
  }
});

test('applyReadOnlyToolDefaults keeps removed tools out of tools/list, plain and seam registrations alike', async () => {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { applyReadOnlyToolDefaults } = await import('../../src/apps/tool-defaults.js');
  const server = new McpServer({ name: 't', version: '1' });
  applyReadOnlyToolDefaults(server, n => n.startsWith('wlo_'));
  const handler = async () => ({ content: [{ type: 'text' as const, text: 'x' }] });
  server.tool('wlo_plain', 'd', {}, handler);
  server.registerTool('wlo_seam', { description: 'd' }, handler);
  server.tool('search_all', 'd', {}, handler);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'c', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name), ['search_all']);
  await client.close();
});
