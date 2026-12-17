/**
 * curation-fulltext-input.test.ts – the input of one full text, validated by
 * the rules of the record fields of the same meaning.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseFulltextInput } from '../../../src/tools/curation/curation-fulltext-input.js';

const base = { nodeId: ' n1 ', markdown: '# Text', source: 'manual' };

test('parseFulltextInput: a valid input is trimmed where it is an id, and carries replace as given', () => {
  assert.deepEqual(parseFulltextInput(base, false), { ok: true, input: { nodeId: 'n1', markdown: '# Text', source: 'manual', replace: false } });
  const withExtras = parseFulltextInput({ ...base, sourceUrl: ' https://example.org/a ', language: ' de ' }, true);
  assert.deepEqual(withExtras, { ok: true, input: {
    nodeId: 'n1', markdown: '# Text', source: 'manual', sourceUrl: 'https://example.org/a', language: 'de', replace: true,
  } });
});

test('parseFulltextInput: whitespace alone is no full text — with replace it would blank an existing one', () => {
  const out = parseFulltextInput({ ...base, markdown: '  \n ' }, true);
  assert.deepEqual(out, { ok: false, reason: 'Der Volltext ist leer.' });
});

test('parseFulltextInput: source URL and language follow the record-field rules', () => {
  const badUrl = parseFulltextInput({ ...base, sourceUrl: 'ftp://example.org' }, false);
  assert.equal(badUrl.ok, false);
  const badLang = parseFulltextInput({ ...base, language: 'Deutsch (Deutschland)' }, false);
  assert.equal(badLang.ok, false);
});
