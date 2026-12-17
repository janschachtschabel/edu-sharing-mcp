/**
 * metrics-route.ts – `GET /metrics`, for the operator's scraper only.
 *
 * On the public port it is OFF unless `METRICS_TOKEN` is set, and then answered
 * only to that token. What is counted names no caller, but which tools run how
 * often and how the repository answers is the operator's picture of the
 * service, not the public's. Without a token the path does not exist there (404
 * like any unknown one), so the default deployment gains no surface. The
 * internal port (`internal-port.ts`) serves it without a token unless one is set.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';

import { METRIC_PREFIX, renderMetrics } from '../server/metrics.js';
import { SERVER_VERSION } from '../server/server-identity.js';
import { cacheSize } from '../services/skill-registry-cache.js';
import { confirmStoreSize } from '../services/write/confirm.js';
import { heldFulltextBytes } from '../services/write/fulltext-plan.js';
import { planStoreSize } from '../services/write/plan-runner.js';

export const METRICS_PATH = '/metrics';

const P = METRIC_PREFIX;

/**
 * The bounded in-memory stores, read at the moment of the scrape. Each is
 * capped in its own module; the gauge is how an operator sees how close to the
 * cap a deployment runs. To add one: a size getter in the store's module and a
 * line here — no label, the name says which store.
 */
const STORE_GAUGES: ReadonlyArray<{ name: string; help: string; read: () => number }> = [
  { name: `${P}skill_registry_cache_entries`, help: 'Skill-registry answers held in memory (capped at CACHE_MAX_ENTRIES).', read: cacheSize },
  { name: `${P}confirm_tokens_held`, help: 'Confirmation keys held, including expired ones not yet swept.', read: confirmStoreSize },
  { name: `${P}plans_held`, help: 'Approved plans held in memory (finished ones until they expire).', read: planStoreSize },
  { name: `${P}fulltext_held_bytes`, help: 'Bytes of full text held for unfinished records, across every live plan.', read: heldFulltextBytes },
];

/** Shorter than this is a guessable word, not a secret — and a guessable token is worse than none. */
const MIN_TOKEN_CHARS = 16;

/** The configured token, or undefined when the endpoint stays off. */
export function metricsTokenFrom(raw: string | undefined): string | undefined {
  const token = raw?.trim() ?? '';
  return token.length >= MIN_TOKEN_CHARS ? token : undefined;
}

/** Whether a value was given that is too short to be used — the startup line says so. */
export function metricsTokenRejected(raw: string | undefined): boolean {
  const token = raw?.trim() ?? '';
  return token.length > 0 && token.length < MIN_TOKEN_CHARS;
}

/** Compared as digests: equal length for `timingSafeEqual`, and no early exit on the first differing byte. */
function sameToken(given: string, expected: string): boolean {
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * The event loop's delay, sampled only once somebody scrapes: the monitor is a
 * timer of its own, and a server whose metrics nobody reads should not run it.
 * Mean since the previous scrape, then reset.
 */
const LAG_RESOLUTION_MS = 20;
let loopDelay: IntervalHistogram | null = null;

/** Once, at load: recomputed per scrape it can flip by a second, and a start time that changes reads as a restart. */
const STARTED_AT_S = Math.round(Date.now() / 1000 - process.uptime());

function lagSeconds(): number {
  if (!loopDelay) { loopDelay = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS }); loopDelay.enable(); return 0; }
  const mean = loopDelay.mean;
  loopDelay.reset();
  // Nanoseconds; NaN before the first sample. The monitor reports the time
  // between its own ticks, so an idle loop reads as the resolution — taken off,
  // or a server doing nothing shows 20–30 ms of "lag".
  return Number.isFinite(mean) ? Math.max(0, mean - LAG_RESOLUTION_MS * 1e6) / 1e9 : 0;
}

const metric = (name: string, kind: 'gauge' | 'counter', help: string, value: string | number, labels = '') =>
  [`# HELP ${name} ${help}`, `# TYPE ${name} ${kind}`, `${name}${labels} ${value}`];

/** Values that are a state, not a count — read at the moment of the scrape. */
function gauges(): string {
  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();
  return [
    ...metric(`${P}build_info`, 'gauge', 'The running version.', 1, `{version="${SERVER_VERSION}"}`),
    ...metric('process_uptime_seconds', 'gauge', 'Seconds since the process started.', Math.round(process.uptime())),
    // The usual process metrics, under the names the Node Prometheus client
    // uses, so a stock dashboard finds them.
    ...metric('process_start_time_seconds', 'gauge', 'Start time of the process since the unix epoch.', STARTED_AT_S),
    ...metric('process_cpu_user_seconds_total', 'counter', 'User CPU time spent.', cpu.user / 1e6),
    ...metric('process_cpu_system_seconds_total', 'counter', 'System CPU time spent.', cpu.system / 1e6),
    ...metric('process_resident_memory_bytes', 'gauge', 'Resident set size.', memory.rss),
    ...metric('nodejs_heap_size_total_bytes', 'gauge', 'Heap size reserved by V8.', memory.heapTotal),
    ...metric('nodejs_heap_size_used_bytes', 'gauge', 'Heap size in use.', memory.heapUsed),
    ...metric('nodejs_external_memory_bytes', 'gauge', 'Memory of objects bound to JavaScript objects (buffers).', memory.external),
    ...metric('nodejs_eventloop_lag_seconds', 'gauge', 'Mean event loop delay since the previous scrape.', lagSeconds()),
    ...STORE_GAUGES.flatMap(({ name, help, read }) => metric(name, 'gauge', help, read())),
  ].join('\n') + '\n';
}

/** Answers a request that must present the token. The caller has matched method and path. */
export function handleMetrics(req: IncomingMessage, res: ServerResponse, token: string): void {
  const header = req.headers['authorization'];
  const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  if (!given || !sameToken(given, token)) {
    res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer realm="metrics"' });
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }
  writeMetrics(res);
}

/** The metrics text itself — for a caller that has settled who may read it. */
export function writeMetrics(res: ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(gauges() + renderMetrics());
}
