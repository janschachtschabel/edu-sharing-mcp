/**
 * repo-node-text.ts – reading a node's TEXT, as opposed to its metadata.
 *
 * Split out of `repo-node.ts` when that file passed 300 lines. The endpoints here
 * share concerns the metadata endpoints do not have: they are slow enough to
 * need their own timeout budget, they answer with a body that may be arbitrarily
 * large, and they must therefore be read under a byte cap with the UTF-8 care
 * that a byte-boundary cut demands.
 *
 * Two different sources, deliberately separate: `/textContent` is what the
 * repository EXTRACTED and indexed, while `eduservlet/download` hands back the
 * uploaded file verbatim — the right source for an uploaded Markdown "skill".
 */

import { BASE_URL, REPOSITORY_URL } from './repo-config.js';
import { repoFetch } from './repo-fetch.js';
import { readJson } from './read-json.js';
import { TRUNCATION_MARKER } from '../text/text-cap.js';
import { log } from '../server/logger.js';


/** Anonymous binary-download URL for a node's uploaded file (works without auth). */
function buildDownloadUrl(nodeId: string): string {
  return `${REPOSITORY_URL}/eduservlet/download?nodeId=${encodeURIComponent(nodeId)}`;
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/textContent
 * Returns the stored full-text content of a node (web page text, PDF extract, etc.).
 *
 * @param timeoutMs optional override. This endpoint is slow — median 4.6 s,
 *   maximum 9.2 s across a 32-record live sample (2026-07-28) — which the
 *   default 10 s budget would cut off, losing a text that exists. Callers whose
 *   purpose IS the full text pass the larger `TEXT_TIMEOUT_MS`.
 */
export async function getNodeTextContent(
  nodeId: string,
  timeoutMs?: number,
): Promise<string | null> {
  return (await readNodeTextContent(nodeId, timeoutMs)).text;
}

/**
 * The most of a `/textContent` answer that is read. The endpoint answers a
 * stored text as ONE JSON value whatever its size — a 50 MB upload came back
 * as 52 428 837 characters (staging 2026-11-13) — and the largest text any tool
 * returns is 200 000 characters. 4 MiB leaves room for every answer a caller
 * can use and keeps an uploader from choosing this server's memory use.
 */
export const TEXT_CONTENT_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The text out of a JSON answer that was cut mid-string: `{"text":"…` or
 * `{"content":"…` without its end. Any other shape is no answer (null) — a
 * guess at what a foreign body means is worse than none. The cut may sit inside
 * an escape (`\u00e`), so the tail is shortened until the string parses.
 *
 * `whole` is set when only the END of the document fell past the bound (the
 * closing brace, a newline): the text itself is complete then, and calling it
 * cut would make a caller caveat a text that lacks nothing.
 */
function textFromCutJson(raw: string): { text: string; whole: boolean } | null {
  const head = /^\s*\{\s*"(?:text|content)"\s*:\s*"/.exec(raw);
  if (!head) return null;
  for (const tail of ['', '}']) {
    try {
      const doc = JSON.parse(raw + tail) as { text?: unknown; content?: unknown };
      const text = doc.content ?? doc.text;
      if (typeof text === 'string') return { text, whole: true };
    } catch { /* really cut */ }
  }
  const inner = raw.slice(head[0].length);
  for (let drop = 0; drop <= 6 && drop <= inner.length; drop++) {
    try {
      const text: unknown = JSON.parse(`"${inner.slice(0, inner.length - drop)}"`);
      if (typeof text === 'string') return { text, whole: false };
    } catch { /* one character shorter */ }
  }
  return null;
}

/**
 * Read a body up to `maxBytes`, then stop and cancel the stream. A response
 * WITHOUT a body stream is read in full and cut afterwards; that branch bounds
 * the result, not the read.
 */
async function readBounded(res: Response, maxBytes: number): Promise<{ bytes: Buffer; truncated: boolean }> {
  if (!res.body) {
    const buf = Buffer.from(await res.text(), 'utf-8');
    return buf.length <= maxBytes ? { bytes: buf, truncated: false } : { bytes: buf.subarray(0, maxBytes), truncated: true };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (received + value.length > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - received));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    received += value.length;
  }
  return { bytes: Buffer.concat(chunks.map(c => Buffer.from(c))), truncated };
}

/**
 * Same read, but reporting the HTTP status alongside the text.
 *
 * "Nothing stored" and "you may not read this" are different answers with
 * different remedies, and the plain accessor above collapses both to null.
 * Live-verified 2026-07-28: 4 of 9 edu-sharing-hosted binaries answer 403 here
 * AND on their download URL — no converter can help with those, only rights can.
 *
 * Read under `TEXT_CONTENT_MAX_BYTES`. `cut` is set when the text itself ran
 * past the bound: what is returned is its beginning, and the stored text is
 * longer.
 *
 * `none` is set when the repository ANSWERED that there is no text — a JSON
 * body whose text field is explicitly `null` (`{"text":null}`).
 * A 200 whose body names no text field at all (an HTML login page, an error
 * document from a proxy, a different JSON) leaves both `text` and `none`
 * unset: it says nothing about the record. `storedTextAnswered` reads the
 * difference.
 */
export async function readNodeTextContent(
  nodeId: string,
  timeoutMs?: number,
): Promise<StoredTextRead> {
  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/textContent`;
  const res = await repoFetch(url, {
    headers: { Accept: 'application/json' },
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!res.ok) return { text: null, status: res.status };
  const body = await readBounded(res, TEXT_CONTENT_MAX_BYTES);
  if (body.truncated) {
    const read = textFromCutJson(decodeTruncated(body.bytes));
    if (read?.whole) return { text: read.text, status: res.status };
    log.warn('stored text larger than the bound — read cut', { nodeId, maxBytes: TEXT_CONTENT_MAX_BYTES, decoded: read !== null });
    return read === null ? { text: null, status: res.status } : { text: read.text, status: res.status, cut: true };
  }
  const data = await readJson<{ content?: unknown; text?: unknown }>(new Response(new Uint8Array(body.bytes)), 'readNodeTextContent');
  const found = typeof data?.content === 'string' ? data.content
    : typeof data?.text === 'string' ? data.text : null;
  const none = found === null && data !== null && typeof data === 'object'
    && (data.text === null || data.content === null);
  return { text: found, status: res.status, ...(none ? { none: true as const } : {}) };
}

/** What `readNodeTextContent` learned: the text, the status, and whether the answer said "none". */
export interface StoredTextRead {
  text: string | null;
  status: number;
  /** The repository answered, and its answer is that no text is stored. */
  none?: true;
  /** The text ran past `TEXT_CONTENT_MAX_BYTES`; `text` is its beginning. */
  cut?: true;
}

/**
 * Whether a stored-text read ANSWERED: a text, or the repository's own "there
 * is none". Only then may a caller say what the record holds — "kein
 * gespeicherter Volltext" over a body that was no answer at all is a statement
 * about the material that the read does not support.
 */
export function storedTextAnswered(read: { text: string | null; status: number; none?: true }): boolean {
  return read.status === 200 && (read.text !== null || read.none === true);
}

/**
 * Fetch a node's uploaded file as raw text via its anonymous `downloadUrl`
 * (`eduservlet/download`). Unlike `getNodeTextContent` (extracted/indexed text),
 * this returns the file verbatim — the right source for an uploaded Markdown
 * "skill". Returns null on a non-OK response.
 */
/** Byte cap for anonymous file downloads — bounds memory and model-context use. */
const DOWNLOAD_TEXT_CAP_BYTES = 64 * 1024;
const DOWNLOAD_TRUNCATION_MARKER = TRUNCATION_MARKER;

export async function getNodeDownloadText(
  nodeId: string,
  maxBytes: number = DOWNLOAD_TEXT_CAP_BYTES,
): Promise<string | null> {
  const read = await readNodeDownload(nodeId, maxBytes);
  if (!read) return null;
  return read.truncated ? read.text + DOWNLOAD_TRUNCATION_MARKER : read.text;
}

/**
 * The same bounded download, saying WHETHER it was cut instead of marking the
 * text — for a caller that treats a cut text as worse than none and refuses it
 * whole (`readSkillText`). `text` is what was read up to the bound. `null` on a
 * non-OK response.
 */
export async function readNodeDownload(
  nodeId: string,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean } | null> {
  const res = await repoFetch(buildDownloadUrl(nodeId), {
    headers: { Accept: 'text/markdown, text/plain, */*' },
  });
  if (!res.ok) return null;

  // Bounded read: stop after maxBytes and cancel the stream, so a large uploaded
  // file cannot exhaust server memory or flood the model context window.
  const body = await readBounded(res, maxBytes);
  return body.truncated
    ? { text: decodeTruncated(body.bytes), truncated: true }
    : { text: body.bytes.toString('utf-8'), truncated: false };
}

/**
 * Decode a buffer that was cut at an arbitrary BYTE offset. The cut can land
 * inside a multi-byte sequence — common in German text — which decodes to a
 * trailing U+FFFD; drop it so the truncation marker follows clean text. Only
 * used on the truncated path, so a replacement character that is genuinely part
 * of the source is never removed.
 */
function decodeTruncated(buf: Buffer): string {
  const s = buf.toString('utf-8');
  return s.endsWith('�') ? s.slice(0, -1) : s;
}

/**
 * What the property-content endpoint answered for one node and property: the
 * status, and the body where the answer was 200.
 *
 * A 200 with an empty body is the endpoint's answer for "no text" — a text that
 * was never written and one that was removed look the same — so `text` is the
 * empty string there, not absent. Any other status carries no text and no
 * verdict about the node beyond the status itself; the caller words it.
 */
export interface PropertyContentRead {
  status: number;
  text?: string;
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/property/content?property=…
 * Reads a content property (a text kept beside the node's metadata, absent
 * from `…/metadata` and from search). Throws what `repoFetch` throws.
 */
export async function readPropertyContent(nodeId: string, property: string): Promise<PropertyContentRead> {
  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/property/content?${new URLSearchParams({ property })}`;
  const res = await repoFetch(url, { headers: { Accept: 'text/plain' } });
  if (!res.ok) {
    // Drained so the connection is released; the body of a failure says nothing we use.
    await res.arrayBuffer().catch(() => undefined);
    return { status: res.status };
  }
  return { status: res.status, text: await res.text() };
}
