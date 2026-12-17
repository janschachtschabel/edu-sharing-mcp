/**
 * output-schema-errors.test.ts – a coded error must reach a client that follows
 * the specification.
 *
 * The SDK client validates `structuredContent` against the tool's advertised
 * `outputSchema` whenever it is PRESENT — also on an `isError` result. A coded
 * error carries `structuredContent.error`, so under a success-only schema
 * `callTool` THROWS (-32602) and the client sees neither code nor message. A
 * client that never listed the tools validates nothing, which is why every
 * call here goes through the strict `connectedClient`.
 *
 * Proven generically for every tool with an output schema (so a new tool
 * cannot regress), and end to end for a real error path.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, outputValidator, successSchemaOf } from '../fetchMock.js';
import { clearShortCaches } from '../../src/server/short-cache.js';

test('every advertised output schema is an object schema that accepts a coded error and nothing looser', async () => {
  const client = await connectedClient();
  try {
    const tools = (await client.listTools()).tools.filter(t => t.outputSchema);
    assert.ok(tools.length >= 15, `tools with an output schema: ${tools.length}`);
    for (const tool of tools) {
      assert.equal((tool.outputSchema as { type?: string }).type, 'object', tool.name);
      const validate = outputValidator(tool);
      assert.equal(validate({ error: { code: 'x', message: 'y' } }).valid, true, `${tool.name}: a coded error`);
      assert.equal(validate({ error: { code: 'upstream_busy', message: 'y', retryAfter: 3, candidates: [{ nodeId: 'a' }] } }).valid, true,
        `${tool.name}: what a client reads beside the code`);
      assert.equal(validate({ error: { code: 'x' } }).valid, false, `${tool.name}: an error without a message`);
      assert.equal(validate({ error: 'boom' }).valid, false, `${tool.name}: an error that is no object`);
      assert.equal(validate({ undeclaredKeyForThisTest: 1 }).valid, false, `${tool.name}: an undeclared key`);
      assert.equal((successSchemaOf(tool) as { additionalProperties?: unknown }).additionalProperties, false,
        `${tool.name}: the success shape is published closed`);
    }
  } finally { await client.close(); }
});

test('an unresolvable collection name reaches a listing client as ambiguous_collection, not as -32602', async () => {
  clearShortCaches();
  const mock = installFetchMock(() => ({ json: { nodes: [], collections: [], pagination: { total: 0 } } }));
  const client = await connectedClient();
  try {
    const r = await client.callTool({ name: 'list_collection_tree', arguments: { collection: 'Optik' } });
    assert.equal(r.isError, true);
    const error = (r.structuredContent as { error?: { code?: string; message?: string } }).error;
    assert.equal(error?.code, 'ambiguous_collection');
    assert.ok(error?.message);
  } finally { await client.close(); mock.restore(); }
});
