/**
 * services/write/collection-tree-bulk.ts – creating a collection subtree with
 * the repository's tree endpoint (`POST …/collections/-home-/{parent}/tree`),
 * where the instance has one.
 *
 * The endpoint creates a whole subtree in ONE request and ONE transaction: any
 * failure rolls everything back, so an answer is either "the whole subtree
 * exists" or "nothing was created". Measured against a 12.0 backend:
 *
 * - it is there when `GET …/-root-/tree` answers 400 and absent when it answers
 *   404 (`treeEndpointAvailable`, `services/repo-features.ts`);
 * - a child does NOT inherit its parent's scope — a child sent without one is
 *   private under a public parent — so the scope travels on EVERY node;
 * - an unknown property is dropped in silence under `obeyMds` (the default) and
 *   a vocabulary value outside its vocabulary is stored unchecked, so values are
 *   validated before sending and the read-back compares what landed;
 * - `order=true` stores an explicit position on every child it creates.
 *
 * The module knows the endpoint and how a subtree maps onto it. Which steps of
 * a plan use it is `treeStep`'s business (`collection-tree.ts`).
 */

import { BASE_URL, COLLECTION_TYPE } from '../../repo/repo-config.js';
import { repoFetch, HEADERS } from '../../repo/repo-fetch.js';
import { readJson } from '../../repo/read-json.js';
import { wroteNothing } from '../../repo/upstream-error.js';
import { collectionTitleFromProperties } from '../../nodes/node-match.js';
import { log } from '../../server/logger.js';
import { failureCode } from '../failure-code.js';
import { collectionMismatch, newCollectionScope, type CollectionFields } from './collections.js';
import { failureDetail } from './nodes.js';
import { normTitle } from './collection-children.js';
import type { ItemState } from './plan-runner.js';
import type { TreeItem } from './collection-tree.js';

/** Budget of one tree request: 251 nodes took 8.5 s against a local backend, and the work finishes whether or not we wait. */
export const TREE_POST_TIMEOUT_MS = 60_000;

/** The fields of one plan item as the single-collection path writes and reads them. */
export function treeItemFields(item: TreeItem): CollectionFields {
  return {
    title: item.title,
    ...(item.description ? { description: item.description } : {}),
    ...(item.extra ? { extra: item.extra } : {}),
  };
}

const treeUrl = (collection: string, query = '') =>
  `${BASE_URL}/collection/v1/collections/-home-/${encodeURIComponent(collection)}/tree${query}`;

// ── grouping ────────────────────────────────────────────────────────────────

/** One subtree of NEW collections that goes to the repository as one request. */
export interface TreeGroup {
  /** The topmost new item; its parent exists already (or is the tool's own parent collection). */
  root: TreeItem;
  /** Every item of the subtree, the root first, parents before their children. */
  items: TreeItem[];
  /** Levels below the root. */
  depth: number;
}

/**
 * Split a plan (parents before children) into subtrees of new items. A group
 * starts at a new item whose parent is no new item — the parent is the tool's
 * root or a collection that exists — and never spans an item in `existing`: an
 * existing collection is taken as it is and what hangs below it is a group of
 * its own.
 */
export function groupItems(items: readonly TreeItem[], existing: ReadonlySet<string>): TreeGroup[] {
  const groups: TreeGroup[] = [];
  const groupOf = new Map<string, TreeGroup>();
  const depthOf = new Map<string, number>();
  for (const item of items) {
    if (existing.has(item.key)) continue;
    const parentGroup = item.after ? groupOf.get(item.after) : undefined;
    if (parentGroup) {
      parentGroup.items.push(item);
      groupOf.set(item.key, parentGroup);
      const depth = (depthOf.get(item.after!) ?? 0) + 1;
      depthOf.set(item.key, depth);
      parentGroup.depth = Math.max(parentGroup.depth, depth);
    } else {
      const group: TreeGroup = { root: item, items: [item], depth: 0 };
      groups.push(group);
      groupOf.set(item.key, group);
      depthOf.set(item.key, 0);
    }
  }
  return groups;
}

// ── the request ─────────────────────────────────────────────────────────────

/** One node of the request body (`CollectionTreeNode`). */
export interface TreeBodyNode {
  title: string;
  description?: string;
  type: string;
  scope: string;
  properties: Record<string, string[]>;
  children: TreeBodyNode[];
}

/**
 * The request body of a group. `scope` is written on every node because the
 * endpoint does not inherit it. `cm:title` travels beside the top-level title
 * as the single-collection body does; the other properties are the validated
 * `extra` and nothing else. Children stand in plan order, which `order=true`
 * turns into stored positions.
 */
export function bulkBody(group: TreeGroup, scope: string): TreeBodyNode {
  const nodes = new Map<string, TreeBodyNode>();
  for (const item of group.items) {
    const node: TreeBodyNode = {
      title: item.title,
      ...(item.description ? { description: item.description } : {}),
      type: COLLECTION_TYPE,
      scope,
      properties: { 'cm:title': [item.title], ...(item.extra ?? {}) },
      children: [],
    };
    nodes.set(item.key, node);
    if (item !== group.root) nodes.get(item.after!)!.children.push(node);
  }
  return nodes.get(group.root.key)!;
}

// ── reading the answer ──────────────────────────────────────────────────────

/** One node of an answer (`CollectionTreeEntry`) — only what is read. */
interface TreeEntry {
  collection?: { ref?: { id?: string }; properties?: Record<string, string[]>; collection?: { scope?: string | null } };
  children?: TreeEntry[];
}

/** The collection of an entry in the shape `collectionMismatch` reads. */
function asNode(entry: TreeEntry): { properties?: Record<string, string[]>; collection?: { scope?: string | null } } {
  return { properties: entry.collection?.properties, collection: entry.collection?.collection };
}

const titleOf = (entry: TreeEntry) => collectionTitleFromProperties(entry.collection?.properties) || '';

/**
 * Lay the items of a group onto an answer by title path: an item's entry is the
 * child of its parent's entry whose title is the item's. Sibling titles are
 * unique (`flattenTree` refuses the rest), so the match is exact; an item with
 * no entry is simply absent from the result.
 */
function matchEntries(group: TreeGroup, rootEntry: TreeEntry): Map<string, TreeEntry> {
  const found = new Map<string, TreeEntry>([[group.root.key, rootEntry]]);
  for (const item of group.items) {
    if (item === group.root) continue;
    const parent = found.get(item.after!);
    const entry = parent?.children?.find(c => normTitle(titleOf(c)) === normTitle(item.title));
    if (entry) found.set(item.key, entry);
  }
  return found;
}

const idOf = (entry: TreeEntry) => entry.collection?.ref?.id;

/** Read a subtree: its root and the levels below, with every property. Null when it could not be read. */
async function readTree(rootId: string, depth: number): Promise<TreeEntry | null> {
  try {
    const res = await repoFetch(treeUrl(rootId, `?maxDepth=${depth}&maxItems=500&propertyFilter=-all-`), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await readJson<TreeEntry>(res, 'readCollectionTree');
    return idOf(body ?? {}) ? body : null;
  } catch {
    return null;
  }
}

/**
 * The state of every item of a group, from the ids the repository answered
 * with and a read-back of what it stored. An item that exists but is not as
 * sent is `unverified` — never `failed`, it is there — with the mismatch in the
 * log; a read-back that did not answer leaves every item `unverified`.
 */
function statesOf(
  group: TreeGroup, ids: Map<string, string>, read: Map<string, TreeEntry> | null, scope: string,
): Map<string, ItemState> {
  const states = new Map<string, ItemState>();
  for (const item of group.items) {
    const nodeId = ids.get(item.key);
    if (!nodeId) continue;
    const entry = read?.get(item.key);
    if (!entry) {
      states.set(item.key, { status: 'unverified', nodeId, code: 'unverified' });
      continue;
    }
    const missing = collectionMismatch(asNode(entry), treeItemFields(item), scope);
    if (missing.length === 0) {
      states.set(item.key, { status: 'created', nodeId });
      continue;
    }
    log.warn('collection tree: created, not fully confirmed', { path: item.key, nodeId, detail: missing.join(', ') });
    states.set(item.key, { status: 'unverified', nodeId, code: 'not_visible' });
  }
  return states;
}

const idsOf = (entries: Map<string, TreeEntry>) =>
  new Map([...entries].flatMap(([key, entry]) => (idOf(entry) ? [[key, idOf(entry)!] as const] : [])));

// ── the two operations ──────────────────────────────────────────────────────

export type GroupOutcome =
  /** The subtree exists; a state for every item the repository showed. */
  | { kind: 'done'; states: Map<string, ItemState> }
  /** The repository said no and created nothing (a 4xx other than 429). */
  | { kind: 'refused'; code: string }
  /** No verdict: the subtree may or may not exist. The next call looks under the parent first. */
  | { kind: 'open'; code: string };

/**
 * Create a group below `parentId`, then read it back in one request.
 *
 * Throws what `repoFetch` throws (a timeout, a connection that never opened):
 * the caller tells "never sent" from "outcome open" the way every write step
 * does. An answer without a readable body is open, not failed — the request was
 * accepted, so the subtree may exist.
 */
export async function createGroup(parentId: string, group: TreeGroup): Promise<GroupOutcome> {
  const scope = await newCollectionScope(parentId);
  const res = await repoFetch(treeUrl(parentId, '?order=true'), {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify(bulkBody(group, scope)),
    signal: AbortSignal.timeout(TREE_POST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const status = res.status;
    log.warn('collection tree: the repository refused a subtree', { path: group.root.key, status, detail: await failureDetail(res) });
    return wroteNothing(status) ? { kind: 'refused', code: failureCode(`HTTP ${status}`) } : { kind: 'open', code: failureCode(`HTTP ${status}`) };
  }
  const created = await readJson<TreeEntry>(res, 'createCollectionTree');
  const rootId = created ? idOf(created) : undefined;
  if (!created || !rootId) return { kind: 'open', code: 'upstream_error' };
  log.info('collection subtree created', { parent: parentId, root: rootId, nodes: group.items.length });

  const posted = idsOf(matchEntries(group, created));
  const tree = await readTree(rootId, group.depth);
  const read = tree ? matchEntries(group, tree) : null;
  return { kind: 'done', states: statesOf(group, posted, read, scope) };
}

/**
 * The state of a group that already exists, found under `rootId`: the subtree is
 * read once and every item is compared with what was asked for. Null when the
 * read did not answer. Items the repository does not show are left out of the
 * result.
 */
export async function resolveGroup(rootId: string, group: TreeGroup, parentId: string): Promise<Map<string, ItemState> | null> {
  const tree = await readTree(rootId, group.depth);
  if (!tree) return null;
  const read = matchEntries(group, tree);
  return statesOf(group, idsOf(read), read, await newCollectionScope(parentId));
}
