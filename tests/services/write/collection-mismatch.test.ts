/**
 * collection-mismatch.test.ts – `collectionMismatch`, the one rule for "did this
 * collection land as asked": title, description, extra properties and, where
 * the caller states one, scope.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { collectionMismatch } from '../../../src/services/write/collections.js';

const node = (properties: Record<string, string[]>, scope?: string) => ({ properties, ...(scope ? { collection: { scope } } : {}) });

test('collectionMismatch: a node that holds everything asked for has nothing missing', () => {
  const stored = node({ 'cm:title': ['Optik'], 'cm:description': ['Licht'], 'cclom:general_keyword': ['a', 'b', 'c'] });
  assert.deepEqual(collectionMismatch(stored, {
    title: ' Optik ', description: 'Licht ', extra: { 'cclom:general_keyword': ['a', 'b'] },
  }), []);
});

test('collectionMismatch: names the title with what the record shows, and each missing field', () => {
  const stored = node({ 'cm:title': ['Anders'], 'cclom:general_keyword': ['a'] });
  const missing = collectionMismatch(stored, {
    title: 'Optik', description: 'Licht', extra: { 'cclom:general_keyword': ['a', 'b'] },
  });
  assert.equal(missing.length, 3);
  assert.match(missing[0]!, /Titel \(im Datensatz steht „Anders“\)/);
  assert.equal(missing[1], 'Beschreibung');
});

test('collectionMismatch: scope is compared only when one is stated, and CUSTOM_PUBLIC is the CUSTOM it was stored as', () => {
  const stored = node({ 'cm:title': ['A'] }, 'CUSTOM_PUBLIC');
  assert.deepEqual(collectionMismatch(stored, { title: 'A' }), [], 'no scope stated: not compared');
  assert.deepEqual(collectionMismatch(stored, { title: 'A' }, 'CUSTOM'), []);
  assert.deepEqual(collectionMismatch(node({ 'cm:title': ['A'] }, 'MY'), { title: 'A' }, 'EDU_ALL'), ['Sichtbarkeit (im Datensatz steht „MY“)']);
  assert.deepEqual(collectionMismatch(node({ 'cm:title': ['A'] }), { title: 'A' }, 'EDU_ALL'), ['Sichtbarkeit (im Datensatz steht „keine“)']);
});
