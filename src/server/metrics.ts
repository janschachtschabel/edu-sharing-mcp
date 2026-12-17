/**
 * metrics.ts – counters and histograms in the Prometheus text format, without
 * a dependency.
 *
 * What the process cannot say without grepping its own JSON lines: how many
 * requests, tool calls and repository calls there were and how they ended.
 * Durations are histograms because alarm rules ask for quantiles, and a mean
 * cannot tell "every call a little slow" from "one call in twenty at the
 * timeout".
 *
 * Three rules for whoever adds a metric:
 *
 *   - Its name starts with `METRIC_PREFIX`. The prefix names the server, not an
 *     instance: every deployment of this core reports under the same names.
 *   - A label value comes from OUR code (a route class, a tool name, a status
 *     class, a contract error code), never from the caller. A path, a query or
 *     a user name as a label is unbounded memory and a log of who did what.
 *   - It is declared in `METRICS` below. An undeclared name throws rather than
 *     appearing without HELP/TYPE.
 */

import { ERROR_CODES } from '../services/failure-code.js';

export const METRIC_PREFIX = 'edusharing_mcp_';

type Kind = 'counter' | 'histogram';

/**
 * ONE bucket layout for every duration, in seconds. Reads answer in well under
 * a second, a search fans out to a few seconds, a write that sets `ccm:wwwurl`
 * takes up to 46 s and has a 60 s budget. Past 60 s only `+Inf` counts — a held
 * SSE stream.
 */
export const DURATION_BUCKETS_S = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60] as const;

const P = METRIC_PREFIX;

const METRICS: Record<string, { kind: Kind; help: string }> = {
  [`${P}http_requests_total`]: { kind: 'counter', help: 'Inbound HTTP requests by route class and status ("aborted": the client hung up first).' },
  [`${P}http_request_duration_seconds`]: { kind: 'histogram', help: 'Time from accepting a request to the end of its response, by route class (a held SSE stream counts in full).' },
  [`${P}tool_calls_total`]: { kind: 'counter', help: 'MCP tool calls by tool and outcome (ok, error = answered with isError, thrown).' },
  [`${P}tool_duration_seconds`]: { kind: 'histogram', help: 'Time spent in tool handlers.' },
  [`${P}tool_errors_total`]: { kind: 'counter', help: 'MCP tool calls answered with isError, by tool and error code ("other": a code outside the contract, "uncoded": none).' },
  [`${P}upstream_requests_total`]: { kind: 'counter', help: 'Calls to the repository by outcome (status class, or error = no answer).' },
  [`${P}rate_limited_total`]: { kind: 'counter', help: 'Requests refused by one of our own limiters, by code (rate_limited = request budget, too_many_logins = distinct-login guard).' },
  [`${P}upstream_duration_seconds`]: { kind: 'histogram', help: 'Time until the repository answered (headers received) or the call failed, by outcome.' },
};

const KNOWN_CODES: ReadonlySet<string> = new Set(ERROR_CODES);

/**
 * The `code` label for a tool result: null for a success, otherwise the
 * answer's `structuredContent.error.code` when it is a contract code
 * (`ERROR_CODES`), `other` for any other string and `uncoded` when the error
 * names none. The allow-list keeps the label bounded although the value is read
 * from an answer.
 */
export function toolErrorCode(result: unknown): string | null {
  const r = result as { isError?: unknown; structuredContent?: { error?: { code?: unknown } | null } | null } | null | undefined;
  if (r?.isError !== true) return null;
  const error = r.structuredContent?.error;
  const code = typeof error === 'object' && error !== null ? error.code : undefined;
  if (typeof code !== 'string' || !code) return 'uncoded';
  return KNOWN_CODES.has(code) ? code : 'other';
}

const values = new Map<string, number>();

/** Backslash, quote and newline — the three characters the format escapes in a label value. */
const escapeLabel = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

function series(name: string, labels: Record<string, string>): string {
  const parts = Object.entries(labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`);
  return parts.length ? `${name}{${parts.join(',')}}` : name;
}

function add(name: string, labels: Record<string, string>, by: number): void {
  const key = series(name, labels);
  values.set(key, (values.get(key) ?? 0) + by);
}

function declared(name: string, kind: Kind): void {
  if (METRICS[name]?.kind !== kind) throw new Error(`metrics: "${name}" is not declared as a ${kind}`);
}

/** Count one event. */
export function count(name: string, labels: Record<string, string> = {}): void {
  declared(name, 'counter');
  add(name, labels, 1);
}

/** Record one duration: every bucket it fits into (cumulative), plus `_sum` and `_count`. */
export function observe(name: string, labels: Record<string, string>, seconds: number): void {
  declared(name, 'histogram');
  // `le` LAST and every bucket touched, also with 0: the series then exist from
  // the first observation on, in the order they are rendered.
  for (const le of DURATION_BUCKETS_S) add(`${name}_bucket`, { ...labels, le: String(le) }, seconds <= le ? 1 : 0);
  add(`${name}_bucket`, { ...labels, le: '+Inf' }, 1);
  add(`${name}_sum`, labels, seconds);
  add(`${name}_count`, labels, 1);
}

/** Everything counted so far, grouped by metric with its HELP and TYPE lines. */
export function renderMetrics(): string {
  const lines: string[] = [];
  for (const [name, { kind, help }] of Object.entries(METRICS)) {
    const mine = [...values].filter(([key]) => {
      const base = key.split('{')[0]!;
      return kind === 'counter' ? base === name : base === `${name}_bucket` || base === `${name}_sum` || base === `${name}_count`;
    });
    if (!mine.length) continue;
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${kind}`);
    for (const [key, value] of mine) lines.push(`${key} ${value}`);
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

export function resetMetricsForTest(): void {
  values.clear();
}
