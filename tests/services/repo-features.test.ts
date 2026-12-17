/**
 * repo-features.test.ts – the availability probes: what each asks, which
 * answers are final, and which are asked again.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { _resetContentStoreProbe, _resetTreeEndpointProbe, contentStoreAvailable, treeEndpointAvailable } from '../../src/services/repo-features.js';
import { installFetchMock, type MockResult } from '../fetchMock.js';

async function probeWith(statuses: Array<number | 'throw'>, asks: number) {
  _resetContentStoreProbe();
  let n = 0;
  const mock = installFetchMock((): MockResult => {
    const s = statuses[Math.min(n++, statuses.length - 1)]!;
    if (s === 'throw') throw new TypeError('fetch failed');
    return { status: s, json: {} };
  });
  try {
    const answers: boolean[] = [];
    for (let i = 0; i < asks; i++) answers.push(await contentStoreAvailable());
    return { answers, calls: mock.calls.length, urls: mock.calls.map(c => c.url) };
  } finally { mock.restore(); _resetContentStoreProbe(); }
}

test('content store: 400 means the endpoint is there, and the answer is kept', async () => {
  const out = await probeWith([400], 3);
  assert.deepEqual([out.answers, out.calls], [[true, true, true], 1]);
});

test('content store: 404 means it is not, and the answer is kept', async () => {
  const out = await probeWith([404], 3);
  assert.deepEqual([out.answers, out.calls], [[false, false, false], 1]);
});

test('content store: a 503, a throw or any other answer says nothing — asked again next time', async () => {
  for (const status of [503, 'throw', 200, 403] as const) {
    const out = await probeWith([status, 400], 2);
    assert.deepEqual([out.answers, out.calls], [[false, true], 2], String(status));
  }
});

test('content store: the probe reads a property the endpoint refuses, on a node that does not exist, and writes nothing', async () => {
  const out = await probeWith([400], 1);
  assert.match(out.urls[0]!, /\/node\/v1\/nodes\/-home-\/00000000-0000-0000-0000-000000000000\/property\/content\?property=cm:title$/);
});

test('the two probes keep separate answers', async () => {
  _resetContentStoreProbe(); _resetTreeEndpointProbe();
  const mock = installFetchMock((url): MockResult => ({ status: url.includes('/property/content') ? 404 : 400, json: {} }));
  try {
    assert.equal(await contentStoreAvailable(), false);
    assert.equal(await treeEndpointAvailable(), true);
  } finally { mock.restore(); _resetContentStoreProbe(); _resetTreeEndpointProbe(); }
});
