/**
 * server/keyed-digest.ts – how a credential is remembered: never as a bare hash.
 *
 * A place that keeps a login in memory only to RECOGNISE it again must not key
 * it by a plain SHA-256 of `Basic user:pass`: that is a password hash, and
 * whoever reads the heap can run a dictionary against it offline. Keyed with a
 * secret that exists only in this process, the digest is useless outside it —
 * and nothing needs it to mean anything across a restart.
 *
 * ONE secret and one function, so every place that has to recognise a login
 * again keys it the same way.
 */

import { createHmac, randomBytes } from 'node:crypto';

const PROCESS_SECRET = randomBytes(32);

/** HMAC-SHA-256 of `value` under the per-process secret, hex. Stable until the process ends. */
export function keyedDigest(value: string): string {
  return createHmac('sha256', PROCESS_SECRET).update(value).digest('hex');
}
