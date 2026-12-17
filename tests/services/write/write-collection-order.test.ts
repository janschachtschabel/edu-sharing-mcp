/**
 * write-collection-order.test.ts – setting the order of a collection's
 * sub-collections or contents.
 *
 * The endpoint writes a position on every child it NAMES and leaves the others
 * alone, so a list that does not name all children of its kind ends in two on
 * one position; for contents it takes the REFERENCE id. Both rules are checked
 * before any request, and the read-back asks the sorted listing.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ORDER_MAX, listOrderChildren, planOrder, readOrderable, setCollectionOrder, type OrderChild,
} from '../../../src/services/write/collection-order.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

const kid = (id: string, extra: Partial<OrderChild> = {}): OrderChild => ({ id, title: id, hasPosition: false, ...extra });

test('planOrder: a list must name every child of its kind, of one kind, once', () => {
  const have = { collections: [kid('a'), kid('b'), kid('c')], contents: [kid('ref-1', { materialId: 'm1' }), kid('ref-2', { materialId: 'm2' })] };
  const missing = planOrder(have, ['b', 'a']);
  assert.deepEqual([missing.ok, !missing.ok && missing.code, !missing.ok && missing.missing], [false, 'invalid_input', ['c']]);
  const mixed = planOrder(have, ['a', 'b', 'c', 'm1']);
  assert.ok(!mixed.ok && /mischt/.test(mixed.reasons[0]!));
  const unknown = planOrder(have, ['a', 'b', 'x']);
  assert.deepEqual(!unknown.ok && unknown.unknown, ['x']);
  assert.ok(!planOrder(have, ['a', 'a', 'b', 'c']).ok);
  // The same content by its reference AND its original is one content named twice.
  assert.ok(!planOrder(have, ['m1', 'ref-1', 'm2']).ok);
  const good = planOrder(have, ['m2', 'ref-1']);
  assert.deepEqual(good.ok && [good.kind, good.children.map(c => c.id)], ['contents', ['ref-2', 'ref-1']]);
});

test('planOrder: the same order is "no change" only when it is SET — an order that merely equals creation is still written', () => {
  const unset = { collections: [kid('a'), kid('b')], contents: [] };
  assert.equal(planOrder(unset, ['a', 'b']).ok, true);
  const set = { collections: [kid('a', { hasPosition: true }), kid('b', { hasPosition: true })], contents: [] };
  const same = planOrder(set, ['a', 'b']);
  assert.deepEqual([same.ok, !same.ok && same.code], [false, 'no_change']);
});

test('planOrder: a material filed twice is named by its references, not by the shared material id', () => {
  const have = { collections: [], contents: [kid('ref-1', { materialId: 'm1' }), kid('ref-2', { materialId: 'm1' })] };
  const out = planOrder(have, ['m1', 'ref-1']);
  assert.ok(!out.ok && out.code === 'invalid_input' && /mehrfach/.test(out.reasons[0]!));
});

/** A repository with sub-collections and contents that answers `/order` and shows what was sent. */
function repo(opts: { order?: (ids: string[]) => string[]; orderStatus?: number } = {}) {
  let sub = ['s1', 's2', 's3'];
  const sent: string[][] = [];
  const mock = installFetchMock((url, init): MockResult => {
    if (init?.method === 'POST' && url.endsWith('/order')) {
      const ids = JSON.parse(String(init.body)) as string[];
      sent.push(ids);
      if (opts.orderStatus) return { status: opts.orderStatus, json: {} };
      sub = opts.order ? opts.order(ids) : ids;
      return { json: {} };
    }
    const u = new URL(url);
    const folders = u.searchParams.get('filter') === 'folders';
    const nodes = folders
      ? sub.map(id => ({ ref: { id, repo: '-home-' }, type: 'ccm:map', aspects: ['ccm:collection'], properties: { 'cm:title': [id.toUpperCase()] } }))
      : [{ ref: { id: 'ref-1', repo: '-home-' }, type: 'ccm:io', properties: { 'ccm:original': ['m1'], 'cclom:title': ['M1'] } }];
    return { json: { nodes, pagination: { total: nodes.length, from: 0, count: nodes.length } } };
  });
  return { mock, sent };
}

test('listOrderChildren: sub-collections by collection title in stored order; contents by reference with the material id', async () => {
  const r = repo();
  try {
    const subs = await listOrderChildren('c', 'collections');
    assert.deepEqual(subs, [
      { id: 's1', title: 'S1', hasPosition: false }, { id: 's2', title: 'S2', hasPosition: false }, { id: 's3', title: 'S3', hasPosition: false },
    ]);
    assert.ok(r.mock.calls[0]!.url.includes('sortProperties'), 'the stored order is asked for');
    assert.deepEqual(await listOrderChildren('c', 'contents'), [{ id: 'ref-1', materialId: 'm1', title: 'M1', hasPosition: false }]);
    const both = await readOrderable('c');
    assert.equal(both.ok, true);
  } finally { r.mock.restore(); }
});

test('setCollectionOrder: sends the ids and confirms from the sorted listing', async () => {
  const r = repo();
  try {
    assert.deepEqual(await setCollectionOrder('c', 'collections', ['s3', 's1', 's2']), { status: 'ok' });
    assert.deepEqual(r.sent, [['s3', 's1', 's2']]);
  } finally { r.mock.restore(); }
});

test('setCollectionOrder: an order nobody kept is not_visible; a refusal is failed with its status', async () => {
  const kept = repo({ order: () => ['s1', 's2', 's3'] });
  try {
    assert.equal((await setCollectionOrder('c', 'collections', ['s3', 's1', 's2'])).status, 'not_visible');
  } finally { kept.mock.restore(); }
  const refused = repo({ orderStatus: 403 });
  try {
    const out = await setCollectionOrder('c', 'collections', ['s3', 's1', 's2']);
    assert.equal(out.status === 'failed' && out.httpStatus, 403);
  } finally { refused.mock.restore(); }
});

test('ORDER_MAX bounds a list that can still be checked for completeness', () => {
  assert.equal(ORDER_MAX, 500);
});
