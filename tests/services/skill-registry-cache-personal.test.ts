/**
 * What a PERSONAL login's own registry lookups answered is kept for that
 * identity alone, for a minute: a signed-in caller does not pay the children
 * listing again for every collection WITHOUT a registry, which is most of them;
 * no other identity — nor any shared scope — ever reads that answer; and a
 * forced lookup that answers "none now" is the answer, with no older catalogue
 * lent in its place.
 *
 * @profile wlo — skills exist only where the profile marks them
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PERSONAL_MEMO_MAX,
  cacheSize,
  ensureRegistries,
  ensureRegistryFor,
  lookupCachedRegistry,
  stopSkillRegistryCache,
} from '../../src/services/skill-registry-cache.js';
import { SHORT_CACHE_MS } from '../../src/server/short-cache.js';
import { REGISTRY_CONTENT_TYPE_URI } from '../../src/services/skill-catalogue.js';
import { runAnonymous, runWithCredential, type RepoCredential } from '../../src/auth/credential.js';
import type { FormattedNode } from '../../src/nodes/formatter.js';

import { installFetchMock, makeNode, type MockResult } from '../fetchMock.js';

const PERSON: RepoCredential = { header: 'Basic cGVyc29uOng=', label: 'person', source: 'user' };
const OTHER: RepoCredential = { header: 'Basic b3RoZXI6eA==', label: 'other', source: 'user' };

const SKILL = '00000001-0000-4000-8000-000000000000';
const REGISTRY_MD = `::: ki-skill\n[Fragen](https://repo.example/edu-sharing/components/render/${SKILL})\n:::`;

function registryChild() {
  return {
    ...makeNode('reg-1', 'Registry', { 'cm:name': ['SKILL_REGISTRY.md'], 'ccm:oeh_extendedType': [REGISTRY_CONTENT_TYPE_URI] }),
    mimetype: 'text/x-web-markdown',
    mediatype: 'file-markdown',
  };
}

const collection = (id: string): FormattedNode => ({ nodeId: id, nodeType: 'collection', title: id } as FormattedNode);
const collectionNode = (id: string, title: string) => ({ ...makeNode(id, title), type: 'ccm:map', isDirectory: true });

/**
 * A repository one can change mid-test: whether the collection holds a registry
 * and with which status its listing answers. Counts the listings, and who asked.
 */
function repo(state: { registry: boolean; status?: number }) {
  const listedAs: (string | undefined)[] = [];
  const mock = installFetchMock((url, init): MockResult => {
    if (url.includes('/collections')) return { json: { nodes: [collectionNode('coll-1', 'Sammlung Optik')] } };
    if (url.includes('/ngsearch')) return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
    if (url.includes('/children')) {
      if (url.includes('/coll-')) listedAs.push(new Headers(init?.headers).get('authorization') ?? undefined);
      else return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
      if (state.status) return { status: state.status, json: {} };
      const nodes = state.registry ? [registryChild()] : [];
      return { json: { nodes, pagination: { total: nodes.length, from: 0, count: nodes.length } } };
    }
    if (url.includes('/eduservlet/download')) return { text: REGISTRY_MD };
    return { json: {} };
  });
  return { mock, listedAs };
}

async function fresh<T>(fn: () => Promise<T>): Promise<T> {
  stopSkillRegistryCache();
  try { return await fn(); } finally { stopSkillRegistryCache(); }
}


test('the same identity asks about a collection WITHOUT a registry once per minute, not once per request', () => fresh(async () => {
  const { mock, listedAs } = repo({ registry: false });
  try {
    const first = [collection('coll-1')];
    assert.ok((await runWithCredential(PERSON, () => ensureRegistries(first))).has('coll-1'));
    assert.equal(listedAs.length, 1);

    const second = [collection('coll-1')];
    const answered = await runWithCredential(PERSON, () => ensureRegistries(second));
    assert.ok(answered.has('coll-1'), 'answered from the identity\'s own memo');
    assert.equal(second[0]!.skillRegistry, undefined);
    const one = await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.deepEqual({ registry: one.registry, answered: one.answered }, { registry: null, answered: true });
    assert.equal(listedAs.length, 1, 'no second listing within the minute');
    assert.equal(cacheSize(), 0, 'and nothing of it entered a shared scope');
  } finally { mock.restore(); }
}));

test('another identity — and an anonymous caller — do not see what one person\'s lookup answered', () => fresh(async () => {
  const { mock, listedAs } = repo({ registry: true });
  try {
    const mine = await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.equal(mine.registry?.nodeId, 'reg-1');
    assert.equal(runWithCredential(PERSON, () => lookupCachedRegistry('coll-1'))?.registry?.nodeId, 'reg-1');

    assert.equal(runWithCredential(OTHER, () => lookupCachedRegistry('coll-1')), undefined);
    assert.equal(runAnonymous(() => lookupCachedRegistry('coll-1')), undefined);
    await runWithCredential(OTHER, () => ensureRegistryFor('coll-1'));
    assert.deepEqual(listedAs, [PERSON.header, OTHER.header], 'the other identity reads with its own rights');
  } finally { mock.restore(); }
}));

test('the memo expires after its minute', (t) => fresh(async () => {
  const { mock, listedAs } = repo({ registry: false });
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    t.mock.timers.tick(SHORT_CACHE_MS - 1);
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.equal(listedAs.length, 1, 'still held just before the minute is over');
    t.mock.timers.tick(2);
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.equal(listedAs.length, 2, 'asked again after it');
  } finally { t.mock.timers.reset(); mock.restore(); }
}));

test('the memo is bounded over ALL identities — the oldest answer goes', () => fresh(async () => {
  const { mock, listedAs } = repo({ registry: false });
  try {
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-first'));
    for (let i = 0; i < PERSONAL_MEMO_MAX; i += 10) {
      const nodes = Array.from({ length: 10 }, (_, k) => collection(`coll-${i + k}`));
      await runWithCredential(OTHER, () => ensureRegistries(nodes));
    }
    assert.equal(runWithCredential(PERSON, () => lookupCachedRegistry('coll-first')), undefined, 'dropped at the bound');
    assert.ok(runWithCredential(OTHER, () => lookupCachedRegistry(`coll-${PERSONAL_MEMO_MAX - 1}`)), 'the newest is held');
    assert.equal(listedAs.length, PERSONAL_MEMO_MAX + 1);
  } finally { mock.restore(); }
}));

test('only an ANSWER is kept — a listing that failed is asked again', () => fresh(async () => {
  const state: { registry: boolean; status?: number } = { registry: false, status: 503 };
  const { mock, listedAs } = repo(state);
  try {
    const first = await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.equal(first.answered, false);
    assert.equal(runWithCredential(PERSON, () => lookupCachedRegistry('coll-1')), undefined);
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    assert.equal(listedAs.length, 2);
  } finally { mock.restore(); }
}));


test('a forced lookup by a personal login that answers "none" leaves no catalogue — the anonymous one is not lent back', () => fresh(async () => {
  const state = { registry: true };
  const { mock } = repo(state);
  try {
    await runAnonymous(() => ensureRegistryFor('coll-1'));
    assert.equal(runAnonymous(() => lookupCachedRegistry('coll-1'))?.registry?.nodeId, 'reg-1', 'the anonymous positive is held');

    state.registry = false;                    // the registry was removed
    const nodes = [collection('coll-1')];
    const answered = await runWithCredential(PERSON, () => ensureRegistries(nodes, { force: true }));
    assert.equal(nodes[0]!.skillRegistry, undefined, 'the state NOW, not the remembered one');
    assert.ok(answered.has('coll-1'), 'and the question counts as answered');

    // The ordinary pass right after it must not bring the old one back either.
    const again = [collection('coll-1')];
    const second = await runWithCredential(PERSON, () => ensureRegistries(again));
    assert.equal(again[0]!.skillRegistry, undefined);
    assert.ok(second.has('coll-1'));
  } finally { mock.restore(); }
}));

test('a forced lookup that FAILED still attaches nothing remembered and claims nothing', () => fresh(async () => {
  const state: { registry: boolean; status?: number } = { registry: true };
  const { mock } = repo(state);
  try {
    await runAnonymous(() => ensureRegistryFor('coll-1'));
    state.status = 503;
    for (const run of [runAnonymous, (fn: () => Promise<Set<string>>) => runWithCredential(PERSON, fn)]) {
      const nodes = [collection('coll-1')];
      const answered = await run(() => ensureRegistries(nodes, { force: true }));
      assert.equal(nodes[0]!.skillRegistry, undefined);
      assert.equal(answered.has('coll-1'), false);
    }
  } finally { mock.restore(); }
}));


test('a forced lookup replaces the identity\'s memo entry', () => fresh(async () => {
  const state = { registry: false };
  const { mock } = repo(state);
  try {
    await runWithCredential(PERSON, () => ensureRegistryFor('coll-1'));
    state.registry = true;                     // a registry was filed
    const nodes = [collection('coll-1')];
    await runWithCredential(PERSON, () => ensureRegistries(nodes, { force: true }));
    assert.equal(nodes[0]!.skillRegistry?.nodeId, 'reg-1');
    assert.equal(runWithCredential(PERSON, () => lookupCachedRegistry('coll-1'))?.registry?.nodeId, 'reg-1');
  } finally { mock.restore(); }
}));

