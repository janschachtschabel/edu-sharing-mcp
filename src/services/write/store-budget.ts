/**
 * services/write/store-budget.ts – whose share of a bounded write store an entry
 * counts against, and whose entries may be dropped to make room for it.
 *
 * The write side keeps two things in memory between calls: confirmation keys
 * (`confirm.ts`) and approved plans (`plan-runner.ts`). Each is bounded, and a
 * bound means that somebody's entry goes when room is needed. Whose is decided
 * HERE, once, for both.
 *
 * Two rules, and both exist because a `Basic` login is never proven before a
 * preview: the header is taken as it comes, and a preview may cost no upstream
 * call at all. Anyone who can reach `/mcp` can therefore mint entries under any
 * name they care to type.
 *
 * 1. **The budget of an unproven credential is the WHOLE credential.** Keyed by
 *    the typed name alone, `Basic maria:anything` shared the fifty previews and
 *    the five plans of the real `Basic maria:…`. Name plus a keyed digest of the
 *    header: the same name with another password is somebody else.
 * 2. **Room is made within ONE trust pool.** Rule 1 alone would be worse than
 *    none — rotating the password mints a fresh budget each time, and a global
 *    bound would evict the oldest entry of anyone. So every store is two pools
 *    with a fixed share each: PROVEN (a block on the allow-list, the operator's
 *    service account) and UNPROVEN (everything else). An entry is counted in its
 *    pool, and only that pool's entries make room for it. Inventing names or
 *    rotating passwords fills and evicts among the unproven; the shares add up
 *    to the store's total, so memory is bounded exactly as before.
 *
 * This is about caps and eviction ONLY. Who may redeem a key or continue a plan
 * is `currentIdentity` (`confirm.ts`) and does not depend on the password.
 */

import type { RepoCredential } from '../../auth/credential.js';
import { keyedDigest } from '../../server/keyed-digest.js';

/** Which half of a store an entry lives in. */
export type TrustPool = 'proven' | 'unproven';

export interface StoreBudget {
  /** Whose per-identity cap the entry counts against. Never logged or returned: for a block it is the access id. */
  key: string;
  pool: TrustPool;
}

/**
 * The share of a store the UNPROVEN pool gets. Half: enough that honest `Basic`
 * users are not crowded by each other, and the other half is what no stranger
 * can reach. The proven pool gets the rest (`poolShare`), so the two always add
 * up to the store's total.
 */
export const UNPROVEN_POOL_FRACTION = 0.5;

/** How many entries of a store holding `total` belong to `pool`. */
export function poolShare(total: number, pool: TrustPool): number {
  const unproven = Math.floor(total * UNPROVEN_POOL_FRACTION);
  return pool === 'unproven' ? unproven : total - unproven;
}

/**
 * Budget key and pool of a credential.
 *
 * - `jti:<id>` — a block on the allow-list, which only a proven login gets onto;
 *   the id is bound to one name there. Keyed by the listed id, never by the name
 *   it carries — that name is the string an unproven `Basic` header can type.
 * - `service:<name>` — the operator's own account, verified at start. Proven;
 *   `confirm.ts` gives it a larger cap and makes it pay for its own room.
 * - `user:<name>:<digest>` — a `Basic` header. Unproven. The digest is keyed
 *   (`server/keyed-digest.ts`): a bare hash of the header is a password hash,
 *   and this one is held as long as the entry.
 * - `anonymous` — no credential at all (the write gate refuses it anyway).
 *
 * The prefixes keep the namespaces apart: nothing typed into a `Basic` header
 * leaves `user:`.
 */
export function budgetOf(cred: Pick<RepoCredential, 'header' | 'label' | 'source' | 'jti'> | null): StoreBudget {
  if (!cred) return { key: 'anonymous', pool: 'unproven' };
  if (cred.jti) return { key: `jti:${cred.jti}`, pool: 'proven' };
  if (cred.source === 'service') return { key: `service:${cred.label}`, pool: 'proven' };
  return { key: `user:${cred.label}:${keyedDigest(`budget:${cred.header}`)}`, pool: 'unproven' };
}
