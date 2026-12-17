/**
 * services/content-search-many.ts – several content searches in ONE call.
 *
 * A learning path costs four to six single content searches. Measured by a
 * client against staging (2026-11-13): five one after another 12.8 s, five at
 * once from the client 6.1 s — and each of those five got slower, because five
 * searches with up to five query variants are about 25 repository requests at
 * once.
 *
 * So this is not the single search in a loop. It is built for time, and every
 * lever is a deliberate loss against `search_content`:
 * - fewer, smaller requests per query (`MANY_VARIANTS_MAX`, `MANY_POOL`);
 * - ONE pool for all requests of the call (`MANY_CEILING`);
 * - a deadline per query and per call — what is not finished is NAMED;
 * - no paging, no full text, no skill registry, no total.
 *
 * Two rules it shares with every bundling answer: a filter that does not
 * resolve, or that this repository cannot filter on, is never dropped (the
 * query is not searched — a result without the filter reads as the filtered
 * one), and a search that did not answer is a `missing` part, never an empty
 * list.
 *
 * A deadline stops what has not been SENT: queued requests of a query past its
 * deadline never leave the pool. A request already in flight runs to its own
 * fetch timeout, and its answer is discarded.
 */

import { enhancedSearchScored } from '../ranking/reranker.js';
import { formatNodes, type FormattedNode } from '../nodes/formatter.js';
import { buildFilterCriteria, filterByExactLicense, resolveLicenseSelection } from '../vocabs/filter-criteria.js';
import { dedupeByUrl } from '../ranking/result-dedupe.js';
import { createLimiter } from '../server/concurrency.js';
import { cutAtWordBoundary } from '../text/text-cap.js';
import { filterRefusal, type CountMissingCode } from './content-count.js';
import { failureFields } from './failure-code.js';

/**
 * Query variants per search. The single search sends up to five; the three
 * heaviest (`expandQuery` sorts by weight) are the full text, the title and —
 * when the query carries request framing ("Arbeitsblatt zu …") — the topic
 * alone, else the keywords. Eight queries are then at most 24 requests
 * instead of 40.
 */
export const MANY_VARIANTS_MAX = 3;

/**
 * Candidates read per variant (the single search: `POOL_SIZE`, 25). At most
 * five hits are shown per query, so ten per variant — up to thirty merged —
 * leave room for the URL dedupe and for the refill `distinct` needs.
 */
export const MANY_POOL = 10;

/**
 * The window when a licence is filtered. The repository matches a licence
 * FAMILY, and the surplus is systematic (`pageSizeForLicense`): ten candidates
 * would starve the exactness pass. It costs payload, not requests.
 */
export const MANY_LICENSE_POOL = 25;

/**
 * How long ONE query may take, counted from its first request leaving the
 * pool. An ordinary search takes 1.2–2.6 s; 8 s is three times the slow end.
 */
export const MANY_QUERY_DEADLINE_MS = 8_000;

/**
 * How long the whole call may take: just above the 12.8 s the five single
 * calls it replaces took one after another — past that it has stopped being
 * the faster way.
 */
export const MANY_CALL_DEADLINE_MS = 15_000;

/** Repository requests of ONE call open at once. */
export const MANY_CEILING = 6;

/** Description length in the short form. */
const DESCRIPTION_MAX = 200;

/** Every filter a batch query may carry — the filters of `search_content`, by the same names. */
export const MANY_FILTER_NAMES = ['educationalContext', 'discipline', 'userRole', 'learningResourceType', 'publisher', 'license'] as const;

export interface ManyFilters {
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  learningResourceType?: string;
  publisher?: string;
  license?: string;
}

export interface ManyQuery { id: string; query: string; filters?: ManyFilters }

/** The clock the two deadlines run on — injectable, so a test fires a deadline instead of waiting for one. */
export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMERS: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ManyOptions {
  queries: ManyQuery[];
  /** Filters for every query; a query's own filter of the same name replaces it. */
  shared?: ManyFilters;
  maxResults: number;
  distinct?: boolean;
  /** Tests only: the two deadlines, the pool size and the clock. */
  perQueryMs?: number;
  totalMs?: number;
  ceiling?: number;
  timers?: Timers;
}

/** A hit in short form — labels as `formatNode` gives them. */
export interface ShortHit {
  nodeId: string;
  /** Set exactly when `nodeId` names a collection reference (`FormattedNode.originalId`). */
  originalId?: string;
  title: string;
  url: string;
  description: string;
  learningResourceTypes: string[];
  educationalContexts: string[];
  license: string;
  /** The preview image, when the record has one. For display only — not in the text. */
  previewUrl?: string;
}

export interface ManyQueryResult {
  count: number;
  results: ShortHit[];
  /** The ranked window held more, or was not the last one. Never a total. */
  more?: true;
  /** A query variant did not answer: the list may lack hits, and an empty one is no finding. */
  incomplete?: true;
  /** Candidates before and after the exact-licence pass; set when a licence was filtered. */
  licenseFilter?: { checked: number; kept: number };
  /** `distinct`: hits of this query that are shown under another one instead. */
  movedToOtherQueries?: number;
}

export interface ManyMissing {
  part: string;
  code: CountMissingCode;
  retryAfter?: number;
  message?: string;
}

export interface ManyAnswer {
  results: Record<string, ManyQueryResult>;
  missing: ManyMissing[];
  distinctApplied?: true;
}

/**
 * A query's own filters without the empty ones. An empty or blank value is "not
 * given": merged as it stands it would REPLACE the shared filter of that name
 * with nothing, and the query would be searched unfiltered while the answer
 * read as filtered.
 */
function givenFilters(filters: ManyFilters | undefined): ManyFilters {
  return Object.fromEntries(Object.entries(filters ?? {})
    .filter(([, value]) => typeof value === 'string' && value.trim() !== ''));
}

/**
 * Why this input cannot be searched at all, or `null`. Checked before anything
 * is asked: a duplicate id would make two answers share one key, and a licence
 * BUNDLE ("OER") is one search per licence key per query
 * (`services/license-search.ts`) — the multiplication this tool exists to avoid.
 */
export function inputProblem(input: { queries: ManyQuery[]; shared?: ManyFilters }): string | null {
  const ids = new Set<string>();
  for (const q of input.queries) {
    if (ids.has(q.id)) return `Die Kennung „${q.id}“ kommt mehrfach vor — jede Anfrage braucht eine eigene id.`;
    ids.add(q.id);
    // The filter object is open so a dimension the profile cannot filter on
    // reaches buildFilterCriteria and is reported; a name that is no filter at
    // all (a typo) would otherwise pass unseen and the result read as filtered.
    const unknown = Object.keys(q.filters ?? {}).find(k => !(MANY_FILTER_NAMES as readonly string[]).includes(k));
    if (unknown) {
      return `Den Filter „${unknown}“ gibt es nicht (Anfrage „${q.id}“) — welche es gibt, sagt die Beschreibung von filters.`;
    }
  }
  const licences = [input.shared?.license, ...input.queries.map(q => q.filters?.license)];
  if (licences.some(l => (resolveLicenseSelection(l)?.length ?? 0) > 1)) {
    return 'Diese Lizenzangabe fasst mehrere Lizenzen zusammen und kostet eine Suche je Lizenz — hier nicht möglich. '
      + 'Eine einzelne Lizenz angeben (z. B. "CC BY") oder search_content nehmen.';
  }
  return null;
}

/** Why a query's work was stopped by one of OUR clocks — not a failure of the repository. */
class DeadlineReached extends Error {
  override name = 'DeadlineReached';
  constructor() { super('the deadline of the batch search was reached'); }
}

/** One query's ranked window, before the cap — what `distinct` chooses from. */
interface Ranked {
  id: string;
  /** Deduplicated, licence-exact, in rank order. */
  hits: FormattedNode[];
  score: Map<string, number>;
  exhausted: boolean;
  incomplete: boolean;
  licenseFilter?: { checked: number; kept: number };
}

type Outcome = { ranked: Ranked } | { missing: ManyMissing };

interface CallContext {
  limiter: ReturnType<typeof createLimiter>;
  callSignal: AbortSignal;
  perQueryMs: number;
  timers: Timers;
}

async function searchOne(q: ManyQuery, filters: ManyFilters, ctx: CallContext): Promise<Outcome> {
  const { criteria, unresolved } = buildFilterCriteria(filters);
  const refusal = filterRefusal(q.id, unresolved);
  if (refusal) return { missing: refusal };

  const own = new AbortController();
  const signal = AbortSignal.any([own.signal, ctx.callSignal]);
  // The race below is what ANSWERS at the deadline; the signal is what keeps
  // queued requests from being sent.
  const stopped = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  // Rejects whenever the signal aborts — also long after this query is done.
  stopped.catch(() => {});

  let clock: unknown;
  const schedule = <T>(task: () => Promise<T>): Promise<T> => ctx.limiter(() => {
    // The query's clock starts with its first request: time spent waiting for
    // the shared pool belongs to the call's deadline, not to this query's.
    clock ??= ctx.timers.set(() => own.abort(new DeadlineReached()), ctx.perQueryMs);
    return task();
  }, signal);

  const pool = filters.license ? MANY_LICENSE_POOL : MANY_POOL;
  try {
    const search = enhancedSearchScored(
      // The whole merged window is asked for — it costs nothing upstream, and
      // it is what `distinct` refills from.
      q.query, 'FILES', criteria, pool * MANY_VARIANTS_MAX, 0,
      { maxVariants: MANY_VARIANTS_MAX, poolSize: pool, schedule },
    );
    // Loses the race at a deadline and may fail afterwards, with nobody waiting.
    search.catch(() => {});
    const { response, scores, exhausted, incomplete } = await Promise.race([search, stopped]);

    // Dedupe and the licence pass BEFORE the cap, as in the single search.
    const candidates = dedupeByUrl(formatNodes(response.nodes));
    const hits = filterByExactLicense(candidates, filters.license);
    return { ranked: {
      id: q.id, hits, score: scores,
      exhausted: exhausted || response.nodes.length === 0,
      incomplete,
      ...(filters.license ? { licenseFilter: { checked: candidates.length, kept: hits.length } } : {}),
    } };
  } catch (err) {
    if (err instanceof DeadlineReached) return { missing: { part: q.id, code: 'timeout' } };
    return { missing: { part: q.id, ...failureFields(err) } };
  } finally {
    if (clock !== undefined) ctx.timers.clear(clock);
  }
}

/** The ids under which a hit is ONE material across queries: the record (a reference counts as its original) and its URL. */
function identities(hit: FormattedNode): string[] {
  return [`node:${hit.originalId ?? hit.nodeId}`, ...(hit.url ? [`url:${hit.url}`] : [])];
}

/**
 * `distinct`: every material is shown under ONE query — the one it fits best.
 *
 * "Fits best" is the rerank score the hit was ordered by within its query
 * (0…1, relative to that query's best hit); equal scores go to the better
 * rank, then to the earlier query. Only what would be SHOWN competes: a
 * material at rank 20 of one query must not take it from the top of another
 * and then appear nowhere. So the shown pages are compared, the loser drops
 * the hit and moves up the next of its own window, and that repeats until no
 * material is shown twice. It ends: each round removes a hit from a window.
 */
function makeDistinct(ranked: Ranked[], max: number): Map<string, number> {
  const moved = new Map<string, number>();
  for (;;) {
    const shownAt = new Map<string, Array<{ list: Ranked; order: number; hit: FormattedNode; rank: number }>>();
    ranked.forEach((list, order) => list.hits.slice(0, max).forEach((hit, rank) => {
      for (const key of identities(hit)) shownAt.set(key, [...(shownAt.get(key) ?? []), { list, order, hit, rank }]);
    }));
    const clash = [...shownAt.values()].find(places => new Set(places.map(p => p.order)).size > 1);
    if (!clash) return moved;
    const fit = (p: (typeof clash)[number]) => p.list.score.get(p.hit.nodeId) ?? 0;
    const [winner, ...losers] = [...clash].sort((a, b) => fit(b) - fit(a) || a.rank - b.rank || a.order - b.order);
    for (const loser of losers) {
      if (loser.order === winner!.order) continue;
      loser.list.hits = loser.list.hits.filter(h => h !== loser.hit);
      moved.set(loser.list.id, (moved.get(loser.list.id) ?? 0) + 1);
    }
  }
}

function shortHit(n: FormattedNode): ShortHit {
  const description = n.description.trim();
  return {
    nodeId: n.nodeId,
    ...(n.originalId ? { originalId: n.originalId } : {}),
    title: n.title,
    url: n.url,
    // One line, so a bare ellipsis marks the cut.
    description: description.length > DESCRIPTION_MAX ? `${cutAtWordBoundary(description, DESCRIPTION_MAX)}…` : description,
    learningResourceTypes: n.learningResourceTypes,
    educationalContexts: n.educationalContexts,
    license: n.license,
    ...(n.previewUrl ? { previewUrl: n.previewUrl } : {}),
  };
}

export async function searchContentMany(opts: ManyOptions): Promise<ManyAnswer> {
  const shared = givenFilters(opts.shared);
  const call = new AbortController();
  const timers = opts.timers ?? REAL_TIMERS;
  const callClock = timers.set(() => call.abort(new DeadlineReached()), opts.totalMs ?? MANY_CALL_DEADLINE_MS);
  const ctx: CallContext = {
    limiter: createLimiter(opts.ceiling ?? MANY_CEILING),
    timers,
    callSignal: call.signal,
    perQueryMs: opts.perQueryMs ?? MANY_QUERY_DEADLINE_MS,
  };

  let outcomes: Outcome[];
  try {
    // All queries start together; the limiter is what bounds the requests.
    outcomes = await Promise.all(opts.queries.map(q => searchOne(q, { ...shared, ...givenFilters(q.filters) }, ctx)));
  } finally {
    timers.clear(callClock);
  }

  const ranked = outcomes.flatMap(o => ('ranked' in o ? [o.ranked] : []));
  const moved = opts.distinct ? makeDistinct(ranked, opts.maxResults) : new Map<string, number>();

  const results = Object.fromEntries(ranked.map(r => {
    const shown = r.hits.slice(0, opts.maxResults);
    const result: ManyQueryResult = {
      count: shown.length,
      results: shown.map(shortHit),
      ...(r.hits.length > shown.length || !r.exhausted ? { more: true as const } : {}),
      ...(r.incomplete ? { incomplete: true as const } : {}),
      ...(r.licenseFilter ? { licenseFilter: r.licenseFilter } : {}),
      ...(moved.get(r.id) ? { movedToOtherQueries: moved.get(r.id)! } : {}),
    };
    return [r.id, result];
  }));
  return {
    results,
    missing: outcomes.flatMap(o => ('missing' in o ? [o.missing] : [])),
    ...(opts.distinct ? { distinctApplied: true as const } : {}),
  };
}
