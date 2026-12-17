/**
 * tools-curation-submit-contents-receiver.test.ts – the editorial receiver of
 * `submit_contents`.
 *
 * Who receives a submission is the repository's workflow configuration
 * (`REVIEW_RECEIVER`). Without one, or with one the repository does not know,
 * the workflow call answers 200 and the record lands in nobody's queue — so the
 * batch tool refuses both before it offers a key, and names the receiver in the
 * sentence the key binds to.
 */

import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationSubmitManyTool } from '../../../src/tools/curation/curation-submit-many.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { installFetchMock, toolText, type MockResult } from '../../fetchMock.js';
import { stockTest, wloTest } from '../../profile-scope.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const TOOL = 'submit_contents';

async function scene(groupStatus: number) {
  setServiceCredentialForTest(MARIA);
  const requests: Array<{ method: string; url: string; body: string }> = [];
  const mock = installFetchMock((url, init): MockResult => {
    requests.push({ method: init?.method ?? 'GET', url, body: String(init?.body ?? '') });
    if (url.includes('/iam/v1/groups/')) return { status: groupStatus, json: {} };
    return { json: { node: { ref: { id: 'r1', repo: '-home-' }, type: 'ccm:io', properties: { 'cclom:title': ['Arbeitsblatt'] } } } };
  });
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationSubmitManyTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  const end = async () => { await c.close(); mock.restore(); setServiceCredentialForTest(null); };
  return { c, requests, end };
}

const errorOf = (r: unknown) => (r as { structuredContent?: { error?: Record<string, unknown> } }).structuredContent?.error;
const writes = (requests: Array<{ method: string }>) => requests.filter(r => r.method !== 'GET');

wloTest('the preview names the receiver, and the workflow request carries exactly that receiver', async () => {
  const s = await scene(200);
  try {
    const preview = await s.c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'r1' }] } });
    assert.notEqual(preview.isError, true, toolText(preview));
    assert.match(toolText(preview), /\(Empfänger: GROUP_ORG_WLO-Uploadmanager\)/);
    const token = /confirmToken: ([A-Za-z0-9_-]+)/.exec(toolText(preview))![1]!;
    await s.c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'r1' }], confirmToken: token } });
    const put = s.requests.find(r => r.method === 'PUT' && r.url.includes('/workflow'));
    assert.ok(put, 'a workflow request was sent');
    assert.deepEqual((JSON.parse(put.body) as { receiver: unknown }).receiver, [{ authorityName: 'GROUP_ORG_WLO-Uploadmanager' }]);
  } finally { await s.end(); }
});

wloTest('a receiver the repository does not know is refused before any key', async () => {
  const s = await scene(404);
  try {
    const r = await s.c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'r1' }] } });
    assert.equal(r.isError, true);
    assert.deepEqual([errorOf(r)?.['code'], errorOf(r)?.['outcomeOpen']], ['rejected', false]);
    assert.match(toolText(r), /existiert in diesem Repository nicht/);
    assert.doesNotMatch(toolText(r), /confirmToken/);
    assert.deepEqual(writes(s.requests), []);
  } finally { await s.end(); }
});

stockTest('an instance without a configured receiver refuses before any key', async () => {
  const s = await scene(200);
  try {
    const r = await s.c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'r1' }] } });
    assert.equal(r.isError, true);
    assert.deepEqual([errorOf(r)?.['code'], errorOf(r)?.['outcomeOpen']], ['rejected', false]);
    assert.match(toolText(r), /REVIEW_RECEIVER/);
    assert.doesNotMatch(toolText(r), /confirmToken/);
    assert.deepEqual(s.requests, [], 'nothing was asked of the repository');
  } finally { await s.end(); }
});
