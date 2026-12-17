/**
 * content-search-many.test.ts – several content searches in ONE call: the
 * service.
 *
 * What is pinned here is what makes the batch a batch: fewer and smaller
 * repository requests per query, one shared bound on how many are open, a
 * deadline per query and per call, and that a part which could not be answered
 * is NAMED — never an empty list.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFetchMock, makeNode } from '../fetchMock.js';
import { fullTextOnly, installManyMock } from '../searchManyMock.js';
import { expandQuery } from '../../src/ranking/query-expand.js';
import { enhancedSearch } from '../../src/ranking/reranker.js';
import { createLimiter } from '../../src/server/concurrency.js';
import { filterProperty } from '../../src/profile/profile.js';
import {
  inputProblem, MANY_CEILING, MANY_LICENSE_POOL, MANY_POOL, MANY_VARIANTS_MAX, searchContentMany, type ManyFilters, type Timers,
} from '../../src/services/content-search-many.js';
import { stockTest, wloTest } from '../profile-scope.js';

const optik = [makeNode('o1', 'Optik'), makeNode('o2', 'Optik im Alltag'), makeNode('o3', 'Optik Versuche'), makeNode('o4', 'Optik Quiz')];
const linsen = [makeNode('l1', 'Linsen'), makeNode('l2', 'Linsen bauen')];

test('each query is answered under its own id, in short form', async () => {
  const mock = installManyMock(fullTextOnly({
    optik: { nodes: [makeNode('o1', 'Optik', {
      'cclom:general_description': [`${'Licht und Schatten '.repeat(20)}Ende`],
      'ccm:wwwurl': ['https://example.org/optik'],
    }), ...optik.slice(1)] },
    linsen: { nodes: linsen },
  }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 's1', query: 'Optik' }, { id: 's2', query: 'Linsen' }], maxResults: 3,
    });
    assert.deepEqual(Object.keys(answer.results), ['s1', 's2']);
    assert.deepEqual(answer.results['s1']!.results.map(r => r.nodeId), ['o1', 'o2', 'o3']);
    assert.equal(answer.results['s1']!.count, 3);
    assert.deepEqual(answer.results['s2']!.results.map(r => r.nodeId), ['l1', 'l2']);
    assert.deepEqual(answer.missing, []);
    const first = answer.results['s1']!.results[0]!;
    assert.equal(first.url, 'https://example.org/optik');
    assert.ok(first.description.length <= 201, `description is cut: ${first.description.length}`);
    assert.match(first.description, /…$/);
    assert.equal(answer.distinctApplied, undefined);
  } finally { mock.restore(); }
});

test('at most three variants per query, each over the small window', async () => {
  const mock = installManyMock(fullTextOnly({}));
  try {
    const query = 'Arbeitsblatt für die Optik';
    assert.ok(expandQuery(query).length > MANY_VARIANTS_MAX, 'the premise: the single search asks more');
    await searchContentMany({ queries: [{ id: 'a', query }], maxResults: 3 });
    assert.equal(mock.searches.length, MANY_VARIANTS_MAX);
    assert.deepEqual([...new Set(mock.searches.map(s => s.maxItems))], [MANY_POOL]);
  } finally { mock.restore(); }
});

test('the SINGLE search is unchanged: every variant, over its own pool', async () => {
  const mock = installFetchMock(() => ({ json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } }));
  try {
    const query = 'Arbeitsblatt für die Optik';
    await enhancedSearch(query, 'FILES', [], 8);
    assert.equal(mock.calls.length, expandQuery(query).length);
    assert.deepEqual([...new Set(mock.calls.map(c => new URL(c.url).searchParams.get('maxItems')))], ['25']);
  } finally { mock.restore(); }
});

test('an unresolved filter is NOT dropped: that query is not searched, the others are', async () => {
  const mock = installManyMock(fullTextOnly({ linsen: { nodes: linsen } }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 'a', query: 'Optik', filters: { learningResourceType: 'Quatschtyp' } }, { id: 'b', query: 'Linsen' }],
      maxResults: 3,
    });
    assert.deepEqual(Object.keys(answer.results), ['b']);
    assert.equal(answer.missing.length, 1);
    assert.equal(answer.missing[0]!.part, 'a');
    assert.equal(answer.missing[0]!.code, 'unresolved_filter');
    assert.match(answer.missing[0]!.message ?? '', /Quatschtyp/);
    assert.equal(mock.searches.filter(s => s.word === 'optik').length, 0, 'no request without the filter');
  } finally { mock.restore(); }
});

stockTest('a filter this repository cannot apply is unsupported_filter, and the query is not searched', async () => {
  const mock = installManyMock(fullTextOnly({}));
  try {
    const answer = await searchContentMany({ queries: [{ id: 'a', query: 'Optik' }], shared: { discipline: 'Physik' }, maxResults: 3 });
    assert.deepEqual(answer.missing.map(m => [m.part, m.code]), [['a', 'unsupported_filter']]);
    assert.equal(mock.searches.length, 0);
  } finally { mock.restore(); }
});

wloTest('the shared filter reaches every query; a per-query one replaces it, a blank one does not', async () => {
  const mock = installManyMock(fullTextOnly({}));
  const subject = filterProperty('discipline')!;
  try {
    await searchContentMany({
      queries: [
        { id: 'a', query: 'Optik', filters: { discipline: '   ' } },
        { id: 'b', query: 'Prisma', filters: { discipline: 'Mathematik' } },
      ],
      shared: { discipline: 'Physik' },
      maxResults: 3,
    });
    const taxon = (word: string) => [...new Set(mock.searches.filter(s => s.word === word)
      .map(s => s.criteria.find(c => c.property === subject)?.values[0]))];
    const [physik] = taxon('optik');
    const [mathe] = taxon('prisma');
    assert.ok(physik && mathe && physik !== mathe, 'the blank override kept the shared subject, the real one replaced it');
    assert.equal(taxon('optik').length, 1);
  } finally { mock.restore(); }
});

test('a query whose search failed is in missing — the others are answered', async () => {
  const mock = installManyMock(fullTextOnly({ optik: { status: 503 }, linsen: { nodes: linsen } }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 'a', query: 'Optik' }, { id: 'b', query: 'Linsen' }], maxResults: 3,
    });
    assert.deepEqual(answer.missing, [{ part: 'a', code: 'upstream_busy', retryAfter: 10 }]);
    assert.equal(answer.results['a'], undefined, 'never an empty list for a search that did not answer');
    assert.equal(answer.results['b']!.count, 2);
  } finally { mock.restore(); }
});

test('a query that answered with nothing is an empty result, not a missing part', async () => {
  const mock = installManyMock(fullTextOnly({}));
  try {
    const answer = await searchContentMany({ queries: [{ id: 'a', query: 'Optik' }], maxResults: 3 });
    assert.deepEqual(answer.results['a'], { count: 0, results: [] });
    assert.deepEqual(answer.missing, []);
  } finally { mock.restore(); }
});

// The tests below run on NO clock: the deadlines are fired by the test
// (`timers`), the repository answers when the test says so (`until`), and what
// is asserted is the ORDER of events. A wall-clock margin fails on a busy runner.

function manualTimers() {
  const pending = new Set<{ fn: () => void; ms: number }>();
  const timers: Timers = {
    set: (fn, ms) => { const t = { fn, ms }; pending.add(t); return t; },
    clear: handle => { pending.delete(handle as { fn: () => void; ms: number }); },
  };
  return {
    timers,
    armed: (ms: number) => [...pending].filter(t => t.ms === ms).length,
    fire: (ms: number) => { for (const t of [...pending]) if (t.ms === ms) { pending.delete(t); t.fn(); } },
  };
}

function gate() {
  let open!: () => void;
  const closed = new Promise<void>(resolve => { open = resolve; });
  return { closed, open };
}

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 10_000; turn++) {
    if (condition()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail(`never happened: ${what}`);
}

/** How many repository requests one query of the batch sends — its variants, capped as the service caps them. */
const variantsOf = (query: string) => expandQuery(query).slice(0, MANY_VARIANTS_MAX).length;

const PER_QUERY = 111;
const WHOLE_CALL = 999;

test('the deadline per query: the slow one is named as timeout, the fast one answered', async () => {
  const repository = gate();
  const clock = manualTimers();
  const mock = installManyMock(fullTextOnly({ optik: { until: repository.closed, nodes: optik }, linsen: { nodes: linsen } }));
  try {
    let answered = false;
    const pending = searchContentMany({
      queries: [{ id: 'slow', query: 'Optik' }, { id: 'fast', query: 'Linsen' }],
      maxResults: 3, perQueryMs: PER_QUERY, totalMs: WHOLE_CALL, timers: clock.timers,
    }).finally(() => { answered = true; });
    await until(() => mock.searches.length === variantsOf('Optik') + variantsOf('Linsen') && clock.armed(PER_QUERY) === 1, 'the fast query finished');
    assert.equal(answered, false, 'the call waits for the slow query — until ITS deadline');
    clock.fire(PER_QUERY);
    const answer = await pending;
    assert.deepEqual(answer.missing, [{ part: 'slow', code: 'timeout' }]);
    assert.equal(answer.results['fast']!.count, 2);
    assert.equal(clock.armed(PER_QUERY) + clock.armed(WHOLE_CALL), 0, 'no clock is left running');
  } finally { repository.open(); mock.restore(); }
});

test('the deadline of the whole call: what is not finished is missing, the call still answers', async () => {
  const repository = gate();
  const clock = manualTimers();
  const mock = installManyMock(fullTextOnly({
    optik: { until: repository.closed, nodes: optik }, linsen: { until: repository.closed, nodes: linsen },
  }));
  try {
    const pending = searchContentMany({
      queries: [{ id: 'a', query: 'Optik' }, { id: 'b', query: 'Linsen' }],
      maxResults: 3, perQueryMs: PER_QUERY, totalMs: WHOLE_CALL, timers: clock.timers,
    });
    await until(() => mock.searches.length === variantsOf('Optik') + variantsOf('Linsen'), 'every request is open');
    clock.fire(WHOLE_CALL);
    const answer = await pending;
    assert.deepEqual(answer.missing.map(m => [m.part, m.code]), [['a', 'timeout'], ['b', 'timeout']]);
    assert.deepEqual(answer.results, {});
    assert.equal(clock.armed(PER_QUERY) + clock.armed(WHOLE_CALL), 0, 'no clock is left running');
  } finally { repository.open(); mock.restore(); }
});

test('past the deadline, queued requests are never sent', async () => {
  const repository = gate();
  const clock = manualTimers();
  const mock = installManyMock(() => ({ until: repository.closed }));
  try {
    const queries = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, query: `Thema${i} Begriff${i}` }));
    const pending = searchContentMany({ queries, maxResults: 3, totalMs: WHOLE_CALL, timers: clock.timers });
    await until(() => mock.searches.length === MANY_CEILING, 'the first wave is open');
    clock.fire(WHOLE_CALL);
    const answer = await pending;
    assert.equal(answer.missing.length, 8);
    repository.open();
    for (let turn = 0; turn < 50; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(mock.searches.length, MANY_CEILING, 'only what was already open');
  } finally { repository.open(); mock.restore(); }
});

test('one shared pool: never more open repository calls than the ceiling', async () => {
  const mock = installManyMock(() => ({ delayMs: 3 }));
  try {
    const queries = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, query: `Thema${i} Begriff${i}` }));
    await searchContentMany({ queries, maxResults: 3 });
    assert.equal(mock.searches.length, queries.reduce((sum, q) => sum + variantsOf(q.query), 0));
    assert.equal(mock.maxOpen(), MANY_CEILING, 'the pool is used up to the ceiling and not past it');
  } finally { mock.restore(); }
});

test('a pool of ONE still makes progress: every query is answered, one request at a time', async () => {
  const mock = installManyMock(fullTextOnly({ optik: { nodes: optik }, linsen: { nodes: linsen } }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 'a', query: 'Optik' }, { id: 'b', query: 'Linsen' }], maxResults: 3, ceiling: 1,
    });
    assert.deepEqual(answer.missing, []);
    assert.deepEqual([answer.results['a']!.count, answer.results['b']!.count], [3, 2]);
    assert.equal(mock.maxOpen(), 1);
  } finally { mock.restore(); }
});

test('createLimiter: a waiter whose signal aborts leaves the queue at once, and its slot is not lost', async () => {
  const run = createLimiter(1);
  const first = gate();
  const order: string[] = [];
  const holder = run(async () => { await first.closed; order.push('holder done'); });
  const leaver = new AbortController();
  let started = false;
  const left = run(async () => { started = true; }, leaver.signal).then(
    () => order.push('leaver ran'), (err: unknown) => order.push(`leaver left: ${(err as Error).message}`));
  const patient = run(async () => { order.push('patient ran'); });

  leaver.abort(new Error('gone'));
  await left;
  // The slot is still held: the waiter left WITHOUT waiting for it.
  assert.deepEqual(order, ['leaver left: gone']);
  first.open();
  await Promise.all([holder, patient]);
  assert.deepEqual(order, ['leaver left: gone', 'holder done', 'patient ran']);
  assert.equal(started, false);
  assert.equal(await run(async () => 'next'), 'next');
});

test('createLimiter runs at most `limit` tasks at once and keeps going after a failure', async () => {
  const run = createLimiter(2);
  let open = 0;
  let most = 0;
  const task = (fail: boolean) => run(async () => {
    open++; most = Math.max(most, open);
    await new Promise(r => setTimeout(r, 2));
    open--;
    if (fail) throw new Error('boom');
    return 'ok';
  });
  const settled = await Promise.allSettled([task(false), task(true), task(false), task(false), task(false)]);
  assert.equal(most, 2);
  assert.deepEqual(settled.map(s => s.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
});

test('distinct: a material stays with the query it fits best, the other is refilled from its own window', async () => {
  const x = makeNode('m-x', 'Linsen', { 'cclom:general_keyword': ['Optik'] });
  const reserve = makeNode('z-o3', 'Lichtlehre', { 'cclom:general_keyword': ['Optik'] });
  const mock = installManyMock(fullTextOnly({
    optik: { nodes: [makeNode('a-o1', 'Optik'), x, reserve] },
    linsen: { nodes: [x, makeNode('l2', 'Linsen bauen'), makeNode('l3', 'Linsen schleifen')] },
  }));
  try {
    const args = { queries: [{ id: 'optik', query: 'Optik' }, { id: 'linsen', query: 'Linsen' }], maxResults: 2 };
    const plain = await searchContentMany(args);
    assert.deepEqual(plain.results['optik']!.results.map(r => r.nodeId), ['a-o1', 'm-x'], 'the premise: both queries show it');
    assert.equal(plain.results['linsen']!.results[0]!.nodeId, 'm-x');

    const answer = await searchContentMany({ ...args, distinct: true });
    assert.equal(answer.distinctApplied, true);
    assert.deepEqual(answer.results['linsen']!.results.map(r => r.nodeId), ['m-x', 'l2']);
    assert.deepEqual(answer.results['optik']!.results.map(r => r.nodeId), ['a-o1', 'z-o3'], 'refilled, no new request');
    assert.equal(answer.results['optik']!.movedToOtherQueries, 1);
    assert.equal(answer.results['linsen']!.movedToOtherQueries, undefined);
  } finally { mock.restore(); }
});

test('distinct: a reference and its original are one material, and so are two records of one URL', async () => {
  const original = makeNode('orig', 'Linsen', { 'cclom:general_keyword': ['Optik'] });
  const reference = { ...makeNode('ref', 'Linsen', { 'cclom:general_keyword': ['Optik'] }), originalId: 'orig' };
  const copyA = makeNode('c1', 'Prisma', { 'ccm:wwwurl': ['https://example.org/p'], 'cclom:general_keyword': ['Optik'] });
  const copyB = makeNode('c2', 'Prisma', { 'ccm:wwwurl': ['https://example.org/p'] });
  const mock = installManyMock(fullTextOnly({
    optik: { nodes: [reference, copyA] },
    linsen: { nodes: [original] },
    prisma: { nodes: [copyB] },
  }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 'optik', query: 'Optik' }, { id: 'linsen', query: 'Linsen' }, { id: 'prisma', query: 'Prisma' }],
      maxResults: 3, distinct: true,
    });
    assert.deepEqual(answer.results['optik']!.results, []);
    assert.equal(answer.results['optik']!.movedToOtherQueries, 2);
    assert.deepEqual(answer.results['linsen']!.results.map(r => r.nodeId), ['orig']);
    assert.deepEqual(answer.results['prisma']!.results.map(r => r.nodeId), ['c2']);
  } finally { mock.restore(); }
});

test('distinct: an equal fit goes to the earlier query', async () => {
  const same = makeNode('s', 'Optik Linsen');
  const mock = installManyMock(fullTextOnly({ optik: { nodes: [same] }, linsen: { nodes: [same] } }));
  try {
    const answer = await searchContentMany({
      queries: [{ id: 'first', query: 'Optik' }, { id: 'second', query: 'Linsen' }], maxResults: 2, distinct: true,
    });
    assert.equal(answer.results['first']!.count, 1);
    assert.equal(answer.results['second']!.count, 0);
    assert.equal(answer.results['second']!.movedToOtherQueries, 1);
  } finally { mock.restore(); }
});

wloTest('a licence is matched EXACTLY and the pass is disclosed; the window is wider for it', async () => {
  const mock = installManyMock(fullTextOnly({ optik: { nodes: [
    makeNode('by', 'Optik', { 'ccm:commonlicense_key': ['CC_BY'] }),
    makeNode('nd', 'Optik heute', { 'ccm:commonlicense_key': ['CC_BY_ND'] }),
    makeNode('nc', 'Optik morgen', { 'ccm:commonlicense_key': ['CC_BY_NC_ND'] }),
  ] } }));
  try {
    const answer = await searchContentMany({ queries: [{ id: 'a', query: 'Optik' }], shared: { license: 'CC BY' }, maxResults: 3 });
    assert.deepEqual(answer.results['a']!.results.map(r => r.nodeId), ['by']);
    assert.deepEqual(answer.results['a']!.licenseFilter, { checked: 3, kept: 1 });
    assert.deepEqual([...new Set(mock.searches.map(s => s.maxItems))], [MANY_LICENSE_POOL]);
    assert.equal(mock.searches.length, variantsOf('Optik'));
  } finally { mock.restore(); }
});

test('more: set while the window was full, absent when it was the last', async () => {
  const many = Array.from({ length: MANY_POOL }, (_, i) => makeNode(`n${String(i).padStart(2, '0')}`, `Optik ${i}`));
  const mock = installManyMock(fullTextOnly({ optik: { nodes: many }, linsen: { nodes: linsen } }));
  try {
    const answer = await searchContentMany({ queries: [{ id: 'a', query: 'Optik' }, { id: 'b', query: 'Linsen' }], maxResults: 2 });
    assert.equal(answer.results['a']!.more, true);
    assert.equal(answer.results['b']!.more, undefined, 'two hits, both shown, every variant short of its window');
  } finally { mock.restore(); }
});

wloTest('input that cannot be searched is named before anything is asked', () => {
  assert.match(inputProblem({ queries: [{ id: 'a', query: 'x' }, { id: 'a', query: 'y' }] }) ?? '', /„a“/);
  assert.match(inputProblem({ queries: [{ id: 'a', query: 'x' }], shared: { license: 'OER' } }) ?? '', /search_content/);
  assert.match(inputProblem({ queries: [{ id: 'a', query: 'x', filters: { license: 'oer' } }] }) ?? '', /search_content/);
  assert.equal(inputProblem({ queries: [{ id: 'a', query: 'x' }, { id: 'b', query: 'x' }], shared: { license: 'CC BY' } }), null);
  // A filter name no search knows (a typo) is refused, not dropped: the result would read as filtered.
  const typo = { id: 'a', query: 'x', filters: { disciplin: 'Physik' } as unknown as ManyFilters };
  assert.match(inputProblem({ queries: [typo] }) ?? '', /„disciplin“/);
  // A KNOWN dimension the profile cannot filter on is not refused here — the search reports it per query.
  assert.equal(inputProblem({ queries: [{ id: 'a', query: 'x', filters: { publisher: 'x' } }] }), null);
});

test('no hit at all is the END — never "more", also when one query variant failed', async () => {
  let calls = 0;
  const mock = installFetchMock(url => {
    if (!url.includes('/ngsearch')) return { json: {} };
    calls += 1;
    return calls === 1 ? { status: 500, json: {} } : { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
  try {
    const answer = await searchContentMany({ queries: [{ id: 'none', query: 'xyzzyqwertz gibtesnicht material' }], maxResults: 3 });
    assert.ok(calls > 1, 'the premise: several variants, the first of them failed');
    assert.deepEqual([answer.results['none']!.count, answer.results['none']!.more, answer.results['none']!.incomplete], [0, undefined, true]);
  } finally { mock.restore(); }
});
