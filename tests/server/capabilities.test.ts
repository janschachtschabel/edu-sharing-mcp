/**
 * capabilities.test.ts – which tools, optional parameters, REST routes and
 * instruction phrases an instance offers, decided by its profile blocks and the
 * services it has configured. A tool that can only answer "not available here"
 * is not listed; neither is a parameter that switches on what the instance
 * cannot do.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';

import { capabilitiesOf, toolAvailable, unavailableParams, type Capabilities } from '../../src/server/capabilities.js';
import { loadProfile } from '../../src/profile/profile.js';
import { profileParams } from '../../src/tools/profile-params.js';
import { enrichmentList, serverInstructions } from '../../src/apps/instructions.js';
import { routeRestRequest } from '../../src/rest/routes.js';

const stock = loadProfile('edu-sharing-default');
const wlo = loadProfile('wlo');
const enabled = () => false;

const ALL: Capabilities = {
  skills: true, collectionText: true, collectionTextWrite: true,
  publisher: true, textExtraction: true, wikipedia: true, sourceUrlSearch: true, bapiFlows: true,
};
const NONE: Capabilities = {
  skills: false, collectionText: false, collectionTextWrite: false,
  publisher: false, textExtraction: false, wikipedia: false, sourceUrlSearch: false, bapiFlows: false,
};

test('the capabilities come from the profile blocks and the configured services', () => {
  assert.deepEqual(capabilitiesOf(wlo, { textExtractionUrl: 'https://x.test', isDisabled: enabled, bapiFlows: 'a.b/c' }), ALL);
  assert.deepEqual(capabilitiesOf(stock, { textExtractionUrl: '', isDisabled: enabled, bapiFlows: '' }),
    { ...NONE, wikipedia: true });
  const noWiki = capabilitiesOf(wlo, { isDisabled: name => name === 'get_wikipedia_summary' });
  assert.equal(noWiki.wikipedia, false, 'switching the tool off also takes its enrichment');
  assert.equal(capabilitiesOf(wlo, { bapiFlows: ' , kaputt ' }).bapiFlows, false,
    'a flow list without one usable name switches nothing on');
});

test('a tool is listed only where its capability is, and a tool not named needs none', () => {
  for (const name of ['search_skill', 'get_skill_for_task', 'get_skill', 'get_skill_registry',
    'get_collection_text', 'update_collection_text', 'lookup_publishers', 'get_url_text',
    'find_content_by_url', 'list_flows', 'flow_status', 'cancel_flow', 'start_flow']) {
    assert.equal(toolAvailable(name, ALL), true, name);
    assert.equal(toolAvailable(name, NONE), false, name);
  }
  for (const name of ['search_all', 'list_top_collections', 'lookup_vocabulary', 'get_wikipedia_summary']) {
    assert.equal(toolAvailable(name, NONE), true, name);
  }
  assert.equal(toolAvailable('update_collection_text', { ...ALL, collectionTextWrite: false }), false,
    'reading the text is not the measured write');
  assert.equal(toolAvailable('get_collection_text', { ...ALL, collectionTextWrite: false }), true);
});

test('an optional parameter is hidden without its capability, and stays accepted', () => {
  assert.deepEqual(unavailableParams(['includeCompendium', 'skillContext', 'includeSkillRegistry',
    'includeWikipedia', 'includeTopicPageContent', 'query'], NONE),
  ['includeCompendium', 'skillContext', 'includeSkillRegistry', 'includeWikipedia']);
  assert.deepEqual(unavailableParams(['includeCompendium', 'skillContext'], ALL), []);

  const shape = { query: z.string(), includeCompendium: z.boolean(), skillContext: z.string() };
  const { inputSchema, hiddenParams } = profileParams(shape, wlo, { ...ALL, skills: false });
  assert.deepEqual(Object.keys(inputSchema), ['query', 'includeCompendium']);
  assert.deepEqual(hiddenParams, ['skillContext'], 'named, so the input object stays open for it');
});

test('the instructions name only the enrichments search_all carries here', () => {
  assert.equal(enrichmentList(ALL), 'includeWikipedia / includeCompendium / includeTopicPageContent / includeTextContent');
  assert.equal(enrichmentList(NONE), 'includeTopicPageContent / includeTextContent');
  const text = serverInstructions(stock, 'edu-sharing', [], { registry: false, finder: null }, NONE);
  assert.match(text, /Enrich in the SAME call \(includeTopicPageContent \/ includeTextContent\)\./);
  assert.doesNotMatch(text, /includeCompendium|includeWikipedia|skill/i);
});

test('a REST route without its capability is not this layer\'s, so the caller answers 404', async () => {
  for (const path of ['/api/compendium?nodeId=c1', '/api/wikipedia?q=Optik']) {
    assert.equal(await routeRestRequest('GET', path, NONE), null, path);
  }
  // With the capability the route is owned: a missing parameter is ITS answer.
  const owned = await routeRestRequest('GET', '/api/compendium', ALL);
  assert.equal(owned?.status, 400);
});

test('stock profile: no registry lookup, hint or unchecked sentence without skill markers', () => {
  const env = { ...process.env };
  delete env['PROFILE'];
  const script = `
    const [{ installFetchMock }, cache, formatter, shared] = await Promise.all([
      import('./tests/fetchMock.ts'),
      import('./src/services/skill-registry-cache.ts'),
      import('./src/nodes/formatter.ts'),
      import('./src/tools/shared.ts'),
    ]);
    const calls = [];
    installFetchMock(url => { calls.push(url); return { json: { nodes: [], pagination: { total: 0 } } }; });
    const nodes = [{ nodeId: 'c1', nodeType: 'collection', title: 'Optik' }];
    const answered = await cache.ensureRegistries(nodes);
    const forced = await cache.ensureRegistries(nodes, { force: true });
    const one = await cache.ensureRegistryFor('c1');
    process.stdout.write(JSON.stringify({
      answered: answered.size,
      forced: forced.size,
      one,
      hint: formatter.registryHintFor(nodes),
      subject: await shared.subjectRegistryText('c1'),
      calls: calls.length,
    }));
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script],
    { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    answered: 0,
    forced: 0,
    one: { registry: null, answered: false },
    hint: [],
    subject: '',
    calls: 0,
  });
});
