/**
 * collection-text-reader.test.ts – `readCollectionText`, the one place that
 * knows a collection's text can live in two stores (the content endpoint and
 * the legacy property).
 *
 * Runs against the WLO profile, which names both; a profile without a
 * `content` property never asks the content endpoint (last test).
 */

import assert from 'node:assert/strict';
import { afterEach } from 'node:test';

import { getCompendiumTexts, readCollectionText } from '../../src/services/compendium.js';
import { _resetContentStoreProbe } from '../../src/services/repo-features.js';
import { installFetchMock, makeNode, type InstalledMock, type MockResult } from '../fetchMock.js';
import { stockTest, wloTest } from '../profile-scope.js';

const LEGACY = 'ccm:oeh_collection_compendium_text';

afterEach(() => _resetContentStoreProbe());

/** Answers the probe, then the content GET with `content`; everything else is an empty JSON object. */
function repo(opts: { probe: number; content?: MockResult; legacy?: string }) {
  _resetContentStoreProbe();
  return installFetchMock((url): MockResult => {
    if (url.includes('property=cm:title')) return { status: opts.probe, json: {} };
    if (url.includes('/property/content')) return opts.content ?? { text: '' };
    if (url.includes('/metadata')) {
      return { json: { node: makeNode('c1', 'Sammlung', opts.legacy ? { [LEGACY]: [opts.legacy] } : {}) } };
    }
    return { json: {} };
  });
}

const contentCalls = (mock: InstalledMock) => mock.calls.filter(c => decodeURIComponent(c.url).includes('/property/content?property=ccm:ai_compendium'));

wloTest('readCollectionText: the content store wins over a legacy text', async () => {
  const mock = repo({ probe: 400, content: { text: 'Neuer Text\n' }, legacy: 'Alter Text' });
  try {
    const read = await readCollectionText('c1', { [LEGACY]: ['Alter Text'] });
    assert.deepEqual(read, { ok: true, text: 'Neuer Text\n', source: 'content' });
    const get = contentCalls(mock)[0]!;
    assert.equal(new Headers(get.init?.headers).get('accept'), 'text/plain');
  } finally { mock.restore(); }
});

wloTest('readCollectionText: an empty content store falls back to the legacy property', async () => {
  const mock = repo({ probe: 400, content: { text: '' } });
  try {
    assert.deepEqual(await readCollectionText('c1', { [LEGACY]: ['Alter Text'] }), { ok: true, text: 'Alter Text', source: 'legacy' });
  } finally { mock.restore(); }
});

wloTest('readCollectionText: no text in either store is an answered "none"', async () => {
  const mock = repo({ probe: 400, content: { text: '' } });
  try {
    assert.deepEqual(await readCollectionText('c1', {}), { ok: true, text: null, source: null });
  } finally { mock.restore(); }
});

wloTest('readCollectionText: a failed content read is unread, never "no text" — even with a legacy text at hand', async () => {
  for (const [status, unread] of [[403, 'forbidden'], [401, 'forbidden'], [404, 'not_found'], [503, 'unavailable']] as const) {
    const mock = repo({ probe: 400, content: { status, json: {} } });
    try {
      assert.deepEqual(await readCollectionText('c1', { [LEGACY]: ['Alter Text'] }), { ok: false, unread, status }, String(status));
    } finally { mock.restore(); }
  }
});

wloTest('readCollectionText: without the endpoint only the legacy property is read and no content request is sent', async () => {
  const mock = repo({ probe: 404 });
  try {
    assert.deepEqual(await readCollectionText('c1', { [LEGACY]: ['Alter Text'] }), { ok: true, text: 'Alter Text', source: 'legacy' });
    assert.deepEqual(await readCollectionText('c1', {}), { ok: true, text: null, source: null });
    assert.equal(contentCalls(mock).length, 0);
  } finally { mock.restore(); }
});

wloTest('readCollectionText: a probe that could not answer counts as "no endpoint" for that call', async () => {
  const mock = repo({ probe: 503, content: { text: 'Neu' } });
  try {
    assert.deepEqual(await readCollectionText('c1', { [LEGACY]: ['Alter Text'] }), { ok: true, text: 'Alter Text', source: 'legacy' });
    assert.equal(contentCalls(mock).length, 0);
  } finally { mock.restore(); }
});

wloTest('getCompendiumTexts: one content read per collection, pooled with the metadata read, and the source is reported', async () => {
  const mock = repo({ probe: 400, content: { text: 'Aus dem neuen Speicher' }, legacy: 'Alt' });
  try {
    const entries = await getCompendiumTexts(['c1', 'c2']);
    assert.deepEqual(entries.map(e => [e.compendiumText, e.source]), [
      ['Aus dem neuen Speicher', 'content'], ['Aus dem neuen Speicher', 'content'],
    ]);
    assert.equal(contentCalls(mock).length, 2);
  } finally { mock.restore(); }
});

wloTest('getCompendiumTexts: a collection whose content read fails is unread, not text-less', async () => {
  const mock = repo({ probe: 400, content: { status: 503, json: {} } });
  try {
    const [entry] = await getCompendiumTexts(['c1']);
    assert.equal(entry!.compendiumText, null);
    assert.equal(entry!.unread, 'unavailable');
  } finally { mock.restore(); }
});

stockTest('readCollectionText: a profile without a text store reads nothing and asks nobody', async () => {
  const mock = installFetchMock((): MockResult => { throw new Error('no request expected'); });
  try {
    assert.deepEqual(await readCollectionText('c1', {}), { ok: true, text: null, source: null });
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});
