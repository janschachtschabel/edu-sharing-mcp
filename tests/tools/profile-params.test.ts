/**
 * profile-params.test.ts – the tool surface follows the metadata profile
 * (Variante A): a filter the repository cannot apply has no parameter, a
 * description names only the filters offered, and a value sent for a hidden
 * parameter still reaches the handler so it can say why it had no effect.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { registerMcpTool } from '../../src/apps/register.js';
import { filterGuidance, mediumAsFilter } from '../../src/apps/instructions.js';
import { loadProfile, parseProfile } from '../../src/profile/profile.js';
import {
  disciplineFacetFilters, facetList, filterableAmong, hideParams, profileParams,
} from '../../src/tools/profile-params.js';

/** Subject filterable and faceted, user role declared but not filterable, no facet beyond the subject. */
const SPARSE = parseProfile({
  id: 'sparse',
  label: 'Sparse',
  metadataSet: '-default-',
  // Named only; `parseProfile` does not read the file, and the labels come
  // from the suite's WLO profile.
  vocabularyTables: { discipline: 'vocabularies/wlo/discipline.json' },
  dimensions: {
    discipline: {
      property: 'ccm:taxonid', vocabulary: { source: 'table', table: 'discipline' },
      filter: true, facet: true, write: false,
    },
    userRole: { property: 'ccm:educationalintendedenduserrole', filter: false, facet: false, write: false },
  },
}, 'test');

/** No dimension at all. */
const EMPTY = parseProfile({ id: 'empty', label: 'Empty', metadataSet: '-default-', dimensions: {} }, 'test');

const WLO = loadProfile('wlo');
const CORE = loadProfile('edu-sharing-default');

const SHAPE = {
  query: z.string(),
  educationalContext: z.string().optional(),
  discipline: z.string().optional(),
  userRole: z.string().optional(),
  includeFacets: z.boolean().optional(),
  outputFormat: z.string().optional(),
};

// ── which parameters a schema keeps ─────────────────────────────────────────

test('profileParams keeps the filterable dimensions and every non-dimension key, in order', () => {
  const { inputSchema, hiddenParams } = profileParams(SHAPE, SPARSE);
  assert.deepEqual(Object.keys(inputSchema), ['query', 'discipline', 'includeFacets', 'outputFormat']);
  // Declared but not filterable is hidden as well as absent.
  assert.deepEqual(hiddenParams, ['educationalContext', 'userRole']);
});

test('profileParams removes includeFacets where the profile has no facet', () => {
  const { inputSchema, hiddenParams } = profileParams(SHAPE, EMPTY);
  assert.deepEqual(Object.keys(inputSchema), ['query', 'outputFormat']);
  assert.deepEqual(hiddenParams, ['educationalContext', 'discipline', 'userRole', 'includeFacets']);
});

test('the WLO profile hides nothing', () => {
  assert.deepEqual(profileParams(SHAPE, WLO).hiddenParams, []);
});

test('hideParams names only the parameters the shape actually had', () => {
  const { inputSchema, hiddenParams } = hideParams(SHAPE, ['userRole', 'notThere']);
  assert.equal('userRole' in inputSchema, false);
  assert.deepEqual(hiddenParams, ['userRole']);
});

// ── what descriptions may name ──────────────────────────────────────────────

test('filterableAmong keeps the caller\'s order and drops what the profile cannot filter', () => {
  assert.deepEqual(filterableAmong(['learningResourceType', 'discipline', 'educationalContext'], CORE), ['learningResourceType']);
  assert.deepEqual(filterableAmong(['learningResourceType', 'discipline'], WLO), ['learningResourceType', 'discipline']);
});

test('the facet list and the university-subject hint follow the profile', () => {
  assert.equal(facetList(CORE), 'learningResourceType');
  assert.equal(disciplineFacetFilters(CORE), false);
  assert.equal(facetList(WLO), 'discipline/educationalContext/learningResourceType');
  assert.equal(disciplineFacetFilters(WLO), true);
});

test('the server instructions name only the filters the profile offers', () => {
  assert.equal(filterGuidance(WLO), ' Medium, level and subject belong in learningResourceType / educationalContext / discipline.');
  assert.equal(filterGuidance(CORE), ' Medium belongs in learningResourceType.');
  assert.equal(filterGuidance(SPARSE), ' Subject belongs in discipline.');
  assert.equal(filterGuidance(EMPTY), '');
  assert.match(mediumAsFilter(CORE), /name the medium as a filter/);
  assert.equal(mediumAsFilter(SPARSE), '');
});

// ── a hidden parameter sent anyway ──────────────────────────────────────────

async function call(hiddenParams: string[] | undefined, args: Record<string, unknown>): Promise<unknown> {
  let received: unknown;
  const server = new McpServer({ name: 'profile-test', version: '0.0.0' });
  registerMcpTool(server, {
    name: 'probe',
    title: 'Probe',
    description: 'probe',
    inputSchema: { query: z.string() },
    ...(hiddenParams ? { hiddenParams } : {}),
    handler: async (params) => {
      received = params;
      return { content: [{ type: 'text', text: 'ok' }] };
    },
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await client.callTool({ name: 'probe', arguments: args });
  } finally {
    await client.close();
  }
  return received;
}

test('a value for a hidden parameter reaches the handler, so it can report it', async () => {
  // Dropped in validation, a filter the caller asked for would vanish without
  // a word and the answer would read as filtered.
  assert.deepEqual(await call(['discipline'], { query: 'x', discipline: 'Mathematik' }), { query: 'x', discipline: 'Mathematik' });
});

test('without hidden parameters the schema stays closed as before', async () => {
  assert.deepEqual(await call(undefined, { query: 'x', discipline: 'Mathematik' }), { query: 'x' });
});

// ── the stock edu-sharing surface ───────────────────────────────────────────

/**
 * Tools that still take a subject dimension on stock edu-sharing. Both filter
 * locally (topic-page variants, subject portals) rather than through the search
 * criterion the profile measures, so `filter: false` does not decide them. The
 * publisher list and the skill search took one too; they are not listed on
 * stock edu-sharing at all (no publisher dimension, no skill markers).
 */
const WLO_EXTENSION_TOOLS = new Set(['search_topic_pages', 'list_top_collections']);

/** The dimension parameters stock edu-sharing cannot filter on, under the search tools' names. */
const UNFILTERABLE_ON_CORE = new Set(['discipline', 'educationalContext', 'userRole', 'publisher']);

/**
 * The dimension parameters stock edu-sharing cannot write, under the write
 * tools' names. Subject, level, content type and licence are released: a
 * read-back on a stock 12.0 (2026-12-03) stored each of them.
 */
const UNWRITABLE_ON_CORE = new Set(['userRole', 'publisher']);

/** The tools whose dimension parameters WRITE rather than filter. */
const WRITE_TOOLS = new Set(['create_content', 'update_content']);

/** Every dimension parameter name, filtering or writing. */
const DIMENSION_PARAM_NAMES = new Set([
  ...UNFILTERABLE_ON_CORE, 'learningResourceType', 'license', 'licenseKey', 'contentType',
]);

test('stock edu-sharing advertises no parameter for a dimension it cannot use', () => {
  const fixture = new URL('../fixtures/tools-list.edu-sharing-default.json', import.meta.url);
  const tools = JSON.parse(readFileSync(fixture, 'utf8')) as Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>;
  const offending = tools
    .filter(t => !WLO_EXTENSION_TOOLS.has(t.name))
    .flatMap(t => {
      const unusable = WRITE_TOOLS.has(t.name) ? UNWRITABLE_ON_CORE : UNFILTERABLE_ON_CORE;
      return Object.keys(t.inputSchema.properties ?? {}).filter(k => unusable.has(k)).map(k => `${t.name}.${k}`);
    });
  assert.deepEqual(offending, []);
});

test('stock edu-sharing advertises the dimensions it can write on the write tools', () => {
  const fixture = new URL('../fixtures/tools-list.edu-sharing-default.json', import.meta.url);
  const tools = JSON.parse(readFileSync(fixture, 'utf8')) as Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }>;
  for (const name of WRITE_TOOLS) {
    const props = Object.keys(tools.find(t => t.name === name)?.inputSchema.properties ?? {});
    assert.deepEqual(props.filter(k => DIMENSION_PARAM_NAMES.has(k)).sort(),
      ['contentType', 'discipline', 'educationalContext', 'licenseKey'], name);
  }
});

test('the content-type examples are labels the active vocabulary holds', () => {
  const fixture = new URL('../fixtures/tools-list.edu-sharing-default.json', import.meta.url);
  const tools = JSON.parse(readFileSync(fixture, 'utf8')) as Array<{ name: string; inputSchema: { properties?: Record<string, { description?: string }> } }>;
  const text = tools.find(t => t.name === 'update_content')?.inputSchema.properties?.['contentType']?.description ?? '';
  // Stock edu-sharing has neither "Arbeitsblatt" nor "Video".
  assert.ok(text.startsWith('Inhaltstyp als Label, z. B. "Übung" oder "Abbildung".'), text);
});
