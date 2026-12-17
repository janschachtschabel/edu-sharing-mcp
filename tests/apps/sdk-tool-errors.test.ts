/**
 * sdk-tool-errors.test.ts – a call the MCP SDK refuses before any handler runs
 * (arguments outside the input schema, an unknown tool) still carries a coded
 * `structuredContent.error`, like every answer a handler refuses.
 *
 * The SDK builds that answer itself; `codeSdkToolErrors` replaces its builder.
 * The builder is private in the SDK's types, so these tests are what notices
 * an SDK update that renames it: the coded field would silently disappear.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient } from '../fetchMock.js';

type Coded = { isError?: boolean; structuredContent?: { error?: { code?: string; message?: string } }; content?: Array<{ text: string }> };

test('arguments outside the input schema answer invalid_input, the SDK text kept as message', async () => {
  const client = await connectedClient();
  try {
    const result = await client.callTool({ name: 'lookup_vocabulary', arguments: { vocabulary: 'gibtsnicht' } }) as Coded;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent?.error?.code, 'invalid_input');
    assert.match(result.structuredContent?.error?.message ?? '', /Input validation error/);
    assert.equal(result.content?.[0]?.text, result.structuredContent?.error?.message);
  } finally { await client.close(); }
});

test('a query longer than the schema allows is invalid_input too', async () => {
  const client = await connectedClient();
  try {
    const result = await client.callTool({ name: 'search_all', arguments: { query: 'x'.repeat(201) } }) as Coded;
    assert.equal(result.structuredContent?.error?.code, 'invalid_input');
  } finally { await client.close(); }
});

test('an unknown tool answers invalid_input', async () => {
  const client = await connectedClient();
  try {
    const result = await client.callTool({ name: 'gibt_es_nicht', arguments: {} }) as Coded;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent?.error?.code, 'invalid_input');
  } finally { await client.close(); }
});

test('any other SDK refusal is ours: internal_error, without the detail', async () => {
  const { sdkToolError } = await import('../../src/apps/sdk-tool-errors.js');
  const result = sdkToolError('MCP error -32602: Output validation error: Invalid structured content for tool x: secret/path.ts');
  assert.equal(result.structuredContent.error.code, 'internal_error');
  assert.doesNotMatch(result.structuredContent.error.message, /secret|Output validation/);
});
