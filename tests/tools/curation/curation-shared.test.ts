/**
 * curation-shared.test.ts – the small decisions every curation tool shares:
 * what a call without any key is, and how a list of candidate values travels as data.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { candidatesField, collectDesired, isPreviewCall } from '../../../src/tools/curation/curation-shared.js';
import { REVIEW_STATUS } from '../../../src/services/write/nodes-lifecycle.js';

test('isPreviewCall: a call without any key can only preview', () => {
  assert.equal(isPreviewCall({ nodeId: 'n' }), true);
  assert.equal(isPreviewCall({ confirmToken: '' }), true);
  assert.equal(isPreviewCall({ confirmToken: 'k' }), false);
  assert.equal(isPreviewCall({ continuationToken: 'k' }), false);
  assert.equal(isPreviewCall({ batchToken: 'k' }), false);
});

test('candidatesField: the key exists only when there is something to choose from', () => {
  assert.deepEqual(candidatesField([]), {});
  const one = [{ field: 'discipline', value: 'Mathe', suggestions: ['Mathematik'] }];
  assert.deepEqual(candidatesField(one), { candidates: one });
});

test('REVIEW_STATUS: the status a submission sets, exported for the callers that compare against it', () => {
  assert.equal(REVIEW_STATUS, '200_tocheck');
});

const LANG = 'cclom:general_language';

test('collectDesired: an adding parameter is validated like its sibling and reported in `added`', () => {
  const r = collectDesired({ addLanguage: 'en' }, { language: LANG }, { addLanguage: LANG });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(r.desired, { [LANG]: ['en'] });
    assert.deepEqual(r.added, [LANG]);
  }
});

test('collectDesired: a replacing parameter is not an add', () => {
  const r = collectDesired({ language: 'en' }, { language: LANG }, { addLanguage: LANG });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.added, []);
});

test('collectDesired: both parameters for one field are refused, naming both', () => {
  const r = collectDesired({ language: 'de', addLanguage: 'en' }, { language: LANG }, { addLanguage: LANG });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reasons.join(' '), /„language“.*„addLanguage“/);
});

test('collectDesired: an invalid value in an adding parameter is refused like in the replacing one', () => {
  const r = collectDesired({ addLanguage: 'klingon-xx-yy' }, { language: LANG }, { addLanguage: LANG });
  assert.equal(r.ok, false);
});
