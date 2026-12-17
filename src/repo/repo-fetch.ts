/**
 * repo-fetch.ts – The one way this server talks to a remote host.
 *
 * Every upstream call — the repository, Wikipedia, the text-extraction service —
 * goes through `repoFetch`, which enforces the timeout so no request can hang
 * forever, and through `withCredential`, which decides who receives the
 * operator's password. That second decision is the reason this is its own
 * module rather than a section of `repo-config`: it is a security boundary, and
 * a security boundary should be findable by its file name.
 */

import { log } from '../server/logger.js';
import { currentCredential } from '../auth/credential.js';
import { REPOSITORY_URL, FETCH_TIMEOUT_MS } from './repo-config.js';
import { withNetworkCause } from './upstream-error.js';
import { outgoingTraceHeaders } from '../server/request-id.js';
import { count, METRIC_PREFIX, observe } from '../server/metrics.js';

export const HEADERS = {
  'Accept': 'application/json',
  'Content-Type': 'application/json',
};

/**
 * ``fetch`` wrapper that enforces the upstream timeout. Every call to the
 * edu-sharing API goes through here so no request can hang forever. A
 * caller-supplied ``signal`` is respected as-is; otherwise a
 * ``FETCH_TIMEOUT_MS`` abort signal is attached.
 */
export async function repoFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const signal = init.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const headers = withTrace(url, withCredential(url, init.headers));
  // Only the repository is counted: the metric describes ITS load and answers.
  const counted = isRepositoryUrl(url);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { ...init, headers, signal });
    if (counted) timed(`${Math.floor(res.status / 100)}xx`, startedAt);
    return res;
  } catch (err) {
    if (counted) timed('error', startedAt);
    throw withNetworkCause(err);
  }
}

/** One repository call: counted, and timed until its headers were in (or it failed). */
function timed(outcome: string, startedAt: number): void {
  count(`${METRIC_PREFIX}upstream_requests_total`, { outcome });
  observe(`${METRIC_PREFIX}upstream_duration_seconds`, { outcome }, (Date.now() - startedAt) / 1000);
}

/**
 * Whether ``url`` addresses the configured repository. The ONE definition of
 * that boundary: the credential attach below and the inline-preview fetch
 * (``services/preview-inline.ts``) both decide on it, and two near-copies of a
 * security boundary is how one of them drifts. Prefix + boundary, so a
 * look-alike host (`https://repo.example.evil.test`) cannot match.
 */
export function isRepositoryUrl(url: string): boolean {
  const base = REPOSITORY_URL;
  return url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`);
}

/**
 * Attach the configured credential — and ONLY to the repository.
 *
 * The single place the server's identity is applied, and the single place it
 * is bounded. Wikipedia and the text-extraction service go through the same
 * `repoFetch`, so without this guard the operator's password would be sent to
 * third-party hosts.
 *
 * An `Authorization` header the caller set explicitly always wins — the login
 * probe in `auth/identity.ts` relies on being able to test a credential other
 * than the configured one.
 */
function withCredential(url: string, headers: HeadersInit | undefined): HeadersInit | undefined {
  const cred = currentCredential();
  if (!cred) return headers;
  if (!isRepositoryUrl(url)) return headers;
  const merged = new Headers(headers ?? {});
  if (merged.has('authorization')) return headers;
  merged.set('Authorization', cred.header);
  return merged;
}

/**
 * Hand the request's trace on to the repository — and ONLY to it, on the same
 * boundary as the credential: a trace id is a correlation handle into our
 * caller's systems, nothing a third-party host needs. A header the caller of
 * `repoFetch` set itself wins.
 */
function withTrace(url: string, headers: HeadersInit | undefined): HeadersInit | undefined {
  if (!isRepositoryUrl(url)) return headers;
  const trace = outgoingTraceHeaders();
  if (!Object.keys(trace).length) return headers;
  const merged = new Headers(headers ?? {});
  for (const [name, value] of Object.entries(trace)) if (!merged.has(name)) merged.set(name, value);
  return merged;
}

/**
 * Log a non-OK upstream response before a caller degrades gracefully (returns
 * `[]`/`null`). Without this an outage is invisible — indistinguishable from a
 * legitimately empty result — so on-call can't tell "broken" from "empty".
 */
export function logUpstreamMiss(context: string, res: Response): void {
  log.warn('upstream returned non-OK', { context, status: res.status });
}
