/**
 * repo/upstream-error.ts – the text of a failed repository call, in the ONE
 * format `services/failure-code.ts` reads back.
 *
 * A leaf module because the repository clients (`repo-search.ts`,
 * `repo-node.ts`) write it and must not import from `services/`. The text
 * carries the status and, when the repository sent one, its `Retry-After` in
 * seconds — the wait a caller should honour when the repository is busy
 * (429/503).
 */

/** `<label> failed: <status> <statusText>[ retry-after=<s>]`. */
export function upstreamErrorMessage(label: string, res: Response): string {
  return `${label} failed: ${res.status} ${res.statusText}${retryAfterSuffix(res)}`;
}

/**
 * ` retry-after=<s>` when the response named a wait, else empty. Only the
 * delta-seconds form: the HTTP-date form would need our clock to agree with
 * theirs, and a guessed wait is worse than the documented estimate.
 */
export function retryAfterSuffix(res: Response): string {
  const raw = res.headers.get('retry-after')?.trim() ?? '';
  return /^\d+$/.test(raw) ? ` retry-after=${raw}` : '';
}

/**
 * A status with which the repository ANSWERED and said no: not signed in, not
 * permitted, not there. Not an outage — asking again changes nothing. 429 and
 * 5xx are the opposite case: no verdict at all.
 */
export function isRefusal(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

/**
 * A status that proves a WRITE request wrote nothing: any 4xx except 429. The
 * repository looked at the request and said no. A 5xx is no such proof — a
 * proxy answers 502/504 while the work lands, and a create was measured to
 * answer 500 and exist — and neither is 429 (busy, no verdict) or a missing
 * status (`0`: no answer at all).
 */
export function wroteNothing(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429;
}

/**
 * A `fetch failed` with the network cause appended: `fetch failed
 * (UNABLE_TO_GET_ISSUER_CERT_LOCALLY)`. `fetch` reports every failure to reach
 * the repository with the same two words and hides the reason in `cause`, so
 * a refused connection, an unknown host and a certificate nobody trusts all
 * read alike in every answer and log line built from `err.message`.
 *
 * Only a cause code of the plain `UPPER_CASE` form is appended, so nothing a
 * peer controls reaches the text. The result is still a `TypeError` carrying
 * the original `cause`, so every classification that reads the cause (whether
 * the request left, whether the outcome is open) answers as before. Any other
 * error is returned unchanged.
 */
export function withNetworkCause(err: unknown): unknown {
  if (!(err instanceof TypeError) || err.message !== 'fetch failed') return err;
  const cause = (err as { cause?: unknown }).cause;
  const code = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) return err;
  return new TypeError(`fetch failed (${code})`, { cause });
}
