/**
 * repo-node.ts – edu-sharing node endpoints + node URL builders.
 *
 * Children (files / sub-collections), single/bulk metadata, stored text and
 * anonymous file download, the parents/breadcrumb chain, and the URL builders
 * (topic-page, in-repo render, download). Uses the shared `repoFetch` +
 * `propertyFilter` helpers and config from `repo-config`.
 */

import { BASE_URL, DISPLAY_PROPS, REPOSITORY_URL, ROOT_COLLECTION_ID, appendPropertyFilter } from './repo-config.js';
import { repoFetch, logUpstreamMiss } from './repo-fetch.js';
import { readJson } from './read-json.js';
import type { SearchResponse, EduNode } from './repo-types.js';
import { log } from '../server/logger.js';
import { nodeTitle } from '../nodes/node-match.js';
import { upstreamErrorMessage } from './upstream-error.js';

/**
 * Build the topic-pages URL for a collection that has ccm:page_config_ref.
 * Returns null if pageConfigRef is falsy.
 */
export function buildTopicPageUrl(
  collectionId: string,
  pageConfigRef?: string | null,
): string | null {
  if (!pageConfigRef) return null;
  return `${REPOSITORY_URL}/components/topic-pages?collectionId=${encodeURIComponent(collectionId)}`;
}

/**
 * Build the in-repo viewer URL (``/components/render/<id>``) for a node.
 * Used by ``get_node_details`` to expose a stable permalink.
 */
export function buildRenderUrl(nodeId: string): string {
  return `${REPOSITORY_URL}/components/render/${encodeURIComponent(nodeId)}`;
}

/** The prefix edu-sharing puts in front of a node id inside a property value. */
const STORE_REF_PREFIX = 'workspace://SpacesStore/';

/** Strip the `workspace://SpacesStore/` store-ref prefix from a node reference. */
export function stripStoreRef(s: string | undefined): string {
  return (s ?? '').replace(STORE_REF_PREFIX, '');
}

/**
 * The inverse: the form a node id takes INSIDE a property value.
 *
 * Reading strips the prefix everywhere, so every id this project passes around is
 * bare — but a value written back has to carry it again (measured 2026-08-09:
 * 28/28 `ccm:page_config` documents on staging store variants as full store
 * refs). Idempotent, so a caller that already holds a ref is safe.
 */
export function toStoreRef(id: string | undefined): string {
  const bare = stripStoreRef(id);
  return bare ? `${STORE_REF_PREFIX}${bare}` : '';
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/children
 * filter: 'files' → contents, 'folders' → sub-collections, undefined → both
 */
export async function getCollectionContents(
  nodeId: string,
  filter: 'files' | 'folders' | 'both' = 'files',
  maxItems = 30,
  skipCount = 0,
  props: string[] | undefined = DISPLAY_PROPS,
  opts: {
    /** In the STORED order (see `ORDER_POSITION_PROPERTY`) instead of the order of creation. */
    stored?: boolean;
  } = {},
): Promise<SearchResponse> {
  const params = new URLSearchParams({
    maxItems: String(maxItems),
    skipCount: String(skipCount),
  });
  if (filter !== 'both') params.set('filter', filter);
  if (opts.stored) {
    params.set('sortProperties', ORDER_POSITION_PROPERTY);
    params.set('sortAscending', 'true');
  }
  appendPropertyFilter(params, props);

  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/children?${params}`;
  const res = await repoFetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(upstreamErrorMessage('getCollectionContents', res));

  // Throws rather than degrading, unlike getChildCollections below: this is the
  // PRIMARY read of a browse call, and a silently empty page is indistinguishable
  // from a genuinely empty collection.
  const data = await readJson<{ nodes?: EduNode[]; pagination?: SearchResponse['pagination'] }>(
    res, 'getCollectionContents',
  );
  if (!data) throw new Error('getCollectionContents: upstream response was not valid JSON');
  return {
    nodes: data.nodes ?? [],
    pagination: data.pagination ?? { total: 0, from: 0, count: 0 },
  };
}

/** A sub-collection listing plus whether the repository actually answered it. */
export interface ChildCollectionsResult {
  nodes: EduNode[];
  /**
   * False when the listing could not be read (non-OK status, unparseable body).
   * `nodes` is then empty for a reason that has nothing to do with the
   * collection — callers that turn emptiness into a statement must check this.
   */
  reachable: boolean;
  /**
   * The repository REFUSED the listing (401, 403, 404): not readable for this
   * login, or gone. Set only beside `reachable: false`. Unlike an outage this is
   * the answer — asking again changes nothing — so a caller that reports an
   * unread branch can say which of the two it was.
   */
  refused?: boolean;
  /** The HTTP status of a listing that did not answer (0: the body was no JSON). Absent when it answered. */
  status?: number;
  /**
   * The failure as an upstream error message (`upstreamErrorMessage` format,
   * including a `Retry-After`), for a caller that must THROW rather than
   * degrade, so its code and wait reach the answer. Set beside `reachable: false`.
   */
  detail?: string;
}

/** A collection listing the repository answered with a non-OK status. */
function unansweredListing(label: string, res: Response): ChildCollectionsResult {
  return {
    nodes: [], reachable: false, status: res.status, detail: upstreamErrorMessage(label, res),
    ...(isRefusalStatus(res.status) ? { refused: true } : {}),
  };
}

/** A collection listing whose body was no JSON: answered, but nothing learned. */
function unreadableListing(label: string): ChildCollectionsResult {
  return { nodes: [], reachable: false, status: 0, detail: `${label} failed: 0 unreadable body` };
}

/**
 * The property the repository writes on every child of a collection whose
 * order someone set. Sorting a children listing by it answers "position where
 * one is set, else the order of creation"; without the sort parameter the
 * repository lists in the order of creation and ignores a set order. A core
 * property (`ccmodel.xml`), measured on stock `-default-` and on a WLO
 * metadata set alike: a child without a position carries no such property.
 */
export const ORDER_POSITION_PROPERTY = 'ccm:collection_ordered_position';

/**
 * Statuses that are an answer rather than a failure to answer: the node is not
 * readable for this login, or does not exist.
 */
export function isRefusalStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

/**
 * The HTTP status behind an error thrown by {@link getCollectionContents}, or 0
 * when the error carries none (a timeout, an unparseable body). Read back out
 * of the message that function composes — this function sits beside it so the
 * two cannot drift apart unnoticed.
 */
export function listingFailureStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  return Number(/^getCollectionContents failed: (\d{3})\b/.exec(msg)?.[1] ?? 0);
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/children?filter=folders
 * Returns direct sub-collections of a collection node, and whether the listing
 * was readable at all. Same endpoint as getCollectionContents but with
 * filter=folders.
 */
export async function getChildCollectionsResult(
  nodeId: string,
  maxItems = 100,
  skipCount = 0,
  props: string[] | undefined = DISPLAY_PROPS,
  opts: {
    /** In the STORED order (see `ORDER_POSITION_PROPERTY`) instead of the order of creation. */
    stored?: boolean;
    /**
     * Each child WITH its position (the property is added to the projection).
     * Opt-in, so every other caller sends the request it always sent.
     */
    withPosition?: boolean;
  } = {},
): Promise<ChildCollectionsResult> {
  const params = new URLSearchParams({
    filter: 'folders',
    maxItems: String(maxItems),
    skipCount: String(skipCount),
  });
  if (opts.stored) {
    params.set('sortProperties', ORDER_POSITION_PROPERTY);
    params.set('sortAscending', 'true');
  }
  // An empty projection means `-all-`, which holds the property already.
  appendPropertyFilter(params, opts.withPosition && props?.length && !props.includes(ORDER_POSITION_PROPERTY)
    ? [...props, ORDER_POSITION_PROPERTY] : props);

  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/children?${params}`;
  const res = await repoFetch(url, { headers: { Accept: 'application/json' } });
  // Degrades to [] rather than throwing, unlike getCollectionContents above:
  // this is a secondary/navigational read whose absence must not fail the call.
  if (!res.ok) {
    logUpstreamMiss('getChildCollections', res);
    return unansweredListing('getChildCollections', res);
  }

  const data = await readJson<{ nodes?: EduNode[] }>(res, 'getChildCollections');
  // A body that is not JSON is the same class of failure as a non-OK status:
  // we did not learn what is in this collection.
  return data ? { nodes: data.nodes ?? [], reachable: true } : unreadableListing('getChildCollections');
}

/**
 * The same listing as {@link getChildCollectionsResult}, reduced to the nodes.
 *
 * Most callers only navigate and genuinely do not care why a branch is empty.
 * The two that DO care — the "no collections found" message and the per-portal
 * sub-collection count — use the result form, because an empty list from a 503
 * would otherwise be presented as a fact about the catalogue ("this portal has
 * 0 sub-collections", "try a broader term") when it is a fact about the server.
 */
export async function getChildCollections(
  nodeId: string,
  maxItems = 100,
  skipCount = 0,
  props: string[] | undefined = DISPLAY_PROPS,
): Promise<EduNode[]> {
  return (await getChildCollectionsResult(nodeId, maxItems, skipCount, props)).nodes;
}

/** Upper bound on pages read from the level-0 listing per call. */
const LEVEL0_PAGE_MAX = 10;

/**
 * GET /collection/v1/collections/-home-/-root-/children/collections?scope=EDU_ALL
 *
 * The public level-0 collections. Neither the page size nor `pagination.total`
 * is a reliable count: the repository filters by permission AFTER paging, and
 * `total` includes what the caller may not see. Measured anonymously on WLO
 * staging (2026-12-03): `total` 36, 30 visible; `maxItems=10` answered 6, and
 * `skipCount=30` answered 6 entries already on the first page. The next page
 * therefore starts after what was RETURNED, never after what was requested —
 * that can re-read entries, which the id dedupe absorbs, but never skips one.
 *
 * A failure on the first page means nothing was learned (`reachable: false`).
 * A failure on a later page keeps what was read and logs that the list is
 * partial.
 */
async function getLevel0Collections(
  maxItems: number,
  props: string[] | undefined,
): Promise<ChildCollectionsResult> {
  const seen = new Map<string, EduNode>();
  let skipCount = 0;
  for (let page = 0; page < LEVEL0_PAGE_MAX && seen.size < maxItems; page++) {
    const params = new URLSearchParams({
      scope: 'EDU_ALL',
      fetchCounts: 'false',
      maxItems: String(maxItems),
      skipCount: String(skipCount),
    });
    appendPropertyFilter(params, props);
    const url = `${BASE_URL}/collection/v1/collections/-home-/-root-/children/collections?${params}`;
    const res = await repoFetch(url, { headers: { Accept: 'application/json' } });
    const data = res.ok
      ? await readJson<{ collections?: EduNode[]; pagination?: { total?: number } }>(res, 'getLevel0Collections')
      : null;
    if (!data) {
      if (!res.ok) logUpstreamMiss('getLevel0Collections', res);
      if (page === 0) return res.ok ? unreadableListing('getLevel0Collections') : unansweredListing('getLevel0Collections', res);
      log.warn('level-0 collection listing is partial', { read: seen.size, skipCount });
      break;
    }
    const batch = data.collections ?? [];
    for (const n of batch) {
      const id = n.ref?.id;
      if (id && !seen.has(id)) seen.set(id, n);
    }
    skipCount += batch.length;
    if (batch.length === 0 || skipCount >= (data.pagination?.total ?? 0)) break;
  }
  return { nodes: [...seen.values()].slice(0, maxItems), reachable: true };
}

/**
 * The repository's top-level collections — the entry points a caller sees
 * before choosing a collection.
 *
 * `ROOT_COLLECTION_ID` set: the children of that collection. Unset: the public
 * level-0 collections from the collection API. The two are different sets on a
 * repository that groups its entry points under one parent; see
 * `ROOT_COLLECTION_ID` in `repo-config.ts`.
 */
export async function getTopLevelCollections(
  maxItems = 100,
  props: string[] | undefined = DISPLAY_PROPS,
): Promise<ChildCollectionsResult> {
  return ROOT_COLLECTION_ID
    ? getChildCollectionsResult(ROOT_COLLECTION_ID, maxItems, 0, props)
    : getLevel0Collections(maxItems, props);
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/metadata
 * Fetch metadata for a single node (FILE or COLLECTION).
 *
 * @param props optional narrow projection; omitted/empty keeps the full
 *   `-all-` set (~59 properties). Pass an explicit list on hot paths that read
 *   only a handful of fields.
 */
export async function getNodeMetadata(
  nodeId: string,
  props?: string[],
): Promise<EduNode | null> {
  return (await readNodeMetadata(nodeId, props)).node;
}

/**
 * The same read, reporting the HTTP status alongside the node.
 *
 * `null` above collapses every non-OK status into one value, so a caller that
 * turns it into a sentence can only say "not found" — and that is the one
 * answer it does not support. A record that is not public refuses its metadata
 * too (measured, see `services/content-text.ts`), so "not found" would tell a
 * teacher the material does not exist when it does; a 503 would say the same
 * about a perfectly healthy record. Use this form wherever the miss becomes
 * text. Same split as `getNodeParents` / `readNodeParents`.
 *
 * `status` is `0` when the body could not be parsed — the request succeeded but
 * we still did not learn anything.
 */
export async function readNodeMetadata(
  nodeId: string,
  props?: string[],
): Promise<{ node: EduNode | null; status: number }> {
  const params = new URLSearchParams();
  appendPropertyFilter(params, props);
  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/metadata?${params}`;
  const res = await repoFetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) { logUpstreamMiss('getNodeMetadata', res); return { node: null, status: res.status }; }
  const data = await readJson<{ node?: EduNode }>(res, 'getNodeMetadata');
  return { node: data?.node ?? null, status: data ? res.status : 0 };
}

/**
 * How many usages the repository records for a node: a reference into a
 * collection, a course, an app. `GET /usage/v1/usages/node/{id}` answers
 * `{usages: [...]}` (measured on staging 2026-11-20: `[]` for a fresh record,
 * one entry after filing it into a collection). `null` when the answer is
 * missing or not that shape — "no usages" is decided by reading, never by a
 * failed read.
 */
export async function readNodeUsageCount(nodeId: string): Promise<number | null> {
  try {
    const res = await repoFetch(`${BASE_URL}/usage/v1/usages/node/${encodeURIComponent(nodeId)}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) { logUpstreamMiss('readNodeUsageCount', res); return null; }
    const data = await readJson<{ usages?: unknown }>(res, 'readNodeUsageCount');
    return Array.isArray(data?.usages) ? data.usages.length : null;
  } catch (err) {
    log.warn('usages not readable', { nodeId, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/**
 * Fetch metadata for multiple node IDs in parallel. Works for ANY node type
 * (files, collections, widgets) — not collections specifically.
 * Uses GET /node/v1/nodes/-home-/{id}/metadata per node.
 *
 * @param props optional narrow projection, applied to EVERY request in the
 *   fan-out. Omitted keeps `-all-` (~59 properties per node), which is right
 *   when the nodes are rendered as content cards and wasteful when the caller
 *   reads one field off each — pass the list on those paths.
 */
export async function getNodesMetadata(
  nodeIds: string[],
  concurrency = 8,
  props?: string[],
): Promise<EduNode[]> {
  if (nodeIds.length === 0) return [];
  // Bounded worker pool (not raw Promise.all) so a large id list — e.g. every
  // widget node across a topic page's swimlanes — cannot open dozens–hundreds of
  // simultaneous upstream sockets. Order is preserved; failed/absent nodes drop.
  const out: (EduNode | null)[] = new Array(nodeIds.length).fill(null);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < nodeIds.length) {
      const i = next++;
      try {
        out[i] = await getNodeMetadata(nodeIds[i], props);
      } catch (err) {
        // Skip a failed node, keep the rest — but leave a trace: a thrown fetch
        // (timeout/network) would otherwise silently shrink fan-out results.
        out[i] = null;
        log.warn('getNodesMetadata item failed', {
          nodeId: nodeIds[i],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, nodeIds.length) }, () => worker()),
  );
  return out.filter((n): n is EduNode => n !== null);
}

/**
 * GET /node/v1/nodes/-home-/{nodeId}/parents
 * Returns the parent nodes (collections) of a given node.
 *
 * For collection nodes this endpoint returns the WHOLE ancestor chain in one
 * call, ordered self-first (`[self, …ancestors…, root]`) — verified live. For
 * file nodes (`ccm:io`) it can 500; then this returns `[]` (graceful).
 *
 * @param props optional narrow projection; omitted/empty keeps `-all-`. The
 *   full set is expensive here because it applies to EVERY node of the chain.
 */
export async function getNodeParents(
  nodeId: string,
  props?: string[],
): Promise<EduNode[]> {
  return (await readNodeParents(nodeId, props)).nodes;
}

/**
 * The same read, reporting whether the repository actually answered.
 *
 * The graceful `[]` above collapses "this node has no parents" and "the read
 * was refused" into one value. For a breadcrumb that is the right trade — a
 * missing crumb is cosmetic. For an answer of the form "this collection is in
 * no other collection" it is not: that is a statement about the record, and a
 * refused read must not be reported as one. Same split as
 * `getNodeTextContent` / `readNodeTextContent`.
 */
export async function readNodeParents(
  nodeId: string,
  props?: string[],
): Promise<{ ok: boolean; nodes: EduNode[]; status: number }> {
  const params = new URLSearchParams();
  appendPropertyFilter(params, props);
  const url = `${BASE_URL}/node/v1/nodes/-home-/${encodeURIComponent(nodeId)}/parents?${params}`;
  const res = await repoFetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) { logUpstreamMiss('getNodeParents', res); return { ok: false, nodes: [], status: res.status }; }
  const data = await readJson<{ nodes?: EduNode[]; parents?: EduNode[] }>(res, 'getNodeParents');
  // A 200 whose body is not JSON is not an answer either — `readJson` returns
  // null there, and claiming "no parents" from it would be the same falsehood.
  if (data === null) return { ok: false, nodes: [], status: res.status };
  return { ok: true, nodes: data.nodes ?? data.parents ?? [], status: res.status };
}

export interface BreadcrumbEntry {
  nodeId: string;
  title: string;
}

/** Best human-readable title of a node for a breadcrumb label: the shared
 * chain (node-match.ts, leaf module) with the nodeId as last resort so a
 * breadcrumb segment is never empty. */
function breadcrumbTitle(n: EduNode): string {
  return nodeTitle(n) || n.ref?.id || '';
}

/**
 * Ancestor path of a node, ordered root → node. Since edu-sharing's `/parents`
 * returns the full chain self-first in a single call, this reverses it to
 * root→node, de-duplicates (cycle guard against malformed data), and caps the
 * depth. Returns `[]` when no chain is available (e.g. file nodes, where
 * `/parents` has no meaningful result).
 */
export async function getNodeBreadcrumb(
  nodeId: string,
  maxDepth = 20,
): Promise<BreadcrumbEntry[]> {
  return (await readNodeBreadcrumb(nodeId, maxDepth)).chain;
}

/**
 * The same path, reporting whether `/parents` actually answered.
 *
 * The empty chain above is the right trade where a breadcrumb decorates a
 * record. It is not where the breadcrumb IS the answer: `get_node_breadcrumb`
 * used to explain an empty result as "probably a file node or the root", which
 * is an invented cause when the read was simply refused.
 */
export async function readNodeBreadcrumb(
  nodeId: string,
  maxDepth = 20,
): Promise<{ ok: boolean; chain: BreadcrumbEntry[]; status: number }> {
  const { ok, nodes: parents, status } = await readNodeParents(nodeId);
  const chain: BreadcrumbEntry[] = [];
  const seen = new Set<string>();
  // /parents is ordered self→root; walk it in reverse to build root→node.
  for (let i = parents.length - 1; i >= 0; i--) {
    const id = parents[i].ref?.id;
    if (!id || seen.has(id)) continue;   // cycle / malformed-data guard
    seen.add(id);
    chain.push({ nodeId: id, title: breadcrumbTitle(parents[i]) });
    if (chain.length >= maxDepth) break; // depth cap (root-most kept)
  }
  return { ok, chain, status };
}
