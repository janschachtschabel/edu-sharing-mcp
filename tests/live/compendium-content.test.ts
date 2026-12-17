/**
 * tests/live/compendium-content.test.ts – the collection text in the
 * repository's CONTENT store, against a real repository.
 *
 * The offline suite proves the code sends what we decided to send; this proves
 * the repository does what we assume: a text written through
 * `PUT …/property/content` reads back byte for byte, marks the record with the
 * AI-data aspect, and a removal that clears only that store lets an older
 * ordinary-property text reappear — which is why the tool clears both.
 *
 * Skipped where the repository has no content endpoint (the availability probe
 * answers 404) or the active profile names no content property. Throwaway
 * collection only; it is deleted in every case.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { getNodeMetadata } from '../../src/repo/repo-node.js';
import { resolveServiceCredential, setServiceCredentialForTest } from '../../src/auth/credential.js';
import { applyReadOnlyToolDefaults } from '../../src/apps/tool-defaults.js';
import { CONTENT_STORE_ASPECT, collectionTextContent, collectionTextWriteProperty } from '../../src/profile/profile.js';
import { getCompendiumTexts, readCollectionText } from '../../src/services/compendium.js';
import { contentStoreAvailable } from '../../src/services/repo-features.js';
import { deleteCollection } from '../../src/services/write/collections.js';
import { setProperty, setPropertyContent } from '../../src/services/write/nodes.js';
import { registerCurationCompendiumTool } from '../../src/tools/curation/curation-compendium.js';
import { requireLiveTarget, runStamp } from './guard.js';
import { makeCollection, withCleanup } from './cleanup.js';

const TEXT = '# Überblick\n\nÄußerst „schön“ — 5 €\n\n## Abschnitt\n\nZweiter Absatz.';
const LEGACY_TEXT = 'Alter Text im Altfeld';

/** The tool as a person's login would call it: the service credential, labelled as a user's. */
async function connect(): Promise<Client> {
  const cred = resolveServiceCredential({ user: process.env['SERVICE_USER'], password: process.env['SERVICE_PASSWORD'] });
  assert.ok(cred, 'no service credential');
  setServiceCredentialForTest({ ...cred, source: 'user' });
  const server = new McpServer({ name: 'live', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationCompendiumTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'live-client', version: '0.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  return client;
}

const textOf = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0]?.text ?? '');

async function twoSteps(client: Client, args: Record<string, unknown>) {
  const preview = textOf(await client.callTool({ name: 'update_collection_text', arguments: args }));
  const token = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(preview)?.[1];
  assert.ok(token, `no confirm token in the preview:\n${preview}`);
  const done = await client.callTool({ name: 'update_collection_text', arguments: { ...args, confirmToken: token } });
  return { preview, done, text: textOf(done), isError: (done as { isError?: boolean }).isError === true };
}

test('compendium content store: write, read, aspect, removal over both stores', async (t) => {
  requireLiveTarget();
  const content = collectionTextContent();
  if (!content || !(await contentStoreAvailable())) {
    t.skip('the repository has no content endpoint, or the profile names no content property');
    return;
  }
  const legacy = collectionTextWriteProperty();

  const id = await makeCollection(null, `MCP-Kompendium ${runStamp}`);
  const client = await connect();
  await withCleanup(async () => {
    // Nothing written yet: the endpoint answers "no text" (200, empty), and the record has no aspect.
    assert.deepEqual(await readCollectionText(id, {}), { ok: true, text: null, source: null });
    assert.equal((await getNodeMetadata(id))?.aspects?.includes(CONTENT_STORE_ASPECT) ?? false, false, 'no aspect before the first write');

    // Write through the tool: preview, confirm, read-back inside the tool.
    const written = await twoSteps(client, { nodeId: id, text: TEXT });
    assert.equal(written.isError, false, written.text);
    const read = await readCollectionText(id, {});
    assert.deepEqual(read, { ok: true, text: TEXT, source: 'content' }, 'byte-exact, umlauts and typographic quotes intact');
    assert.equal((await getCompendiumTexts([id]))[0]?.compendiumText, TEXT);
    assert.equal((await getNodeMetadata(id))?.aspects?.includes(CONTENT_STORE_ASPECT), true, 'the aspect marks the record');

    if (!legacy) return;

    // An older text in the ordinary property: the content store wins while it holds one …
    assert.equal(await setProperty(id, legacy, [LEGACY_TEXT]), null);
    // A repository whose model does not know the ordinary property answers 200 and stores nothing;
    // there is no second store to test then.
    const stored = (await getNodeMetadata(id))?.properties?.[legacy];
    if (!stored?.length) {
      console.log(`the repository does not keep ${legacy} on a collection — the second store is not testable here`);
      const removedOnly = await twoSteps(client, { nodeId: id, remove: true });
      assert.equal(removedOnly.isError, false, removedOnly.text);
      assert.deepEqual(await readCollectionText(id, {}), { ok: true, text: null, source: null });
      return;
    }
    assert.equal((await readCollectionText(id, { [legacy]: [LEGACY_TEXT] })).ok && (await readCollectionText(id, { [legacy]: [LEGACY_TEXT] }) as { text: string }).text, TEXT);

    // … and clearing only the content store lets the older text reappear.
    assert.equal(await setPropertyContent(id, content, ''), null);
    assert.deepEqual(await readCollectionText(id, { [legacy]: [LEGACY_TEXT] }), { ok: true, text: LEGACY_TEXT, source: 'legacy' });
    assert.equal(await setPropertyContent(id, content, TEXT), null);

    // The tool's removal clears both and reads both back.
    const removed = await twoSteps(client, { nodeId: id, remove: true });
    assert.match(removed.preview, new RegExp(content));
    assert.match(removed.preview, new RegExp(legacy));
    assert.equal(removed.isError, false, removed.text);
    const meta = await getNodeMetadata(id);
    assert.equal(meta?.properties?.[legacy]?.length ?? 0, 0, 'the ordinary property is gone');
    assert.deepEqual(await readCollectionText(id, meta?.properties), { ok: true, text: null, source: null });
  }, () => [[id, () => deleteCollection(id)]]);
  await client.close();
  setServiceCredentialForTest(null);
});
