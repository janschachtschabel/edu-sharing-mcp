/**
 * write-vocab-exact.test.ts – a WRITE takes a vocabulary value by its name, a
 * listed alias or its URI, never by a substring guess.
 *
 * `resolveVocab` accepts a substring hit of four characters or more, first
 * table entry wins. That is right for a search (a filter that matches nothing
 * is harmless) and wrong for a write: these fields REPLACE what a record
 * carries, so "Wirtschaft" stored as Agrarwirtschaft costs the record its real
 * subject. The refusal names the entries near the value, so the next call can
 * choose one.
 *
 * Collections carry no vocabulary field, so create_collection is not in play. Profile-agnostic cases use the educational level (`Sekundarstufe` is a
 * substring of "Sekundarstufe I" on both the WLO table and the stock
 * snapshot); the subject cases are WLO data.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { validateField } from '../../../src/services/write/fields.js';
import { listVocab, resolveVocab, resolveVocabMatch, type VocabKey } from '../../../src/vocabs/vocabs.js';
import { writableVocabularies, writeProperty } from '../../../src/profile/profile.js';
import { registerCurationContentTools } from '../../../src/tools/curation/curation-content.js';
import { registerCurationUpdateManyTool } from '../../../src/tools/curation/curation-update-many.js';
import { registerCurationSuggestionTools } from '../../../src/tools/curation/curation-suggestions.js';
import { registerCurationTreeTools } from '../../../src/tools/curation/curation-tree.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { installFetchMock, toolText } from '../../fetchMock.js';
import { stockTest, wloTest } from '../../profile-scope.js';

const LEVEL = writeProperty('educationalContext') ?? 'ccm:educationalcontext';
const DISCIPLINE = 'ccm:taxonid';
const GUESS = 'Sekundarstufe';

type Refused = Array<{ value: string; suggestions: string[] }>;

/** The vocabulary table a written property draws from, as the write sees it. */
function tableOf(property: string): VocabKey {
  const found = writableVocabularies().find(v => v.property === property);
  assert.ok(found, `no writable vocabulary for ${property}`);
  return found.table;
}

function refusedOf(property: string, input: string | string[]): { reason: string; refused: Refused } {
  const out = validateField(property, input);
  assert.equal(out.ok, false, `${property} ${JSON.stringify(input)} should be refused`);
  if (out.ok) throw new Error('unreachable');
  return { reason: out.reason, refused: (out as { refused?: Refused }).refused ?? [] };
}

// ── the resolver says how it matched ─────────────────────────────────────────

test('resolveVocabMatch reports exact, alias and fuzzy — and resolveVocab answers as it always did', () => {
  const table = tableOf(LEVEL);
  const labels = listVocab(table);
  const first = labels[0]!;
  assert.deepEqual(resolveVocabMatch(first.label, table), { value: first.uri, match: 'exact' });
  assert.deepEqual(resolveVocabMatch(first.uri, table), { value: first.uri, match: 'exact' });
  const fuzzy = resolveVocabMatch(GUESS, table);
  assert.equal(fuzzy?.match, 'fuzzy', 'the fixture must be a substring guess');
  assert.equal(resolveVocab(GUESS, table), fuzzy?.value, 'the search still takes the guess');
  assert.equal(resolveVocabMatch('Qwertzuiop', table), null);
  assert.equal(resolveVocab('Qwertzuiop', table), null);
});

wloTest('resolveVocabMatch: an alias is told from the main label, a typo from an alias', () => {
  assert.equal(resolveVocabMatch('Physik', 'discipline')?.match, 'exact');
  assert.equal(resolveVocabMatch('Klasse 7', 'educationalContext')?.match, 'alias');
  assert.equal(resolveVocabMatch('Arbeitsblat', 'lrt')?.match, 'fuzzy');
});

test('the filter side keeps its fuzzy step: a substring still resolves a search value', () => {
  assert.ok(resolveVocab(GUESS, tableOf(LEVEL)));
});

// ── validateField: a write refuses the guess ─────────────────────────────────

test('a write refuses a substring guess, names candidates, and each candidate is itself accepted', () => {
  const table = tableOf(LEVEL);
  const premise = resolveVocabMatch(GUESS, table);
  assert.equal(premise?.match, 'fuzzy');
  const { reason, refused } = refusedOf(LEVEL, GUESS);
  assert.match(reason, /kommt im Vokabular für .* nicht vor/);
  assert.match(reason, /Meintest du: /);
  assert.equal(refused.length, 1);
  assert.equal(refused[0]!.value, GUESS);
  const { suggestions } = refused[0]!;
  assert.ok(suggestions.length >= 1 && suggestions.length <= 5, suggestions.join(', '));
  // The value the guess WOULD have written leads: nothing hidden, only not chosen.
  const guessedLabel = listVocab(table).find(e => e.uri === premise!.value)!.label;
  assert.equal(suggestions[0], guessedLabel);
  for (const s of suggestions) assert.equal(validateField(LEVEL, s).ok, true, `candidate not accepted: ${s}`);
});

test('the name and the URI of every entry are still accepted', () => {
  for (const entry of listVocab(tableOf(LEVEL))) {
    for (const spelling of [entry.label, entry.uri, ...entry.aliases]) {
      const out = validateField(LEVEL, spelling);
      assert.equal(out.ok, true, `„${spelling}“ ${out.ok ? '' : out.reason}`);
    }
  }
});

test('a word with no near entry is refused without inventing candidates', () => {
  const { reason, refused } = refusedOf(LEVEL, 'Qwertzuiop');
  assert.doesNotMatch(reason, /Meintest du/);
  assert.deepEqual(refused, [{ value: 'Qwertzuiop', suggestions: [] }]);
});

test('a list reports EVERY refused value, each with its own candidates, and takes the rest', () => {
  const ok = listVocab(tableOf(LEVEL))[0]!.label;
  const { reason, refused } = refusedOf(LEVEL, [GUESS, ok, 'Qwertzuiop']);
  assert.deepEqual(refused.map(r => r.value), [GUESS, 'Qwertzuiop']);
  assert.match(reason, new RegExp(`„${GUESS}“ kommt im Vokabular`));
  assert.match(reason, /„Qwertzuiop“ kommt im Vokabular/);
});

test('two spellings of one entry are one value', () => {
  const [a, b] = listVocab(tableOf(LEVEL));
  const out = validateField(LEVEL, [a!.label, a!.uri, b!.label]);
  assert.ok(out.ok);
  assert.deepEqual(out.values, [a!.uri, b!.uri]);
});

wloTest('WLO subjects: "Wirtschaft" is refused with Agrarwirtschaft among the candidates; Mathe and Physik still resolve', () => {
  assert.equal(resolveVocabMatch('Wirtschaft', 'discipline')?.match, 'fuzzy');
  const { refused } = refusedOf(DISCIPLINE, 'Wirtschaft');
  assert.ok(refused[0]!.suggestions.includes('Agrarwirtschaft'), refused[0]!.suggestions.join(', '));
  assert.equal(validateField(DISCIPLINE, 'Mathe').ok, true);
  assert.equal(validateField(DISCIPLINE, 'Physik').ok, true);
});

stockTest('stock snapshot vocabulary goes through the same rule', () => {
  const table = tableOf(LEVEL);
  assert.ok(table.startsWith('snapshot:'), table);
  assert.equal(validateField(LEVEL, GUESS).ok, false);
  const label = listVocab(table).find(e => e.label === 'Sekundarstufe I');
  assert.ok(label);
  assert.equal(validateField(LEVEL, 'Sekundarstufe I').ok, true);
});

// ── through the tools: nothing is sent, a program reads the candidates ───────

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const CHALLENGE = 'Bearer error="invalid_request"';

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationContentTools(server, CHALLENGE);
  registerCurationUpdateManyTool(server, CHALLENGE);
  registerCurationSuggestionTools(server, CHALLENGE);
  registerCurationTreeTools(server, CHALLENGE);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Candidate { field: string; value: string; suggestions: string[] }
const candidatesOf = (r: unknown): Candidate[] =>
  (r as { structuredContent?: { error?: { candidates?: Candidate[] } } }).structuredContent?.error?.candidates ?? [];
const isError = (r: unknown) => (r as { isError?: boolean }).isError === true;

const CALLS: Array<[string, Record<string, unknown>]> = [
  ['update_content', { nodeId: 'n1', educationalContext: GUESS }],
  ['create_content', { title: 'Neu', url: 'https://example.org/x', educationalContext: GUESS }],
  ['update_contents', { items: [{ nodeId: 'n1', educationalContext: GUESS }] }],
  ['suggest_metadata', { nodeId: 'n1', suggestions: [{ field: 'educationalContext', value: GUESS, reason: 'passt' }] }],
  ['create_collection_tree', { parentCollectionId: 'p1', tree: [{ title: 'A' }], shared: { educationalContext: GUESS } }],
];

test('every tool that writes or proposes refuses the guess, carries the candidates, and sends nothing', async () => {
  setServiceCredentialForTest(MARIA);
  const mock = installFetchMock(() => ({ json: {} }));
  try {
    const c = await client();
    const names = new Set((await c.listTools()).tools.map(t => t.name));
    for (const [name, args] of CALLS) {
      if (!names.has(name)) continue; // a tool this profile does not list
      const r = await c.callTool({ name, arguments: args });
      assert.ok(isError(r), `${name}: ${toolText(r)}`);
      assert.match(toolText(r), /Meintest du: /, name);
      const found = candidatesOf(r).find(x => x.field === 'educationalContext');
      assert.ok(found, `${name}: ${JSON.stringify(candidatesOf(r))}`);
      assert.equal(found.value, GUESS);
      assert.ok(found.suggestions.length >= 1, name);
    }
    assert.ok(CALLS.some(([n]) => names.has(n)));
    assert.equal(mock.calls.length, 0, 'nothing was sent upstream');
  } finally { setServiceCredentialForTest(null); mock.restore(); }
});

test('update_contents: one refused value over two records is ONE candidate, two different values are two', async () => {
  setServiceCredentialForTest(MARIA);
  const mock = installFetchMock(() => ({ json: {} }));
  try {
    const c = await client();
    const r = await c.callTool({ name: 'update_contents', arguments: { items: [
      { nodeId: 'n1', educationalContext: GUESS },
      { nodeId: 'n2', educationalContext: [GUESS, 'Qwertzuiop'] },
    ] } });
    assert.ok(isError(r), toolText(r));
    assert.deepEqual(candidatesOf(r).map(x => x.value), [GUESS]);
    assert.match(toolText(r), /Eintrag 1 .*kommt im Vokabular/);
    assert.match(toolText(r), /Eintrag 2 .*kommt im Vokabular/);
  } finally { setServiceCredentialForTest(null); mock.restore(); }
});

test('an exact name still reaches the preview of update_content', async () => {
  setServiceCredentialForTest(MARIA);
  const label = listVocab(tableOf(LEVEL))[0]!.label;
  const mock = installFetchMock(() => ({ json: { node: { ref: { id: 'n1', repo: '-home-' }, type: 'ccm:io',
    properties: { 'cclom:title': ['Licht'] } } } }));
  try {
    const c = await client();
    const r = await c.callTool({ name: 'update_content', arguments: { nodeId: 'n1', educationalContext: label } });
    assert.ok(!isError(r), toolText(r));
    assert.match(toolText(r), /confirmToken/);
  } finally { setServiceCredentialForTest(null); mock.restore(); }
});
