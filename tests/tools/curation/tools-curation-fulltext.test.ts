/**
 * tools-curation-fulltext.test.ts – attach_fulltext: a full text in the
 * record's own `textContent`.
 *
 * What this pins: the preview refuses — before any key — everything that must
 * not or cannot be written: a record WITH content (`would_replace_file`; the
 * write REPLACES the file, measured 2026-11-13), a linked record
 * (`link_record`: the repository reads a link's text from the page, measured
 * 2026-07-31), a container, a text over the bound, an existing text without
 * `replace`, and the same text again. What is written goes as the raw text with
 * `mimetype=text/plain` and is read back; a mismatch is never success.
 *
 * Codes follow the error contract (`docs/ERROR-CODES.md`): the fixed `code`,
 * and the cause specific to this tool in `reason`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { registerCurationFulltextTool } from '../../../src/tools/curation/curation-fulltext.js';
import {
  FULLTEXT_MAX_BYTES, planFulltext, setKeepsBinaryForTest, writeFulltext,
} from '../../../src/services/write/fulltext.js';
import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { installFetchMock, toolText } from '../../fetchMock.js';

const MARIA: RepoCredential = { header: 'Basic x', label: 'maria', source: 'user' };
const TOOL = 'attach_fulltext';
const MD = '# Optik\n\nLicht breitet sich geradlinig aus. Äöü „Zitat“.\n';

async function client(): Promise<Client> {
  const server = new McpServer({ name: 'test', version: '0.0.0' });
  applyReadOnlyToolDefaults(server);
  registerCurationFulltextTool(server, 'Bearer error="invalid_request"');
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const c = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(st), c.connect(ct)]);
  return c;
}

interface Rec {
  size?: number; wwwurl?: string; text?: string; originalId?: string; hash?: string; mimetype?: string;
  type?: string; aspects?: string[];
}

/** Records: plain (no file, no link), withFile, link, hasText, ref (→ plain), refFile (→ withFile). */
function repository(opts: {
  store?: (body: string) => string; writeStatus?: number; replacesFile?: boolean; replacesSameType?: boolean;
  status?: Record<string, number>;
  /** With writeStatus: the repository kept the text although it answered an error. */
  storeDespiteStatus?: boolean;
  /** GET textContent answers this after a POST went out (the read-back). */
  readBackStatus?: number;
  /** These reads fail on the network: 'meta:<id>' or 'text:<id>'. */
  throwOn?: Set<string>;
  /** GET textContent answers `{text: null}`. */
  nullText?: boolean;
  /** The read-back after a POST is larger than the read bound, and what was read of it is blank. */
  cutReadBack?: boolean;
} = {}) {
  const recs: Record<string, Rec> = {
    plain: {}, withFile: { size: 4096, hash: 'h-pdf', mimetype: 'application/pdf' }, link: { wwwurl: 'https://example.org/a' },
    // A text written before has CONTENT: the repository sets the size to the bytes sent (measured 2026-07-31).
    hasText: { text: 'Alter Volltext', size: 14, mimetype: 'text/plain' },
    ref: { originalId: 'plain' }, refFile: { originalId: 'withFile' },
  };
  const posts: Array<{ id: string; url: string; body: string; type: string }> = [];
  const mock = installFetchMock((url, init) => {
    const method = init?.method ?? 'GET';
    const tc = /\/nodes\/-home-\/([^/]+)\/textContent/.exec(url);
    if (tc && method === 'POST') {
      const body = String(init?.body ?? '');
      const type = new Headers((init?.headers ?? {}) as HeadersInit).get('content-type') ?? '';
      posts.push({ id: tc[1]!, url, body, type });
      if (opts.writeStatus) {
        if (opts.storeDespiteStatus) recs[tc[1]!]!.text = body;
        return { status: opts.writeStatus, json: { message: 'InvalidTypeException' } };
      }
      recs[tc[1]!]!.text = opts.store ? opts.store(body) : body;
      if (opts.replacesFile) { recs[tc[1]!]!.hash = 'h-text'; recs[tc[1]!]!.mimetype = 'text/plain'; }
      if (opts.replacesSameType) recs[tc[1]!]!.hash = 'h-other';
      return { json: {} };
    }
    if (tc && opts.throwOn?.has(`text:${tc[1]}`)) throw new Error('socket hang up');
    if (tc && posts.length && opts.readBackStatus) return { status: opts.readBackStatus, json: {} };
    if (tc && posts.length && opts.cutReadBack) return { text: `{"text":"${' '.repeat(5 * 1024 * 1024)}Text"}` };
    if (tc) return { json: { text: opts.nullText ? null : recs[tc[1]!]?.text ?? '' } };
    const meta = /\/nodes\/-home-\/([^/]+)\/metadata/.exec(url);
    if (meta) {
      if (opts.throwOn?.has(`meta:${meta[1]}`)) throw new Error('socket hang up');
      const st = opts.status?.[meta[1]!];
      if (st) return { status: st, json: {} };
      const r = recs[meta[1]!];
      if (!r) return { status: 404, json: {} };
      return { json: { node: {
        ref: { id: meta[1], repo: '-home-' }, type: r.type ?? 'ccm:io',
        ...(r.aspects ? { aspects: r.aspects } : {}), ...(r.originalId ? { originalId: r.originalId } : {}),
        ...(r.size ? { size: String(r.size) } : {}), ...(r.mimetype ? { mimetype: r.mimetype } : {}),
        ...(r.hash ? { content: { hash: r.hash } } : {}),
        properties: { 'cclom:title': [`Titel ${meta[1]}`], ...(r.wwwurl ? { 'ccm:wwwurl': [r.wwwurl] } : {}) },
      } } };
    }
    return { json: {} };
  });
  return { mock, posts, recs };
}

const sc = (r: unknown) => (r as { structuredContent?: Record<string, any> }).structuredContent ?? {};
const err = (r: unknown) => sc(r)['error'] as Record<string, unknown> | undefined;

function tokenFrom(text: string): string {
  const m = /confirmToken[^\w-]*([A-Za-z0-9_-]{20,})/.exec(text);
  assert.ok(m, `no token in reply:\n${text}`);
  return m[1]!;
}

async function previewThenConfirm(c: Client, args: Record<string, unknown>) {
  const preview = await c.callTool({ name: TOOL, arguments: args });
  assert.notEqual(preview.isError, true, toolText(preview));
  return c.callTool({ name: TOOL, arguments: { ...args, confirmToken: tokenFrom(toolText(preview)) } });
}

function withUser(t: { after: (fn: () => void) => void }): void {
  setServiceCredentialForTest(MARIA);
  t.after(() => setServiceCredentialForTest(null));
}

test('the preview names target, size and the full checksum — and sends nothing', async (t) => {
  withUser(t);
  const { mock, posts } = repository();
  const c = await client();
  try {
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: MD, source: 'manual' } });
    const sha = createHash('sha256').update(MD, 'utf8').digest('hex');
    assert.match(toolText(r), /Titel plain/);
    assert.match(toolText(r), new RegExp(sha), 'the whole SHA-256 — twelve characters are not a binding');
    assert.match(toolText(r), new RegExp(`${Buffer.byteLength(MD, 'utf8')} Bytes`));
    assert.equal(posts.length, 0);
    tokenFrom(toolText(r));
  } finally { await c.close(); mock.restore(); }
});

for (const [nodeId, code, reason] of [
  ['withFile', 'rejected', 'would_replace_file'],
  ['link', 'rejected', 'link_record'],
  ['weg', 'not_found', undefined],
] as const) {
  test(`${nodeId}: refused in the preview as ${code}${reason ? `/${reason}` : ''}, before any key, outcomeOpen false`, async (t) => {
    withUser(t);
    const { mock, posts } = repository();
    const c = await client();
    try {
      const r = await c.callTool({ name: TOOL, arguments: { nodeId, markdown: MD, source: 'binary' } });
      assert.equal(r.isError, true);
      assert.equal(err(r)?.['code'], code);
      if (reason) assert.equal(err(r)?.['reason'], reason);
      assert.equal(err(r)?.['outcomeOpen'], false);
      assert.doesNotMatch(toolText(r), /confirmToken/);
      assert.equal(posts.length, 0);
    } finally { await c.close(); mock.restore(); }
  });
}

test('an existing text needs replace; the same text again is nothing_to_do; replacing content is refused', async (t) => {
  withUser(t);
  const { mock } = repository();
  const c = await client();
  try {
    const exists = await c.callTool({ name: TOOL, arguments: { nodeId: 'hasText', markdown: MD, source: 'manual' } });
    assert.deepEqual([err(exists)?.['code'], err(exists)?.['reason']], ['rejected', 'exists']);
    // Under the safeguard, replace: true only leads to would_replace_file — the reply must not send the caller there.
    assert.doesNotMatch(toolText(exists), /replace: true/);
    const same = await c.callTool({
      name: TOOL, arguments: { nodeId: 'hasText', markdown: 'Alter Volltext\r\n', source: 'manual', replace: true },
    });
    assert.equal(err(same)?.['code'], 'nothing_to_do', 'line endings and a trailing break do not make a new text');
    assert.doesNotMatch(toolText(same), /confirmToken/);
    const replace = await c.callTool({ name: TOOL, arguments: { nodeId: 'hasText', markdown: MD, source: 'manual', replace: true } });
    assert.deepEqual([err(replace)?.['code'], err(replace)?.['reason']], ['rejected', 'would_replace_file']);
    assert.match(toolText(replace), /Inhalt/);
  } finally { await c.close(); mock.restore(); }
});

test('a text over the byte bound is invalid_input/too_large — counted in UTF-8 bytes, not characters', async (t) => {
  withUser(t);
  const { mock } = repository();
  const c = await client();
  try {
    const big = 'ä'.repeat(Math.floor(FULLTEXT_MAX_BYTES / 2) + 1);
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: big, source: 'manual' } });
    assert.deepEqual([err(r)?.['code'], err(r)?.['reason']], ['invalid_input', 'too_large']);
  } finally { await c.close(); mock.restore(); }
});

test('whitespace alone is no full text, and an invalid source URL is refused', async (t) => {
  withUser(t);
  const { mock, posts } = repository();
  const c = await client();
  try {
    const blank = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: '   \n\t ', source: 'manual' } });
    assert.equal(err(blank)?.['code'], 'invalid_input');
    const url = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: MD, source: 'website', sourceUrl: 'ftp://x' } });
    assert.equal(err(url)?.['code'], 'invalid_input');
    assert.equal(posts.length, 0);
  } finally { await c.close(); mock.restore(); }
});

test('the confirmed write sends the RAW text as text/plain and reads it back → stored', async (t) => {
  withUser(t);
  const { mock, posts } = repository();
  const c = await client();
  try {
    const done = await previewThenConfirm(c, {
      nodeId: 'plain', markdown: MD, source: 'website', sourceUrl: 'https://example.org/q', language: 'de',
    });
    assert.notEqual(done.isError, true, toolText(done));
    assert.equal(sc(done)['status'], 'stored');
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.body, MD, 'raw, not JSON-encoded: a JSON string body is stored WITH its quotes (measured 2026-07-31)');
    assert.match(posts[0]!.url, /mimetype=text%2Fplain/);
    assert.match(posts[0]!.url, /versionComment=/);
    assert.doesNotMatch(decodeURIComponent(posts[0]!.url), /WLO/, 'the version comment names no instance');
    assert.match(posts[0]!.type, /application\/json/);
  } finally { await c.close(); mock.restore(); }
});

test('a reference is written on its original, and the preview says so', async (t) => {
  withUser(t);
  const { mock, posts } = repository();
  const c = await client();
  try {
    const preview = await c.callTool({ name: TOOL, arguments: { nodeId: 'ref', markdown: MD, source: 'manual' } });
    assert.match(toolText(preview), /Verknüpfung/);
    const done = await previewThenConfirm(c, { nodeId: 'ref', markdown: MD, source: 'manual' });
    assert.equal(sc(done)['status'], 'stored');
    assert.equal(sc(done)['targetId'], 'plain');
    assert.deepEqual(posts.map(p => p.id), ['plain']);
  } finally { await c.close(); mock.restore(); }
});

test('a read-back that differs is write_unverified with outcomeOpen true — something WAS sent and kept', async (t) => {
  withUser(t);
  const { mock } = repository({ store: () => 'Etwas anderes' });
  const c = await client();
  try {
    const done = await previewThenConfirm(c, { nodeId: 'plain', markdown: MD, source: 'manual' });
    assert.equal(done.isError, true);
    assert.deepEqual([err(done)?.['code'], err(done)?.['reason'], err(done)?.['outcomeOpen']],
      ['write_unverified', 'not_stored', true]);
  } finally { await c.close(); mock.restore(); }
});

for (const [status, code, open, extra] of [
  [403, 'forbidden', false, {}],
  // A 429 is "busy", no verdict: never "nothing written".
  [429, 'upstream_busy', true, {}],
  // After the repository's own 500 the READ-BACK decides: nothing came back → nothing landed.
  [500, 'upstream_error', false, {}],
  [502, 'upstream_error', true, { readBackStatus: 503 }],
  // A proxy's 502/504 may answer while the repository still writes: never proof.
  [502, 'upstream_error', true, {}],
  [504, 'upstream_error', true, {}],
  // A read-back that names no text is no "empty" — it is no answer.
  [500, 'upstream_error', true, { nullText: true }],
  // A read-back that had to be cut cannot be compared.
  [500, 'upstream_error', true, { cutReadBack: true }],
] as const) {
  test(`a write answered ${status} is ${code} with outcomeOpen ${open} (${JSON.stringify(extra)})`, async (t) => {
    withUser(t);
    const { mock } = repository({ writeStatus: status, ...extra });
    const c = await client();
    try {
      const done = await previewThenConfirm(c, { nodeId: 'plain', markdown: MD, source: 'manual' });
      assert.equal(done.isError, true);
      assert.equal(err(done)?.['code'], code);
      assert.equal(err(done)?.['outcomeOpen'], open);
    } finally { await c.close(); mock.restore(); }
  });
}

test('a 5xx whose text DID land is stored — the read-back says so', async (t) => {
  withUser(t);
  const { mock } = repository({ writeStatus: 500, storeDespiteStatus: true });
  const c = await client();
  try {
    const done = await previewThenConfirm(c, { nodeId: 'plain', markdown: MD, source: 'manual' });
    assert.equal(sc(done)['status'], 'stored', JSON.stringify(sc(done)));
  } finally { await c.close(); mock.restore(); }
});

test('a reference whose original cannot be read is refused — the safeguard never sees size 0 by accident', async (t) => {
  withUser(t);
  const { mock, posts } = repository({ status: { withFile: 503 } });
  const c = await client();
  try {
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'refFile', markdown: MD, source: 'binary' } });
    assert.equal(r.isError, true);
    assert.deepEqual([err(r)?.['code'], err(r)?.['reason']], ['upstream_error', 'unreadable_original']);
    assert.equal(posts.length, 0);
  } finally { await c.close(); mock.restore(); }
});

test('a 403 on the record is forbidden, not not_found', async (t) => {
  withUser(t);
  const { mock } = repository({ status: { geheim: 403 } });
  const c = await client();
  try {
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'geheim', markdown: MD, source: 'manual' } });
    assert.equal(err(r)?.['code'], 'forbidden');
  } finally { await c.close(); mock.restore(); }
});

test('with the safeguard lifted, a write that replaced the file is reported — hash and type compared', async (t) => {
  withUser(t);
  setKeepsBinaryForTest(true);
  t.after(() => setKeepsBinaryForTest(null));
  // Same type, other bytes is exactly the case the hash is for: a type check alone would call it kept.
  for (const [opts, expected] of [
    [{ replacesFile: true }, 'file_replaced'], [{ replacesSameType: true }, 'file_replaced'], [{}, 'stored'],
  ] as const) {
    const { mock } = repository(opts);
    const c = await client();
    try {
      const done = await previewThenConfirm(c, { nodeId: 'withFile', markdown: MD, source: 'binary' });
      const got = sc(done)['status'] === 'stored' ? 'stored' : err(done)?.['reason'];
      assert.equal(got, expected, JSON.stringify(sc(done)));
    } finally { await c.close(); mock.restore(); }
  }
});

test('the comparison trims both ends and a BOM — the repository may keep neither', async (t) => {
  withUser(t);
  const { mock } = repository({ store: (b) => `\uFEFF\n${b.trim()}` });
  const c = await client();
  try {
    const done = await previewThenConfirm(c, { nodeId: 'plain', markdown: `\n${MD}`, source: 'manual' });
    assert.equal(sc(done)['status'], 'stored', JSON.stringify(sc(done)));
  } finally { await c.close(); mock.restore(); }
});

test('a record with a file is refused without asking the repository to extract its text', async (t) => {
  withUser(t);
  const { mock } = repository();
  const c = await client();
  try {
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'withFile', markdown: MD, source: 'binary' } });
    assert.equal(err(r)?.['reason'], 'would_replace_file');
    assert.equal(mock.calls.filter(x => x.url.includes('/textContent')).length, 0,
      'a PDF text extraction takes seconds and decides nothing under the safeguard');
  } finally { await c.close(); mock.restore(); }
});

for (const [where, reason] of [['meta:plain', 'unreadable'], ['text:plain', 'text_unreadable']] as const) {
  test(`a read that fails on the network (${where}) is upstream_error/${reason}, nothing sent`, async (t) => {
    withUser(t);
    const { mock, posts } = repository({ throwOn: new Set([where]) });
    const c = await client();
    try {
      const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: MD, source: 'manual' } });
      assert.deepEqual([err(r)?.['code'], err(r)?.['reason']], ['upstream_error', reason], JSON.stringify(sc(r)));
      assert.equal(err(r)?.['outcomeOpen'], false);
      assert.equal(posts.length, 0);
    } finally { await c.close(); mock.restore(); }
  });
}

test('right before the write: changed content is changed_since_preview, an unreadable record refused — nothing sent', async (t) => {
  withUser(t);
  setKeepsBinaryForTest(true);
  t.after(() => setKeepsBinaryForTest(null));
  const status: Record<string, number> = {};
  const { mock, posts, recs } = repository({ status });
  try {
    const planned = await planFulltext({ nodeId: 'withFile', markdown: MD, source: 'binary', replace: true });
    assert.ok(planned.ok, JSON.stringify(planned));
    recs['withFile']!.hash = 'h-new-upload';
    const changed = await writeFulltext(planned.plan, MD);
    assert.ok(changed.status === 'failed', JSON.stringify(changed));
    assert.deepEqual([changed.reason, changed.outcomeOpen], ['changed_since_preview', false]);
    const plain = await planFulltext({ nodeId: 'plain', markdown: MD, source: 'manual' });
    assert.ok(plain.ok);
    status['plain'] = 503;
    const unreadable = await writeFulltext(plain.plan, MD);
    assert.ok(unreadable.status !== 'stored', JSON.stringify(unreadable));
    assert.deepEqual([unreadable.reason, unreadable.outcomeOpen], ['unreadable', false]);
    assert.equal(posts.length, 0, 'nothing was sent in either case');
  } finally { mock.restore(); }
});

test('a record WITHOUT content is not refused for a hash or type it acquires — there is nothing to protect', async (t) => {
  withUser(t);
  const { mock, posts, recs } = repository();
  try {
    const planned = await planFulltext({ nodeId: 'plain', markdown: MD, source: 'manual' });
    assert.ok(planned.ok);
    recs['plain']!.hash = 'h-derived';
    recs['plain']!.mimetype = 'application/octet-stream';
    const out = await writeFulltext(planned.plan, MD);
    assert.equal(out.status, 'stored', JSON.stringify(out));
    assert.equal(posts.length, 1);
  } finally { mock.restore(); }
});

test('a text written here before is recognised with a charset in its type — the repeat is nothing_to_do', async (t) => {
  withUser(t);
  const { mock, recs } = repository();
  recs['hasText']!.mimetype = 'text/plain;charset=UTF-8';
  const c = await client();
  try {
    const same = await c.callTool({ name: TOOL, arguments: { nodeId: 'hasText', markdown: 'Alter Volltext', source: 'manual' } });
    assert.equal(err(same)?.['code'], 'nothing_to_do', JSON.stringify(sc(same)));
  } finally { await c.close(); mock.restore(); }
});

for (const [what, rec] of [
  ['a collection', { type: 'ccm:map', aspects: ['ccm:collection'] }],
  ['a folder', { type: 'ccm:map', aspects: ['ccm:mapdata'] }],
  ['a node of no named type', { type: '' }],
] as const) {
  test(`${what} gets no full text — it has no file and no link, so it passed every other safeguard`, async () => {
    const { mock, posts, recs } = repository();
    recs['container'] = { type: rec.type, ...('aspects' in rec ? { aspects: [...rec.aspects] as string[] } : {}) };
    try {
      const planned = await planFulltext({ nodeId: 'container', markdown: MD, source: 'manual' });
      assert.equal(planned.ok, false);
      assert.equal(!planned.ok && planned.reason, 'not_a_record');
      assert.equal(posts.length, 0);
    } finally { mock.restore(); }
  });
}

test('without a login the tool refuses at call time with the login challenge', async () => {
  setServiceCredentialForTest(null);
  const { mock, posts } = repository();
  const c = await client();
  try {
    const r = await c.callTool({ name: TOOL, arguments: { nodeId: 'plain', markdown: MD, source: 'manual' } });
    assert.equal(err(r)?.['code'], 'auth_required');
    assert.equal(posts.length, 0);
  } finally { await c.close(); mock.restore(); }
});
