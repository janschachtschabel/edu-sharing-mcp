/**
 * rate-limit.ts – Tiny in-memory fixed-window rate limiter.
 *
 * Extracted from http.ts so it can be unit-tested deterministically (http.ts
 * starts the server on import and therefore can't be imported from a test).
 * State is encapsulated per limiter instance — no module-level globals.
 */

import { isIP } from 'node:net';

import { keyedDigest } from './keyed-digest.js';
import type { TrustedProxies } from './trusted-proxies.js';

export interface RateLimiter {
  /**
   * Record a request from `ip` at time `now` (ms epoch) and return whether it
   * exceeds the configured limit for the current window. `now` is injected so
   * callers (and tests) control the clock.
   */
  check(ip: string, now: number): boolean;
  /** Seconds until `ip`'s window ends (at least 1) — the honest `Retry-After`. */
  retryAfterSeconds(ip: string, now: number): number;
}

/**
 * Resolve the client identity used as the rate-limit key. Behind a trusted
 * reverse proxy the direct socket address is the proxy, so all clients would
 * share one bucket; when `trustProxy` is true the `X-Forwarded-For` header is
 * used instead.
 *
 * We take the RIGHTMOST hop — the address the trusted proxy itself appended
 * (`$proxy_add_x_forwarded_for`), i.e. the client it actually saw. The leftmost
 * value is client-supplied and therefore spoofable (a client sending
 * `X-Forwarded-For: 9.9.9.9` would forge a fresh key per request and evade the
 * limiter), so it must not be trusted. `trustProxy` reads that one hop from
 * whoever connects (one proxy of our own in front).
 *
 * `trusted` (`TRUSTED_PROXY_CIDRS`, `trusted-proxies.ts`) names further proxies
 * by network — the b-api's: while the address in hand is one of theirs, the hop
 * it wrote before it is taken, up to the first address that is not ours. Called
 * directly by the b-api, that is the right-most hop; through our own ingress
 * (`trustProxy`), which appends the b-api, the one before. A peer outside those
 * networks gets no hop read at all. A hop is taken only when it is a plain
 * address: a port, a zone id or a word would open a bucket of its own, so the
 * walk stops at the trusted address instead (one bucket, the conservative side).
 * XFF is honoured only when the operator opts in with one of the two.
 *
 * The result is counted in the units of `addressUnit`: an IPv6 client by its
 * /64.
 */
export function clientKey(
  forwardedFor: string | string[] | undefined,
  remoteAddress: string | undefined,
  trustProxy: boolean,
  trusted?: TrustedProxies,
): string {
  const raw = Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor ?? '';
  const hops = raw.split(',').map(s => s.trim()).filter(Boolean);
  let address = remoteAddress;
  if (trustProxy && hops.length) address = hops.pop();
  while (trusted && address && hops.length && trusted(address)) {
    if (!usableAddress(hops[hops.length - 1]!.replace(/^\[|\]$/g, ''))) break;
    address = hops.pop();
  }
  return address ? addressUnit(address) : 'unknown';
}

/**
 * An address a forwarder may name: an IP address without a zone id. `isIP`
 * accepts `fe80::1%eth0`; a caller's public address never carries one, and a
 * bucket per invented zone would be free to make.
 */
function usableAddress(value: string): boolean {
  return !value.includes('%') && isIP(value) !== 0;
}

/**
 * The unit a client is counted in: an IPv4 address as is, an IPv6 address by
 * its /64.
 *
 * One IPv6 customer normally holds a whole /64, so keying per full address
 * handed a single client ~2^64 independent budgets — for the request limiter
 * and for the password-guessing guard alike.
 *
 * Two forms must NOT be cut: an IPv4 peer that Node reports as IPv4-mapped
 * (`::ffff:a.b.c.d`, the normal case on a dual-stack socket) keeps its own
 * IPv4 — a /64 cut would put every IPv4 client into ONE bucket — and loopback
 * stays loopback. Anything that is not an address passes through unchanged.
 */
function addressUnit(address: string): string {
  // A zone id (`%eth0`, and `isIP` takes colons in it too) is no part of the
  // address: it is cut before the groups are counted, or the arithmetic below
  // goes negative and throws — from a header anyone can send.
  const host = address.replace(/^\[|\]$/g, '').toLowerCase().replace(/%.*$/, '');
  if (isIP(host) !== 6) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (mapped) return mapped[1]!;
  if (host === '::1') return host;
  const [head = '', tail] = host.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  const prefix = groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':');
  return `${prefix}::/64`;
}

/**
 * Whole seconds until a window that began at `windowStart` ends, at least 1.
 * A bucket that is gone (swept, or never filled) has nothing left to wait for.
 */
function secondsLeft(windowStart: number | undefined, windowMs: number, now: number): number {
  if (windowStart === undefined) return 1;
  return Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
}

/** Counts how many DISTINCT values one key presents within a window. */
export interface DistinctValueLimiter {
  /**
   * Record that `key` presented `value` at `now` (ms epoch) and return whether
   * that pushes it past the configured number of distinct values. Presenting a
   * value already seen in this window is always allowed.
   */
  check(key: string, value: string, now: number): boolean;
  /** Seconds until `key`'s window ends (at least 1) — the honest `Retry-After`. */
  retryAfterSeconds(key: string, now: number): number;
  /** Test seam: the retained state, to prove no raw value is kept. */
  inspectForTest(): unknown;
}

/**
 * Create a limiter on the number of DISTINCT values per key per window.
 *
 * Built for one job: the MCP endpoint forwards a client-supplied `Authorization`
 * header upstream, so it can be abused as a relay for guessing WLO logins with
 * our server's address as the origin. A requests-per-minute cap is the wrong
 * instrument — a legitimate per-user client sends a header on every single call
 * and would be throttled, while an attacker rotating credentials never exceeds
 * a per-credential cap. What separates the two is how many distinct logins one
 * address presents: a real user has exactly one.
 *
 * Values are stored as a truncated KEYED digest, never in the clear and never
 * as a plain hash: this state lives for a whole window, and a bare SHA-256 of a
 * login is a password hash anyone reading the heap can attack offline.
 *
 * `maxDistinct <= 0` disables the limiter.
 */
export function createDistinctValueLimiter(maxDistinct: number, windowMs = 600_000): DistinctValueLimiter {
  const buckets = new Map<string, { seen: Set<string>; windowStart: number }>();
  let lastSweep = 0;

  const digest = (value: string) => keyedDigest(value).slice(0, 24);

  return {
    check(key: string, value: string, now: number): boolean {
      if (maxDistinct <= 0) return false;

      // Opportunistic sweep, mirroring createRateLimiter: bounded memory
      // without a timer, and expired digests do not linger.
      if (now - lastSweep > windowMs) {
        for (const [k, bucket] of buckets) {
          if (now - bucket.windowStart > windowMs) buckets.delete(k);
        }
        lastSweep = now;
      }

      const hash = digest(value);
      const bucket = buckets.get(key);
      if (!bucket || now - bucket.windowStart > windowMs) {
        buckets.set(key, { seen: new Set([hash]), windowStart: now });
        return false;
      }
      if (bucket.seen.has(hash)) return false; // the same login again is normal use
      if (bucket.seen.size >= maxDistinct) return true;
      bucket.seen.add(hash);
      return false;
    },
    retryAfterSeconds(key: string, now: number): number {
      return secondsLeft(buckets.get(key)?.windowStart, windowMs, now);
    },
    inspectForTest() {
      return [...buckets].map(([k, b]) => [k, [...b.seen]]);
    },
  };
}

/**
 * Create a fixed-window limiter allowing `limitRpm` requests per `windowMs`
 * per IP. `limitRpm <= 0` disables limiting (every check returns false).
 */
export function createRateLimiter(limitRpm: number, windowMs = 60_000): RateLimiter {
  const buckets = new Map<string, { count: number; windowStart: number }>();
  let lastSweep = 0;

  return {
    check(ip: string, now: number): boolean {
      if (limitRpm <= 0) return false;

      // Opportunistic sweep of expired buckets so the map can't grow unbounded.
      if (now - lastSweep > windowMs) {
        for (const [key, bucket] of buckets) {
          if (now - bucket.windowStart > windowMs) buckets.delete(key);
        }
        lastSweep = now;
      }

      const bucket = buckets.get(ip);
      if (!bucket || now - bucket.windowStart > windowMs) {
        buckets.set(ip, { count: 1, windowStart: now });
        return false;
      }
      bucket.count++;
      return bucket.count > limitRpm;
    },
    retryAfterSeconds(ip: string, now: number): number {
      return secondsLeft(buckets.get(ip)?.windowStart, windowMs, now);
    },
  };
}
