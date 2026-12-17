/**
 * services/failure-code.ts – an upstream failure as a CODE.
 *
 * Shared by every error answer (`toolError`, the curation replies) and by every
 * bundling answer that names its missing parts one by one
 * (`count_content_matches`, `find_content_by_url`, `search_content_many`,
 * `get_collection_overview`, …), so the same failure reads the same in all of
 * them. The code says what kind of "could not" happened, never that the thing
 * is absent: every code here leaves the question open.
 *
 * The full catalogue of codes a tool can answer with is `ErrorCode` below;
 * `docs/ERROR-CODES.md` documents it and a guard keeps the two equal.
 */

import { wroteNothing } from '../repo/upstream-error.js';
import { isFetchFailedMessage } from '../server/accident.js';

/**
 * - `timeout`        — we stopped waiting; the work may have finished upstream
 * - `forbidden`      — 401/403, a question of rights
 * - `not_found`      — 404, an answer rather than an outage; retrying changes nothing
 * - `upstream_busy`  — 429/503, worth retrying shortly
 * - `upstream_error` — anything else
 */
export type FailureCode = 'timeout' | 'forbidden' | 'not_found' | 'upstream_busy' | 'upstream_error';

/** Every `FailureCode`, for the zod enums of the `missing` lists — one list, not a copy per schema. */
export const PART_CODES = ['timeout', 'forbidden', 'not_found', 'upstream_busy', 'upstream_error'] as const satisfies readonly FailureCode[];

/**
 * A part refused before any request because of its filter: on a dimension the
 * instance cannot filter, or with a value in no vocabulary. Listed beside
 * `PART_CODES` in the answers that take per-part filters.
 */
export const FILTER_REFUSAL_CODES = ['unresolved_filter', 'unsupported_filter'] as const;

/**
 * One part of a bundling answer that did not come back: which, why, and — when
 * the repository is busy — how long to wait. Its absence from the results is
 * never a finding about the part.
 */
export interface MissingPart<P extends string = string, C extends string = FailureCode> {
  part: P;
  code: C;
  retryAfter?: number;
}

/**
 * Every code a tool's `structuredContent.error.code` can carry. Stable, English,
 * part of the contract — a profile changes the TEXT beside a code, never the code.
 *
 * - `invalid_input`        — the arguments contradict themselves or lack a part; nothing was asked upstream
 * - `unsupported_filter`   — a filter on a dimension this instance cannot filter
 * - `unresolved_filter`    — a filter value that is in no vocabulary
 * - `ambiguous_collection` — a collection title matched none or several
 * - `not_a_collection`     — the id names something that is not a collection
 * - `auth_required`        — a write tool called without a login
 * - `internal_error`       — a mistake of this server; the detail is in the log only
 * - `confirm_invalid`      — the confirmation token is unknown, used, expired or for another change
 * - `rejected`             — a write refused before anything was sent (`reasons`)
 * - `write_unverified`     — written, but the read-back disagrees
 * - `nothing_to_do`        — the requested change is already in place
 * - `plan_expired`         — the stored plan a key named is gone (expired or lost in a restart)
 * - `plan_mismatch`        — the key names another plan: another login or other arguments
 * - `too_many_plans`       — the login already holds the most unfinished plans it may
 *
 * A text that could not be read (`get_content_text`) or a URL refused for
 * fetching (`get_url_text`) is NOT an error: those tools answer normally with
 * an empty text and a `reason`, which their widgets render as such.
 */
export type ErrorCode =
  | FailureCode
  | 'invalid_input' | 'unsupported_filter' | 'unresolved_filter' | 'ambiguous_collection' | 'not_a_collection'
  | 'auth_required' | 'internal_error'
  | 'confirm_invalid' | 'rejected' | 'write_unverified' | 'nothing_to_do'
  | 'plan_expired' | 'plan_mismatch' | 'too_many_plans';

/** `ErrorCode` as a value, for the guard that keeps `docs/ERROR-CODES.md` complete. */
export const ERROR_CODES = [
  ...PART_CODES,
  'invalid_input', 'unsupported_filter', 'unresolved_filter', 'ambiguous_collection', 'not_a_collection',
  'auth_required', 'internal_error',
  'confirm_invalid', 'rejected', 'write_unverified', 'nothing_to_do',
  'plan_expired', 'plan_mismatch', 'too_many_plans',
] as const satisfies readonly ErrorCode[];

/**
 * The wait when the repository named none. An estimate, and documented as one:
 * edu-sharing is not known to send `Retry-After`.
 */
export const BUSY_RETRY_DEFAULT_S = 10;

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Did this call give up waiting rather than get an answer?
 *
 * The distinction decides what may be said afterwards. A refusal from the
 * repository means nothing happened; an abort means the request was in flight
 * when we stopped listening — measured 2026-08-02, a timed-out create had
 * already produced the record. Reporting the second as a failure states
 * something we do not know.
 */
export function isUpstreamTimeout(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { name, message } = err as { name?: unknown; message?: unknown };
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  return typeof message === 'string' && /abort|timeout|timed out/i.test(message);
}

/**
 * The HTTP status a failure message carries, read from the POSITION the
 * repository clients put it in — `<label> failed: <status>` (`repo/upstream-error.ts`)
 * or `HTTP <status>` (write path). Never any three-digit run: a quoted upstream
 * body can hold `Impl.java:503`, and the `retry-after=429` suffix counts seconds.
 */
export function failureStatus(err: unknown): number | null {
  const message = messageOf(err);
  const m = /(?:\bfailed: |\bHTTP )(\d{3})\b/.exec(message);
  return m ? Number(m[1]) : null;
}

export function failureCode(err: unknown): FailureCode {
  if (isUpstreamTimeout(err)) return 'timeout';
  const status = failureStatus(err);
  if (status === 429 || status === 503) return 'upstream_busy';
  if (status === 404) return 'not_found';
  return status === 401 || status === 403 ? 'forbidden' : 'upstream_error';
}

/**
 * The code for a read that reported its HTTP status instead of throwing
 * (`readNodeMetadata`, `getNodeParents`, …). `0` — no status, an unparseable
 * body — is an upstream failure, never "not found".
 */
export function statusFailureCode(status: number | null | undefined): FailureCode {
  return status ? failureCode(new Error(`HTTP ${status}`)) : 'upstream_error';
}

/** Seconds to wait for a busy repository: its own `Retry-After` (see `repo/upstream-error.ts`), else the estimate. */
export function retryAfterOf(err: unknown): number {
  const sent = /\bretry-after=(\d+)\b/.exec(messageOf(err));
  return sent ? Math.max(1, Number(sent[1])) : BUSY_RETRY_DEFAULT_S;
}

/**
 * The fields an error answer carries for `err`: its code and, when the
 * repository is busy, the wait. The ONE place that pairs them, so no answer
 * names `upstream_busy` without saying how long to wait.
 */
export function failureFields(err: unknown): { code: FailureCode; retryAfter?: number } {
  const code = failureCode(err);
  return code === 'upstream_busy' ? { code, retryAfter: retryAfterOf(err) } : { code };
}

/**
 * Network failures that prove the request never LEFT: no connection was made,
 * so nothing can have been done with it.
 */
const NEVER_SENT = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'ERR_INVALID_URL', 'EPROTO',
  // TLS never completed: no request was sent over it.
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER',
]);

/**
 * Did the CONNECTION fail after the request may have gone out?
 *
 * The same situation as a timeout, reached another way: the request was sent,
 * the socket died (`ECONNRESET`, "other side closed", "socket hang up"), no
 * answer came. `fetch` reports every network failure as `TypeError: fetch
 * failed` with the reason in `cause`. A cause that proves the request never
 * left (`NEVER_SENT`) is a refusal; any other — including one we do not know —
 * is open, which is the safe side for a write.
 */
export function isConnectionLost(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { message, cause, code } = err as { message?: unknown; cause?: unknown; code?: unknown };
  const causeCode = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  const named = typeof causeCode === 'string' ? causeCode : typeof code === 'string' ? code : '';
  if (/^(ECONNRESET|EPIPE|ECONNABORTED|ETIMEDOUT|UND_ERR_SOCKET|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/.test(named)) return true;
  if (typeof message !== 'string') return false;
  // Whole words, case-sensitive: a refusal that merely CONTAINS the letters is not a lost connection.
  if (/socket hang up|other side closed|\b(ECONNRESET|EPIPE)\b/.test(message)) return true;
  // The connection broke while the BODY was read (undici: `TypeError:
  // terminated`): the request was answered, so it certainly left.
  if (message === 'terminated') return true;
  // A fetch failure whose cause names nothing we can place: open.
  return isFetchFailedMessage(message) && !NEVER_SENT.has(named);
}

/**
 * May the request have been carried out although no answer arrived? The ONE
 * question every write path asks before it says "failed".
 */
export function isOutcomeOpen(err: unknown): boolean {
  return isUpstreamTimeout(err) || isConnectionLost(err);
}

/**
 * The fields of a WRITE that failed: the code, the wait when busy, and whether
 * the work may have happened anyway.
 *
 * `outcomeOpen` is false only where the repository is PROVEN to have done
 * nothing — it answered with a 4xx other than 429 (`wroteNothing`), or the
 * request never left. Everything else — a timeout, a lost connection, a 5xx, a
 * 429, a failure without a status — is open: reporting it as "nothing
 * happened" invites a retry that creates a duplicate.
 */
export function writeFailureFields(err: unknown): { code: FailureCode; retryAfter?: number; outcomeOpen: boolean } {
  if (isOutcomeOpen(err)) return { code: 'timeout', outcomeOpen: true };
  const status = failureStatus(err);
  const neverSent = isNeverSent(err);
  return { ...failureFields(err), outcomeOpen: !neverSent && !(status !== null && wroteNothing(status)) };
}

function isNeverSent(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const cause = (err as { cause?: unknown }).cause;
  const code = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : (err as { code?: unknown }).code;
  return typeof code === 'string' && NEVER_SENT.has(code);
}
