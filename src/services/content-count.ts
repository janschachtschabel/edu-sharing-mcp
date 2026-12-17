/**
 * services/content-count.ts – how many contents match each of many queries?
 *
 * The basis of a gap analysis ("where does my outline have no material?"), so
 * three rules:
 * - ONE search per query, no query variants and no reranking: the number is the
 *   repository's `pagination.total`, and the same query twice gives the same one.
 * - A filter that does not resolve, or that this repository cannot filter on,
 *   is never dropped: counting without it would report a larger number as if
 *   it were the filtered one — exactly the wrong answer for "where are the
 *   gaps". The query is named in `missing` instead.
 * - No licence filter and no subtree scope: `ccm:commonlicense_key` matches a
 *   licence FAMILY and exactness is enforced locally on a page of hits, which
 *   a count cannot do; and the repository cannot narrow a search to a
 *   collection's subtree. Either approximation would be read as a real number.
 */

import { ngsearch } from '../repo/repo-search.js';
import { buildFilterCriteria, type UnresolvedFilter } from '../vocabs/filter-criteria.js';
import { formatNodes } from '../nodes/formatter.js';
import { mapPool } from '../server/concurrency.js';
import { failureFields, type FailureCode } from './failure-code.js';

/** Searches in flight per call. */
const COUNT_POOL = 4;

/** The filters a count may carry; which of them the repository honours is the profile's call. */
export interface CountFilters {
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  learningResourceType?: string;
}

export interface CountQuery { id: string; query: string; filters?: CountFilters }

export interface CountResult {
  id: string;
  total: number;
  top: Array<{ nodeId: string; title: string; url: string }>;
}

export type CountMissingCode = FailureCode | 'unresolved_filter' | 'unsupported_filter';

export interface CountMissing { part: string; code: CountMissingCode; retryAfter?: number; message?: string }

const TOP_PROPS = ['cclom:title', 'cm:title', 'cm:name', 'ccm:wwwurl'];

type Outcome = { result: CountResult } | { missing: CountMissing };

/** The refusal for a query whose filters cannot all be applied, or `null`. */
export function filterRefusal(id: string, unresolved: UnresolvedFilter[]): CountMissing | null {
  if (!unresolved.length) return null;
  const unsupported = unresolved.filter(u => u.reason === 'unsupported');
  const describe = (u: UnresolvedFilter) =>
    `${u.field} „${u.value}"${u.suggestions?.length ? ` (meintest du: ${u.suggestions.join(', ')})` : ''}`;
  // "Cannot filter here" outranks "did not recognise": correcting a typo does
  // not help where the dimension itself is refused.
  return unsupported.length
    ? { part: id, code: 'unsupported_filter', message: unsupported.map(u => u.field).join(', ') }
    : { part: id, code: 'unresolved_filter', message: unresolved.map(describe).join('; ') };
}

async function countOne(q: CountQuery, top: number): Promise<Outcome> {
  const { criteria, unresolved } = buildFilterCriteria(q.filters ?? {});
  const refusal = filterRefusal(q.id, unresolved);
  if (refusal) return { missing: refusal };
  try {
    // maxItems ≥ 1 even for `top: 0` — the total is what is asked, and a zero
    // page is not a request every repository version answers the same way.
    const res = await ngsearch(
      [{ property: 'ngsearchword', values: [q.query] }, ...criteria], 'FILES', Math.max(1, top), 0, TOP_PROPS,
    );
    return { result: {
      id: q.id,
      total: res.pagination.total,
      top: formatNodes(res.nodes).slice(0, top).map(n => ({ nodeId: n.nodeId, title: n.title, url: n.url })),
    } };
  } catch (err) {
    return { missing: { part: q.id, ...failureFields(err) } };
  }
}

/** Count every query; results and misses keep the order of the input. */
export async function countMatches(
  queries: CountQuery[],
  top: number,
): Promise<{ results: CountResult[]; missing: CountMissing[] }> {
  const outcomes = await mapPool(queries, COUNT_POOL, q => countOne(q, top));
  const results: CountResult[] = [];
  const missing: CountMissing[] = [];
  outcomes.forEach((o, i) => {
    if (!o) missing.push({ part: queries[i]!.id, code: 'upstream_error' });
    else if ('result' in o) results.push(o.result);
    else missing.push(o.missing);
  });
  return { results, missing };
}
