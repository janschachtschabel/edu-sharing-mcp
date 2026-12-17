/**
 * trusted-proxies.ts – `TRUSTED_PROXY_CIDRS`: the networks whose
 * `X-Forwarded-For` this server believes.
 *
 * Behind the b-api's proxy every call comes from the b-api, so the per-address
 * budgets (`RATE_LIMIT_RPM`, `API_RATE_LIMIT_RPM`, the login guards) would hold
 * all its callers in one bucket. The b-api passes the caller's address on in
 * `X-Forwarded-For` — but that header is free text from anyone else.
 * `TRUST_PROXY` believes one hop from whoever connects; this believes hops only
 * from the networks named here, and `clientKey` (`rate-limit.ts`) walks past
 * such hops to the first address that is not one of ours.
 */

import { BlockList, isIP } from 'node:net';

/** Whether an address belongs to a trusted proxy network. */
export type TrustedProxies = (address: string) => boolean;

export interface ParsedTrustedProxies {
  /** The check; undefined when no network was given (nobody is trusted). */
  trusts?: TrustedProxies;
  /** How many networks were taken (an entry written twice counts once). */
  networks: number;
  /** Entries that are no address or network, as written — networks, no secret. */
  rejected: string[];
  /** A `/0` was named: every caller's `X-Forwarded-For` counts. */
  everyone: boolean;
}

const ENTRY = /^([^/]+)(?:\/(\d{1,3}))?$/;

/** Comma-separated CIDRs or single addresses (`10.0.0.0/8, fd00::/8, 192.0.2.7`). */
export function parseTrustedProxies(raw: string | undefined): ParsedTrustedProxies {
  const list = new BlockList();
  const rejected: string[] = [];
  const taken = new Set<string>();
  let everyone = false;
  for (const entry of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = ENTRY.exec(entry);
    // `isIP` takes a zone id (`fe80::1%eth0`); a network never carries one.
    const family = m && !m[1]!.includes('%') ? isIP(m[1]!) : 0;
    if (!m || !family) { rejected.push(entry); continue; }
    const prefix = m[2] === undefined ? (family === 4 ? 32 : 128) : Number(m[2]);
    const written = `${m[1]!.toLowerCase()}/${prefix}`;
    if (taken.has(written)) continue;
    try {
      list.addSubnet(m[1]!, prefix, family === 4 ? 'ipv4' : 'ipv6');
    } catch {
      rejected.push(entry); // a prefix past 32 or 128
      continue;
    }
    taken.add(written);
    if (prefix === 0) everyone = true;
  }
  const networks = taken.size;
  if (!networks) return { networks, rejected, everyone };
  const trusts: TrustedProxies = (address) => {
    const a = address.replace(/^\[|\]$/g, '');
    if (a.includes('%')) return false;
    const family = isIP(a);
    // An IPv4-mapped peer (`::ffff:10.0.0.5`) is checked as IPv6, which
    // BlockList maps onto its IPv4 networks.
    return family !== 0 && list.check(a, family === 4 ? 'ipv4' : 'ipv6');
  };
  return { trusts, networks, rejected, everyone };
}

/** One line the entry point logs at start, with structured fields. */
export interface TrustedProxyWarning {
  message: string;
  fields?: Record<string, unknown>;
}

/**
 * What is wrong with the setting, for the start log. A rejected entry is named
 * (it is a network, not a secret); a `/0` is said because it hands every caller
 * a fresh budget per forged header; a value that yielded no network at all is
 * said because the operator meant something and gets the unset behaviour.
 */
export function trustedProxyWarnings(parsed: ParsedTrustedProxies): TrustedProxyWarning[] {
  const out: TrustedProxyWarning[] = [];
  if (parsed.rejected.length) {
    out.push({
      message: 'TRUSTED_PROXY_CIDRS: entries that are no address or network are ignored',
      fields: { entries: parsed.rejected },
    });
    if (!parsed.networks) {
      out.push({ message: 'TRUSTED_PROXY_CIDRS names no network — no X-Forwarded-For is trusted beyond TRUST_PROXY' });
    }
  }
  if (parsed.everyone) {
    out.push({
      message: 'TRUSTED_PROXY_CIDRS holds every address (/0) — any caller can name itself in X-Forwarded-For '
        + 'and get a fresh rate-limit budget per request',
    });
  }
  return out;
}
