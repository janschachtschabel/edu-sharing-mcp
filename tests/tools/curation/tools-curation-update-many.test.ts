/**
 * tools-curation-update-many.test.ts – metadata for many records under ONE approval.
 *
 * What this pins: the SERVER decides per field whether a value is written or
 * proposed — descriptive fields are written, everything needing an editorial
 * decision becomes a suggestion; a reference is written as its original; a
 * record that already carries every value is not in the plan; one refused
 * record does not stop the rest; and every entry says what happened with
 * status, code and outcomeOpen.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationUpdateManyTool } from '../../../src/tools/curation/curation-update-many.js';
import { DIRECT_PROPERTIES, routeFields } from '../../../src/services/write/field-routing.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { setPlanBudgetForTest } from '../../../src/services/write/plan-runner.js';
import { installFetchMock, toolText } from '../../fetchMock.js';
import { TEST_PROFILE, wloTest } from '../../profile-scope.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const TOOL = 'update_contents';
const TAXON_380 = 'http://w3id.org/openeduhub/vocabs/discipline/380';

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationUpdateManyTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

/** m1, m2 (ref-2 is a reference to m2), fremd (writes answer 403). Metadata writes are KEPT. */
function repository(opts: { drop?: string[]; suggestStatus?: number; suggestEmptyBody?: boolean; suggestEmptyList?: boolean } = {}) {
  const stored: Record<string, Record<string, string[]>> = {
    m1: { 'cclom:title': ['Licht'] },
    m2: { 'cclom:title': ['Linsen'], 'cclom:general_description': ['Alt'], 'ccm:taxonid': [TAXON_380] },
    fremd: { 'cclom:title': ['Fremd'] },
    k1: { 'cclom:title': ['Schlagwortträger'], 'cclom:general_keyword': ['Alt1', 'Alt2'] },
    ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`n${i}`, { 'cclom:title': [`N${i}`] }])),
  };
  const writes: Array<{ id: string; props: Record<string, string[]> }> = [];
  const suggestions: Array<{ id: string; body: Array<Record<string, unknown>> }> = [];
  const mock = installFetchMock((url, init) => {
    const method = init?.method ?? 'GET';
    const sug = /\/suggestions\/v1\/-home-\/([^/?]+)/.exec(url);
    if (sug && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '[]')) as Array<Record<string, unknown>>;
      suggestions.push({ id: sug[1]!, body });
      if (opts.suggestStatus) return { status: opts.suggestStatus, json: {} };
      if (opts.suggestEmptyBody) return { text: '' };
      if (opts.suggestEmptyList) return { json: [] };
      return { json: body.map((b, i) => ({ id: `s-${sug[1]}-${i}`, propertyId: b['propertyId'], value: b['value'], status: 'PENDING' })) };
    }
    const meta = /\/nodes\/-home-\/([^/]+)\/metadata/.exec(url);
    if (meta && method !== 'GET') {
      const id = meta[1]!;
      if (id === 'fremd') return { status: 403, json: { message: 'Forbidden' } };
      const props = JSON.parse(String(init?.body ?? '{}')) as Record<string, string[]>;
      writes.push({ id, props });
      for (const [k, v] of Object.entries(props)) if (!opts.drop?.includes(k)) stored[id]![k] = v;
      return { json: {} };
    }
    if (meta) {
      const id = meta[1]!;
      if (id === 'kaputt') return { status: 503, json: {} };
      if (id === 'gesperrt') return { status: 403, json: {} };
      if (id === 'ref-3') {
        // A reference written directly once: its own title is not the original's.
        return { json: { node: { ref: { id, repo: '-home-' }, type: 'ccm:io', originalId: 'm2', properties: { 'cclom:title': ['Verknüpfungstitel'] } } } };
      }
      if (id === 'ref-2') {
        return { json: { node: { ref: { id, repo: '-home-' }, type: 'ccm:io', originalId: 'm2', properties: { ...stored['m2'] } } } };
      }
      if (!stored[id]) return { status: 404, json: {} };
      return { json: { node: { ref: { id, repo: '-home-' }, type: 'ccm:io', properties: { ...stored[id] } } } };
    }
    return { json: {} };
  });
  return { mock, writes, suggestions, stored };
}

interface Entry { nodeId: string; targetId?: string; status: string; code?: string; outcomeOpen?: boolean; written?: number; suggested?: number }
interface Answer {
  complete?: boolean; progress?: { done: number; total: number }; items?: Entry[];
  continuationToken?: string; confirm?: unknown;
  unchanged?: boolean; unchangedItems?: Array<{ nodeId: string }>; refused?: Array<{ nodeId: string; code: string }>;
  plan?: Array<{ nodeId: string; targetId?: string; write: Array<{ property: string; before: string[] | null; after: string[] | null }>; suggest: Array<{ propertyId: string; value: string }> }>;
  error?: { code: string; reason?: string };
}
const sc = (r: unknown) => ((r as { structuredContent?: Answer }).structuredContent ?? {}) as Answer;

/** The confirmation key out of a preview's text. */
function tokenOf(r: unknown): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(toolText(r));
  assert.ok(m, `no key in the reply:\n${toolText(r)}`);
  return m[1]!;
}
/** How many records a preview lists. */
const itemLines = (r: unknown) => (toolText(r).match(/^- „/gm) ?? []).length;

const ITEMS = [
  { nodeId: 'm1', title: 'Licht und Schatten', language: 'en', reason: 'aus dem Volltext abgeleitet' },
  { nodeId: 'ref-2', description: 'Sammellinsen und Zerstreuungslinsen' },
];

async function previewAndConfirm(c: Client, items: unknown[] = ITEMS) {
  const preview = await c.callTool({ name: TOOL, arguments: { items } });
  assert.notEqual(preview.isError, true, toolText(preview));
  const token = tokenOf(preview);
  const done = await c.callTool({ name: TOOL, arguments: { items, confirmToken: token } });
  return { preview, token, done };
}

/** Runs `fn` with a credential, a repository, a connected client — and cleans all three up. */
async function withRepo(opts: Parameters<typeof repository>[0], fn: (c: Client, repo: ReturnType<typeof repository>) => Promise<void>) {
  setServiceCredentialForTest(MARIA);
  const repo = repository(opts);
  const c = await client();
  try { await fn(c, repo); } finally { await c.close(); repo.mock.restore(); setServiceCredentialForTest(null); }
}

test('routing: descriptive fields are written, everything else is proposed', () => {
  for (const p of ['cclom:title', 'cclom:general_description', 'cclom:general_keyword']) {
    assert.ok(DIRECT_PROPERTIES.has(p), p);
  }
  for (const p of ['cclom:general_language', 'ccm:wwwurl', 'ccm:lifecyclecontributer_author']) {
    assert.ok(!DIRECT_PROPERTIES.has(p), `${p} needs an editorial decision`);
  }
  const r = routeFields({ 'cclom:title': ['T'], 'cclom:general_language': ['de'] });
  assert.deepEqual(Object.keys(r.write), ['cclom:title']);
  assert.deepEqual(Object.keys(r.suggest), ['cclom:general_language']);
});

wloTest('routing on the WLO profile: the six descriptive fields are written', () => {
  assert.deepEqual([...DIRECT_PROPERTIES].sort(), [
    'cclom:general_description', 'cclom:general_keyword', 'cclom:title',
    'ccm:educationalcontext', 'ccm:oeh_lrt', 'ccm:taxonid',
  ]);
  const r = routeFields({ 'cclom:title': ['T'], 'ccm:commonlicense_key': ['CC_BY'], 'cclom:general_language': ['de'] });
  assert.deepEqual(Object.keys(r.suggest).sort(), ['cclom:general_language', 'ccm:commonlicense_key']);
});

test('the preview splits written from proposed per record, names the original, and sends nothing', () => withRepo({}, async (c, { writes, suggestions }) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: ITEMS } });
  const text = toolText(r);
  assert.deepEqual([writes.length, suggestions.length], [0, 0]);
  assert.match(text, /schreibt.*Licht und Schatten/s);
  assert.match(text, /schlägt vor.*Sprache/s);
  assert.match(text, /aus dem Volltext abgeleitet/, 'the rationale is in what is approved');
  assert.match(text, /Original m2/, 'the reference is written as its original, and the preview says so');
  assert.equal(itemLines(r), 2);
}));

test('one approval writes and proposes for every record; a reference is written as its original', () => withRepo({}, async (c, { writes, suggestions }) => {
  const a = sc((await previewAndConfirm(c)).done);
  assert.equal(a.complete, true);
  const m1 = a.items!.find(i => i.nodeId === 'm1')!;
  assert.equal(m1.status, 'stored');
  assert.deepEqual([m1.written, m1.suggested], [1, 1]);
  assert.ok(writes.some(w => w.id === 'm1' && w.props['cclom:title']?.[0] === 'Licht und Schatten'));
  assert.ok(!writes.some(w => w.props['cclom:general_language']), 'a language is never written directly');
  const proposed = suggestions.filter(s => s.id === 'm1').flatMap(s => s.body.map(b => b['propertyId']));
  assert.deepEqual(proposed, ['cclom:general_language']);
  assert.ok(suggestions.every(s => s.body.every(b => b['description'] === 'aus dem Volltext abgeleitet')));
  const ref = a.items!.find(i => i.nodeId === 'ref-2')!;
  assert.equal(ref.targetId, 'm2');
  assert.ok(writes.some(w => w.id === 'm2') && !writes.some(w => w.id === 'ref-2'));
}));

test('a record already carrying every value is not in the plan; an unknown one is refused in the preview', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [
    { nodeId: 'm1', title: 'Licht' }, { nodeId: 'weg', title: 'X' }, { nodeId: 'm2', title: 'Neu' }] } });
  assert.deepEqual(sc(r).unchangedItems?.map(u => u.nodeId), ['m1']);
  assert.deepEqual(sc(r).refused?.map(u => [u.nodeId, u.code]), [['weg', 'not_found']]);
  assert.equal(itemLines(r), 1);
}));

test('the same record named twice (once as a reference) is refused as duplicate', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [
    { nodeId: 'm2', title: 'Eins' }, { nodeId: 'ref-2', title: 'Zwei' }] } });
  assert.deepEqual(sc(r).refused?.map(u => [u.nodeId, u.code]), [['ref-2', 'duplicate']]);
}));

test('a refused record does not stop the rest; a dropped field is partly with not_stored', () => withRepo({ drop: ['cclom:general_description'] }, async (c) => {
  const a = sc((await previewAndConfirm(c, [
    { nodeId: 'fremd', title: 'Meins' },
    { nodeId: 'm2', title: 'Linsen neu', description: 'Neu beschrieben' },
    { nodeId: 'm1', title: 'Licht neu' }])).done);
  const by = (id: string) => a.items!.find(i => i.nodeId === id)!;
  assert.deepEqual([by('fremd').status, by('fremd').code, by('fremd').outcomeOpen], ['not_stored', 'forbidden', false]);
  assert.deepEqual([by('m2').status, by('m2').code, by('m2').outcomeOpen], ['partly', 'not_stored', true]);
  assert.equal(by('m1').status, 'stored');
}));

test('with the budget spent it continues over continuationToken, without a second approval', async (t) => {
  setPlanBudgetForTest(0);
  t.after(() => setPlanBudgetForTest(null));
  await withRepo({}, async (c) => {
    const items = Array.from({ length: 6 }, (_, i) => ({ nodeId: `n${i}`, title: `T${i}` }));
    const first = sc((await previewAndConfirm(c, items)).done);
    assert.equal(first.complete, false, 'six records with a pool of four need a second wave');
    let state = first;
    for (let i = 0; i < 5 && !state.complete; i++) {
      assert.ok(state.continuationToken);
      state = sc(await c.callTool({ name: TOOL, arguments: { items, continuationToken: state.continuationToken } }));
    }
    assert.equal(state.complete, true);
    assert.equal(state.progress?.total, items.length);
  });
});

test('more than 200 records are refused before anything is read', () => withRepo({}, async (c, { mock }) => {
  const items = Array.from({ length: 201 }, (_, i) => ({ nodeId: `n${i}`, title: 'x' }));
  const r = await c.callTool({ name: TOOL, arguments: { items } }).catch((e: unknown) => ({ isError: true, thrown: String(e) }));
  assert.equal((r as { isError?: boolean }).isError, true);
  assert.equal(mock.calls.length, 0);
}));

test('a replaced field shows before → after, and the old value is part of what is approved', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm2', description: 'Ganz neu' }] } });
  assert.match(toolText(r), /Beschreibung „Alt“ → „Ganz neu“/, 'the value that is lost is named');
  const plan = sc(r).plan!;
  assert.deepEqual(plan[0]!.write[0]!.before, ['Alt']);
}));

wloTest('a replaced subject names what is lost', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm2', discipline: 'Chemie' }] } });
  assert.match(toolText(r), /Mathematik.*→.*Chemie/s, 'the subject that is lost is named');
  assert.deepEqual(sc(r).plan![0]!.write[0]!.before, [TAXON_380]);
}));

test('nothing in the plan: the reply names the refusals, never "already stored"', () => withRepo({}, async (c) => {
  for (const extra of [{}, { confirmToken: 'irgendwas' }]) {
    const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'weg', title: 'X' }], ...extra } });
    assert.doesNotMatch(toolText(r), /stehen bereits so/);
    assert.match(toolText(r), /weg/);
    assert.deepEqual(sc(r).refused?.map(x => x.code), ['not_found']);
    assert.equal(sc(r).confirm ?? null, null);
  }
}));

test('an unreadable record is unreadable, not not_found', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'kaputt', title: 'X' }, { nodeId: 'm1', title: 'Y' }] } });
  assert.deepEqual(sc(r).refused?.map(x => [x.nodeId, x.code]), [['kaputt', 'unreadable']]);
}));

for (const [label, opts] of [['a 5xx', { suggestStatus: 502 }], ['an empty 200', { suggestEmptyBody: true }]] as const) {
  test(`a proposal answered with ${label} is open — never "nothing written"`, () => withRepo(opts, async (c) => {
    const a = sc((await previewAndConfirm(c, [{ nodeId: 'm1', language: 'en' }])).done);
    assert.equal(a.items![0]!.outcomeOpen, true, JSON.stringify(a.items));
  }));
}

test('a refused write beside landed proposals keeps its code', () => withRepo({}, async (c) => {
  const a = sc((await previewAndConfirm(c, [{ nodeId: 'fremd', title: 'Meins', language: 'en' }])).done);
  assert.deepEqual([a.items![0]!.status, a.items![0]!.code], ['partly', 'forbidden']);
  assert.equal(a.items![0]!.suggested, 1);
}));

wloTest('validation notes reach the preview, named per record', () => withRepo({}, async (c) => {
  // „Anleitung“ has no aggregated content type — validateField notes that.
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm1', contentType: 'Anleitung' }] } });
  assert.match(toolText(r), /Eintrag 1 \(m1\).*Hinweis zum Inhaltstyp/s);
}));

test('two confirmations with the same key at once run ONE plan; the second is not sent to a new preview', () => withRepo({}, async (c, { writes }) => {
  const items = [{ nodeId: 'n0', title: 'Neu 0' }, { nodeId: 'n1', title: 'Neu 1' }];
  const token = tokenOf(await c.callTool({ name: TOOL, arguments: { items } }));
  const [x, y] = await Promise.all([
    c.callTool({ name: TOOL, arguments: { items, confirmToken: token } }),
    c.callTool({ name: TOOL, arguments: { items, confirmToken: token } }),
  ]);
  for (const r of [x, y]) assert.equal(sc(r).error?.code, undefined, JSON.stringify(sc(r).error));
  assert.equal(writes.length, 2, 'each record written once');
}));

test('a record the login may not read is forbidden', () => withRepo({}, async (c) => {
  const r = sc(await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm1', title: 'X' }, { nodeId: 'gesperrt', title: 'Y' }] } }));
  assert.deepEqual(r.refused!.map(x => [x.nodeId, x.code]), [['gesperrt', 'forbidden']]);
}));

test('keywords: the preview names the WHOLE list that is sent, so a change in between is a mismatch', () => withRepo({}, async (c, { stored, writes }) => {
  const items = [{ nodeId: 'k1', keywords: ['Neu'] }];
  const preview = await c.callTool({ name: TOOL, arguments: { items } });
  for (const kw of ['Alt1', 'Alt2', 'Neu']) assert.match(toolText(preview), new RegExp(kw), `the list sent carries ${kw}`);
  // Someone removes Alt2 before the confirmation: sending the old merge would bring it back.
  stored['k1']!['cclom:general_keyword'] = ['Alt1'];
  const r = await c.callTool({ name: TOOL, arguments: { items, confirmToken: tokenOf(preview) } });
  assert.equal(sc(r).error?.code, 'confirm_invalid');
  assert.equal(sc(r).error?.reason, 'mismatch');
  assert.equal(writes.length, 0);
}));

test('an empty list from the suggestion endpoint is no proof — unverified, not suggested', () => withRepo({ suggestEmptyList: true }, async (c) => {
  const a = sc((await previewAndConfirm(c, [{ nodeId: 'm1', language: 'en', reason: 'r' }])).done);
  const m1 = a.items!.find(i => i.nodeId === 'm1')!;
  assert.deepEqual([m1.status, m1.outcomeOpen, m1.suggested], ['unverified', true, 0]);
}));

test('a field changed by someone else while the plan waits is not overwritten', async (t) => {
  setPlanBudgetForTest(0);
  t.after(() => setPlanBudgetForTest(null));
  await withRepo({}, async (c, { stored, writes }) => {
    const items = Array.from({ length: 6 }, (_, i) => ({ nodeId: `n${i}`, title: `Geplant ${i}` }));
    const preview = await c.callTool({ name: TOOL, arguments: { items } });
    let st = sc(await c.callTool({ name: TOOL, arguments: { items, confirmToken: tokenOf(preview) } }));
    assert.equal(st.complete, false);
    stored['n5']!['cclom:title'] = ['Von Hand geändert'];
    for (let i = 0; i < 4 && !st.complete; i++) {
      st = sc(await c.callTool({ name: TOOL, arguments: { items, continuationToken: st.continuationToken } }));
    }
    const n5 = st.items!.find(x => x.nodeId === 'n5')!;
    assert.deepEqual([n5.status, n5.code, n5.outcomeOpen], ['failed', 'changed_since_preview', false]);
    assert.ok(!writes.some(w => w.id === 'n5'));
    assert.deepEqual(stored['n5']!['cclom:title'], ['Von Hand geändert']);
  });
});

test('the preview names a reference by its ORIGINAL — the record that is written', () => withRepo({}, async (c) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'ref-3', description: 'Neu' }] } });
  assert.match(toolText(r), /„Linsen“/);
  assert.doesNotMatch(toolText(r), /Verknüpfungstitel/);
}));

test('a continuation whose items carry their keys in another order still finds its plan', async (t) => {
  setPlanBudgetForTest(0);
  t.after(() => setPlanBudgetForTest(null));
  await withRepo({}, async (c) => {
    const items = Array.from({ length: 6 }, (_, i) => ({ nodeId: `n${i}`, title: `T${i}` }));
    const first = sc((await previewAndConfirm(c, items)).done);
    assert.equal(first.complete, false);
    const rebuilt = items.map(i => ({ title: i.title, nodeId: i.nodeId }));
    const next = await c.callTool({ name: TOOL, arguments: { items: rebuilt, continuationToken: first.continuationToken } });
    assert.notEqual((next as { isError?: boolean }).isError, true, 'plan_mismatch for the same items');
    assert.equal(sc(next).progress?.total, items.length);
  });
});

test('a parameter the profile cannot write is refused by name, never dropped from the item', () => withRepo({}, async (c, { mock }) => {
  const tools = (await c.listTools()).tools;
  const item = (tools.find(t => t.name === TOOL)!.inputSchema as unknown as
    { properties: { items: { items: { properties: Record<string, unknown> } } } }).properties.items.items.properties;
  const offered = (name: string) => name in item;
  // Whichever way this profile decides, an item naming an UNOFFERED parameter must be reported.
  const unoffered = ['discipline', 'addDiscipline', 'licenseKey', 'publisher', 'qualityDidactics'].filter(n => !offered(n));
  if (TEST_PROFILE !== 'wlo') assert.ok(unoffered.length > 0, 'stock offers fewer dimension parameters than WLO');
  for (const param of unoffered) {
    const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm1', [param]: 'x' }] } });
    assert.equal(r.isError, true, param);
    assert.match(toolText(r), new RegExp(`„${param}“ kann auf diesem Repository nicht geschrieben werden`), param);
  }
  assert.equal(mock.calls.length, 0, 'refused before anything was read');
}));

// A rejected field write whose value is not in the record afterwards: whether
// the outcome is open depends on WHO refused — a 4xx proves nothing landed, a
// 5xx and a 429 do not.
for (const [status, open] of [[502, true], [500, true], [429, true], [403, false], [400, false]] as const) {
  test(`a field write answered ${status} with the old value on read-back: outcomeOpen ${open}`, async () => {
    setServiceCredentialForTest(MARIA);
    const mock = installFetchMock((url, init) => {
      if (url.includes('/metadata') && (init?.method ?? 'GET') !== 'GET') return { status, json: {} };
      return { json: { node: { ref: { id: 'm1', repo: '-home-' }, type: 'ccm:io', aspects: [], properties: { 'cclom:title': ['Licht'] } } } };
    });
    const c = await client();
    try {
      const items = [{ nodeId: 'm1', title: 'Licht neu' }];
      const token = tokenOf(await c.callTool({ name: TOOL, arguments: { items } }));
      const entry = sc(await c.callTool({ name: TOOL, arguments: { items, confirmToken: token } })).items![0]!;
      assert.equal(entry.status, 'not_stored');
      assert.equal(entry.outcomeOpen, open);
    } finally { await c.close(); mock.restore(); setServiceCredentialForTest(null); }
  });
}

test('the preview carries the key and its expiry as structured content, the same key the text prints', async () => {
  await withRepo({}, async (c, repo) => {
    const preview = await c.callTool({ name: TOOL, arguments: { items: ITEMS } });
    const structured = sc(preview) as Answer & { confirmToken?: string; expiresAt?: string };
    assert.equal(structured.confirmToken, tokenOf(preview));
    assert.ok(structured.expiresAt && Date.parse(structured.expiresAt) > Date.now(), `expiresAt: ${structured.expiresAt}`);
    // A client that shows only the structured part can confirm with that key and the plan runs.
    const done = await c.callTool({ name: TOOL, arguments: { items: ITEMS, confirmToken: structured.confirmToken } });
    assert.notEqual(done.isError, true, toolText(done));
    assert.ok(repo.writes.length > 0);
  });
});

test('a preview with nothing to confirm carries no key in its structured content', async () => {
  await withRepo({}, async (c) => {
    const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm1', title: 'Licht' }] } });
    assert.equal('confirmToken' in sc(r), false);
    assert.equal('expiresAt' in sc(r), false);
  });
});

test('an entry key the tool does not know is named, with the write name of a search filter, never "no field"', () => withRepo({}, async (c, { writes }) => {
  const r = await c.callTool({ name: TOOL, arguments: { items: [{ nodeId: 'm1', learningResourceType: 'x' }, { nodeId: 'm2', titel: 'T' }] } });
  assert.equal(r.isError, true);
  const text = toolText(r);
  assert.match(text, /Eintrag 1 \(m1\): Unbekanntes Feld: „learningResourceType“ \(zum Schreiben: „contentType“\)/);
  assert.match(text, /Eintrag 2 \(m2\): Unbekanntes Feld: „titel“/);
  assert.match(text, /Zulässig sind: .*title/);
  assert.doesNotMatch(text, /kein zu änderndes Feld/);
  assert.equal(writes.length, 0);
}));
