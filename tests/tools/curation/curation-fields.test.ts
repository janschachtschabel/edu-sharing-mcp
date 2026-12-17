/**
 * curation-fields.test.ts – the parameters that ADD to a field instead of
 * replacing it, and the bound every caller-supplied keyword list carries.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ADD_FIELDS, MAX_KEYWORDS, UNWRITABLE_PARAMS, addSchema, fieldSchema } from '../../../src/tools/curation/curation-fields.js';
import { writeProperty } from '../../../src/profile/profile.js';

test('ADD_FIELDS: one adding parameter per writable multi-value dimension, naming the property it adds to', () => {
  const expected: Record<string, string | undefined> = {
    addDiscipline: writeProperty('discipline'),
    addEducationalContext: writeProperty('educationalContext'),
    addUserRole: writeProperty('userRole'),
  };
  for (const [param, property] of Object.entries(expected)) {
    if (property) assert.equal(ADD_FIELDS[param], property);
    else assert.equal(param in ADD_FIELDS, false, `${param} is absent where the profile does not let the dimension be written`);
  }
});

test('UNWRITABLE_PARAMS covers every adding parameter whose dimension cannot be written', () => {
  for (const param of ['addDiscipline', 'addEducationalContext', 'addUserRole']) {
    assert.equal(UNWRITABLE_PARAMS.has(param), !(param in ADD_FIELDS), param);
  }
});

test('addSchema: takes one label or a list, bounded', () => {
  const schema = addSchema();
  assert.deepEqual(Object.keys(schema).sort(), ['addDiscipline', 'addEducationalContext', 'addUserRole']);
  assert.equal(schema.addDiscipline.safeParse('Mathematik').success, true);
  assert.equal(schema.addDiscipline.safeParse(['Mathematik', 'Physik']).success, true);
  assert.equal(schema.addDiscipline.safeParse([]).success, false);
  assert.equal(schema.addDiscipline.safeParse(Array.from({ length: 21 }, (_, i) => `F${i}`)).success, false);
  assert.equal(schema.addDiscipline.safeParse(undefined).success, true);
});

test('MAX_KEYWORDS: a bound, not unlimited — an oversized constrained collection can exhaust memory in validation', () => {
  assert.equal(MAX_KEYWORDS, 100);
});

test('fieldSchema: the keyword list is bounded, and the dimension fields take one label or a list', () => {
  const schema = fieldSchema();
  assert.equal(schema.keywords.safeParse(Array.from({ length: MAX_KEYWORDS }, (_, i) => `k${i}`)).success, true);
  assert.equal(schema.keywords.safeParse(Array.from({ length: MAX_KEYWORDS + 1 }, (_, i) => `k${i}`)).success, false);
  for (const field of ['contentType', 'educationalContext', 'discipline', 'userRole'] as const) {
    assert.equal(schema[field].safeParse('Eins').success, true, field);
    assert.equal(schema[field].safeParse(['Eins', 'Zwei']).success, true, field);
    assert.equal(schema[field].safeParse([]).success, false, field);
    assert.equal(schema[field].safeParse(Array.from({ length: 21 }, (_, i) => `F${i}`)).success, false, field);
  }
});
