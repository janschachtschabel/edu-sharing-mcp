import { test } from 'node:test';
import assert from 'node:assert/strict';

import { wrongKind } from '../../src/nodes/node-kind.js';

const collection = { type: 'ccm:map', aspects: ['ccm:collection'] };
const folder = { type: 'ccm:map', aspects: [] as string[] };
const record = { type: 'ccm:io', aspects: [] as string[] };

test('wrongKind: a matching node answers null', () => {
  assert.equal(wrongKind(collection, 'collection'), null);
  assert.equal(wrongKind(record, 'content'), null);
});

test('wrongKind: expecting a collection tells a record from a folder from an unknown type', () => {
  assert.equal(wrongKind(record, 'collection')?.code, 'not_a_collection');
  assert.match(wrongKind(record, 'collection')!.reason, /Datensatz/);
  assert.match(wrongKind(folder, 'collection')!.reason, /Ordner/);
  assert.match(wrongKind({ type: 'cm:person' }, 'collection')!.reason, /Typ cm:person/);
  assert.match(wrongKind({}, 'collection')!.reason, /unbekannt/);
});

test('wrongKind: expecting a record names what the node is instead', () => {
  assert.equal(wrongKind(collection, 'content')?.code, 'is_a_collection');
  assert.equal(wrongKind(folder, 'content')?.code, 'is_a_folder');
  assert.equal(wrongKind({ type: 'cm:person' }, 'content')?.code, 'refused');
});

test('wrongKind: a map without the collection aspect is no collection', () => {
  assert.equal(wrongKind({ type: 'ccm:map' }, 'collection')?.code, 'not_a_collection');
});
