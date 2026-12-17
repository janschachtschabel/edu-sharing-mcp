/**
 * rate-limited.ts – the one way this server answers 429.
 *
 * Two refusals exist: a request budget is spent (`rate_limited`), or one
 * address or access block presented too many DISTINCT logins
 * (`too_many_logins`). Both answer with the rest of the limiter's window as
 * `Retry-After`, and with the same wait and the code in the body, so a client
 * can back off by exactly as long as it has to — not by a fixed guess.
 *
 * The body takes the SHAPE of the surface: JSON-RPC for `/mcp`, whose clients
 * parse every answer as JSON-RPC; plain `{error, code, retryAfter}` for `/api`,
 * `/auth*` and `/oauth*`, whose other answers are plain JSON too. The pages
 * behind `/auth*` and `/oauth*` show `error` to a person, so they pass German
 * text. The log names the bucket KIND, never a client's key or an access id.
 */

import type { DistinctValueLimiter, RateLimiter } from '../server/rate-limit.js';
import { log } from '../server/logger.js';
import { count, METRIC_PREFIX } from '../server/metrics.js';

export type RefusalCode = 'rate_limited' | 'too_many_logins';
export type RefusalShape = 'jsonrpc' | 'rest';

/** What a refusal needs of a response — node:http's, or the minimal one the `/auth*` handlers are handed. */
export interface RefusalResponse {
  writeHead(status: number, headers?: Record<string, string>): unknown;
  end(body?: string): unknown;
}

/** JSON-RPC's implementation-defined server-error range; the same number for both codes, `data.code` tells them apart. */
const JSONRPC_RATE_LIMITED = -32029;

/** The 429 itself: header and body carry the same wait. */
export function sendRateLimited(
  res: RefusalResponse, wait: number, message: string, code: RefusalCode, shape: RefusalShape,
): void {
  count(`${METRIC_PREFIX}rate_limited_total`, { limiter: code });
  res.writeHead(429, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': String(wait) });
  res.end(JSON.stringify(shape === 'rest'
    ? { error: message, code, retryAfter: wait }
    : { jsonrpc: '2.0', id: null, error: { code: JSONRPC_RATE_LIMITED, message, data: { code, retryAfter: wait } } }));
}

/** The text a PERSON reads on the `/auth*` and `/oauth*` pages. */
export function germanRetryMessage(wait: number): string {
  return `Zu viele Anfragen. Bitte in ${wait === 1 ? 'einer Sekunde' : `${wait} Sekunden`} erneut versuchen.`;
}

/** A request budget is spent. `kind` names the budget in the log; the key itself is never logged. */
export function refuseRateLimited(
  res: RefusalResponse, limiter: RateLimiter, key: string, kind: string,
  opts: { shape?: RefusalShape; message?: (wait: number) => string } = {},
): true {
  const wait = limiter.retryAfterSeconds(key, Date.now());
  log.warn('rate limit reached', { budget: kind, retryAfter: wait });
  sendRateLimited(res, wait, opts.message?.(wait) ?? `Rate limit exceeded. Retry after ${wait}s.`, 'rate_limited',
    opts.shape ?? 'jsonrpc');
  return true;
}

/**
 * The login guard refused: too many DISTINCT credentials in one bucket. The
 * caller has already logged which rule fired; the bucket may be an access id,
 * which is a secret, so it goes no further than the limiter.
 */
export function refuseTooManyLogins(
  res: RefusalResponse, limiter: DistinctValueLimiter, bucket: string, message: string, shape: RefusalShape,
): true {
  sendRateLimited(res, limiter.retryAfterSeconds(bucket, Date.now()), message, 'too_many_logins', shape);
  return true;
}
