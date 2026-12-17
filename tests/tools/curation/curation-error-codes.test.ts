/**
 * curation-error-codes.test.ts – every write-tool error carries a code AND
 * `outcomeOpen`: whether the work may have happened although the call failed.
 *
 * The distinction decides what a client may do next. `outcomeOpen: false`
 * proves nothing was written (a refusal before sending, a 4xx other than 429);
 * `true` means look before repeating (a timeout, a lost connection, a 5xx),
 * because repeating a create that landed makes a duplicate.
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, toolText, type MockResult } from '../../fetchMock.js';
import { CURATION_TOOLS } from '../../curation-tools.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { errorText, rejectionReply, writeFailedText } from '../../../src/tools/curation/curation-shared.js';

const USER: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const NODE = 'node-1';

interface ErrorField { code?: string; outcomeOpen?: boolean; retryAfter?: number; [k: string]: unknown }
const errorOf = (r: unknown) => (r as { structuredContent?: { error?: ErrorField } }).structuredContent?.error;

afterEach(() => setServiceCredentialForTest(null));

type JsonSchema = { type?: string; enum?: unknown[]; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema; minimum?: number };

/** The smallest arguments a tool's advertised input schema accepts — enough to reach the handler. */
function minimalArgs(schema: JsonSchema): Record<string, unknown> {
  const value = (s: JsonSchema): unknown => {
    if (s.enum?.length) return s.enum[0];
    switch (s.type) {
      case 'number': case 'integer': return s.minimum ?? 1;
      case 'boolean': return false;
      case 'array': return [value(s.items ?? { type: 'string' })];
      case 'object': return minimalArgs(s);
      default: return 'x';
    }
  };
  return Object.fromEntries((schema.required ?? []).map(k => [k, value(schema.properties?.[k] ?? {})]));
}

test('without a login, EVERY curation tool answers auth_required with outcomeOpen false and the login challenge', async () => {
  const mock = installFetchMock(() => { throw new Error('no request may leave an anonymous write call'); });
  const client = await connectedClient();
  try {
    const { tools } = await client.listTools();
    const curation = tools.filter(t => (CURATION_TOOLS as readonly string[]).includes(t.name));
    // The stock profile lists 13, WLO 14 (update_collection_text); every one is called below.
    assert.ok(curation.length >= 13, `curation tools listed: ${curation.length}`);
    for (const tool of curation) {
      const r = await client.callTool({ name: tool.name, arguments: minimalArgs(tool.inputSchema as JsonSchema) });
      assert.equal(r.isError, true, tool.name);
      assert.deepEqual(
        { code: errorOf(r)?.code, outcomeOpen: errorOf(r)?.outcomeOpen },
        { code: 'auth_required', outcomeOpen: false }, `${tool.name}: ${toolText(r)}`);
      assert.ok((r._meta as Record<string, unknown> | undefined)?.['mcp/www_authenticate'], `${tool.name}: the challenge`);
    }
    assert.equal(mock.calls.length, 0);
  } finally { await client.close(); mock.restore(); }
});

/** A readable record whose DELETE answers as `onDelete` says. */
function deletable(onDelete: () => MockResult) {
  return installFetchMock((_url, init) => {
    if (init?.method === 'DELETE') return onDelete();
    return { json: { node: { ref: { id: NODE, repo: '-home-' }, properties: { 'cclom:title': ['Titel'], 'cm:title': ['Titel'] } } } };
  });
}

async function confirmedDelete(onDelete: () => MockResult) {
  setServiceCredentialForTest(USER);
  const mock = deletable(onDelete);
  const client = await connectedClient();
  try {
    const preview = toolText(await client.callTool({ name: 'delete_content', arguments: { nodeId: NODE } }));
    const token = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(preview)?.[1];
    assert.ok(token, preview);
    return await client.callTool({ name: 'delete_content', arguments: { nodeId: NODE, confirmToken: token } });
  } finally { await client.close(); mock.restore(); }
}

test('a confirmation token nobody issued: confirm_invalid, nothing sent', async () => {
  setServiceCredentialForTest(USER);
  const mock = deletable(() => { throw new Error('must not delete'); });
  const client = await connectedClient();
  try {
    const r = await client.callTool({ name: 'delete_content', arguments: { nodeId: NODE, confirmToken: 'x'.repeat(32) } });
    assert.deepEqual({ code: errorOf(r)?.code, reason: errorOf(r)?.['reason'], open: errorOf(r)?.outcomeOpen },
      { code: 'confirm_invalid', reason: 'unknown', open: false });
  } finally { await client.close(); mock.restore(); }
});

test('the repository refuses the write (403): forbidden, outcomeOpen false', async () => {
  const r = await confirmedDelete(() => ({ status: 403, json: {} }));
  assert.equal(r.isError, true);
  assert.deepEqual({ code: errorOf(r)?.code, open: errorOf(r)?.outcomeOpen }, { code: 'forbidden', open: false });
});

test('the repository fails the write (500): upstream_error, outcomeOpen true — it may have landed', async () => {
  const r = await confirmedDelete(() => ({ status: 500, json: {} }));
  assert.deepEqual({ code: errorOf(r)?.code, open: errorOf(r)?.outcomeOpen }, { code: 'upstream_error', open: true });
});

test('the write timed out: timeout, outcomeOpen true, and the text says to look first', async () => {
  const r = await confirmedDelete(() => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); });
  assert.deepEqual({ code: errorOf(r)?.code, open: errorOf(r)?.outcomeOpen }, { code: 'timeout', open: true });
  assert.match(toolText(r), /nachsehen, bevor er wiederholt wird/);
});

test('the connection died after sending: outcomeOpen true; it never connected: false', async () => {
  const reset = await confirmedDelete(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); });
  assert.equal(errorOf(reset)?.outcomeOpen, true);
  const refused = await confirmedDelete(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
  assert.deepEqual({ code: errorOf(refused)?.code, open: errorOf(refused)?.outcomeOpen }, { code: 'upstream_error', open: false });
});

test('the reply helpers: a refusal is closed, a busy repository carries its wait', () => {
  assert.deepEqual(errorOf(errorText('not_found', 'x')), { code: 'not_found', message: 'x', outcomeOpen: false });
  assert.deepEqual(errorOf(rejectionReply(['a', 'b'])), {
    code: 'rejected', message: 'Die Angaben wurden nicht übernommen:\n- a\n- b', outcomeOpen: false, reasons: ['a', 'b'],
  });
  assert.deepEqual(errorOf(writeFailedText('y', 'HTTP 503 retry-after=4: busy')), {
    code: 'upstream_busy', message: 'y', retryAfter: 4, outcomeOpen: true,
  });
});
