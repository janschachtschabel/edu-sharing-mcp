/**
 * write-field-routing.test.ts – which metadata a many-record change WRITES and
 * which it only PROPOSES.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DIRECT_PROPERTIES, routeFields } from '../../../src/services/write/field-routing.js';
import { writeProperty } from '../../../src/profile/profile.js';

test('descriptive fields are written, editorial ones are proposed', () => {
  const { write, suggest } = routeFields({
    'cclom:title': ['T'], 'cclom:general_keyword': ['k'],
    'ccm:commonlicense_key': ['CC_BY'], 'ccm:lifecyclecontributer_author': ['A'], 'ccm:wwwurl': ['https://x.example'],
  });
  assert.deepEqual(Object.keys(write).sort(), ['cclom:general_keyword', 'cclom:title']);
  assert.deepEqual(Object.keys(suggest).sort(), ['ccm:commonlicense_key', 'ccm:lifecyclecontributer_author', 'ccm:wwwurl']);
});

test('the licence is never in the direct set — a second copy of this set is where it would start being written', () => {
  assert.equal(DIRECT_PROPERTIES.has('ccm:commonlicense_key'), false);
});

test('the subject dimensions are written exactly where the profile lets them be written', () => {
  for (const name of ['discipline', 'educationalContext', 'learningResourceType'] as const) {
    const property = writeProperty(name);
    if (property) assert.equal(routeFields({ [property]: ['v'] }).write[property]?.[0], 'v', name);
  }
  // The target group is an editorial statement and is never written directly.
  const role = writeProperty('userRole');
  if (role) assert.equal(DIRECT_PROPERTIES.has(role), false);
});

test('nothing desired routes to nothing', () => {
  assert.deepEqual(routeFields({}), { write: {}, suggest: {} });
});
