/**
 * write-collection-fields.test.ts – where a COLLECTION keeps its title and
 * description, as opposed to a record.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { desiredOn, propertyOn, titleOn } from '../../../src/services/write/collection-fields.js';

const coll = { type: 'ccm:map', aspects: ['ccm:collection'] };

test('the mapping: only a collection, only title and description', () => {
  assert.equal(propertyOn(coll, 'cclom:title'), 'cm:title');
  assert.equal(propertyOn(coll, 'cclom:general_description'), 'cm:description');
  assert.equal(propertyOn(coll, 'ccm:taxonid'), 'ccm:taxonid');
  assert.equal(propertyOn({ type: 'ccm:io' }, 'cclom:title'), 'cclom:title');
  // A plain container is not a collection: nothing is known about where it keeps a title.
  assert.equal(propertyOn({ type: 'ccm:map' }, 'cclom:title'), 'cclom:title');
  assert.deepEqual(desiredOn(coll, { 'cclom:title': ['A'], 'cclom:general_keyword': ['k'] }),
    { 'cm:title': ['A'], 'cclom:general_keyword': ['k'] });
});

test('titleOn: a collection is named by cm:title, a record by cclom:title', () => {
  const props = { 'cclom:title': ['Record'], 'cm:title': ['Collection'] };
  assert.equal(titleOn(coll, props), 'Collection');
  assert.equal(titleOn({ type: 'ccm:io' }, props), 'Record');
  assert.equal(titleOn(coll, undefined), '');
});
