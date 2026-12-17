/**
 * tools-curation-collection-metadata.test.ts – a metadata change names what it
 * changes, and `update_contents` writes a collection under the properties the
 * collection keeps its title and description in.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationContentTools } from '../../../src/tools/curation/curation-content.js';
import { registerCurationUpdateManyTool } from '../../../src/tools/curation/curation-update-many.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { installFetchMock, toolText } from '../../fetchMock.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const CHALLENGE = 'Bearer error="invalid_request"';

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationContentTools(server, CHALLENGE);
  registerCurationUpdateManyTool(server, CHALLENGE);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

/** coll (a collection), rec (a record), stray (a collection that also carries a record title). Writes are kept. */
function repository() {
  const nodes: Record<string, { type: string; aspects?: string[]; properties: Record<string, string[]> }> = {
    coll: { type: 'ccm:map', aspects: ['ccm:collection'], properties: { 'cm:title': ['Optik'], 'cm:description': ['Alt'] } },
    rec: { type: 'ccm:io', properties: { 'cclom:title': ['Linsen'] } },
    stray: { type: 'ccm:map', aspects: ['ccm:collection'], properties: { 'cm:title': ['Mechanik'], 'cclom:title': ['Verirrt'] } },
  };
  const writes: Array<{ id: string; props: Record<string, string[]> }> = [];
  const mock = installFetchMock((url, init) => {
    const method = init?.method ?? 'GET';
    const node = /\/nodes\/-home-\/([^/?]+)\/metadata/.exec(url);
    if (!node) return { status: 404, json: {} };
    const id = node[1]!;
    const stored = nodes[id];
    if (!stored) return { status: 404, json: {} };
    if (method !== 'GET') {
      const props = JSON.parse(String(init?.body ?? '{}')) as Record<string, string[]>;
      writes.push({ id, props });
      Object.assign(stored.properties, props);
      return { json: {} };
    }
    return { json: { node: { ref: { id, repo: '-home-' }, type: stored.type, aspects: stored.aspects ?? [], properties: stored.properties } } };
  });
  return { mock, nodes, writes };
}

const token = (r: unknown) => /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(toolText(r))?.[1] ?? '';

async function run(fn: (c: Client, repo: ReturnType<typeof repository>) => Promise<void>) {
  const repo = repository();
  setServiceCredentialForTest(MARIA);
  const c = await client();
  try { await fn(c, repo); } finally { await c.close(); setServiceCredentialForTest(null); repo.mock.restore(); }
}

test('update_contents routes a collection\'s title to cm:title and leaves a record on cclom:title', () => run(async (c, repo) => {
  const args = { items: [{ nodeId: 'coll', title: 'Optik neu' }, { nodeId: 'rec', title: 'Linsen neu' }] };
  const key = token(await c.callTool({ name: 'update_contents', arguments: args }));
  assert.ok(key);
  const result = await c.callTool({ name: 'update_contents', arguments: { ...args, confirmToken: key } });
  assert.notEqual(result.isError, true, toolText(result));
  assert.deepEqual(repo.writes.find(w => w.id === 'coll')!.props, { 'cm:title': ['Optik neu'] });
  assert.deepEqual(repo.writes.find(w => w.id === 'rec')!.props, { 'cclom:title': ['Linsen neu'] });
}));

test('a collection is NAMED by its own title in what a person confirms — not by a stray record title', () => run(async (c) => {
  const many = toolText(await c.callTool({ name: 'update_contents', arguments: { items: [{ nodeId: 'stray', keywords: ['Kraft'] }] } }));
  assert.match(many, /„Mechanik“/);
  assert.doesNotMatch(many, /Verirrt/);
}));

test('the preview of a metadata change opens with WHAT is changed — kind, title, id', () => run(async (c) => {
  const lead = (r: unknown) => toolText(r).split('\n').filter(l => l.trim()).slice(0, 2);
  const record = await c.callTool({ name: 'update_content', arguments: { nodeId: 'rec', keywords: ['Licht'] } });
  assert.ok(lead(record).includes('Datensatz: „Linsen“ (rec)'), toolText(record));
  const collection = await c.callTool({ name: 'update_content', arguments: { nodeId: 'stray', keywords: ['Kraft'] } });
  assert.ok(lead(collection).includes('Sammlung: „Mechanik“ (stray)'), toolText(collection));
}));
