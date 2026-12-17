/**
 * services/search.ts – Search business logic shared by MCP tools, the REST
 * layer, and widgets.
 *
 * `searchWithinCollection` runs a filtered full-text search scoped to a single
 * collection subtree (e.g. "all videos on cell division inside the Biology
 * collection"), reusing `buildFilterCriteria` for the label→URI vocab mapping.
 */

import type { SearchCriterion, EduNode } from '../repo/repo-api.js';
import {
  getCollectionContents,
  getNodeTextContent,
  ngsearch,
} from '../repo/repo-api.js';
import { searchCollectionsResult } from './collection-search.js';
import { enhancedSearch, rerankNodes } from '../ranking/reranker.js';
import type { FormattedNode } from '../nodes/formatter.js';
import { formatNodes, resolveFacetCounts } from '../nodes/formatter.js';
import type { LabeledCriterion, UnresolvedFilter } from '../vocabs/filter-criteria.js';
import { facetDimensions } from '../profile/profile.js';
import { buildFilterCriteria, filterByExactLicense, pageSizeForLicense } from '../vocabs/filter-criteria.js';
import { mapPool } from '../server/concurrency.js';
import type { WikiSummary } from '../external/wikipedia-api.js';
import { fetchWikipediaSummary } from '../external/wikipedia-api.js';
import { nodeMatchesCriteria, nodeMatchesText } from '../nodes/node-match.js';
import { log } from '../server/logger.js';
import { failureFields, type MissingPart } from './failure-code.js';
import { capText } from '../text/text-cap.js';
import { dedupeByUrl } from '../ranking/result-dedupe.js';
import { searchWithLicense } from './license-search.js';
import { getCompendiumTexts } from './compendium.js';
import { ensureRegistries } from './skill-registry-cache.js';
import type { SwimlanePayload } from './topic-page.js';
import { resolveTopicPageSwimlanes } from './topic-page.js';
import { searchTopicPageCollections } from '../topic-page/topic-page-api.js';
import { getTopicPageContent } from '../topic-page/topic-page-structure.js';

export interface SearchWithinCollectionOptions {
  nodeId: string;
  query?: string;
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  publisher?: string;
  learningResourceType?: string;
  license?: string;
  maxResults?: number;
  skipCount?: number;
}

export interface SearchWithinCollectionResult {
  nodeId: string;
  query: string;
  results: FormattedNode[];
  pagination: { total: number; from: number; count: number };
  labeled: LabeledCriterion[];
  unresolved: UnresolvedFilter[];
  /** The collection's true content count, as reported by the backend. */
  collectionTotal: number;
  /** True when the collection holds more items than the sampled window. */
  truncated: boolean;
  /**
   * How many candidates the licence pass examined — equal to `pagination.total`
   * when no licence was filtered. The caller needs both numbers to say WHY a
   * licence-filtered result came back empty.
   */
  licenseChecked: number;
}

/**
 * Sampling window: how many of the collection's direct children are examined —
 * the same "up to 100" bound the stats service uses, keeping this to a single
 * upstream call. `truncated` discloses when a collection exceeds it.
 */
const WITHIN_CHILDREN_MAX = 100;

export async function searchWithinCollection(
  opts: SearchWithinCollectionOptions,
): Promise<SearchWithinCollectionResult> {
  const { criteria: filters, labeled, unresolved } = buildFilterCriteria(opts);
  const query = (opts.query ?? '').trim();
  const maxResults = opts.maxResults ?? 10;
  const skipCount = opts.skipCount ?? 0;

  // The collection's own `/children` listing is the ONLY working scope: the
  // backend rejects `virtual:primaryparent_nodeid` as an ngsearch criterion
  // with 400 Bad Request (live-probed 2026-07-17 — `ngsearchword` and
  // `ccm:taxonid` are accepted, the primaryparent property is not), so the
  // previously attempted scoped search could never succeed. `/children` also
  // covers curated collections, which hold *references* to nodes whose primary
  // parent lives elsewhere and which a primaryparent search would miss anyway.
  //
  // Query and resolved vocab filters are therefore matched locally against the
  // node metadata the listing carries, and pagination runs over the filtered
  // set. The window is bounded to one upstream call; `truncated` says so.
  const children = await getCollectionContents(opts.nodeId, 'files', WITHIN_CHILDREN_MAX, 0);
  const matched = children.nodes.filter(
    n => (!query || nodeMatchesText(n, query)) && nodeMatchesCriteria(n, filters),
  );
  // The licence needs its own pass here. A single licence arrives as a criterion
  // and `nodeMatchesCriteria` matches it exactly, but the OER BUNDLE contributes
  // no criterion at all — a licence set is not expressible upstream, so
  // `buildFilterCriteria` only labels it — and this path used to have nothing
  // else to filter on, which made `license: "OER"` return everything.
  const filtered = filterByExactLicense(formatNodes(matched), opts.license);
  const page = filtered.slice(skipCount, skipCount + maxResults);

  return {
    nodeId: opts.nodeId,
    query,
    results: page,
    pagination: { total: filtered.length, from: skipCount, count: page.length },
    labeled,
    unresolved,
    collectionTotal: children.pagination.total,
    truncated: children.pagination.total > children.nodes.length,
    licenseChecked: matched.length,
  };
}

// ── listCollectionContents: a collection's direct file children ──────────────

export interface CollectionContentsResult {
  nodeId: string;
  results: FormattedNode[];
  pagination: { total: number; from: number; count: number };
}

/**
 * List a collection's direct file contents via the `/children` endpoint. Unlike
 * `searchWithinCollection` — which tries the `virtual:primaryparent_nodeid`
 * scoped search first and only falls back to `/children` when that finds
 * nothing — this always enumerates the actual child files directly: the right
 * primitive for a plain listing (e.g. the launcher's `GET /api/collection`
 * without a query, or a skills collection).
 */
export async function listCollectionContents(
  nodeId: string,
  maxResults = 20,
  skipCount = 0,
): Promise<CollectionContentsResult> {
  const resp = await getCollectionContents(nodeId, 'files', maxResults, skipCount);
  return { nodeId, results: formatNodes(resp.nodes), pagination: resp.pagination };
}

// ── searchAll: combined content + collections + topic pages, one call ────────

/** A topic-page result may carry its resolved swimlane content when requested. */
export type TopicPageResult = FormattedNode & { topicPageContent?: SwimlanePayload };

export interface SearchAllOptions {
  query: string;
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  publisher?: string;
  learningResourceType?: string;
  license?: string;
  maxContent?: number;
  maxCollections?: number;
  include?: ('content' | 'collections' | 'topicPages')[];
  excludeNodeIds?: string[];
  skipCount?: number;
  /** Enrichments (each opt-in, off by default; each adds bounded round-trips). */
  includeCompendium?: boolean;
  includeTextContent?: boolean;
  /**
   * Force a FRESH registry lookup for every collection in the answer.
   *
   * Not "include the registry" — that happens either way: `ensureRegistries`
   * serves from the cache and falls back to the children listing for what it
   * lacks. This flag exists for the case where a remembered answer (up to the
   * TTL old) is not good enough, e.g. right after a registry was created.
   */
  includeSkillRegistry?: boolean;
  includeWikipedia?: boolean;
  includeTopicPageContent?: boolean;
  maxPerSwimlane?: number;
}

/**
 * How many content candidates the licence pass examined and how many it kept.
 *
 * Present only when a licence was requested AND the content leg actually ran —
 * so its mere presence means "a licence pass happened here", which is what lets
 * every renderer gate on it instead of re-deriving the condition from `include`.
 *
 * Both numbers are needed and neither is `count` or `total`: `count` is what
 * survived the RESULT CAP as well, and `total` is the corpus figure from the
 * facet aggregation. A caller reporting a licence drop from either would be
 * describing paging.
 */
export interface LicenseFilterCounts {
  checked: number;
  kept: number;
}

export interface SearchAllEnvelope {
  query: string;
  content:     { total: number; count: number; results: FormattedNode[]; licenseFilter?: LicenseFilterCounts };
  collections: {
    total: number;
    count: number;
    results: FormattedNode[];
    /**
     * Set when the registry lookup actually ran for this leg.
     *
     * A collection WITHOUT a registry carries no `skillRegistry` field, so the
     * results cannot tell "not looked up" from "looked up, none there" — and a
     * renderer that guesses tells a caller its answered question was skipped.
     * Same shape and the same reason as `content.licenseFilter`: one gate every
     * renderer hangs its sentence on, rather than each re-deriving the
     * condition from the options.
     */
    registryChecked?: true;
  };
  topicPages:  {
    total: number;
    count: number;
    results: TopicPageResult[];
    /** Same meaning as on `collections` — a Themenseite IS a collection. */
    registryChecked?: true;
  };
  wikipedia?:  WikiSummary;
  /**
   * The legs that failed and were degraded to empty. The content leg is not
   * among them — it throws, and the whole call fails — so an entry here means
   * the bucket beside it is empty for want of an answer, not of material.
   */
  missing?: MissingPart<'collections' | 'topicPages' | 'wikipedia'>[];
}

const TEXT_CONTENT_CAP = 4000;

/** Fill each node's stored full text (bounded concurrency, capped). */
async function enrichTextContent(nodes: FormattedNode[]): Promise<void> {
  await mapPool(nodes, 10, async (n) => {
    const full = await getNodeTextContent(n.nodeId);
    n.textContent = full ? capText(full, TEXT_CONTENT_CAP).text : '';
    return null;
  });
}

/**
 * Gap-fill the FULL compendium text for collection/topic-page results that did
 * not carry it inline (the search projection can differ from full metadata).
 * For the missing ids ONLY — nodes already carrying the text are left
 * untouched. Note the cost: `getCompendiumTexts` is a pooled fan-out of one
 * metadata request PER id, not a bulk endpoint (edu-sharing has none), so this
 * enrichment is proportional to how many results lack the text inline.
 */
async function enrichCompendium(nodes: FormattedNode[]): Promise<void> {
  const missing = nodes.filter(n => !n.compendiumText);
  if (!missing.length) return;
  const entries = await getCompendiumTexts(missing.map(n => n.nodeId));
  const byId = new Map(entries.map(e => [e.nodeId, e.compendiumText]));
  for (const n of missing) {
    const text = byId.get(n.nodeId);
    if (text) n.compendiumText = text;
  }
}

/** Attach resolved swimlane content to each topic page (bounded, capped). */
async function enrichTopicPageContent(pages: TopicPageResult[], maxPerSwimlane: number): Promise<void> {
  await mapPool(pages, 5, async (page) => {
    const { structure } = await getTopicPageContent({ collectionId: page.nodeId });
    if (structure) page.topicPageContent = await resolveTopicPageSwimlanes(structure, maxPerSwimlane);
    return null;
  });
}

/**
 * One-call combined search: individual content, collections, and topic pages
 * (collections with a page config), run in parallel, plus opt-in enrichments
 * (compendium / full text / Wikipedia / topic-page swimlanes). Returns the
 * structured envelope reused by the MCP tool, the REST layer, and widgets.
 *
 * `total` semantics per bucket differ ON PURPOSE: content.total is the true
 * backend hit count; collections/topicPages.total is the shown count (the
 * keyword collection search returns no reliable grand total).
 */
export async function searchAll(opts: SearchAllOptions): Promise<SearchAllEnvelope> {
  const query = (opts.query ?? '').trim();
  const want = new Set(opts.include ?? ['content', 'collections', 'topicPages']);
  const excluded = new Set(opts.excludeNodeIds ?? []);
  const maxContent = opts.maxContent ?? 8;
  const maxColl = opts.maxCollections ?? 5;
  const skipCount = opts.skipCount ?? 0;
  const { criteria: filters } = buildFilterCriteria(opts);

  const needColl = want.has('collections') || want.has('topicPages');
  const missing: MissingPart<'collections' | 'topicPages' | 'wikipedia'>[] = [];
  const EMPTY = { nodes: [] as EduNode[], pagination: { total: 0, from: 0, count: 0 } };

  // Content search, collection search, portal match, and the optional
  // Wikipedia lookup all run in one parallel block — wall time ≈ the slowest.
  const [contentResp, collNodes, portalNodes, wiki] = await Promise.all([
    want.has('content')
      ? searchWithLicense({
          license: opts.license,
          criteria: [{ property: 'ngsearchword', values: [query || '*'] }, ...filters],
          size: pageSizeForLicense(maxContent + excluded.size, opts.license),
          skipCount,
          run: (extra, size, skip) => enhancedSearch(query, 'FILES', [...filters, ...extra], size, skip),
        })
      : Promise.resolve(EMPTY),
    needColl
      // Degrade like the wiki leg below: a thrown collections search (timeout,
      // DNS, reset) must not discard the content results already fetched.
      ? searchCollectionsResult(query, (maxColl + excluded.size) * 2).then((found) => {
          // Neither backend answered and nothing came back: an empty bucket for
          // want of an answer. A leg that failed beside hits from the other is
          // a thinner answer, not an absent one.
          if (found.nodes.length === 0 && found.unreachable.length > 0 && want.has('collections')) {
            missing.push({ part: 'collections', code: 'upstream_error' });
          }
          return found.nodes;
        }, (err) => {
          log.warn('searchAll: collections search failed, continuing without', {
            error: err instanceof Error ? err.message : String(err),
          });
          // The topic-page bucket has a leg of its own (the portal match
          // below), so only the collections bucket is unanswered here.
          if (want.has('collections')) missing.push({ part: 'collections', ...failureFields(err) });
          return [] as EduNode[];
        })
      : Promise.resolve([] as EduNode[]),
    // The keyword-collections endpoint cannot surface Themenseiten (fixed
    // reduced projection without ccm:page_config_ref; the subject portals are
    // absent from its hits — live-verified 2026-07-17), so the topicPages
    // bucket is fed by the root portals matched locally against the query.
    want.has('topicPages')
      ? searchTopicPageCollections(query).catch((err) => {
          missing.push({ part: 'topicPages', ...failureFields(err) });
          return [] as EduNode[];
        })
      : Promise.resolve([] as EduNode[]),
    opts.includeWikipedia
      ? fetchWikipediaSummary(query, 'de').catch((err) => {
          missing.push({ part: 'wikipedia', ...failureFields(err) });
          return null;
        })
      : Promise.resolve(null),
  ]);

  const ok = (id: string) => !!id && !excluded.has(id);
  // Dedupe BEFORE the cap — see result-dedupe.ts. Collections and topic pages
  // are left alone: their `url` is a per-node render link, so it never collides.
  // Kept apart so the caller can say WHY a licence-filtered bucket came back
  // short: `count` is post-cap and `total` is the corpus, so neither can tell a
  // licence drop from ordinary paging.
  const contentCandidates = dedupeByUrl(formatNodes(contentResp.nodes).filter(n => ok(n.nodeId)));
  const contentLicensed = filterByExactLicense(contentCandidates, opts.license);
  const contentFmt = contentLicensed.slice(0, maxContent);
  // Merge portals into the collection pool (portal copies first: on an id
  // collision they are the ones carrying the config ref → topicPageUrl), then
  // rerank by relevance; topic pages inherit the ranking.
  const seenColl = new Set<string>();
  const collMerged = [...portalNodes, ...collNodes].filter(n => {
    const id = n.ref?.id ?? '';
    if (!id || seenColl.has(id)) return false;
    seenColl.add(id);
    return true;
  });
  const collAll = formatNodes(rerankNodes(collMerged, query)).filter(n => ok(n.nodeId));
  const topicPagesFmt: TopicPageResult[] = want.has('topicPages')
    ? collAll.filter(n => n.topicPageUrl).slice(0, maxColl)
    : [];
  // A Themenseite leaves the collections bucket only because the topicPages
  // bucket lists it; when that bucket is not requested it is an ordinary match.
  const collectionsFmt = want.has('collections')
    ? collAll.filter(n => !(n.topicPageUrl && want.has('topicPages'))).slice(0, maxColl)
    : [];

  // The operator's switch is read HERE rather than at each call site: three
  // callers reach `searchAll` (the tool, /api/search, the widget path), and a
  // condition re-derived per call site is the shape that has already let one
  // path drift from the rule twice in this codebase. Held in a variable because
  // the envelope has to report it too — see `collections.registryChecked`.
  const forceLiveRegistry = Boolean(opts.includeSkillRegistry && (collectionsFmt.length || topicPagesFmt.length));

  // Enrichments run in parallel once the base results are known; each touches a
  // distinct field, so they cannot conflict on shared nodes. All are opt-in.
  await Promise.all([
    opts.includeTextContent ? enrichTextContent(contentFmt) : Promise.resolve(),
    opts.includeCompendium ? enrichCompendium([...collectionsFmt, ...topicPagesFmt]) : Promise.resolve(),
    opts.includeTopicPageContent ? enrichTopicPageContent(topicPagesFmt, opts.maxPerSwimlane ?? 3) : Promise.resolve(),
  ]);

  // ONE pass, and the cache decides what it may attach. Ordinary: a cache hit
  // is a map lookup; a miss falls back to the children listing so the answer
  // carries the catalogue either way (bounded, pooled — one round-trip).
  // Forced (`includeSkillRegistry`): every collection is looked up fresh, the
  // answer replaces what the cache held, and nothing remembered is attached in
  // place of a lookup that failed or answered "none".
  //
  // ONE call over BOTH buckets, since 2026-08-19: a Themenseite IS a `ccm:map`
  // and can hold a registry like any collection (the live Optik page holds
  // three approved skills), and leaving its bucket out meant the one hit a
  // search returned for it named none of them. One call, not two, because the
  // buckets then share the live-fallback cap — two calls would double the
  // upstream budget a single search may spend.
  const registriesAnswered = await ensureRegistries([...collectionsFmt, ...topicPagesFmt], { force: forceLiveRegistry });
  // "Checked" means the CHILDREN listing answered for every node of THAT
  // bucket, live or remembered. Anything less and the caller keeps its pointer
  // line: a collection without a registry carries no field, so the results
  // alone cannot tell "not looked up" from "looked up, none there".
  //
  // Per bucket over the ids, never a count over the union: 4 answered ids are
  // not "2 of 2 collections", and a count-based union marks the NORMAL (mixed)
  // search unchecked while its catalogues are right there in the answer.
  //
  // A forced pass counts per ID too — only the ids that really answered: taking
  // the pass as a whole for an answer reports a lookup that FAILED as "checked,
  // none there". Ids rather than fields, because a lookup that found NOTHING
  // leaves no field behind either.
  const bucketChecked = (bucket: readonly FormattedNode[]): boolean =>
    bucket.length > 0 && bucket.every(n => registriesAnswered.has(n.nodeId));
  const registryChecked = bucketChecked(collectionsFmt);
  const topicPagesChecked = bucketChecked(topicPagesFmt);

  const envelope: SearchAllEnvelope = {
    query,
    content: {
      total: contentResp.pagination.total,
      count: contentFmt.length,
      results: contentFmt,
      // Only when the content leg actually ran: with `include: ['collections']`
      // nothing was checked, and `{checked: 0, kept: 0}` reads like a filter that
      // emptied the bucket. Its presence is what callers gate their licence
      // disclosure on, so it has to mean "a licence pass happened here".
      ...(opts.license && want.has('content')
        ? { licenseFilter: { checked: contentCandidates.length, kept: contentLicensed.length } }
        : {}),
    },
    collections: {
      total: collectionsFmt.length,
      count: collectionsFmt.length,
      results: collectionsFmt,
      ...(registryChecked ? { registryChecked: true as const } : {}),
    },
    topicPages:  {
      total: topicPagesFmt.length, count: topicPagesFmt.length, results: topicPagesFmt,
      ...(topicPagesChecked ? { registryChecked: true as const } : {}),
    },
  };
  if (wiki) envelope.wikipedia = wiki;
  if (missing.length) envelope.missing = missing;
  return envelope;
}

// ── Facet aggregation (shared by the MCP search tools and the REST layer) ─────

/** The properties the profile offers as facets (WLO: subject, level, content type). */
const FACET_PROPERTIES = facetDimensions().map(d => d.property);

export interface FacetSearchOptions {
  query?: string;
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  publisher?: string;
  learningResourceType?: string;
}

/**
 * Facet counts (learningResourceType / discipline / educationalContext) for a
 * query, keyed by filter → `{label, count, uri}` buckets (one `ngsearch` with
 * maxItems=1 — aggregation only). Graceful: a facet failure yields `{}`, so a
 * facet lookup never fails the caller. Shared by `search_content`,
 * `search_all`, and `GET /api/search` so the logic lives in one place.
 */
export async function searchFacets(
  opts: FacetSearchOptions,
): Promise<Record<string, { label: string; count: number; uri: string }[]>> {
  const { criteria: filters } = buildFilterCriteria(opts);
  const query = (opts.query ?? '').trim();
  const criteria: SearchCriterion[] = query
    ? [{ property: 'ngsearchword', values: [query] }, ...filters]
    : (filters.length ? filters : [{ property: 'ngsearchword', values: ['*'] }]);
  const resp = await ngsearch(criteria, 'FILES', 1, 0, undefined, FACET_PROPERTIES).catch(() => null);
  return resp ? resolveFacetCounts(resp.facets) : {};
}
