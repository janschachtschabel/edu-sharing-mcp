/**
 * text-content-bound.test.ts – `/textContent` is read under a byte bound.
 *
 * Measured on staging 2026-11-13: a 50 MB text file answers its 52 428 837
 * characters as ONE JSON value, and an unbounded read takes all of it into
 * memory — once as bytes and once as a string, for a tool whose largest answer
 * is 200 000 characters. The file size is the uploader's choice.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TEXT_CONTENT_MAX_BYTES, readNodeTextContent } from '../../src/repo/repo-node-text.js';
import { getContentText } from '../../src/services/content-text.js';

/** A body delivered in pieces, counting what was actually pulled. */
function streamed(body: string, pieceBytes = 256 * 1024) {
  const bytes = Buffer.from(body, 'utf8');
  const state = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= bytes.length) { controller.close(); return; }
      const piece = bytes.subarray(state.pulled, state.pulled + pieceBytes);
      state.pulled += piece.length;
      controller.enqueue(new Uint8Array(piece));
    },
    cancel() { state.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, state, total: bytes.length };
}

/** Every request answers with `body` for `/textContent` and an empty node otherwise. */
async function withBody<T>(body: string, run: (s: ReturnType<typeof streamed>) => Promise<T>): Promise<T> {
  const s = streamed(body);
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => String(input).includes('/textContent')
    ? new Response(s.stream, { status: 200, headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify({ node: { ref: { id: 'n1' }, properties: {} } }), { status: 200 })) as typeof fetch;
  try { return await run(s); } finally { globalThis.fetch = real; }
}

test('a text past the bound is cut while it is read — the rest is never taken into memory', async () => {
  const sentence = 'Licht breitet sich geradlinig aus. Größe „ä“ \\n ';
  const big = JSON.stringify({ text: sentence.repeat(Math.ceil(3 * TEXT_CONTENT_MAX_BYTES / sentence.length)) });
  await withBody(big, async (s) => {
    const read = await readNodeTextContent('n1');
    assert.equal(read.status, 200);
    assert.equal(read.cut, true);
    assert.ok(read.text!.startsWith('Licht breitet sich geradlinig aus. Größe „ä“ \\n Licht'), 'decoded as the JSON string it is');
    assert.ok(Buffer.byteLength(read.text!) <= TEXT_CONTENT_MAX_BYTES, 'within the bound');
    assert.ok(read.text!.length > TEXT_CONTENT_MAX_BYTES / 4, 'and not thrown away either');
    assert.ok(!/�/.test(read.text!), 'no half character at the cut');
    assert.equal(s.state.cancelled, true, 'the stream was cancelled');
    assert.ok(s.state.pulled < s.total / 2, `pulled ${s.state.pulled} of ${s.total}`);
  });
});

test('a cut that lands inside an escape still decodes', async () => {
  // Eight cuts, one per pad; three of them land inside an escape.
  const LS = String.fromCharCode(0x2028);
  for (let pad = 0; pad < 8; pad++) {
    const unit = `${'x'.repeat(pad)}\\ ä " ${LS} `;
    const body = `{"text":${JSON.stringify(unit.repeat(Math.ceil(1.2 * TEXT_CONTENT_MAX_BYTES / unit.length))).replace(/ä/g, '\\u00e4')}}`;
    await withBody(body, async () => {
      const read = await readNodeTextContent('n1');
      assert.equal(read.cut, true, `pad ${pad}`);
      assert.ok(read.text && read.text.length > 1000, `pad ${pad}: decoded`);
    });
  }
});

test('a body past the bound that is not the text shape is no answer — never a guess', async () => {
  await withBody(`{"other":"${'x'.repeat(2 * TEXT_CONTENT_MAX_BYTES)}"}`, async (s) => {
    const read = await readNodeTextContent('n1');
    assert.deepEqual([read.text, read.status, read.cut], [null, 200, undefined]);
    assert.equal(s.state.cancelled, true, 'and it was not read to its end to find that out');
  });
});

test('a body whose closing brace alone falls past the bound is the whole text, not a cut one', async () => {
  const text = 'y'.repeat(TEXT_CONTENT_MAX_BYTES - '{"text":"'.length - 1);
  await withBody(`{"text":"${text}"}`, async () => {
    const read = await readNodeTextContent('n1');
    assert.equal(read.text, text);
    assert.equal(read.cut, undefined);
  });
});

test('get_content_text says the length of a cut text is a lower bound', async () => {
  const big = JSON.stringify({ text: 'Optik und Licht. '.repeat(Math.ceil(2 * TEXT_CONTENT_MAX_BYTES / 17)) });
  await withBody(big, async () => {
    const result = await getContentText('n1', 1000);
    assert.equal(result.source, 'repository');
    assert.equal(result.truncated, true);
    assert.equal(result.charCountIsLowerBound, true);
  });
});
