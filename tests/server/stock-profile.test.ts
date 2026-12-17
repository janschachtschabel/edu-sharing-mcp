/**
 * stock-profile.test.ts – what a stock edu-sharing instance offers, and what it
 * leaves out.
 *
 * Runs in the stock pass of `npm test` (`stockTest`): the suite's global
 * profile is then `edu-sharing-default`, with no WLO deployment settings and no
 * root collection. The one `wloTest` at the end is the counter-check for the
 * enrichment notice. Every assertion is about the surface a client sees on such an
 * instance — no tool, parameter, sentence or upstream request that only a WLO
 * repository could answer.
 */

import assert from 'node:assert/strict';

import { connectedClient, installFetchMock, makeNode, successSchemaOf, toolText } from '../fetchMock.js';
import { stockTest, wloTest } from '../profile-scope.js';
import { applyProfileTexts } from '../../src/profile/profile-texts.js';
import { PROFILE } from '../../src/profile/profile.js';
import { COLLECTION_TYPE, DERIVE_RESOURCE_TYPE, DISPLAY_PROPS, MDS_ID } from '../../src/repo/repo-config.js';
import { REPOSITORY_NAME } from '../../src/server/server-identity.js';
import { routeRestRequest } from '../../src/rest/routes.js';
import { resolveStaticRoute } from '../../src/rest/static.js';
import { ensureRegistries, runCacheTick } from '../../src/services/skill-registry-cache.js';
import type { FormattedNode } from '../../src/nodes/formatter.js';

/** Tools that exist only where the profile declares skills, a collection text or a publisher. */
const WLO_ONLY_TOOLS = [
  'search_skill', 'get_skill_for_task', 'get_skill', 'get_skill_registry',
  'get_collection_text', 'update_collection_text', 'lookup_publishers',
];

/** Words a stock instance has no business saying about itself. */
const WLO_WORDS = /\bWLO\b|WirLernenOnline|Fachportal|Kompendi|Boerdi/;

const EMPTY_PAGE = { nodes: [], pagination: { total: 0, from: 0, count: 0 } };

// The profile's text layer, applied as the entry points apply it, so tools/list
// reads what a deployment of this profile serves.
applyProfileTexts();

async function listTools() {
  const client = await connectedClient();
  return (await client.listTools()).tools;
}

function collectionNode(id: string, title: string) {
  return { ...makeNode(id, title), type: 'ccm:map', aspects: ['ccm:collection'], isDirectory: true };
}

/**
 * A repository that knows one material and one collection, and nothing else.
 * A test that looks at the collection names its own id: what one call learns
 * about a collection is remembered for the process.
 */
function installSearchMock(collectionId = 'k1') {
  return installFetchMock((url) => {
    if (url.includes('/ngsearch')) return { json: { nodes: [makeNode('c1', 'Bruchrechnung üben')], pagination: { total: 1, from: 0, count: 1 } } };
    if (url.includes('/queries/') && url.includes('/collections')) {
      return { json: { nodes: [collectionNode(collectionId, 'Bruchrechnung')], pagination: { total: 1, from: 0, count: 1 } } };
    }
    if (url.includes(`/nodes/-home-/${collectionId}/metadata`)) return { json: { node: collectionNode(collectionId, 'Bruchrechnung') } };
    return { json: EMPTY_PAGE };
  });
}

function bodies(calls: Array<{ init?: RequestInit }>): string {
  return calls.map(c => String(c.init?.body ?? '')).join('\n');
}

// ── what the instance is ────────────────────────────────────────────────────

stockTest('the stock pass runs with the stock profile, its metadata set and no WLO deployment settings', () => {
  assert.equal(PROFILE.id, 'edu-sharing-default');
  assert.equal(MDS_ID, '-default-');
  assert.equal(REPOSITORY_NAME, 'edu-sharing');
  assert.equal(process.env['REVIEW_RECEIVER'], undefined);
});

stockTest('a stock metadata set gets the plain collection type and no medium-word filter', () => {
  assert.equal(COLLECTION_TYPE, 'default', 'EDITORIAL is an OEH collection type');
  assert.equal(DERIVE_RESOURCE_TYPE, false, 'the derived filter is an mds_oeh search criterion');
});

stockTest('the display projection asks for no WLO-only property', () => {
  assert.deepEqual(DISPLAY_PROPS.filter(p => /^ccm:oeh_/.test(p)), []);
  for (const dim of Object.values(PROFILE.dimensions)) {
    assert.ok(DISPLAY_PROPS.includes(dim.property), `${dim.property} is read for display`);
  }
});

// ── the tool surface ────────────────────────────────────────────────────────

stockTest('tools/list holds none of the tools a stock instance cannot answer', async () => {
  const names = (await listTools()).map(t => t.name);
  assert.deepEqual(names.filter(n => WLO_ONLY_TOOLS.includes(n)), []);
  assert.ok(!names.includes('get_url_text'), 'no text-extraction service is configured');
  for (const core of ['search_all', 'search_content', 'get_content_text', 'list_top_collections', 'lookup_vocabulary']) {
    assert.ok(names.includes(core), `${core} is a core tool`);
  }
});

stockTest('no title or description in tools/list speaks of WirLernenOnline', async () => {
  const offending = (await listTools())
    .flatMap(t => [t.title ?? '', t.description ?? '', JSON.stringify(t.inputSchema)].map(text => ({ name: t.name, text })))
    .filter(({ text }) => WLO_WORDS.test(text))
    .map(({ name, text }) => `${name}: ${text.match(new RegExp(`.{0,40}(${WLO_WORDS.source}).{0,40}`))?.[0]}`);
  assert.deepEqual(offending, []);
});

stockTest('the server instructions name no WLO term, no skill tool and no filter the repository cannot apply', async () => {
  const client = await connectedClient();
  const text = client.getInstructions() ?? '';
  assert.ok(text.length > 0);
  assert.doesNotMatch(text, WLO_WORDS);
  for (const tool of WLO_ONLY_TOOLS) assert.ok(!text.includes(tool), `instructions name ${tool}`);
  assert.ok(!/\b(discipline|educationalContext|userRole)\b/.test(text), 'unfilterable dimensions are not offered');
  assert.match(text, /learningResourceType/, 'the filter the repository does take is named');
});

stockTest('search_all offers exactly the filters and enrichments a stock repository can serve', async () => {
  const tool = (await listTools()).find(t => t.name === 'search_all');
  const params = Object.keys(tool?.inputSchema.properties ?? {});
  for (const absent of ['discipline', 'educationalContext', 'userRole', 'publisher', 'includeCompendium', 'includeSkillRegistry']) {
    assert.ok(!params.includes(absent), `search_all offers ${absent}`);
  }
  for (const present of ['learningResourceType', 'license', 'includeTextContent', 'includeTopicPageContent', 'includeWikipedia']) {
    assert.ok(params.includes(present), `search_all lacks ${present}`);
  }
});

stockTest('the detail and collection tools offer no skill or collection-text parameter', async () => {
  const tools = await listTools();
  for (const t of tools) {
    const params = Object.keys(t.inputSchema.properties ?? {});
    for (const p of ['includeCompendium', 'includeSkillRegistry', 'skillContext']) {
      assert.ok(!params.includes(p), `${t.name} offers ${p}`);
    }
  }
});

stockTest('lookup_vocabulary lists only the vocabularies the stock profile has', async () => {
  const tool = (await listTools()).find(t => t.name === 'lookup_vocabulary');
  const vocab = tool?.inputSchema.properties?.['vocabulary'] as { enum?: string[] } | undefined;
  assert.deepEqual([...(vocab?.enum ?? [])].sort(), ['discipline', 'educationalContext', 'license', 'lrt', 'targetGroup']);
});

stockTest('lookup_vocabulary answers a stock vocabulary from its snapshot, without an upstream call', async () => {
  const client = await connectedClient();
  const mock = installFetchMock((url) => { throw new Error(`unexpected upstream call: ${url}`); });
  try {
    const text = toolText(await client.callTool({ name: 'lookup_vocabulary', arguments: { vocabulary: 'lrt' } }));
    assert.match(text, /Übung/);
    assert.doesNotMatch(text, WLO_WORDS);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

stockTest('lookup_vocabulary refuses a WLO vocabulary at the schema, before any upstream call', async () => {
  const client = await connectedClient();
  const mock = installFetchMock((url) => { throw new Error(`unexpected upstream call: ${url}`); });
  try {
    let refused = false;
    try {
      const r = await client.callTool({ name: 'lookup_vocabulary', arguments: { vocabulary: 'universitySubject', query: 'Maschinenbau' } });
      refused = (r as { isError?: boolean }).isError === true;
    } catch {
      refused = true;
    }
    assert.equal(refused, true);
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

// ── behaviour of a call ─────────────────────────────────────────────────────

stockTest('search_all searches the stock metadata set and sends no WLO criterion', async () => {
  const client = await connectedClient();
  const mock = installSearchMock();
  try {
    await client.callTool({ name: 'search_all', arguments: { query: 'Video Bruchrechnung' } });
    const searches = mock.calls.filter(c => c.url.includes('/search/v1/queries/'));
    assert.ok(searches.length > 0);
    assert.ok(searches.every(c => c.url.includes('/queries/-home-/-default-/')), 'every query names -default-');
    assert.doesNotMatch(bodies(mock.calls), /ccm:oeh_|ccm:taxonid|ccm:educationalcontext/);
  } finally {
    mock.restore();
  }
});

stockTest('a medium word stays part of the search text — no content-type criterion is derived from it', async () => {
  const client = await connectedClient();
  const mock = installSearchMock();
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: { query: 'Video Bruchrechnung' } }));
    assert.doesNotMatch(bodies(mock.calls), /learningresourcetype|lrt/i);
    assert.doesNotMatch(text, /abgeleitet/);
  } finally {
    mock.restore();
  }
});

stockTest('a filter sent for a dimension the repository cannot filter is reported, never sent upstream', async () => {
  const client = await connectedClient();
  const mock = installSearchMock();
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: { query: 'Bruchrechnung', discipline: 'Mathematik' } }));
    assert.match(text, /discipline wird auf diesem Repository nicht unterstützt/);
    assert.match(text, /"reason":"unsupported"/);
    assert.doesNotMatch(bodies(mock.calls), /ccm:taxonid/);
  } finally {
    mock.restore();
  }
});

stockTest('the content-type filter the repository does take reaches it', async () => {
  const client = await connectedClient();
  const mock = installSearchMock();
  try {
    const text = toolText(await client.callTool({ name: 'search_content', arguments: { query: 'Bruchrechnung', learningResourceType: 'Übung' } }));
    assert.match(bodies(mock.calls), /ccm:educationallearningresourcetype/);
    assert.doesNotMatch(text, /nicht unterstützt/);
  } finally {
    mock.restore();
  }
});

stockTest('a collection result carries no skill-registry pointer and costs no registry lookup', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-registry');
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: { query: 'Bruchrechnung', include: ['collections'] } }));
    assert.match(text, /## Bruchrechnung/);
    assert.doesNotMatch(text, /get_skill_registry|Skill/);
    assert.ok(!mock.calls.some(c => c.url.includes('/nodes/-home-/k-registry/children')),
      'no children listing looks for a registry document');
  } finally {
    mock.restore();
  }
});

stockTest('the skill cache neither starts nor answers without a skill marker', async () => {
  const mock = installFetchMock((url) => { throw new Error(`unexpected upstream call: ${url}`); });
  try {
    const node = { nodeId: 'k1', nodeType: 'collection' } as FormattedNode;
    assert.equal((await ensureRegistries([node])).size, 0);
    await runCacheTick();
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
  }
});

stockTest('get_node_details on a collection names no collection text', async () => {
  const client = await connectedClient();
  const mock = installFetchMock((url) => {
    if (url.includes('/metadata')) {
      return { json: { node: { ...collectionNode('k1', 'Bruchrechnung'), properties: {
        'cclom:title': ['Bruchrechnung'], 'ccm:oeh_collection_compendium_text': ['Ein Text, den nur WLO kennt.'],
      } } } };
    }
    return { json: EMPTY_PAGE };
  });
  try {
    const text = toolText(await client.callTool({ name: 'get_node_details', arguments: { nodeId: 'k1' } }));
    assert.match(text, /Bruchrechnung/);
    assert.doesNotMatch(text, /Kompendium|nur WLO kennt/);
  } finally {
    mock.restore();
  }
});

stockTest('list_top_collections without a root collection reads the top level of the repository', async () => {
  const client = await connectedClient();
  const mock = installFetchMock((url) => {
    if (url.includes('/collections/-home-/-root-/children/collections')) {
      return { json: { collections: [collectionNode('m1', 'Mathematik')], nodes: [collectionNode('m1', 'Mathematik')], pagination: { total: 1, from: 0, count: 1 } } };
    }
    return { json: EMPTY_PAGE };
  });
  try {
    const text = toolText(await client.callTool({ name: 'list_top_collections', arguments: {} }));
    assert.match(text, /Sammlungen der obersten Ebene/);
    assert.match(text, /Mathematik/);
    assert.doesNotMatch(text, WLO_WORDS);
    assert.ok(mock.calls.some(c => c.url.includes('/-root-/children/collections')));
  } finally {
    mock.restore();
  }
});

// ── REST and pages ──────────────────────────────────────────────────────────

stockTest('the REST surface has no collection-text or skill route; Wikipedia stays', async () => {
  assert.equal(await routeRestRequest('GET', '/api/compendium?nodeId=k1'), null);
  assert.equal(await routeRestRequest('GET', '/api/skills'), null);
  assert.equal(await routeRestRequest('GET', '/api/skills/repo-search'), null);
  assert.notEqual(await routeRestRequest('GET', '/api/wikipedia?q='), null);
});

stockTest('the start page and llms.txt are the neutral ones; the WLO pages are no route', () => {
  assert.match(resolveStaticRoute('GET', '/')?.asset?.relPath ?? '', /^launcher\.html$/);
  assert.ok(resolveStaticRoute('GET', '/llms.txt'));
  assert.equal(resolveStaticRoute('GET', '/bookmarklet.md'), null);
  assert.equal(PROFILE.pagesDir, undefined);
});

// ── an enrichment the instance cannot serve ─────────────────────────────────

const COMPENDIUM_NOTICE = /includeCompendium wird auf diesem Repository nicht unterstützt \(es führt keine redaktionellen Sammlungstexte\)/;
const REGISTRY_NOTICE = /includeSkillRegistry wird auf diesem Repository nicht unterstützt \(es führt keine freigegebenen Skills\)/;

stockTest('asking for a collection text or a skill registry is answered with a notice, not with silence', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-notice');
  try {
    const result = await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: true, includeSkillRegistry: true,
    } });
    const blocks = (result as { content: Array<{ text: string }> }).content.map(c => c.text);
    assert.match(blocks[1] ?? '', COMPENDIUM_NOTICE, 'the notice follows the answer directly');
    assert.match(blocks[1] ?? '', REGISTRY_NOTICE);
    assert.match(blocks[0] ?? '', /## Bruchrechnung/, 'the answer itself is unchanged');
  } finally {
    mock.restore();
  }
});

stockTest('a parameter that asks for nothing gets no notice', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-quiet');
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: false, includeSkillRegistry: false,
    } }));
    assert.doesNotMatch(text, /nicht unterstützt/);
  } finally {
    mock.restore();
  }
});

stockTest('a value the notice calls ignored is ignored: the enrichment costs no upstream call', async () => {
  // The input object is open for hidden parameters, so without removal the
  // value reaches the handler and runs — under a notice saying it did not.
  const client = await connectedClient();
  const count = async (includeCompendium: boolean): Promise<number> => {
    const mock = installSearchMock(`k-cost-${includeCompendium}`);
    try {
      await client.callTool({ name: 'search_all', arguments: { query: 'Bruchrechnung', includeCompendium } });
      return mock.calls.length;
    } finally {
      mock.restore();
    }
  };
  assert.equal(await count(true), await count(false));
});

stockTest('in JSON the notice is a block of its own, so the first block stays parseable', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-json');
  try {
    const result = await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: true, outputFormat: 'json',
    } });
    const blocks = (result as { content: Array<{ text: string }> }).content.map(c => c.text);
    assert.doesNotThrow(() => JSON.parse(blocks[0] ?? ''));
    assert.match(blocks[1] ?? '', COMPENDIUM_NOTICE);
  } finally {
    mock.restore();
  }
});

stockTest('the notice is also structured: structuredContent.notices names parameter and capability', async () => {
  // A client that reads structuredContent alone never sees the text block.
  // The strict client also proves the advertised schema accepts the field.
  const client = await connectedClient();
  const mock = installSearchMock('k-structured');
  try {
    const result = await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: true, includeSkillRegistry: true,
    } });
    const notices = (result.structuredContent as { notices?: unknown }).notices;
    assert.deepEqual(notices, [
      { code: 'capability_missing', param: 'includeCompendium', capability: 'collectionText' },
      { code: 'capability_missing', param: 'includeSkillRegistry', capability: 'skills' },
    ]);
  } finally {
    mock.restore();
  }
});

stockTest('no notice, no notices field', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-structured-quiet');
  try {
    const result = await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: false,
    } });
    assert.equal('notices' in (result.structuredContent as object), false);
  } finally {
    mock.restore();
  }
});

stockTest('every advertised success shape declares notices, so a strict client accepts one', async () => {
  const client = await connectedClient();
  const { tools } = await client.listTools();
  const missing = tools
    .filter(t => t.outputSchema)
    .filter(t => !(successSchemaOf(t).properties ?? {})['notices'])
    .map(t => t.name);
  assert.deepEqual(missing, []);
});

stockTest('the notice reaches every tool, not only the search — a skill context on a collection listing', async () => {
  const client = await connectedClient();
  const mock = installFetchMock(() => ({ json: EMPTY_PAGE }));
  try {
    const text = toolText(await client.callTool({ name: 'get_collection_contents', arguments: {
      nodeId: 'k-ctx', skillContext: 'Unterricht',
    } }));
    assert.match(text, /skillContext wird auf diesem Repository nicht unterstützt \(es führt keine freigegebenen Skills\)/);
  } finally {
    mock.restore();
  }
});

wloTest('WLO: an enrichment the instance serves gets no notice', async () => {
  const client = await connectedClient();
  const mock = installSearchMock('k-wlo');
  try {
    const text = toolText(await client.callTool({ name: 'search_all', arguments: {
      query: 'Bruchrechnung', includeCompendium: true,
    } }));
    assert.doesNotMatch(text, /nicht unterstützt/);
  } finally {
    mock.restore();
  }
});
