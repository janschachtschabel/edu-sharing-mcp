/**
 * accident.test.ts – which errors are mistakes of ours and which are the network.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isAccident } from '../../src/server/accident.js';

test('JavaScript’s own error classes are accidents; a plain Error and the network are not', () => {
  assert.equal(isAccident(new TypeError("Cannot read properties of undefined (reading 'x')")), true);
  assert.equal(isAccident(new RangeError('x')), true);
  assert.equal(isAccident(new ReferenceError('x')), true);
  assert.equal(isAccident(new Error('ngsearch failed: 500 X')), false);
  assert.equal(isAccident(new TypeError('fetch failed')), false);
  assert.equal(isAccident(new TypeError('terminated')), false);
  assert.equal(isAccident('a string'), false);
});

test('a network failure that names its cause is still the network, never an accident', () => {
  assert.equal(isAccident(new TypeError('fetch failed (UNABLE_TO_GET_ISSUER_CERT_LOCALLY)')), false);
  assert.equal(isAccident(new TypeError('fetch failed because of a bug')), true, 'only the cause form, not any prefix');
});
