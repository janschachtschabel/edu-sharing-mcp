/**
 * tools-registry-param.test.ts – the opt-in parameter that makes a search carry
 * each collection's skill registry.
 *
 * CONTRACT CHANGED 2026-08-11. The catalogue is now always in the answer:
 * from the background cache when it knows the collection, and through a bounded
 * live children listing when it does not. The parameter no longer decides
 * WHETHER the registry comes — it decides whether a FRESH lookup is forced over
 * a remembered one, which matters right after a registry is created or edited.
 *
 * @profile wlo — skills exist only where the profile marks them
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { stopSkillRegistryCache } from '../../src/services/skill-registry-cache.js';
import { connectedClient, installFetchMock, makeNode, toolText, type MockResult } from '../fetchMock.js';
import { REGISTRY_CONTENT_TYPE_URI } from '../../src/services/skill-catalogue.js';

const SKILL_A = '00000001-0000-4000-8000-000000000000';
const REGISTRY_MD =
  `::: ki-skill\n[Fragen generieren](https://repo.example/edu-sharing/components/render/${SKILL_A})\n:::`;

/** A real `ccm:map` — `makeNode` builds a `ccm:io`, which formats as content. */
function collectionNode(id: string, title: string) {
  return { ...makeNode(id, title), type: 'ccm:map', isDirectory: true };
}

/** The handler of the last `searchMock()` — so a test can answer one URL differently and delegate the rest. */
let searchAnswer: (url: string, init?: RequestInit) => MockResult = () => ({ json: {} });

/** A collection search whose one collection carries a registry; counts the lookups. */
function searchMock() {
  const counts = { children: 0, download: 0 };
  const handler = (url: string): MockResult => {
    if (url.includes('/collections')) return { json: { nodes: [collectionNode('coll-1', 'Sammlung Optik')] } };
    if (url.includes('/ngsearch')) {
      return { json: { nodes: [makeNode('c-1', 'Arbeitsblatt')], pagination: { total: 1, from: 0, count: 1 } } };
    }
    if (url.includes('/coll-1/children')) {
      counts.children++;
      return { json: {
        nodes: [{
          ...makeNode('reg-1', 'Skill Registry Optik', {
            'cm:name': ['SKILL_REGISTRY.md'], 'ccm:oeh_extendedType': [REGISTRY_CONTENT_TYPE_URI],
          }),
          mimetype: 'text/x-web-markdown',
          mediatype: 'file-markdown',
        }],
        pagination: { total: 1, from: 0, count: 1 },
      } };
    }
    if (url.includes('/eduservlet/download')) { counts.download++; return { text: REGISTRY_MD }; }
    return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
  };
  searchAnswer = handler;
  const mock = installFetchMock(handler);
  return { mock, counts };
}

for (const tool of ['search_all', 'search_collections']) {
  test(`${tool}: includeSkillRegistry delivers the registry in the same call`, async () => {
    const { mock, counts } = searchMock();
    const client = await connectedClient();
    try {
      const result = await client.callTool({
        name: tool,
        arguments: { query: 'optik', includeSkillRegistry: true },
      });
      const text = toolText(result);

      assert.notEqual(result.isError, true, `tool must not fail: ${text}`);
      assert.match(text, /Skill-Registry: Skill Registry Optik/, 'the registry is named');
      assert.match(text, /Fragen generieren/, 'and the skills it declares');
      assert.match(text, new RegExp(SKILL_A), 'with the nodeId get_skill needs');
      assert.equal(counts.children, 1, 'exactly one lookup for the one collection');
      assert.equal(counts.download, 1);

      // The fresh answer is WRITTEN BACK: the next call without the parameter
      // is served from memory and costs nothing.
      const again = toolText(await client.callTool({ name: tool, arguments: { query: 'optik' } }));
      assert.match(again, /Skill-Registry: Skill Registry Optik/);
      assert.equal(counts.children, 1, 'no second listing — the forced lookup fed the cache');
    } finally {
      await client.close();
      mock.restore();
      stopSkillRegistryCache();
    }
  });

  test(`${tool}: a forced lookup that FAILS is not "checked, none there"`, async () => {
    stopSkillRegistryCache();
    searchMock().mock.restore();
    const mock = installFetchMock((url, init): MockResult => {
      // The collection is found; its children listing — where a registry would be — does not answer.
      if (url.includes('/coll-1/children')) return { status: 503, json: {} };
      return searchAnswer(url, init);
    });
    const client = await connectedClient();
    try {
      const result = await client.callTool({ name: tool, arguments: { query: 'optik', includeSkillRegistry: true } });
      const text = toolText(result);
      assert.match(text, /nicht geprüft/, `the pointer line stays — nothing was learned:\n${text}`);
      assert.doesNotMatch(text, /Skill-Registry: Skill Registry Optik/);
      if (tool === 'search_all') {
        const sc = (result as unknown as { structuredContent: { collections: Record<string, unknown> } }).structuredContent;
        assert.notEqual(sc.collections['registryChecked'], true);
      }
    } finally {
      await client.close();
      mock.restore();
      stopSkillRegistryCache();
    }
  });

  test(`${tool}: a forced lookup that FAILS over a remembered catalogue does not show the old one as the fresh answer`, async () => {
    stopSkillRegistryCache();
    let down = false;
    searchMock().mock.restore();
    const mock = installFetchMock((url, init): MockResult => {
      if (down && url.includes('/coll-1/children')) return { status: 503, json: {} };
      return searchAnswer(url, init);
    });
    const client = await connectedClient();
    try {
      const warm = toolText(await client.callTool({ name: tool, arguments: { query: 'optik' } }));
      assert.match(warm, /Skill-Registry: Skill Registry Optik/, 'remembered');
      down = true;
      const forced = toolText(await client.callTool({ name: tool, arguments: { query: 'optik', includeSkillRegistry: true } }));
      assert.doesNotMatch(forced, /Skill-Registry: Skill Registry Optik/,
        'the caller asked for the state NOW; a catalogue up to its TTL old must not stand in for it');
      assert.match(forced, /nicht geprüft/);
    } finally {
      await client.close();
      mock.restore();
      stopSkillRegistryCache();
    }
  });

  test(`${tool}: a forced lookup that finds the registry GONE removes the remembered catalogue`, async () => {
    stopSkillRegistryCache();
    let registryThere = true;
    searchMock().mock.restore();
    const mock = installFetchMock((url, init): MockResult => {
      if (url.includes('/coll-1/children') && !registryThere) {
        return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
      }
      return searchAnswer(url, init);
    });
    const client = await connectedClient();
    try {
      const first = toolText(await client.callTool({ name: tool, arguments: { query: 'optik' } }));
      assert.match(first, /Skill-Registry: Skill Registry Optik/, 'remembered');
      registryThere = false;   // the editors removed the registry document
      const forced = toolText(await client.callTool({ name: tool, arguments: { query: 'optik', includeSkillRegistry: true } }));
      assert.doesNotMatch(forced, /Skill Registry Optik/, 'the stale catalogue is not filled back in');
      const after = toolText(await client.callTool({ name: tool, arguments: { query: 'optik' } }));
      assert.doesNotMatch(after, /Skill Registry Optik/, 'and the cache has learned it');
    } finally {
      await client.close();
      mock.restore();
      stopSkillRegistryCache();
    }
  });

  test(`${tool}: without the parameter the catalogue still arrives`, async () => {
    const { mock, counts } = searchMock();
    const client = await connectedClient();
    try {
      const text = toolText(await client.callTool({ name: tool, arguments: { query: 'optik' } }));

      // CONTRACT CHANGED 2026-08-11. This used to assert that nothing was
      // fetched without the parameter. The decision now is that the answer
      // carries the catalogue either way — the parameter only decides whether a
      // FRESH lookup is forced over a remembered one.
      assert.match(text, /Skill-Registry: Skill Registry Optik/, 'the catalogue is there');
      assert.equal(counts.children, 1, 'resolved through the fallback, once');
    } finally {
      await client.close();
      mock.restore();
      stopSkillRegistryCache();
    }
  });
}

/**
 * A `search_all` answer that fills BOTH collection-shaped buckets: one plain
 * collection and one topic page. Topic pages are `ccm:map` too, so they format
 * as `nodeType: 'collection'` — and the enrichment deliberately skips them.
 */
function composedMock(opts: { withRegistry?: boolean; childrenStatus?: number } = {}) {
  const collectionNodes = [
    collectionNode('coll-1', 'Sammlung Optik'),
    { ...collectionNode('tp-1', 'Themenseite Optik'),
      properties: { 'cclom:title': ['Themenseite Optik'], 'ccm:page_config_ref': ['workspace://SpacesStore/cfg-1'] } },
  ];
  return installFetchMock((url) => {
    if (url.includes('/collections')) return { json: { nodes: collectionNodes } };
    if (url.includes('/ngsearch')) {
      return { json: { nodes: [makeNode('c-1', 'Arbeitsblatt')], pagination: { total: 1, from: 0, count: 1 } } };
    }
    if (url.includes('/coll-1/children')) {
      if (opts.childrenStatus) return { status: opts.childrenStatus, json: {} };
      return { json: {
        nodes: opts.withRegistry === false ? [makeNode('pdf', 'Arbeitsblatt')] : [{
          ...makeNode('reg-1', 'Skill Registry Optik', {
            'cm:name': ['SKILL_REGISTRY.md'], 'ccm:oeh_extendedType': [REGISTRY_CONTENT_TYPE_URI],
          }),
          mimetype: 'text/x-web-markdown',
          mediatype: 'file-markdown',
        }],
        pagination: { total: 1, from: 0, count: 1 },
      } };
    }
    if (url.includes('/eduservlet/download')) return { text: REGISTRY_MD };
    return { json: { nodes: [], pagination: { total: 0, from: 0, count: 0 } } };
  });
}

test('search_all: the pointer appears once in the whole answer, not once per bucket', async () => {
  // The listing fails, so nothing can be answered and the pointer HAS a reason
  // to appear — which is the only state in which its count is observable.
  const mock = composedMock({ childrenStatus: 503 });
  const client = await connectedClient();
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: { query: 'optik' } }));

    // The answer is composed of three rendered lists. Topic pages are
    // collections too, so a hint emitted per list fires twice for one answer.
    const hints = text.split('\n').filter(l => l.includes('nicht geprüft'));
    assert.equal(hints.length, 1, `one hint for the whole answer — got ${hints.length}`);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('search_all: a check that found nothing is not reported as "not checked"', async () => {
  const mock = composedMock({ withRegistry: false });
  const client = await connectedClient();
  try {
    const text = toolText(await client.callTool({
      name: 'search_all',
      arguments: { query: 'optik', includeSkillRegistry: true },
    }));

    // A collection without a registry carries no field at all, so the field
    // cannot tell "not looked up" from "looked up, none there". The caller
    // ASKED — repeating "nicht geprüft" is then simply false.
    assert.ok(!text.includes('nicht geprüft'), `the question was answered — got ${JSON.stringify(text)}`);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('search_collections: an answered question is not asked again', async () => {
  const mock = composedMock({ withRegistry: false });
  const client = await connectedClient();
  try {
    const text = toolText(await client.callTool({
      name: 'search_collections',
      arguments: { query: 'optik', includeSkillRegistry: true },
    }));
    assert.ok(!text.includes('nicht geprüft'), `the caller asked and got an answer — got ${JSON.stringify(text)}`);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('the parameter is advertised on both collection-returning searches', async () => {
  const client = await connectedClient();
  try {
    const { tools } = await client.listTools();
    for (const name of ['search_all', 'search_collections']) {
      const schema = tools.find(t => t.name === name)?.inputSchema as
        { properties?: Record<string, { description?: string }> } | undefined;
      const prop = schema?.properties?.['includeSkillRegistry'];
      assert.ok(prop, `${name} must offer includeSkillRegistry`);
      // The cost is the whole reason it is opt-in, so the description has to
      // state it — a model cannot weigh a round-trip it is not told about. The
      // NUMBER is pinned, not just the word: the first estimate (0,5 s) was
      // corrected to the measurement (2026-08-10) everywhere except the three
      // tool descriptions, which is exactly where the model reads it.
      assert.match(prop!.description ?? '', /2 Abrufe/, `${name}: the description must name the cost`);
      assert.match(prop!.description ?? '', /1,0–1,4 Sekunden/, `${name}: the measured figure, not the old estimate`);
    }
  } finally {
    await client.close();
  }
});
