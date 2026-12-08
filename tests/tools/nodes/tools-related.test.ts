/**
 * tools-related.test.ts – get_related_content says what it could not read.
 *
 * Only a 404 on the seed licenses "nicht gefunden"; a refusal and an outage
 * get their own sentence. And "no further contents in the collection" is a
 * statement only an ANSWERED sibling listing supports.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, makeNode, toolText } from '../../fetchMock.js';

test('get_related_content: the seed miss follows the status', async () => {
  for (const [status, pattern] of [
    [404, /nicht gefunden/],
    [403, /nicht zugänglich/],
    [503, /derzeit nicht abrufbar/],
  ] as const) {
    const mock = installFetchMock((url) => {
      if (url.includes('/metadata')) return { status, json: {} };
      return { json: { nodes: [] } };
    });
    const client = await connectedClient();
    try {
      const text = toolText(await client.callTool({ name: 'get_related_content', arguments: { nodeId: 'seed' } }));
      assert.match(text, pattern, `HTTP ${status}`);
      if (status !== 404) assert.doesNotMatch(text, /nicht gefunden/, `HTTP ${status} must not read as "not found"`);
    } finally {
      await client.close();
      mock.restore();
    }
  }
});

test('get_related_content: a refused or unanswered sibling listing is said, with no count and no "none"', async () => {
  for (const [status, pattern, flag] of [
    [403, /mit dieser Anmeldung nicht lesbar/, 'siblingsRefused'],
    [503, /gerade nicht gelesen werden/, 'siblingsUnread'],
  ] as const) {
    const mock = installFetchMock((url) => {
      if (url.includes('/metadata')) {
        return { json: { node: makeNode('seed', 'Seed', { 'virtual:primaryparent_nodeid': ['parent'] }) } };
      }
      if (url.includes('/children')) return { status, json: {} };
      return { json: { nodes: [] } };
    });
    const client = await connectedClient();
    try {
      const md = await client.callTool({ name: 'get_related_content', arguments: { nodeId: 'seed', includeSiblings: true } });
      const text = toolText(md);
      assert.match(text, pattern);
      assert.doesNotMatch(text, /Keine weiteren Inhalte/);
      assert.doesNotMatch(text, /Aus derselben Sammlung \(0\)/);
      assert.equal((md.structuredContent as Record<string, unknown>)[flag], true);
    } finally {
      await client.close();
      mock.restore();
    }
  }
});
