import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { toolText, registerTextLayer, resetTextLayers } from '../../src/tools/tool-text.js';
import { TOOL_TEXTS } from '../../src/texts/tool-texts.js';
import { connectedClient } from '../fetchMock.js';
import { wloTest } from '../profile-scope.js';

afterEach(() => resetTextLayers());

test('without layers a key yields the base text', () => {
  resetTextLayers();
  assert.equal(toolText('get_collection_text.title'), TOOL_TEXTS['get_collection_text.title']);
});

test('placeholders named in params are filled, JSON braces pass through', () => {
  resetTextLayers();
  assert.match(toolText('get_content_text.param.maxChars', { maxChars: 1234 }), /default 1234\)/);
  assert.match(toolText('get_collection_text.param.outputFormat', { maxChars: 1 }), /\{entries:\[\{nodeId/);
});

test('the last layer wins, keys it does not name fall through', () => {
  resetTextLayers();
  registerTextLayer({ 'get_collection_text.title': 'eins', 'get_content_text.title': 'A' });
  registerTextLayer({ 'get_collection_text.title': 'zwei' });
  assert.equal(toolText('get_collection_text.title'), 'zwei');
  assert.equal(toolText('get_content_text.title'), 'A');
  assert.equal(toolText('get_url_text.title'), TOOL_TEXTS['get_url_text.title']);
});

test('a layer may move a placeholder but not invent one', () => {
  resetTextLayers();
  registerTextLayer({ 'get_content_text.param.maxChars': 'Höchstens {maxChars} Zeichen.' });
  assert.equal(toolText('get_content_text.param.maxChars', { maxChars: 9 }), 'Höchstens 9 Zeichen.');
  resetTextLayers();
  assert.throws(() => registerTextLayer({ 'get_content_text.param.maxChars': '{other}' }), /placeholders/);
});

test('an unknown key is refused', () => {
  resetTextLayers();
  assert.throws(() => registerTextLayer({ 'no_such_tool.title': 'x' }), /Unknown tool text key/);
});

test('a layer after the first lookup is refused rather than half-applied', () => {
  resetTextLayers();
  toolText('get_content_text.title');
  assert.throws(() => registerTextLayer({ 'get_content_text.title': 'x' }), /already read/);
});

wloTest('a layer reaches tools/list', async () => {
  resetTextLayers();
  registerTextLayer({ 'get_collection_text.description': 'überschrieben' });
  const client = await connectedClient();
  try {
    const tool = (await client.listTools()).tools.find(t => t.name === 'get_collection_text');
    assert.equal(tool?.description, 'überschrieben');
  } finally {
    await client.close();
  }
});

test('every catalog key is used by a tool module', () => {
  const srcDir = fileURLToPath(new URL('../../src/', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap(e => {
    const full = join(dir, e);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });
  const source = files(srcDir).map(f => readFileSync(f, 'utf8')).join('\n');
  const unused = Object.keys(TOOL_TEXTS).filter(key => !source.includes(`toolText('${key}'`));
  assert.deepEqual(unused, [], 'catalog entries nobody reads');
});

test('importing the server reads no tool text, so a layer registered afterwards still applies', async () => {
  // A text looked up while a module loads is fixed before any layer can be
  // registered; the seal in registerTextLayer would then refuse every layer.
  const { spawnSync } = await import('node:child_process');
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e',
    "import('./src/server.ts').then(async () => { const t = await import('./src/tools/tool-text.ts');"
    + " t.registerTextLayer({ 'get_content_text.title': 'x' }); console.log('layer-ok'); })"], { encoding: 'utf8' });
  assert.match(run.stdout, /layer-ok/, run.stderr);
});

/** Every `<module>.texts.ts` below `src/tools/`, with the keys it defines. */
async function textModules(): Promise<Map<string, string[]>> {
  // Keyed by the module path without extension, e.g. `<dir>/search/knowledge`.
  const dir = fileURLToPath(new URL('../../src/tools/', import.meta.url));
  const out = new Map<string, string[]>();
  for (const file of readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith('.texts.ts'))) {
    const mod = await import(join(dir, file)) as Record<string, Record<string, string>>;
    out.set(join(dir, file.replace('.texts.ts', '')), Object.values(mod).flatMap(o => Object.keys(o)));
  }
  return out;
}

test('no key is defined in two text modules, and the catalog holds all of them', async () => {
  // The catalog is a spread of the modules; a duplicate would be replaced silently.
  const seen = new Map<string, string>();
  const dupes: string[] = [];
  for (const [mod, keys] of await textModules()) {
    for (const key of keys) {
      if (seen.has(key)) dupes.push(`${key} in ${seen.get(key)} and ${mod}`);
      seen.set(key, mod);
    }
  }
  assert.deepEqual(dupes, []);
  assert.equal(seen.size, Object.keys(TOOL_TEXTS).length, 'every text module is merged into the catalog');
});

test('a text module holds only the texts of the tool module beside it', async () => {
  // Either the module reads the key itself, or it registers the tool the key
  // is named after (titles of plain `server.tool` registrations are read by
  // apps/tool-defaults.ts).
  const misplaced: string[] = [];
  for (const [mod, keys] of await textModules()) {
    const code = readFileSync(`${mod}.ts`, 'utf8');
    for (const key of keys) {
      const tool = key.split('.')[0]!;
      const registers = new RegExp(`(name:\\s*|server\\.tool\\(\\s*)'${tool}'`).test(code);
      if (!code.includes(`toolText('${key}'`) && !registers) misplaced.push(`${mod}.texts.ts: ${key}`);
    }
  }
  assert.deepEqual(misplaced, []);
});
