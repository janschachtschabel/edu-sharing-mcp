/**
 * tools-curation-compendium-content.test.ts – the collection text where the
 * repository keeps it as a CONTENT property (`PUT …/property/content`).
 *
 * The preferred store is the content one; the ordinary property is the store
 * of an instance without the endpoint and the fallback while a text has not
 * moved. What these tests pin: a write goes to the store the reader prefers; a
 * removal clears BOTH (the endpoint answers "no text" with an empty 200, so a
 * removal that left the ordinary property would make the old text reappear and
 * report success); a read-back that disagrees is reported, and a partial
 * removal names what remained.
 *
 * Runs under the WLO profile only (`wloTest`): the collection text and its two stores are WLO profile data
 */

import { afterEach } from 'node:test';
import { wloTest } from '../../profile-scope.js';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationCompendiumTool } from '../../../src/tools/curation/curation-compendium.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { _resetContentStoreProbe } from '../../../src/services/repo-features.js';
import { installFetchMock, toolText, type MockResult } from '../../fetchMock.js';

const USER: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const COLLECTION = 'coll-1';
const CONTENT = 'ccm:ai_compendium';
const LEGACY = 'ccm:oeh_collection_compendium_text';

afterEach(() => { _resetContentStoreProbe(); setServiceCredentialForTest(null); });

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationCompendiumTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Fixture {
  /** The probe's status: 400 = the endpoint exists, 404 = it does not. */
  probe?: number;
  content?: string;
  legacy?: string;
  /** The content PUT is answered 200 and stores nothing. */
  dropContentWrite?: boolean;
  /** The legacy property delete is answered 200 and keeps the value. */
  dropLegacyDelete?: boolean;
}

/** A collection with two stores that follow what the tool writes. */
function serve(f: Fixture = {}) {
  _resetContentStoreProbe();
  const state = { content: f.content ?? '', legacy: f.legacy as string | undefined };
  const mock = installFetchMock((url, init): MockResult => {
    const method = init?.method ?? 'GET';
    const decoded = decodeURIComponent(url);
    if (decoded.includes('property=cm:title')) return { status: f.probe ?? 400, json: {} };
    if (decoded.includes('/property/content')) {
      if (method === 'PUT') {
        if (!f.dropContentWrite) state.content = String(init?.body ?? '').trim() === '' ? '' : String(init?.body);
        return { json: {} };
      }
      return { text: state.content };
    }
    if (decoded.includes('/property?') && method === 'POST') {
      const value = JSON.parse(String(init?.body ?? 'null')) as string[] | null;
      if (!f.dropLegacyDelete || value !== null) state.legacy = value === null ? undefined : value[0];
      return { json: {} };
    }
    if (decoded.includes('/metadata')) {
      return { json: { node: { ref: { id: COLLECTION, repo: '-home-' }, properties: {
        'cm:title': ['Bruchrechnung'], ...(state.legacy !== undefined ? { [LEGACY]: [state.legacy] } : {}),
      } } } };
    }
    return { json: {} };
  });
  return { mock, state };
}

const writes = (m: ReturnType<typeof installFetchMock>) => m.calls.filter(c => (c.init?.method ?? 'GET') !== 'GET');
const contentWrites = (m: ReturnType<typeof installFetchMock>) => writes(m).filter(c => decodeURIComponent(c.url).includes('/property/content'));
const legacyWrites = (m: ReturnType<typeof installFetchMock>) => writes(m).filter(c => !decodeURIComponent(c.url).includes('/property/content'));

function tokenFrom(text: string): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(text);
  assert.ok(m, `no token in reply:\n${text}`);
  return m[1]!;
}

async function call(c: Client, args: Record<string, unknown>) {
  return c.callTool({ name: 'update_collection_text', arguments: { nodeId: COLLECTION, ...args } });
}

/** Preview, then confirm; returns both replies. */
async function twoSteps(c: Client, args: Record<string, unknown>) {
  const preview = await call(c, args);
  const done = await call(c, { ...args, confirmToken: tokenFrom(toolText(preview)) });
  return { preview, done };
}

const isError = (r: unknown) => (r as { isError?: boolean }).isError === true;

wloTest('a write goes to the content endpoint as text/plain and nowhere else', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve();
  const c = await client();
  try {
    const { done } = await twoSteps(c, { text: '# Überblick\n\nÄußerst „schön“ — 5 €' });
    assert.equal(isError(done), false, toolText(done));
    assert.match(toolText(done), /Gespeichert/);
    const w = writes(mock);
    assert.equal(w.length, 1, 'one write: the content PUT');
    const put = w[0]!;
    assert.equal(put.init?.method, 'PUT');
    const url = new URL(put.url);
    assert.match(url.pathname, /\/node\/v1\/nodes\/-home-\/coll-1\/property\/content$/);
    assert.equal(url.searchParams.get('property'), CONTENT);
    assert.equal(new Headers(put.init?.headers).get('content-type'), 'text/plain; charset=UTF-8');
    assert.equal(put.init?.body, '# Überblick\n\nÄußerst „schön“ — 5 €');
    assert.equal(state.content, '# Überblick\n\nÄußerst „schön“ — 5 €');
  } finally { await c.close(); mock.restore(); }
});

wloTest('the preview shows the text a person sees today: the legacy one while the content store is empty — and the legacy text stays', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve({ legacy: 'Alter Text im Altfeld' });
  const c = await client();
  try {
    const { preview, done } = await twoSteps(c, { text: 'Neuer Text' });
    assert.match(toolText(preview), /Alter Text im Altfeld/);
    assert.match(toolText(preview), /Neuer Text/);
    assert.equal(isError(done), false, toolText(done));
    assert.equal(legacyWrites(mock).length, 0, 'the legacy property is not touched by a write');
    assert.equal(state.legacy, 'Alter Text im Altfeld');
  } finally { await c.close(); mock.restore(); }
});

wloTest('the confirm key binds to the before-text: a text that changed after the preview is refused', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve({ content: 'Stand beim Vorschauen' });
  const c = await client();
  try {
    const preview = await call(c, { text: 'Neu' });
    state.content = 'Zwischenzeitlich von jemand anderem geändert';
    const done = await call(c, { text: 'Neu', confirmToken: tokenFrom(toolText(preview)) });
    assert.equal(isError(done), true);
    assert.equal(contentWrites(mock).length, 0, 'nothing was written');
  } finally { await c.close(); mock.restore(); }
});

wloTest('a content write the repository answers 200 and discards is reported as not saved', async () => {
  setServiceCredentialForTest(USER);
  const { mock } = serve({ dropContentWrite: true });
  const c = await client();
  try {
    const { done } = await twoSteps(c, { text: 'Neu' });
    assert.equal(isError(done), true);
    assert.match(toolText(done), /nicht gespeichert/i);
  } finally { await c.close(); mock.restore(); }
});

wloTest('a removal clears BOTH stores, says so in the preview, and reads both back', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve({ content: 'Neuer Text', legacy: 'Alter Text' });
  const c = await client();
  try {
    const { preview, done } = await twoSteps(c, { remove: true });
    const p = toolText(preview);
    assert.match(p, /Sammlung selbst bleibt/i);
    assert.match(p, new RegExp(CONTENT), 'names the content store');
    assert.match(p, new RegExp(LEGACY), 'names the legacy property');
    assert.equal(isError(done), false, toolText(done));
    assert.match(toolText(done), /entfernt/);
    assert.equal(contentWrites(mock).length, 1);
    assert.equal(String(contentWrites(mock)[0]!.init?.body ?? ''), '', 'an empty body removes the content text');
    assert.equal(legacyWrites(mock).length, 1);
    assert.equal(state.content, '');
    assert.equal(state.legacy, undefined);
  } finally { await c.close(); mock.restore(); }
});

wloTest('a removal names and clears only the store that holds a text', async () => {
  setServiceCredentialForTest(USER);
  const { mock } = serve({ content: 'Nur im neuen Speicher' });
  const c = await client();
  try {
    const { preview, done } = await twoSteps(c, { remove: true });
    assert.match(toolText(preview), new RegExp(CONTENT));
    assert.doesNotMatch(toolText(preview), new RegExp(LEGACY));
    assert.equal(isError(done), false, toolText(done));
    assert.equal(legacyWrites(mock).length, 0, 'no delete on a property that holds nothing');
  } finally { await c.close(); mock.restore(); }
});

wloTest('a removal with no text in either store has nothing to do', async () => {
  setServiceCredentialForTest(USER);
  const { mock } = serve();
  const c = await client();
  try {
    const res = await call(c, { remove: true });
    assert.equal(isError(res), true);
    assert.match(toolText(res), /keinen Kompendialtext/);
    assert.equal(writes(mock).length, 0);
  } finally { await c.close(); mock.restore(); }
});

wloTest('a partial removal is write_unverified and names what remained', async () => {
  setServiceCredentialForTest(USER);
  const { mock } = serve({ content: 'Neuer Text', legacy: 'Alter Text', dropLegacyDelete: true });
  const c = await client();
  try {
    const { done } = await twoSteps(c, { remove: true });
    assert.equal(isError(done), true);
    assert.match(toolText(done), new RegExp(LEGACY), 'names the store that still holds a text');
    assert.doesNotMatch(toolText(done), /Kompendialtext von .* entfernt\./, 'never claims the removal happened');
    assert.equal((done as { structuredContent?: { error?: { code?: string } } }).structuredContent?.error?.code, 'write_unverified');
  } finally { await c.close(); mock.restore(); }
});

wloTest('a removal whose content clear was discarded is write_unverified and names the content store', async () => {
  setServiceCredentialForTest(USER);
  const { mock } = serve({ content: 'Neuer Text', dropContentWrite: true });
  const c = await client();
  try {
    const { done } = await twoSteps(c, { remove: true });
    assert.equal(isError(done), true);
    assert.match(toolText(done), new RegExp(CONTENT));
  } finally { await c.close(); mock.restore(); }
});

wloTest('without the endpoint the write path is the ordinary property, unchanged', async () => {
  setServiceCredentialForTest(USER);
  const { mock, state } = serve({ probe: 404, legacy: 'Alter Text' });
  const c = await client();
  try {
    const { done } = await twoSteps(c, { text: 'Neuer Text' });
    assert.equal(isError(done), false, toolText(done));
    assert.equal(contentWrites(mock).length, 0);
    assert.equal(mock.calls.filter(x => decodeURIComponent(x.url).includes('/property/content') && !x.url.includes('cm')).length, 0, 'the content endpoint is never read');
    const w = legacyWrites(mock);
    assert.equal(w.length, 1);
    assert.equal(new URL(w[0]!.url).searchParams.get('property'), LEGACY);
    assert.deepEqual(JSON.parse(String(w[0]!.init?.body)), ['Neuer Text']);
    assert.equal(state.legacy, 'Neuer Text');
  } finally { await c.close(); mock.restore(); }
});
