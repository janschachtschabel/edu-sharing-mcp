/**
 * services/failure-code.ts – an upstream failure as a CODE, for answers that
 * name their missing parts one by one (`count_content_matches`,
 * `find_content_by_url`, `search_content_many`, `get_collection_overview`).
 *
 * One rule, so the same failure reads the same in every one of them. The code
 * says what kind of "could not" happened, never that the thing is absent:
 * every code here leaves the question open.
 */

/**
 * - `timeout`        — we stopped waiting; the work may have finished upstream
 * - `forbidden`      — 401/403, a question of rights
 * - `not_found`      — 404, an answer rather than an outage; retrying changes nothing
 * - `upstream_busy`  — 429/503, worth retrying shortly
 * - `upstream_error` — anything else
 */
export type FailureCode = 'timeout' | 'forbidden' | 'not_found' | 'upstream_busy' | 'upstream_error';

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
 * repository clients put it in — `<label> failed: <status>` or `HTTP <status>`.
 * Never any three-digit run: a quoted upstream body can hold `Impl.java:503`.
 */
export function failureStatus(err: unknown): number | null {
  const message = err instanceof Error ? err.message : String(err);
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
