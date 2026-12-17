/**
 * error-codes-read.test.ts – the read tools answer a failure with a CODE a
 * program can act on, through a client that has listed the tools (so every
 * answer is validated against the advertised schema, error branch included).
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, toolText, type MockResult } from '../fetchMock.js';
import { clearShortCaches } from '../../src/server/short-cache.js';
import { stopSkillRegistryCache } from '../../src/services/skill-registry-cache.js';

interface ErrorField { code?: string; message?: string; retryAfter?: number; [k: string]: unknown }

async function call(name: string, args: Record<string, unknown>, handler: (url: string) => MockResult) {
  const mock = installFetchMock(handler);
  const client = await connectedClient();
  try {
    const r = await client.callTool({ name, arguments: args });
    return { r, error: (r.structuredContent as { error?: ErrorField } | undefined)?.error, text: toolText(r) };
  } finally { await client.close(); mock.restore(); }
}

beforeEach(() => { clearShortCaches(); stopSkillRegistryCache(); });

test('a busy repository: upstream_busy with the wait it named, end to end from the response header', async () => {
  const { r, error, text } = await call('search_content', { query: 'Optik' },
    () => ({ status: 503, json: {}, headers: { 'retry-after': '12' } }));
  assert.equal(r.isError, true);
  assert.equal(error?.code, 'upstream_busy');
  assert.equal(error?.retryAfter, 12);
  assert.match(text, /12 s/);
});

test('a busy repository that named no wait: the documented estimate', async () => {
  const { error } = await call('get_collection_contents', { nodeId: 'c1' }, () => ({ status: 429, json: {} }));
  assert.equal(error?.code, 'upstream_busy');
  assert.equal(error?.retryAfter, 10);
});

test('a broken repository: upstream_error and no wait', async () => {
  const { error } = await call('search_content', { query: 'Optik' }, () => ({ status: 500, json: {} }));
  assert.equal(error?.code, 'upstream_error');
  assert.equal(error?.retryAfter, undefined);
});

test('a JSON caller gets the error as block 0', async () => {
  const { r, error } = await call('search_content', { query: 'Optik', outputFormat: 'json' }, () => ({ status: 500, json: {} }));
  assert.deepEqual(JSON.parse((r.content as Array<{ text: string }>)[0]!.text), { error });
});

test('fetch: absent and refused are different codes', async () => {
  const missing = await call('fetch', { id: 'n1' }, () => ({ status: 404, json: {} }));
  assert.equal(missing.error?.code, 'not_found');
  assert.equal(missing.error?.['nodeId'], 'n1');
  const refused = await call('fetch', { id: 'n1' }, () => ({ status: 403, json: {} }));
  assert.equal(refused.error?.code, 'forbidden');
  assert.match(refused.text, /Das heißt NICHT, dass es nicht existiert/);
});

test('get_topic_page_content without any target: invalid_input before any request', async () => {
  let requests = 0;
  const { error } = await call('get_topic_page_content', {}, () => { requests++; return { json: {} }; });
  assert.equal(error?.code, 'invalid_input');
  assert.equal(requests, 0);
});

test('browse_collection_tree with an unknown subject: not_found, the subject named as the field', async () => {
  const { error, text } = await call('browse_collection_tree', { subject: 'Quatschfach' },
    () => ({ json: { collections: [], nodes: [], pagination: { total: 0 } } }));
  assert.equal(error?.code, 'not_found');
  assert.equal(error?.['field'], 'subject');
  assert.match(text, /Kein Fachportal/);
});

test('a repository that cannot be reached says WHY: the network cause is in the answer', async () => {
  const { error, text } = await call('search_content', { query: 'Optik' }, () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' } });
  });
  assert.equal(error?.code, 'upstream_error');
  assert.match(text, /fetch failed \(UNABLE_TO_GET_ISSUER_CERT_LOCALLY\)/);
});
