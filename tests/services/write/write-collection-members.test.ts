/**
 * write-collection-members.test.ts – the lookups a batch of collection writes
 * stands on: a collection's members by both of their ids, the reference lookup,
 * the one-reference removal and the completion of a half-created collection.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addToCollection, completeCollection, findReference, listMembers, noReference, removeReference,
} from '../../../src/services/write/collections.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

const member = (id: string, props: Record<string, string[]>, extra: Record<string, unknown> = {}) =>
  ({ ref: { id, repo: '-home-' }, type: 'ccm:io', properties: props, ...extra });

function serveListing(nodes: unknown[], status = 200) {
  const urls: string[] = [];
  const mock = installFetchMock((url): MockResult => {
    urls.push(url);
    if (status !== 200) return { status, json: {} };
    const u = new URL(url);
    const skip = Number(u.searchParams.get('skipCount') ?? 0);
    const max = Number(u.searchParams.get('maxItems') ?? 100);
    return { json: { nodes: nodes.slice(skip, skip + max), pagination: { total: nodes.length, from: skip, count: max } } };
  });
  return { mock, urls };
}

test('listMembers: each entry carries the reference id and the material it stands for', async () => {
  const s = serveListing([
    member('ref-1', { 'ccm:original': ['orig-1'], 'cm:title': ['Linsen'], 'ccm:collection_ordered_position': ['3'] }),
    // An original filed directly points at itself: its material is its own id.
    member('own-1', { 'ccm:original': ['own-1'], 'cclom:title': ['Direkt'] }),
    member('ref-2', {}, { originalId: 'orig-2', title: 'Nur DTO' }),
  ]);
  try {
    const got = await listMembers('coll', { max: 500 });
    assert.deepEqual(got, [
      { referenceId: 'ref-1', materialId: 'orig-1', title: 'Linsen', hasPosition: true },
      { referenceId: 'own-1', materialId: 'own-1', title: 'Direkt', hasPosition: false },
      { referenceId: 'ref-2', materialId: 'orig-2', title: 'Nur DTO', hasPosition: false },
    ]);
    assert.ok(!s.urls[0]!.includes('sortProperties'), 'the stored order is asked for only on request');
  } finally { s.mock.restore(); }
});

test('listMembers: stored order is requested through the sort parameter', async () => {
  const s = serveListing([member('ref-1', { 'ccm:original': ['o'] })]);
  try {
    await listMembers('coll', { max: 500, stored: true });
    assert.match(s.urls[0]!, /sortProperties=ccm%3Acollection_ordered_position/);
  } finally { s.mock.restore(); }
});

test('listMembers: a listing that does not answer is unread, one beyond the bound is too_many — never a prefix', async () => {
  const bad = serveListing([], 503);
  try { assert.equal(await listMembers('coll', { max: 500 }), 'unread'); } finally { bad.mock.restore(); }
  const many = serveListing(Array.from({ length: 6 }, (_, i) => member(`r${i}`, { 'ccm:original': [`o${i}`] })));
  try { assert.equal(await listMembers('coll', { max: 5 }), 'too_many'); } finally { many.mock.restore(); }
});

test('findReference: either id finds the reference; a record filed directly is marked direct', async () => {
  const s = serveListing([
    member('ref-1', { 'ccm:original': ['orig-1'] }),
    member('own-1', { 'ccm:original': ['own-1'] }),
  ]);
  try {
    assert.deepEqual(await findReference('coll', 'orig-1'), { status: 'found', referenceId: 'ref-1' });
    assert.deepEqual(await findReference('coll', 'ref-1'), { status: 'found', referenceId: 'ref-1' });
    assert.deepEqual(await findReference('coll', 'own-1'), { status: 'found', referenceId: 'own-1', direct: true });
    assert.deepEqual(await findReference('coll', 'nowhere'), { status: 'absent' });
  } finally { s.mock.restore(); }
});

test('noReference: the sentence for an absent material and the unread listing detail', () => {
  assert.match(noReference({ status: 'absent' }, 'm1'), /nicht in dieser Sammlung/);
  assert.equal(noReference({ status: 'unknown', detail: 'Liste unlesbar' }, 'm1'), 'Liste unlesbar');
});

test('removeReference: deletes exactly that reference and reads back that it is gone', async () => {
  let gone = false;
  const mock = installFetchMock((url, init): MockResult => {
    if (init?.method === 'DELETE') { gone = true; return { json: {} }; }
    return gone ? { status: 404, json: {} } : { json: {} };
  });
  try {
    assert.deepEqual(await removeReference('coll', 'ref-1'), { status: 'ok' });
    const del = mock.calls.find(c => c.init?.method === 'DELETE')!;
    assert.match(del.url, /\/collection\/v1\/collections\/-home-\/coll\/references\/ref-1$/);
  } finally { mock.restore(); }
});

test('removeReference: a refusal carries the HTTP status the repository answered', async () => {
  const mock = installFetchMock((): MockResult => ({ status: 403, json: {} }));
  try {
    const out = await removeReference('coll', 'ref-1');
    assert.equal(out.status, 'failed');
    assert.equal(out.status === 'failed' && out.httpStatus, 403);
  } finally { mock.restore(); }
});

test('addToCollection: a refusal carries the HTTP status, so a duplicate (409) can be told from a failure', async () => {
  const mock = installFetchMock((): MockResult => ({ status: 409, json: {} }));
  try {
    const out = await addToCollection('coll', 'm1');
    assert.equal(out.status === 'failed' && out.httpStatus, 409);
  } finally { mock.restore(); }
});

test('completeCollection: writes the description and reads title and description back; never throws', async () => {
  let stored = '';
  const mock = installFetchMock((url, init): MockResult => {
    if (init?.method === 'PUT' && url.includes('/metadata')) {
      stored = JSON.parse(String(init.body))['cm:description'][0];
      return { json: {} };
    }
    return { json: { node: { ref: { id: 'c', repo: '-home-' }, properties: { 'cm:title': ['T'], 'cm:description': [stored] } } } };
  });
  try {
    assert.deepEqual(await completeCollection('c', { title: 'T', description: 'D' }), { status: 'ok' });
    assert.equal(stored, 'D');
  } finally { mock.restore(); }
  const broken = installFetchMock((): MockResult => { throw new Error('socket closed'); });
  try {
    const out = await completeCollection('c', { title: 'T', description: 'D' });
    assert.equal(out.status, 'unverified');
  } finally { broken.restore(); }
});
