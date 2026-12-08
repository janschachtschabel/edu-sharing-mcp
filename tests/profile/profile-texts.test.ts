import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { builtinProfileIds, loadProfile, parseProfile, type Profile } from '../../src/profile/profile.js';
import { applyProfileTexts } from '../../src/profile/profile-texts.js';
import { resetTextLayers, toolText } from '../../src/tools/tool-text.js';
import { TOOL_TEXTS } from '../../src/texts/tool-texts.js';
import { connectedClient } from '../fetchMock.js';

afterEach(() => resetTextLayers());

function profileWith(texts: unknown): Profile {
  return parseProfile(
    { id: 'test', label: 'Test', metadataSet: '-default-', dimensions: {}, ...(texts === undefined ? {} : { texts }) },
    '"test"',
  );
}

test('a profile without texts parses to an empty map and registers nothing', () => {
  resetTextLayers();
  const profile = profileWith(undefined);
  assert.deepEqual(profile.texts, {});
  applyProfileTexts(profile);
  assert.equal(toolText('get_content_text.title'), TOOL_TEXTS['get_content_text.title']);
});

test('an empty or non-string text is refused by the schema', () => {
  assert.throws(() => profileWith({ 'get_content_text.title': '' }), /texts\.get_content_text\.title/);
  assert.throws(() => profileWith({ 'get_content_text.title': 3 }), /texts\.get_content_text\.title/);
});

test('profile texts replace the named keys and leave the rest', () => {
  resetTextLayers();
  applyProfileTexts(profileWith({ 'get_content_text.title': 'Text eines Materials' }));
  assert.equal(toolText('get_content_text.title'), 'Text eines Materials');
  assert.equal(toolText('get_node_details.title'), TOOL_TEXTS['get_node_details.title']);
});

test('an unknown key is refused with the profile named', () => {
  resetTextLayers();
  assert.throws(
    () => applyProfileTexts(profileWith({ 'get_content_txt.title': 'x' })),
    /^Error: Profil "test": texts ist ungültig: Unknown tool text key "get_content_txt\.title"/,
  );
});

test('a placeholder the base text lacks is refused', () => {
  resetTextLayers();
  assert.throws(
    () => applyProfileTexts(profileWith({ 'get_content_text.param.maxChars': 'bis {limit}' })),
    /Profil "test".*placeholders the base text does not have: limit/,
  );
});

test('texts applied after the first lookup are refused instead of half-applied', () => {
  resetTextLayers();
  toolText('get_content_text.title');
  assert.throws(
    () => applyProfileTexts(profileWith({ 'get_content_text.title': 'zu spät' })),
    /Profil "test".*already read/,
  );
});

test('profile texts reach tools/list', async () => {
  resetTextLayers();
  applyProfileTexts(profileWith({ 'get_content_text.description': 'Liest den Text eines Materials.' }));
  const client = await connectedClient();
  try {
    const tool = (await client.listTools()).tools.find(t => t.name === 'get_content_text');
    assert.equal(tool?.description, 'Liest den Text eines Materials.');
  } finally {
    await client.close();
  }
});

test('every built-in profile carries texts that apply', () => {
  for (const id of builtinProfileIds()) {
    resetTextLayers();
    assert.doesNotThrow(() => applyProfileTexts(loadProfile(id)), `profile ${id}`);
  }
});

test('both entry points apply the profile texts before any server is created', () => {
  for (const file of ['src/stdio.ts', 'src/http.ts']) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    const applied = source.indexOf('applyProfileTexts();');
    assert.ok(applied > 0, `${file} calls applyProfileTexts()`);
    assert.ok(applied > source.indexOf('requireProfile();'), `${file}: after requireProfile`);
    const created = source.indexOf('createMcpServer(');
    const listening = source.indexOf('.listen(');
    for (const later of [created, listening].filter(i => i > 0)) {
      assert.ok(applied < later, `${file}: before the server is created or listens`);
    }
  }
});
