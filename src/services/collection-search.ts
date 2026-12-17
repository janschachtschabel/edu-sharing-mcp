/**
 * collection-search.ts – "which collections match this word?", asked of BOTH
 * repository backends.
 *
 * The repository answers that question through two unrelated indexes, and
 * measured 2026-08-11 against staging, neither is a superset of the other (the
 * evidence is in `docs/plans/2026-08-11-collection-name-search-and-vocab-sync.md`
 * and, per endpoint, on the two functions in `repo-search.ts`). The short form:
 *
 *  - `searchCollectionsByKeyword` (mds) reads the compendium text and **cannot
 *    return the collection `9e7ae956` ("Optik") for any search word at all**.
 *  - `searchCollectionsByName` (REST) finds that record every time and matches
 *    resolved vocabulary labels, but reads no compendium text.
 *
 * This module is the one place that merges them, and it is one place on purpose:
 * three call sites reach a collection search (`services/search.ts`,
 * `services/topic-page.ts`, `tools/collections/collections.ts`), and a rule re-derived per
 * call site is the shape that has already drifted twice in this codebase. The
 * direction is enforced by `tests/guards/shared-rule-discipline.test.ts`, not by this
 * sentence.
 */

import { DISPLAY_PROPS } from '../repo/repo-config.js';
import { getNodesMetadata } from '../repo/repo-node.js';
import { searchCollectionsByKeywordResult, searchCollectionsByNameResult } from '../repo/repo-search.js';
import type { EduNode } from '../repo/repo-types.js';
import { log } from '../server/logger.js';

/** Bounded fan-out for the re-read below — the same pool size the node client uses. */
const TOPUP_CONCURRENCY = 8;

/**
 * How many results the name leg is asked for, independently of the caller's cap.
 *
 * It is the cost lever: that endpoint's latency scales with the number of
 * collections it returns. Measured 2026-08-11 against staging, "Mathematik"
 * costs 889 ms at 3, 1275 ms at 5 and 2565 ms at 10 — and at the caller's usual
 * cap of 10 it tripled the whole collections leg (984 ms → 3396 ms), because
 * 7–10 of its 10 hits were new and every one of them had to be re-read.
 *
 * The leg is a REPAIR, not a second full search. What justifies it is a record
 * the mds index cannot return at any rank, and such a record ranks high in a
 * name-oriented list; positions 6–10 of a second ranking are merely different
 * from the first ranking, not better. 5 rather than 3 because the collection
 * this exists to recover ("Optik") sits at position 3 of its own ranking, which
 * leaves 3 no margin at all.
 */
const NAME_LEG_MAX = 5;

const idOf = (n: EduNode): string => n.ref?.id ?? '';

/**
 * Both collection backends, in parallel, merged into one capped list.
 *
 * **Why the name leg's own nodes are thrown away.** That endpoint ignores
 * `propertyFilter` and answers with a fixed projection that omits
 * `ccm:page_config_ref` — the property `searchAll` derives its Themenseiten
 * split from — so adopting its nodes verbatim would file a topic page as an
 * ordinary collection. It is used as an ID source instead, and the ids it
 * contributes are re-read with the caller's projection. That read costs nothing
 * in the common case: it only fires for ids the mds leg did not already have,
 * which was 0 for most search words measured.
 *
 * Order is round-robin, not concatenation — the same rule and the same reason as
 * the licence bundle in `license-search.ts`: appending hands the whole result cap
 * to whichever list comes first. `searchAll` reranks the merged pool afterwards
 * and overrides this order; the other two call sites do not, which is why the
 * fair merge lives here.
 *
 * Each leg degrades on its own (both underlying functions answer `[]` rather
 * than throwing), so one backend being down costs its contribution and not the
 * whole answer.
 *
 * @param maxItems upper bound on the RESULT, asked of each leg separately. It is
 *   also the cost lever for the name leg, whose latency scales with the number
 *   of collections it returns (~0.25 s each).
 */
export async function searchCollections(
  query: string,
  maxItems = 10,
  props: string[] | undefined = DISPLAY_PROPS,
): Promise<EduNode[]> {
  return (await searchCollectionsResult(query, maxItems, props)).nodes;
}

/** The two legs, by name — what `full` and `unreachable` list. */
export type CollectionSearchLeg = 'keyword' | 'name';

/** `searchCollections`, with what a caller needs before it calls a result COMPLETE. */
export interface CollectionSearchResult {
  nodes: EduNode[];
  /** Legs whose window came back full: the index may hold more than was seen. */
  full: CollectionSearchLeg[];
  /** Legs that did not answer: their contribution is missing, and an empty list is no finding. */
  unreachable: CollectionSearchLeg[];
}

export interface CollectionSearchOptions {
  /** The name leg's own window, instead of `NAME_LEG_MAX` (capped by `maxItems`). */
  nameLegMax?: number;
  /**
   * Which name-leg hits are worth the re-read, judged on the endpoint's own
   * node (whose title it carries). Default: every new one. A caller looking for
   * ONE title passes its comparison, so a wide window costs no re-read for the
   * rest of it.
   */
  adoptNameHit?: (node: EduNode) => boolean;
}

/** `searchCollections`, reporting full and failed legs beside the merged list. */
export async function searchCollectionsResult(
  query: string,
  maxItems = 10,
  props: string[] | undefined = DISPLAY_PROPS,
  opts: CollectionSearchOptions = {},
): Promise<CollectionSearchResult> {
  const q = query.trim();
  if (!q) return { nodes: [], full: [], unreachable: [] };

  const nameCap = Math.min(maxItems, opts.nameLegMax ?? NAME_LEG_MAX);
  const [keyword, name] = await Promise.all([
    // A throw here (no response at all) fails the search, as it always has.
    searchCollectionsByKeywordResult(q, maxItems, props),
    searchCollectionsByNameResult(q, nameCap).catch((err: unknown) => {
      // The function itself degrades on an HTTP or parse failure; this catches
      // what happens before a response exists (timeout, DNS, reset), so the
      // second leg can never take the first one down with it.
      log.warn('collection name search failed, continuing without it', {
        error: err instanceof Error ? err.message : String(err),
      });
      return { nodes: [] as EduNode[], ok: false };
    }),
  ]);
  const keywordHits = keyword.nodes;
  const nameHits = name.nodes;

  const known = new Set(keywordHits.map(idOf).filter(Boolean));
  const adopt = opts.adoptNameHit ?? (() => true);
  const newIds = nameHits.filter(n => adopt(n)).map(idOf).filter(id => id && !known.has(id)).slice(0, nameCap);
  // Nodes the re-read cannot deliver are dropped rather than substituted by the
  // endpoint's own: a half-projected node in the pool is exactly what this
  // re-read exists to prevent.
  const adopted = newIds.length ? await getNodesMetadata(newIds, TOPUP_CONCURRENCY, props) : [];

  const merged: EduNode[] = [];
  const seen = new Set<string>();
  const longest = Math.max(keywordHits.length, adopted.length);
  for (let rank = 0; rank < longest && merged.length < maxItems; rank++) {
    for (const list of [keywordHits, adopted]) {
      const node = list[rank];
      if (!node || merged.length >= maxItems) continue;
      const id = idOf(node);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      merged.push(node);
    }
  }
  return {
    nodes: merged,
    full: [
      ...(keywordHits.length >= maxItems ? ['keyword' as const] : []),
      ...(nameHits.length >= nameCap ? ['name' as const] : []),
    ],
    unreachable: [
      ...(keyword.ok ? [] : ['keyword' as const]),
      ...(name.ok ? [] : ['name' as const]),
    ],
  };
}
