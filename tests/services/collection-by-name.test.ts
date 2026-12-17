/**
 * collection-by-name.test.ts – a collection named by its TITLE.
 *
 * The rule under test is narrow on purpose: exactly ONE collection with the
 * same normalised title is taken; anything else is a refusal with candidates.
 * No prefix, no substring — a tool that lists the wrong collection looks
 * exactly like the right answer. And "exactly one" is only said over searches
 * that answered in full and whose windows were not filled.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFetchMock, makeNode, type MockResult } from '../fetchMock.js';
import { looseCollectionTitle, normalizeCollectionTitle, resolveCollectionByName } from '../../src/services/collection-by-name.js';
import { clearShortCaches } from '../../src/server/short-cache.js';
import { resolveVocab } from '../../src/vocabs/vocabs.js';
import { stockTest, wloTest } from '../profile-scope.js';

const KEYWORD = '/collections?';
const NAME = '/collection/v1/collections/-home-/search';
const LEVEL0 = '/-root-/children/collections';

interface Coll { id: string; title: string; under?: string[]; taxon?: string; count?: number }

function node(c: Coll) {
  const discipline: Record<string, string[]> = c.taxon ? { 'ccm:taxonid': [c.taxon] } : {};
  return {
    ...makeNode(c.id, c.title, { 'cm:title': [c.title], ...discipline }),
    type: 'ccm:map', aspects: ['ccm:collection'],
    ...(c.count === undefined ? {} : { collection: { childReferencesCount: c.count } }),
  };
}

interface RepoOptions {
  keywordStatus?: number;
  nameStatus?: number;
  nameLeg?: Coll[];
  /** The top-level collections — or the status their listing answers with. */
  topLevel?: Coll[] | number;
  /** The keyword index returns these only for this search word (default: for every word). */
  onlyFor?: string;
}

const windowOf = (url: string): number => Number(new URL(url).searchParams.get('maxItems'));
const isKeyword = (url: string) => url.includes('/search/v1/queries/') && url.includes(KEYWORD);

/** A repository holding `colls`: the keyword index returns them whatever the word, in order, up to the window asked. */
function repository(colls: Coll[], opts: RepoOptions = {}) {
  const byId = new Map(colls.concat(opts.nameLeg ?? [], Array.isArray(opts.topLevel) ? opts.topLevel : []).map(c => [c.id, c] as const));
  return installFetchMock((url, init): MockResult => {
    if (isKeyword(url)) {
      if (opts.keywordStatus) return { status: opts.keywordStatus, json: {} };
      const word = JSON.parse(String(init?.body ?? '{}')).criteria?.[0]?.values?.[0];
      if (opts.onlyFor && word !== opts.onlyFor) return { json: { nodes: [] } };
      return { json: { nodes: colls.slice(0, windowOf(url)).map(node) } };
    }
    if (url.includes(NAME)) {
      if (opts.nameStatus) return { status: opts.nameStatus, json: {} };
      return { json: { collections: (opts.nameLeg ?? []).slice(0, windowOf(url)).map(node) } };
    }
    if (url.includes(LEVEL0)) {
      if (typeof opts.topLevel === 'number') return { status: opts.topLevel, json: {} };
      const top = (opts.topLevel ?? []).map(node);
      return { json: { collections: top, pagination: { total: top.length, from: 0, count: top.length } } };
    }
    const id = /\/nodes\/-home-\/([^/?]+)\//.exec(url)?.[1] ?? '';
    const c = byId.get(id);
    if (url.includes('/parents')) {
      // self → top, as the repository orders it.
      const up = [...(c?.under ?? [])].reverse().map((t, i) => node({ id: `anc-${id}-${i}`, title: t }));
      return { json: { nodes: [node(c ?? { id, title: id }), ...up] } };
    }
    if (url.includes('/metadata')) return c ? { json: { node: node(c) } } : { status: 404, json: {} };
    return { json: { nodes: [] } };
  });
}

const searchWindows = (calls: Array<{ url: string }>) => calls
  .filter(c => isKeyword(c.url) || c.url.includes(NAME))
  .map(c => `${isKeyword(c.url) ? 'keyword' : 'name'}=${windowOf(c.url)}`).sort();

const OPTIK: Coll = { id: 'c-optik', title: 'Optik', under: ['Physik'], count: 212 };

beforeEach(() => clearShortCaches());

test('exactly one collection with the same title is taken, with its path from the top level down', async () => {
  const mock = repository([OPTIK, { id: 'c-geo', title: 'Geometrische Optik', under: ['Physik', 'Optik'] }]);
  try {
    const r = await resolveCollectionByName('Optik');
    assert.deepEqual(r, { ok: true, collection: { nodeId: 'c-optik', title: 'Optik', path: ['Physik'] } });
  } finally { mock.restore(); }
});

test('strict: titles compare without case, and a run of spaces or hyphens is ONE separator that stays', () => {
  assert.equal(normalizeCollectionTitle('Bruch-Rechnung'), normalizeCollectionTitle(' bruch   rechnung '));
  assert.equal(normalizeCollectionTitle('Bruch – Rechnung'), normalizeCollectionTitle('BRUCH RECHNUNG'));
  for (const [a, b] of [['Masse', 'Maße'], ['Wach Stube', 'Wachs Tube'], ['Klasse 1 0', 'Klasse 10'],
    ['Bruchrechnung', 'Bruch-Rechnung'], ['Genetik', 'Genetik und Vererbung']] as const) {
    assert.notEqual(normalizeCollectionTitle(a), normalizeCollectionTitle(b), `${a} / ${b}`);
  }
  assert.equal(looseCollectionTitle('Größen'), looseCollectionTitle('GROESSEN'));
  assert.equal(looseCollectionTitle('Bruchrechnung'), looseCollectionTitle(' Bruch – Rechnung '));
  assert.notEqual(looseCollectionTitle('Genetik'), looseCollectionTitle('Genetik und Vererbung'));
});

test('a strict match wins over a loosely equal namesake: "Masse" is not "Maße"', async () => {
  const mock = repository([{ id: 'c-masse', title: 'Masse', under: ['Physik'] }, { id: 'c-masze', title: 'Maße', under: ['Mathematik'] }]);
  try {
    const r = await resolveCollectionByName('masse');
    assert.deepEqual(r, { ok: true, collection: { nodeId: 'c-masse', title: 'Masse', path: ['Physik'] } });
  } finally { mock.restore(); }
});

test('loose only when nothing matches strictly — and then it is said', async () => {
  const mock = repository([{ id: 'c-gr', title: 'Größen und Einheiten', under: ['Mathematik'] }]);
  try {
    const r = await resolveCollectionByName('groessen und einheiten');
    assert.equal(r.ok && r.collection.nodeId, 'c-gr');
    assert.equal(r.ok && r.collection.matched, 'loose');
  } finally { mock.restore(); }
});

test('a prefix or a substring is never taken: no equal title is "none", with the nearest hits as candidates', async () => {
  const mock = repository([{ id: 'c-geo', title: 'Geometrische Optik', under: ['Physik'] }]);
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.reason, 'none');
    assert.deepEqual(!r.ok && r.candidates.map(c => c.nodeId), ['c-geo']);
    assert.equal(!r.ok && r.incomplete, false);
  } finally { mock.restore(); }
});

test('two namesakes are "several", each named with its path and its content count', async () => {
  const mock = repository([OPTIK, { id: 'c-optik-2', title: 'Optik', under: ['Physik', 'Wellen'] }]);
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(!r.ok && r.reason, 'several');
    assert.deepEqual(!r.ok && r.candidates, [
      { nodeId: 'c-optik', title: 'Optik', path: ['Physik'], contentsCount: 212 },
      { nodeId: 'c-optik-2', title: 'Optik', path: ['Physik', 'Wellen'] },
    ]);
  } finally { mock.restore(); }
});

test('an index that did not answer: the one hit is offered, never taken ("unverified")', async () => {
  const mock = repository([OPTIK], { nameStatus: 503 });
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(r.ok, false, '"the only one" is not a finding of a search that did not see everything');
    assert.equal(!r.ok && r.reason, 'unverified');
    assert.equal(!r.ok && r.unreachable, true);
    assert.equal(!r.ok && r.incomplete, true);
  } finally { mock.restore(); }
});

test('one equal title behind a full window is verified with wider windows, and then taken', async () => {
  const fillers = Array.from({ length: 30 }, (_, i) => ({ id: `c-${i}`, title: `Optik Teil ${i}` }));
  const mock = repository([OPTIK, ...fillers]);
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(r.ok && r.collection.nodeId, 'c-optik');
    assert.deepEqual(searchWindows(mock.calls), ['keyword=100', 'keyword=25', 'name=5', 'name=50']);
  } finally { mock.restore(); }
});

test('a window still full after the verification refuses, and says why', async () => {
  const fillers = Array.from({ length: 120 }, (_, i) => ({ id: `c-${i}`, title: `Optik Teil ${i}` }));
  const mock = repository([OPTIK, ...fillers]);
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(!r.ok && r.reason, 'unverified');
    assert.equal(!r.ok && r.windowFull, true);
  } finally { mock.restore(); }
});

test('a top-level collection neither index returns is found through the top-level listing', async () => {
  const mock = repository([], { topLevel: [{ id: 'c-physik', title: 'Physik' }], onlyFor: 'nothing' });
  try {
    const r = await resolveCollectionByName('Physik');
    assert.deepEqual(r, { ok: true, collection: { nodeId: 'c-physik', title: 'Physik' } },
      'a top-level collection has no path to name, so none is given');
  } finally { mock.restore(); }
});

test('a top-level listing that did not answer leaves "only one" open — named as its own reason', async () => {
  const mock = repository([OPTIK], { topLevel: 503 });
  try {
    const r = await resolveCollectionByName('Optik');
    assert.equal(!r.ok && r.reason, 'unverified');
    assert.equal(!r.ok && r.portalsUnread, true);
    assert.equal(!r.ok && 'unreachable' in r, false, 'the searches answered in full');
  } finally { mock.restore(); }
});

test('a name spelled without umlauts is searched once more with them', async () => {
  const mock = repository([{ id: 'c-sb', title: 'Säuren und Basen', under: ['Chemie'] }], { onlyFor: 'Säuren und Basen' });
  try {
    const r = await resolveCollectionByName('Saeuren und Basen');
    assert.equal(r.ok && r.collection.nodeId, 'c-sb');
    assert.equal(r.ok && r.collection.matched, 'loose');
  } finally { mock.restore(); }
});

test('an empty name resolves nothing and asks nothing', async () => {
  const mock = repository([OPTIK]);
  try {
    const r = await resolveCollectionByName('   ');
    assert.deepEqual(r, { ok: false, reason: 'none', candidates: [], incomplete: false });
    assert.equal(mock.calls.length, 0);
  } finally { mock.restore(); }
});

// ── The subject ─────────────────────────────────────────────────────────────

wloTest('a subject picks the namesake that carries it, and names the ones that carry none', async () => {
  const physik = resolveVocab('Physik', 'discipline')!;
  const biologie = resolveVocab('Biologie', 'discipline')!;
  const mock = repository([
    { id: 'c-bio', title: 'Optik', under: ['Biologie'], taxon: biologie },
    { ...OPTIK, taxon: physik },
    { id: 'c-none', title: 'Optik', under: ['Community'] },
  ]);
  try {
    const r = await resolveCollectionByName('Optik', 'Physik');
    assert.equal(r.ok && r.collection.nodeId, 'c-optik');
    assert.deepEqual(r.ok && r.collection.alsoFound?.map(c => [c.nodeId, c.disciplineUnknown]), [['c-none', true]]);
  } finally { mock.restore(); }
});

wloTest('a namesake without any subject is never taken for a subject asked for', async () => {
  const biologie = resolveVocab('Biologie', 'discipline')!;
  const mock = repository([
    { id: 'c-bio', title: 'Optik', under: ['Biologie'], taxon: biologie },
    { id: 'c-none', title: 'Optik', under: ['Community'] },
  ]);
  try {
    const r = await resolveCollectionByName('Optik', 'Physik');
    assert.equal(!r.ok && r.reason, 'unverified');
    assert.equal(!r.ok && r.disciplineUnverified, true);
  } finally { mock.restore(); }
});

wloTest('a subject that does not resolve narrows nothing, and is named', async () => {
  const mock = repository([OPTIK]);
  try {
    const r = await resolveCollectionByName('Optik', 'Fysik-xyz');
    assert.equal(r.ok && r.collection.nodeId, 'c-optik');
    assert.equal(r.ok && r.unresolvedDiscipline?.value, 'Fysik-xyz');
  } finally { mock.restore(); }
});

stockTest('on a repository that cannot filter subjects, a subject narrows nothing and is named as unsupported', async () => {
  const mock = repository([OPTIK]);
  try {
    const r = await resolveCollectionByName('Optik', 'Physik');
    assert.equal(r.ok && r.collection.nodeId, 'c-optik');
    assert.equal(r.ok && r.unresolvedDiscipline?.reason, 'unsupported');
  } finally { mock.restore(); }
});
