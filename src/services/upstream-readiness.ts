/**
 * upstream-readiness.ts – "is the repository reachable right now?", answered
 * cheaply for `GET /ready`.
 *
 * `/health` only says the process runs. An orchestrator or a client's outage
 * switch needs the repository: this module probes it with the smallest real
 * read — a one-hit search, which also keeps the search path warm — and caches
 * the answer.
 *
 * Three bounds make it safe to expose without a rate-limit budget:
 * - at most one probe per `READY_CACHE_MS` however often it is asked;
 * - never two probes at once (single-flight);
 * - a caller waits at most `SLOW_MS`: a probe still running then answers `slow`
 *   and goes on in the background, updating the cache when it ends.
 *
 * The periodic probe (`startReadinessProbe`) is started ONLY from `http.ts`,
 * never at module load — a timer firing on import would hit the network in
 * every test (guarded in `tests/guards/shared-rule-discipline.test.ts`).
 */

import { runAnonymous } from '../auth/credential.js';
import { ngsearch } from '../repo/repo-api.js';
import { log } from '../server/logger.js';

/** How long an answer stands before the next caller probes again. */
export const READY_CACHE_MS = 30_000;
/** A probe slower than this answers `slow` — the caller is not held for the full upstream timeout. */
export const SLOW_MS = 5_000;
/**
 * How soon to ask again after the synthetic `slow` answer. That answer is not
 * cached and the probe behind it is still in flight, so the next call can be
 * answered differently once the probe lands — a short wait, not the cache time.
 */
export const SLOW_RETRY_MS = 5_000;

export interface Readiness {
  ok: boolean;
  upstream: 'ok' | 'slow' | 'unreachable';
  /** When the probe STARTED, ISO 8601. */
  checkedAt: string;
  latencyMs?: number;
}

/** An answer plus how long it stands: asking again sooner than `retryAfterMs` returns the same one. */
export interface ReadinessAnswer {
  result: Readiness;
  retryAfterMs: number;
}

let last: { at: number; result: Readiness } | null = null;
let inFlight: Promise<Readiness> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function probe(startedAt: number): Promise<Readiness> {
  const checkedAt = new Date(startedAt).toISOString();
  try {
    // ANONYMOUS, whoever triggers it: from the timer the credential chain would
    // fall back to the service account, so a wrong service password would read
    // as "repository unreachable" — and `/ready` asks about the repository, not
    // about one account's login.
    await runAnonymous(() => ngsearch([{ property: 'ngsearchword', values: ['*'] }], 'FILES', 1, 0));
    const latencyMs = Date.now() - startedAt;
    const slow = latencyMs > SLOW_MS;
    return { ok: !slow, upstream: slow ? 'slow' : 'ok', checkedAt, latencyMs };
  } catch (err) {
    log.warn('readiness probe failed', { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, upstream: 'unreachable', checkedAt };
  }
}

function startProbe(now: number): Promise<Readiness> {
  if (!inFlight) {
    const startedAt = Date.now();
    inFlight = probe(startedAt).then(result => {
      // Stamped when the answer ARRIVED (on the caller's clock `now`): a probe
      // that took long is not stale the moment it lands.
      last = { at: now + (Date.now() - startedAt), result };
      return result;
    }).finally(() => { inFlight = null; });
  }
  return inFlight;
}

/**
 * The current answer and when it can next change. The wait is counted from
 * when the answer ARRIVED — the moment the cache was stamped —, never from
 * `checkedAt`, which is when the probe STARTED. `now` is the caller's clock, a
 * parameter so a test can age a cached answer without sleeping.
 */
export async function readinessAnswer(now: number = Date.now()): Promise<ReadinessAnswer> {
  if (last && now - last.at < READY_CACHE_MS) return { result: last.result, retryAfterMs: last.at + READY_CACHE_MS - now };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<ReadinessAnswer>(resolve => {
    timeout = setTimeout(() => resolve({
      result: { ok: false, upstream: 'slow', checkedAt: new Date(now).toISOString() }, retryAfterMs: SLOW_RETRY_MS,
    }), SLOW_MS);
    timeout.unref?.();
  });
  try {
    // A probe that just landed was stamped this instant: it stands for the whole cache time.
    return await Promise.race([startProbe(now).then(result => ({ result, retryAfterMs: READY_CACHE_MS })), slow]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/** The current answer: cached if fresh, else probed — but never waited on for longer than `SLOW_MS`. */
export async function readiness(now: number = Date.now()): Promise<Readiness> {
  return (await readinessAnswer(now)).result;
}

/**
 * Probe now and every `intervalMs` (`READY_PROBE_MS`, default 30 s; 0 = off).
 * The first probe is the warm-up call after a start; later ones keep the
 * connection and the search path warm. Each tick probes FRESH rather than going
 * through `readiness()`: the cache would swallow every tick under 30 s, and a
 * tick landing a millisecond early would skip a whole interval. Still
 * single-flight, and never rejects (`probe` catches). Unref'd, so it never
 * holds the process.
 */
export function startReadinessProbe(intervalMs: number): void {
  if (timer || intervalMs <= 0) return;
  void startProbe(Date.now());
  timer = setInterval(() => { void startProbe(Date.now()); }, intervalMs);
  timer.unref?.();
}

export function stopReadinessProbe(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Test seam: forget the cached answer. */
export function resetReadinessForTest(): void {
  last = null;
  inFlight = null;
}
