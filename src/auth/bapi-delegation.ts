/**
 * auth/bapi-delegation.ts – which part of an incoming request is the caller's
 * OWN login, and what in it belongs to the b-api.
 *
 * A call through the b-api's generic proxy (`/api/v1/proxy/{name}/**`) with
 * `forwardDelegation` carries the b-api's delegation token: as `Bearer bdt_…`
 * in `Authorization`, or in `X-Bapi-Delegation` where the proxy entry names
 * that header. The token is bound to the b-api account and key and lives only
 * as long as the proxy call; it is meant for calls back to the b-api, and this
 * server makes none with it. So it is no login here:
 *
 *   - it must not earn a 401 — read as an unusable Bearer it would fail every
 *     call that comes through the b-api;
 *   - it never reaches the repository — only `RepoCredential.header` does, and
 *     a delegation token never becomes one;
 *   - a call that came through the b-api without a person reads as the
 *     repository's guest, never with the shared service account: an agent must
 *     not see more than the person it acts for (MCP concept 2026-12-09,
 *     principle and decision 7).
 *
 * A person's own login beside the delegation header (`Authorization` carrying
 * something else) is theirs and used as usual.
 *
 * Every entry point reads a login through `ownAuthorization` (guard in
 * tests/guards/shared-rule-discipline.test.ts). `/metrics` is not one: its
 * token is the scraper's, not a person's. Nothing here logs a header value.
 */

import type { IncomingHttpHeaders } from 'node:http';

/** Where a proxy entry may put the delegation token instead of `Authorization`. */
const DELEGATION_HEADER = 'x-bapi-delegation';

/** `Bearer bdt_…` — the b-api's delegation token in `Authorization`. */
export function isDelegationToken(raw: string | undefined): boolean {
  return /^\s*Bearer\s+bdt_/i.test(raw ?? '');
}

/**
 * The caller's own `Authorization` value, or undefined when none was
 * presented. The b-api's delegation token is none.
 */
export function ownAuthorization(headers: IncomingHttpHeaders): string | undefined {
  const value = headers['authorization'];
  if (typeof value !== 'string') return undefined;
  return isDelegationToken(value) ? undefined : value;
}

/**
 * Whether the call came through the b-api's proxy: its delegation token in
 * `Authorization`, or in `X-Bapi-Delegation` (bare or as a Bearer — the form
 * the b-api writes there is unmeasured, so both are accepted).
 */
export function arrivedThroughBapi(headers: IncomingHttpHeaders): boolean {
  if (isDelegationToken(headers['authorization'])) return true;
  const own = headers[DELEGATION_HEADER];
  return typeof own === 'string' && /^\s*(?:Bearer\s+)?bdt_/i.test(own);
}
