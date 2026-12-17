/**
 * tools-curation-suggestions-compendium.test.ts – accepting a suggestion for the
 * collection text.
 *
 * A proposal may name either id of the text — the content property or the
 * ordinary one — whichever system filed it. Both are ONE field ("Kompendialtext")
 * and go to the store the repository keeps the text in today: the content store
 * where it has one, the ordinary property where it has not. A value sent to the
 * wrong store is the failure this guards: through the property endpoint a
 * content property is not stored, and the proposal would be marked accepted
 * over a record that never received the text.
 *
 * Runs under the WLO profile only (`wloTest`): the collection text and its two stores are WLO profile data
 */

import { afterEach } from 'node:test';
import { wloTest } from '../../profile-scope.js';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationDecisionTool } from '../../../src/tools/curation/curation-decide.js';
import { registerCurationSuggestionTools } from '../../../src/tools/curation/curation-suggestions.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { _resetContentStoreProbe } from '../../../src/services/repo-features.js';
import { installFetchMock, toolText, type MockResult } from '../../fetchMock.js';

const USER: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const NODE = 'coll-1';
const CONTENT = 'ccm:ai_compendium';
const LEGACY = 'ccm:oeh_collection_compendium_text';

afterEach(() => { _resetContentStoreProbe(); setServiceCredentialForTest(null); });

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationSuggestionTools(server, 'Bearer error="invalid_request"');
  registerCurationDecisionTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

/** A collection with both stores and one pending proposal naming `propertyId`. */
function serve(propertyId: string, opts: { probe: number; content?: string; legacy?: string }) {
  _resetContentStoreProbe();
  const state = { content: opts.content ?? '', legacy: opts.legacy as string | undefined, status: 'PENDING' };
  const mock = installFetchMock((url, init): MockResult => {
    const method = init?.method ?? 'GET';
    const decoded = decodeURIComponent(url);
    if (decoded.includes('property=cm:title')) return { status: opts.probe, json: {} };
    if (decoded.includes('/suggestions/v1/')) {
      if (method === 'GET') {
        return { json: { nodeId: NODE, suggestions: { [propertyId]: [
          { id: 's-1', propertyId, value: 'Vorgeschlagener Text', status: state.status, description: 'Fehlt noch.' },
        ] } } };
      }
      state.status = 'ACCEPTED';
      return { json: {} };
    }
    if (decoded.includes('/property/content')) {
      if (method === 'PUT') { state.content = String(init?.body ?? ''); return { json: {} }; }
      return { text: state.content };
    }
    if (decoded.includes('/property?') && method === 'POST') {
      const value = JSON.parse(String(init?.body ?? 'null')) as string[] | null;
      state.legacy = value === null ? undefined : value[0];
      return { json: {} };
    }
    if (decoded.includes('/metadata')) {
      return { json: { node: { ref: { id: NODE, repo: '-home-' }, properties: {
        'cm:title': ['Optik'], ...(state.legacy !== undefined ? { [LEGACY]: [state.legacy] } : {}),
      } } } };
    }
    return { json: {} };
  });
  return { mock, state };
}

function tokenFrom(text: string): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(text);
  assert.ok(m, `no token in reply:\n${text}`);
  return m[1]!;
}

async function accept(c: Client) {
  const args = { nodeId: NODE, suggestionId: 's-1', decision: 'accept' };
  const preview = await c.callTool({ name: 'decide_suggestion', arguments: args });
  const done = await c.callTool({ name: 'decide_suggestion', arguments: { ...args, confirmToken: tokenFrom(toolText(preview)) } });
  return { preview: toolText(preview), done: toolText(done), isError: (done as { isError?: boolean }).isError === true };
}

wloTest('a suggestion for the content property is written to the content store where the repository has one', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve(CONTENT, { probe: 400 });
  const c = await client();
  try {
    const { preview, done, isError } = await accept(c);
    assert.match(preview, /Kompendialtext/);
    assert.equal(isError, false, done);
    assert.equal(state.content, 'Vorgeschlagener Text');
    assert.equal(state.status, 'ACCEPTED');
    assert.equal(mock.calls.filter(x => decodeURIComponent(x.url).includes('/property?')).length, 0, 'no ordinary-property write');
  } finally { await c.close(); mock.restore(); }
});

wloTest('a suggestion for the OLD property id goes to the content store too — both ids are one field', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve(LEGACY, { probe: 400, legacy: 'Alter Text' });
  const c = await client();
  try {
    const { isError, done, preview } = await accept(c);
    assert.match(preview, /Alter Text/, 'the preview shows the text a person sees today');
    assert.equal(isError, false, done);
    assert.equal(state.content, 'Vorgeschlagener Text');
    assert.equal(state.status, 'ACCEPTED');
  } finally { await c.close(); mock.restore(); }
});

wloTest('a suggestion for the content property lands in the ordinary property where the repository has no content endpoint', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve(CONTENT, { probe: 404 });
  const c = await client();
  try {
    const { done, isError } = await accept(c);
    assert.equal(isError, false, done);
    assert.equal(state.legacy, 'Vorgeschlagener Text');
    assert.equal(state.status, 'ACCEPTED');
    assert.equal(mock.calls.filter(x => decodeURIComponent(x.url).includes('/property/content?property=ccm:ai')).length, 0);
  } finally { await c.close(); mock.restore(); }
});
