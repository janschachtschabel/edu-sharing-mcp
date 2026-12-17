/**
 * services/write/fulltext.ts – a full text in the record's own `textContent`.
 *
 * What is known, and what the rules below rest on:
 *  - `POST …/textContent` writes the record's CONTENT as text (`cclom:size` =
 *    the bytes sent, measured 2026-07-31). A record that already HAS a file
 *    LOSES it: measured 2026-11-13 against staging — text/x-web-markdown, 47
 *    bytes, became text/plain, 29 bytes, with another hash; the file survives
 *    only in the version list. There is one content slot, not two. So the
 *    safeguard (`keepsBinary()` false) is the RULE: such a record is refused
 *    BEFORE any key (`would_replace_file`) — an approval must not be able to
 *    cost a person their uploaded file. "Content" includes a text written here
 *    before — after a write the record HAS a size.
 *  - The body is the RAW text with `Content-Type: application/json`: a
 *    JSON-encoded string body is stored with its quotes (measured 2026-07-31),
 *    and `text/plain` / `text/markdown` bodies answer 415 (measured 2026-11-08).
 *    `mimetype=text/plain`, because `GET …/textContent` extracts nothing from
 *    `text/markdown` (edu-sharing client library).
 *  - A LINKED record (`ccm:wwwurl`) reads its text from the page; text POSTed
 *    to it does not come back (measured 2026-07-31). Refused as `link_record`.
 *  - Every write is read back through the same `GET …/textContent` every
 *    reader uses; a difference is never success. With the safeguard lifted
 *    (the test seam only), the file's hash and type are compared too
 *    (`file_replaced`).
 *  - The safeguard is checked again right before the write: a file uploaded
 *    between the preview and the confirmation must not be what the approval
 *    costs.
 *  - Every read here answers a network failure with a refusal, never a throw,
 *    so the caller can name the cause.
 *
 * Refusals carry the error contract's `code` and this module's own cause as
 * `reason` (`docs/ERROR-CODES.md`).
 */

import { createHash } from 'node:crypto';

import { readNodeMetadata, stripStoreRef } from '../../repo/repo-node.js';
import { readNodeTextContent } from '../../repo/repo-node-text.js';
import { BASE_URL, TEXT_TIMEOUT_MS } from '../../repo/repo-config.js';
import { repoFetch } from '../../repo/repo-fetch.js';
import type { EduNode } from '../../repo/repo-types.js';
import { wroteNothing } from '../../repo/upstream-error.js';
import { nodeTitle } from '../../nodes/node-match.js';
import { isCollectionNode, isRecordNode } from '../../nodes/node-kind.js';
import { flattenText } from '../../text/text-sanitize.js';
import { SERVER_NAME } from '../../server/server-identity.js';
import { writeFailureFields, type ErrorCode } from '../failure-code.js';
import { failureDetail, resolveWriteTarget } from './nodes.js';

/** Bytes (UTF-8) per full text. Measured to round-trip at 2 MB (2026-11-07). */
export const FULLTEXT_MAX_BYTES = 2_000_000;
/** The POST carries up to 2 MB: the default budget is sized for reads, not for this. */
const FULLTEXT_WRITE_TIMEOUT_MS = 60_000;

/**
 * The safeguard (see the module head). Measured 2026-11-13: the write REPLACES
 * the file, so this stays `false`. A live test pins that and turns red if a
 * repository ever keeps the file — the only reason to change it.
 */
const FULLTEXT_KEEPS_BINARY = false;
let keepsBinaryOverride: boolean | null = null;
export function keepsBinary(): boolean { return keepsBinaryOverride ?? FULLTEXT_KEEPS_BINARY; }
/** Test seam: exercise the lifted safeguard. `null` restores it. */
export function setKeepsBinaryForTest(value: boolean | null): void { keepsBinaryOverride = value; }

export type FulltextSource = 'binary' | 'website' | 'manual';
export const FULLTEXT_SOURCES = ['binary', 'website', 'manual'] as const satisfies readonly FulltextSource[];

export interface FulltextInput {
  nodeId: string;
  markdown: string;
  source: FulltextSource;
  sourceUrl?: string;
  language?: string;
  replace?: boolean;
}

/** Why a full text is not written, as the `reason` beside the contract's code. */
export type FulltextReason =
  | 'too_large' | 'unreadable' | 'unreadable_original' | 'text_unreadable' | 'exists'
  | 'would_replace_file' | 'link_record' | 'not_a_record' | 'nothing_to_change'
  | 'changed_since_preview' | 'not_stored' | 'unverified' | 'file_replaced';

export interface FulltextRefusal {
  ok: false;
  code: ErrorCode;
  /** Absent where the code says it all (`not_found`, `forbidden`). */
  reason?: FulltextReason;
  message: string;
  /** The record the refusal is about, once it is resolved (a reference's original). */
  targetId?: string;
}

export interface FulltextPlan {
  requestedId: string;
  targetId: string;
  title: string;
  bytes: number;
  sha256: string;
  /** True when a text is there now and will be replaced. */
  replaces: boolean;
  source: FulltextSource;
  sourceUrl?: string;
  language?: string;
  /** The content before the write, for the check right before it and the after-check with the safeguard lifted. */
  before: { size: number; mimetype: string; hash: string };
}

export type PlanOutcome = { ok: true; plan: FulltextPlan } | FulltextRefusal;

/** A BOM, line endings and whitespace at either end are not a different text. */
export function normalizedText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

const sizeOf = (node: EduNode | null) => Number(node?.size ?? 0) || 0;

const refusal = (code: ErrorCode, message: string, reason?: FulltextReason): FulltextRefusal =>
  ({ ok: false, code, message, ...(reason ? { reason } : {}) });

/** A metadata read's status as the refusal it means; `0` is a read that got no answer. */
function readRefusal(status: number, what: string): FulltextRefusal {
  if (status === 404) return refusal('not_found', `${what} wurde nicht gefunden.`);
  if (status === 401 || status === 403) return refusal('forbidden', `${what} darf mit dieser Anmeldung nicht gelesen werden.`);
  return refusal('upstream_error', `${what} ließ sich gerade nicht lesen (HTTP ${status}).`, 'unreadable');
}

const readMeta = (id: string) => readNodeMetadata(id).catch(() => ({ node: null, status: 0 }));
const readText = (id: string) => readNodeTextContent(id, TEXT_TIMEOUT_MS)
  .catch(() => ({ text: null, status: 0 } as { text: string | null; status: number; cut?: true }));

const WOULD_REPLACE_FILE = 'Der Datensatz trägt schon Inhalt — eine Datei oder einen früher geschriebenen Volltext. Der '
  + 'Volltext würde ihn ersetzen (das Frühere bliebe nur in der Versionsliste), deshalb wird nichts geschrieben. Ein '
  + 'Volltext lässt sich nur an einem Datensatz ohne Datei ablegen.';

/** Everything the preview needs, and every refusal that must come before a key. */
export async function planFulltext(input: FulltextInput): Promise<PlanOutcome> {
  const bytes = Buffer.byteLength(input.markdown, 'utf8');
  if (bytes > FULLTEXT_MAX_BYTES) {
    return refusal('invalid_input', `Der Volltext hat ${bytes} Bytes, erlaubt sind ${FULLTEXT_MAX_BYTES}.`, 'too_large');
  }
  const asked = await readMeta(input.nodeId);
  if (!asked.node) return readRefusal(asked.status, 'Der Datensatz');
  const target = resolveWriteTarget(asked.node, input.nodeId);
  // A refusal made from here on names the record it is about, so a batch can tell two mentions of one record apart.
  const refuse = (code: ErrorCode, message: string, reason?: FulltextReason): FulltextRefusal =>
    ({ ...refusal(code, message, reason), targetId: target.targetId });
  // The ORIGINAL is what is written and what the safeguard judges. A read that
  // fails refuses: a node we could not see must never count as "no file".
  let original: EduNode = asked.node;
  if (target.redirected) {
    const read = await readMeta(target.targetId);
    if (!read.node) {
      return refuse('upstream_error', `„${flattenText(input.nodeId)}“ ist eine Verknüpfung; das Original `
        + `${flattenText(target.targetId)} ließ sich nicht lesen (HTTP ${read.status}) — es wurde nichts geprüft `
        + 'und nichts geschrieben.', 'unreadable_original');
    }
    original = read.node;
  }
  const title = flattenText(nodeTitle(original) || target.targetId);
  // A full text is the CONTENT of a record. A collection or folder has no file
  // and no source URL, so it would pass every safeguard below.
  if (!isRecordNode(original)) {
    const what = isCollectionNode(original) ? 'eine Sammlung'
      : original.type === 'ccm:map' ? 'ein Ordner' : 'kein einzelner Datensatz (Typ unbekannt)';
    return refuse('rejected', `„${flattenText(target.targetId)}“ ist ${what}; einen Volltext trägt nur ein `
      + 'einzelner Datensatz. Es wurde nichts geschrieben.', 'not_a_record');
  }
  if (stripStoreRef(original.properties?.['ccm:wwwurl']?.[0])) {
    return refuse('rejected', 'Der Datensatz verweist auf eine Webseite; deren Text liest das Repository selbst von '
      + 'der Seite, ein hier geschriebener Text käme nicht zurück (gemessen 2026-07-31).', 'link_record');
  }

  const size = sizeOf(original);
  // A FILE under the safeguard is refused without reading its text: extracting
  // a PDF takes seconds (median 4.6 s live) for an answer that cannot change
  // the verdict. Only a `text/plain` content can be a text written here before,
  // and for that the text below is the truer answer. `startsWith`: after a
  // text write the repository reports `text/plain` (measured 2026-11-13); a
  // `text/plain;charset=UTF-8` spelling is tolerated too.
  const textContent = String(original.mimetype ?? '').startsWith('text/plain');
  if (size > 0 && !keepsBinary() && !textContent) return refuse('rejected', WOULD_REPLACE_FILE, 'would_replace_file');

  // The text first: "same text" and "exists" write nothing and are the truer
  // answer — a record carrying a text written here before HAS content, and the
  // safeguard below would otherwise answer every repeat.
  const current = await readText(target.targetId);
  if (current.status !== 200) {
    return refuse('upstream_error', `Der vorhandene Text ließ sich nicht lesen (HTTP ${current.status}); ohne ihn ist `
      + 'nicht zu sagen, ob etwas ersetzt würde.', 'text_unreadable');
  }
  const existing = normalizedText(current.text ?? '');
  if (existing && existing === normalizedText(input.markdown)) {
    return refuse('nothing_to_do', 'Genau dieser Text steht schon im Datensatz. Es gibt nichts zu bestätigen.', 'nothing_to_change');
  }
  if (existing && !input.replace) {
    // Under the safeguard every text is content, so `replace` would only meet
    // `would_replace_file` — the reply must not send the caller round that loop.
    return refuse('rejected', keepsBinary()
      ? 'Der Datensatz hat schon einen Volltext; zum Ersetzen replace: true angeben.'
      : 'Der Datensatz trägt schon einen Text (Volltext oder Textdatei). Er wird nicht ersetzt: das Schreiben ersetzt '
        + 'den Inhalt des Datensatzes, also auch eine Datei. Ein Volltext lässt sich nur an einem Datensatz ohne Inhalt '
        + 'ablegen.', 'exists');
  }
  if (size > 0 && !keepsBinary()) return refuse('rejected', WOULD_REPLACE_FILE, 'would_replace_file');

  return { ok: true, plan: {
    requestedId: input.nodeId, targetId: target.targetId, title, bytes,
    sha256: createHash('sha256').update(input.markdown, 'utf8').digest('hex'),
    replaces: Boolean(existing), source: input.source,
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}), ...(input.language ? { language: input.language } : {}),
    before: { size, mimetype: String(original.mimetype ?? ''), hash: String(original.content?.hash ?? '') },
  } };
}

const SOURCE_LABEL: Record<FulltextSource, string> = { binary: 'aus der Datei', website: 'von einer Webseite', manual: 'von Hand' };

/**
 * What the person approves. The text itself is bound by its full checksum,
 * and everything else that goes into the version comment is spelled out. The
 * redirection from a reference is not repeated here: the change set carries
 * it as its own first line.
 */
export function fulltextLine(plan: FulltextPlan): string {
  return `„${plan.title}“ (${plan.targetId}): `
    + `${plan.replaces ? 'ersetzt den vorhandenen Volltext durch' : 'legt als Volltext ab'} ${plan.bytes} Bytes Text `
    + `(sha256 ${plan.sha256}), Quelle ${SOURCE_LABEL[plan.source]}`
    + `${plan.sourceUrl ? ` ${flattenText(plan.sourceUrl)}` : ''}${plan.language ? `, Sprache ${flattenText(plan.language)}` : ''}`;
}

/** The repository's version comment for the write; the repository caps it, so this does first. */
export function versionComment(plan: FulltextPlan): string {
  return flattenText(`Volltext ${SOURCE_LABEL[plan.source]}${plan.sourceUrl ? ` (${plan.sourceUrl})` : ''}`
    + `${plan.language ? `, ${plan.language}` : ''} — über den MCP-Server ${SERVER_NAME}`).slice(0, 250);
}

export type WriteOutcome =
  | { status: 'stored' }
  | {
    status: 'failed' | 'not_stored' | 'unverified';
    code: ErrorCode;
    reason?: FulltextReason;
    outcomeOpen: boolean;
    detail: string;
  };

/**
 * Right before the POST: is the record still what the person approved?
 * Nothing is sent when it is not, so every answer here is `outcomeOpen: false`.
 */
async function stillAsApproved(plan: FulltextPlan): Promise<WriteOutcome | null> {
  const now = await readMeta(plan.targetId);
  const refused = (code: ErrorCode, reason: FulltextReason | undefined, detail: string): WriteOutcome =>
    ({ status: 'failed', code, ...(reason ? { reason } : {}), outcomeOpen: false, detail });
  if (!now.node) {
    return now.status === 404
      ? refused('not_found', undefined, 'Der Datensatz ist vor dem Schreiben verschwunden — es wurde nichts gesendet.')
      : refused('upstream_error', 'unreadable',
        `Der Datensatz ließ sich vor dem Schreiben nicht lesen (HTTP ${now.status}) — es wurde nichts gesendet.`);
  }
  const size = sizeOf(now.node);
  if (size > 0 && !keepsBinary()) {
    return refused('rejected', 'would_replace_file', `${WOULD_REPLACE_FILE} (Seit der Vorschau hinzugekommen.)`);
  }
  // Without content before and after there is nothing to protect: a hash or
  // type the repository derives for an empty node must not refuse it.
  const noContent = size === 0 && plan.before.size === 0;
  if (!noContent && (size !== plan.before.size || String(now.node.mimetype ?? '') !== plan.before.mimetype
    || String(now.node.content?.hash ?? '') !== plan.before.hash)) {
    return refused('rejected', 'changed_since_preview', 'Der Inhalt des Datensatzes hat sich seit der Vorschau geändert '
      + '— es wurde nichts gesendet. Bitte eine neue Vorschau holen.');
  }
  return null;
}

/** Whether the read-back shows the text, shows nothing new, or cannot tell. */
async function readBack(plan: FulltextPlan, markdown: string): Promise<'landed' | 'absent' | 'other' | 'unreadable'> {
  const back = await readText(plan.targetId);
  // A 200 without a text is no answer here: right after a write, "none" may be
  // the extract not built yet, and reading it as "empty" would turn it into
  // proof that nothing landed. A read that had to be CUT cannot be compared.
  if (back.status !== 200 || back.text === null || back.cut) return 'unreadable';
  const text = normalizedText(back.text);
  if (text === normalizedText(markdown)) return 'landed';
  // "Nothing landed" is provable only where nothing was there before.
  return !text && !plan.replaces ? 'absent' : 'other';
}

/** Write and read back. Called only after the key was redeemed. */
export async function writeFulltext(plan: FulltextPlan, markdown: string): Promise<WriteOutcome> {
  const changed = await stillAsApproved(plan);
  if (changed) return changed;
  const params = new URLSearchParams({ mimetype: 'text/plain', versionComment: versionComment(plan) });
  let res: Response;
  try {
    res = await repoFetch(`${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(plan.targetId)}/textContent?${params}`, {
      method: 'POST',
      // Raw text under application/json — see the module head for why.
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: markdown,
      signal: AbortSignal.timeout(FULLTEXT_WRITE_TIMEOUT_MS),
    });
  } catch (err) {
    const { code, outcomeOpen } = writeFailureFields(err);
    return { status: 'failed', code, outcomeOpen, detail: err instanceof Error ? err.message : String(err) };
  }
  if (!res.ok) {
    const detail = await failureDetail(res);
    const { code } = writeFailureFields(new Error(detail));
    const failed = (outcomeOpen: boolean, note = ''): WriteOutcome =>
      ({ status: 'failed', code, outcomeOpen, detail: `${detail}${note}` });
    // A 4xx other than 429 is a refusal before any work. The repository's own
    // 500 may come after the work (measured: a 500 over a collection that WAS
    // created, 2026-11-06), so there the READ-BACK decides. A 502/503/504 may
    // come from a proxy while the repository still writes, and 429 is "busy":
    // both stay open, an empty read-back right then proves nothing.
    if (wroteNothing(res.status)) return failed(false);
    if (res.status !== 500) return failed(true);
    const seen = await readBack(plan, markdown);
    if (seen === 'absent') return failed(false, ' Zurückgelesen: der Text ist nicht angekommen.');
    if (seen !== 'landed') return failed(true);
    return afterLanded(plan);
  }
  const seen = await readBack(plan, markdown);
  if (seen === 'unreadable') {
    return { status: 'unverified', code: 'write_unverified', reason: 'unverified', outcomeOpen: true,
      detail: 'Das Repository hat die Anfrage angenommen; der Text ließ sich zum Prüfen nicht zurücklesen.' };
  }
  if (seen !== 'landed') {
    return { status: 'not_stored', code: 'write_unverified', reason: 'not_stored', outcomeOpen: true,
      detail: 'Das Repository hat die Anfrage angenommen, der zurückgelesene Text stimmt aber nicht mit dem gesendeten überein.' };
  }
  return afterLanded(plan);
}

/** The text landed. With the safeguard lifted (test seam only), prove the file survived too. */
async function afterLanded(plan: FulltextPlan): Promise<WriteOutcome> {
  if (keepsBinary() && plan.before.size > 0) {
    // Hash and type, both: a text replacing a file may keep the type.
    const after = (await readMeta(plan.targetId)).node;
    const hashAfter = String(after?.content?.hash ?? '');
    if (!after || String(after.mimetype ?? '') !== plan.before.mimetype || (plan.before.hash && hashAfter !== plan.before.hash)) {
      return { status: 'failed', code: 'write_unverified', reason: 'file_replaced', outcomeOpen: true,
        detail: 'Der Text ist gespeichert, aber die Datei des Datensatzes wurde dabei ersetzt (oder ließ sich danach nicht '
          + 'prüfen) — die frühere Fassung liegt in der Versionsliste.' };
    }
  }
  return { status: 'stored' };
}
