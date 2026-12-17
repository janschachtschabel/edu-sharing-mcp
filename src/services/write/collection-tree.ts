/**
 * services/write/collection-tree.ts – a whole collection tree as ONE plan.
 *
 * Three parts, each a rule:
 *
 * - `flattenTree` turns the nested input into plan steps, top-down, keyed by
 *   their title PATH ("Optik/Linsen"). Two
 *   siblings whose titles differ only in case or spacing are refused: `merge`
 *   would map both onto one collection, and the person approved two.
 * - `findExisting` is the preview's walk for `merge`: it lists the children of
 *   every collection that already exists along the tree, and only those — a
 *   branch that will be created has nothing below it yet.
 * - `treeStep` is one step of the run. Before it creates, it checks the
 *   parent's children when the step could already exist: under a collection
 *   that was there before, or after an earlier attempt whose answer never came
 *   (an abort hits the response, not the work — measured). That
 *   check is what makes a re-presented key harmless.
 *
 *   Where the repository has the tree endpoint, the step of a subtree's root
 *   creates the whole subtree of NEW collections in one atomic request
 *   (`collection-tree-bulk.ts`) and the steps below it report what that request
 *   made; everywhere else each collection is created on its own.
 */

import { isFetchFailedMessage } from '../../server/accident.js';
import { mapPool } from '../../server/concurrency.js';
import { log } from '../../server/logger.js';
import { wroteNothing } from '../../repo/upstream-error.js';
import { writeProperty } from '../../profile/profile.js';
import { completeCollection, createCollection } from './collections.js';
import {
  createGroup, groupItems, resolveGroup, treeItemFields, type TreeGroup,
} from './collection-tree-bulk.js';
import { treeEndpointAvailable } from '../repo-features.js';
import { validateField } from './fields.js';
import { listOrderChildren, setCollectionOrder } from './collection-order.js';
import { failureCode, isOutcomeOpen } from '../failure-code.js';
import { normTitle, subCollectionsByTitle } from './collection-children.js';
import type { ItemState, PlanItem, Step, StoredPlan } from './plan-runner.js';

/** The most nodes one tree may have; real trees run to 30–120. */
export const TREE_MAX_NODES = 250;

/** The metadata a node of the tree may carry beside title and description. */
export interface TreeMetadata {
  discipline?: string | string[];
  educationalContext?: string | string[];
  keywords?: string[];
}

export interface TreeInput extends TreeMetadata { title: string; description?: string; children?: TreeInput[] }

export interface TreeItem extends PlanItem {
  title: string;
  description?: string;
  /** Validated properties written beside the description: what is SENT. */
  extra?: Record<string, string[]>;
}

/** The most levels a tree may have. */
export const TREE_MAX_DEPTH = 4;

/**
 * Parameter → property: the same three the batch metadata tool writes on a
 * collection. The two dimensions come from the profile; one the profile cannot
 * write has no entry, and a value given for it is refused by the tool.
 */
function treeFields(): Array<[keyof TreeMetadata, string]> {
  const fields: Array<[keyof TreeMetadata, string | undefined]> = [
    ['discipline', writeProperty('discipline')],
    ['educationalContext', writeProperty('educationalContext')],
    ['keywords', 'cclom:general_keyword'],
  ];
  return fields.filter((f): f is [keyof TreeMetadata, string] => Boolean(f[1]));
}

export type OnExisting = 'merge' | 'fail';

/** A refused vocabulary value of the tree, with the entries near it — what a program reads to choose again. */
export interface TreeCandidates { field: string; value: string; suggestions: string[] }

/**
 * `shared` applies to every node; a node that names a field itself REPLACES the
 * shared value of that field (it does not add to it) — the rule the shared
 * filters of the many-search follow. Vocabulary values resolve by name, alias
 * or URI only, like every write (`validateField`).
 */
export function flattenTree(
  tree: TreeInput[], shared: TreeMetadata = {},
): { ok: true; items: TreeItem[] } | { ok: false; reasons: string[]; candidates: TreeCandidates[] } {
  const items: TreeItem[] = [];
  const reasons: string[] = [];
  const candidates: TreeCandidates[] = [];
  const keys = new Set<string>();
  // One validation per distinct value: a shared subject is checked once, not per node.
  const validated = new Map<string, Record<string, string[]> | null>();
  const extraOf = (node: TreeMetadata, where: string): Record<string, string[]> => {
    const extra: Record<string, string[]> = {};
    for (const [param, property] of treeFields()) {
      const raw = node[param] ?? shared[param];
      if (raw === undefined) continue;
      const input = (Array.isArray(raw) ? raw : [raw]).map(String);
      if (input.length === 0) continue; // an empty list on a node switches the shared value off
      const cacheKey = `${property}\u0000${input.join('\u0000')}`;
      let known = validated.get(cacheKey);
      if (known === undefined) {
        const result = validateField(property, input);
        if (result.ok) {
          known = { [property]: result.values };
        } else {
          known = null;
          // A shared value is not the first node's mistake.
          reasons.push(`${node[param] === undefined ? 'shared' : where}: ${result.reason}`);
          for (const r of result.refused ?? []) if (r.suggestions.length) candidates.push({ field: param, ...r });
        }
        validated.set(cacheKey, known);
      }
      if (known) Object.assign(extra, known);
    }
    return extra;
  };
  // Breadth-first, so the plan's order IS the order of creation: a parent
  // always precedes its children.
  let level: Array<{ node: TreeInput; parent?: string }> = tree.map(node => ({ node }));
  let depth = 0;
  while (level.length) {
    depth += 1;
    if (depth > TREE_MAX_DEPTH) {
      reasons.push(`Der Baum hat mehr als ${TREE_MAX_DEPTH} Ebenen.`);
      break;
    }
    const next: typeof level = [];
    const siblings = new Map<string, Set<string>>();
    for (const { node, parent } of level) {
      const title = node.title.trim();
      if (!title) {
        reasons.push(`Ein Knoten ${parent ? `unter „${parent}“ ` : ''}hat keinen Titel.`);
        continue;
      }
      const seen = siblings.get(parent ?? '') ?? new Set<string>();
      siblings.set(parent ?? '', seen);
      if (seen.has(normTitle(title))) {
        reasons.push(`„${title}“ steht zweimal unter ${parent ? `„${parent}“` : 'der Elternsammlung'} — bei gleichem Titel `
          + 'wären es dieselbe Sammlung.');
        continue;
      }
      seen.add(normTitle(title));
      const key = parent ? `${parent}/${title}` : title;
      if (keys.has(key)) {
        reasons.push(`Der Pfad „${key}“ kommt zweimal vor (ein Titel enthält „/“).`);
        continue;
      }
      keys.add(key);
      const description = node.description?.trim();
      const extra = extraOf(node, `„${key}“`);
      items.push({
        key, title, ...(parent ? { after: parent } : {}), ...(description ? { description } : {}),
        ...(Object.keys(extra).length ? { extra } : {}),
      });
      for (const child of node.children ?? []) next.push({ node: child, parent: key });
    }
    level = next;
  }
  if (items.length > TREE_MAX_NODES) reasons.push(`Der Baum hat ${items.length} Knoten, höchstens ${TREE_MAX_NODES} sind möglich.`);
  return reasons.length ? { ok: false, reasons, candidates } : { ok: true, items };
}

/**
 * Which plan steps already exist? Walks only below collections that exist.
 * `unreadable` names the collection whose listing failed — the preview refuses
 * then, because "anlegen" over a branch nobody could look into may be a duplicate.
 */
export async function findExisting(
  rootId: string,
  items: TreeItem[],
): Promise<{ ok: true; existing: Map<string, string> } | { ok: false; unreadable: string }> {
  const existing = new Map<string, string>();
  const parentIdOf = (item: TreeItem) => (item.after ? existing.get(item.after) : rootId);
  const pending = new Set(items.map(i => i.key));
  for (;;) {
    // The items whose parent's existence is now decided and exists.
    const ready = items.filter(i => pending.has(i.key) && (!i.after || !pending.has(i.after)));
    if (!ready.length) return { ok: true, existing };
    for (const i of ready) pending.delete(i.key);
    const parents = [...new Set(ready.map(parentIdOf).filter((id): id is string => Boolean(id)))];
    const listings = new Map<string, Map<string, string> | null>();
    await mapPool(parents, 4, async id => { listings.set(id, await subCollectionsByTitle(id)); return null; });
    for (const item of ready) {
      const parentId = parentIdOf(item);
      if (!parentId) continue; // below a collection that will be created
      const listing = listings.get(parentId);
      if (!listing) return { ok: false, unreadable: parentId };
      const found = listing.get(normTitle(item.title));
      if (found) existing.set(item.key, found);
    }
  }
}

/**
 * One step of a run. `listing` is per RUN: siblings share their parent's
 * listing, and a later run lists afresh, which is what finds a collection whose
 * creation timed out last time.
 *
 * Creates under the SAME parent run one at a time (`lane`). Measured on staging: siblings created at once fail with HTTP 500
 * "ConcurrencyFailureException: Acl…" in 17 of 24 cases — and every one of them
 * exists afterwards. Under DIFFERENT parents, 12 of 12 parallel creates
 * succeeded, so the pool still works across branches.
 */
const fieldsOf = treeItemFields;

export function treeStep(rootId: string, plan: StoredPlan<TreeItem>, onExisting: OnExisting): Step<TreeItem> {
  const listings = new Map<string, Promise<Map<string, string> | null>>();
  const listing = (id: string) => {
    let p = listings.get(id);
    if (!p) { p = subCollectionsByTitle(id); listings.set(id, p); }
    return p;
  };
  const lanes = new Map<string, Promise<unknown>>();
  const lane = <T>(parentId: string, fn: () => Promise<T>): Promise<T> => {
    const run = (lanes.get(parentId) ?? Promise.resolve()).then(fn, fn);
    lanes.set(parentId, run.catch(() => undefined));
    return run;
  };
  /**
   * The sequence of the tree is the sequence of its input —
   * said explicitly, not left to the moment each create happened to land: a
   * retried step is created late. Run by the LAST step of a parent's children:
   * the collections this plan created go behind those that were there, in the
   * order of the plan. `/order` takes ALL children, or two end on one position.
   * A failure never undoes a create: the step keeps its status and says
   * `order_not_set`.
   */
  const withOrder = async (item: TreeItem, parentId: string, state: ItemState): Promise<ItemState> => {
    // Whatever THIS step came to: the level is ordered once no sibling is open,
    // so a step that failed last still leaves its finished siblings ordered.
    if (state.status === 'pending') return state;
    const siblings = plan.items.filter(i => i.after === item.after);
    if (siblings.length < 2) return state;
    const states = siblings.map(s => (s.key === item.key ? state : plan.state.get(s.key)));
    if (states.some(s => !s || s.status === 'pending')) return state;
    const created = states.filter(s => s && (s.status === 'created' || s.status === 'unverified') && s.nodeId).map(s => s!.nodeId!);
    if (!created.length) return state;
    try {
      const outcome = await lane(parentId, async () => {
        const now = await listOrderChildren(parentId, 'collections');
        if (typeof now === 'string') return { status: 'unverified' as const, detail: now };
        const mine = new Set(created);
        const wanted = [...now.filter(c => !mine.has(c.id)).map(c => c.id), ...created.filter(id => now.some(c => c.id === id))];
        if (now.every((c, i) => c.id === wanted[i]) && now.every(c => c.hasPosition)) return { status: 'ok' as const };
        return setCollectionOrder(parentId, 'collections', wanted);
      });
      if (outcome.status === 'ok') return state;
      log.warn('collection tree: the order of a level could not be set', { parentId, detail: 'detail' in outcome ? outcome.detail : undefined });
    } catch (err) {
      log.warn('collection tree: the order of a level could not be set', { parentId, error: err instanceof Error ? err.message : String(err) });
    }
    // Said on a step whose collection is there; a failed step keeps its own code.
    return ORDERED.has(state.status) ? { ...state, code: state.code ?? 'order_not_set' } : state;
  };
  let available: Promise<boolean> | undefined;
  const bulkAvailable = () => (available ??= treeEndpointAvailable());
  const rootParent = (g: TreeGroup) => (g.root.after ? plan.state.get(g.root.after)?.nodeId : rootId);
  /**
   * The subtrees of new items that one request each can create. Decided once
   * per run from the states at its start: what the preview found is `existing`
   * and ends a subtree.
   */
  let groups: Map<string, TreeGroup> | undefined;
  const groupOf = (item: TreeItem): TreeGroup | undefined => {
    if (!groups) {
      const existing = new Set(plan.items.filter(i => plan.state.get(i.key)?.status === 'existing').map(i => i.key));
      groups = new Map(groupItems(plan.items, existing).flatMap(g => g.items.map(i => [i.key, g] as const)));
    }
    return groups.get(item.key);
  };
  /**
   * Per subtree, once. `states`: what became of its items. `alone`: the root's
   * own answer — the steps below it, if they run at all, create their
   * collections one at a time. `unread`: nothing could be learned, and every
   * step of the subtree stays open.
   */
  type GroupResult = { kind: 'states'; states: Map<string, ItemState> } | { kind: 'alone'; root: ItemState } | { kind: 'unread' };
  const unreadState: ItemState = { status: 'pending', code: 'not_checked' };
  const groupRuns = new Map<string, Promise<GroupResult>>();
  const once = (group: TreeGroup, make: () => Promise<GroupResult>): Promise<GroupResult> => {
    let p = groupRuns.get(group.root.key);
    if (!p) { p = make(); groupRuns.set(group.root.key, p); }
    return p;
  };
  /**
   * A step below a subtree's root. Normally the root's step has run in this
   * call and left the result in `groupRuns`; a continuation call starts without
   * it, and the subtree is then read from the repository under the root an
   * earlier call created. An item of a created subtree that the read does not
   * show stays open: the subtree was created whole, so creating that item on its
   * own would make a second one. Only a root that was NOT created as a subtree
   * (`alone`) leaves its descendants to the node-by-node step (`undefined`).
   */
  const belowRoot = async (item: TreeItem, group: TreeGroup, parentOfRoot: string | undefined): Promise<ItemState | undefined> => {
    const result = await once(group, async (): Promise<GroupResult> => {
      const root = plan.state.get(group.root.key);
      if (!root?.nodeId || (root.status !== 'created' && root.status !== 'unverified') || !parentOfRoot) return { kind: 'alone', root: root ?? unreadState };
      const states = await resolveGroup(root.nodeId, group, parentOfRoot);
      return states ? { kind: 'states', states } : { kind: 'unread' };
    });
    if (result.kind === 'unread') return unreadState;
    return result.kind === 'states' ? (result.states.get(item.key) ?? unreadState) : undefined;
  };
  /**
   * The step of a subtree's root: create the whole subtree in one request, or —
   * when an earlier attempt of ours is under the parent already — read it.
   */
  const bulkRoot = async (item: TreeItem, group: TreeGroup, parentId: string): Promise<ItemState> => {
    const own = plan.state.get(item.key);
    const result = await once(group, async (): Promise<GroupResult> => {
      try {
        const children = await listing(parentId);
        if (!children) return { kind: 'unread' };
        const found = children.get(normTitle(item.title));
        if (found) {
          // A subtree is created whole or not at all, so a root of our own earlier
          // attempt means every collection below it exists too.
          if (own?.code) {
            const states = await resolveGroup(found, group, parentId);
            return states?.has(item.key) ? { kind: 'states', states } : { kind: 'unread' };
          }
          return { kind: 'alone', root: onExisting === 'fail' ? { status: 'failed', nodeId: found, code: 'exists' } : { status: 'existing', nodeId: found } };
        }
        const outcome = await lane(parentId, () => createGroup(parentId, group));
        if (outcome.kind === 'done') return { kind: 'states', states: outcome.states };
        log.warn('collection tree step failed', { path: item.key, code: outcome.code, kind: outcome.kind });
        return { kind: 'alone', root: outcome.kind === 'refused'
          ? { status: 'failed', code: outcome.code, outcomeOpen: false }
          : { status: 'pending', code: outcome.code } };
      } catch (err) {
        if (isOutcomeOpen(err)) return { kind: 'alone', root: { status: 'pending', code: 'timeout' } };
        log.warn('collection tree step failed', { path: item.key, error: err instanceof Error ? err.message : String(err) });
        // As in the node-by-node step: a `fetch failed` proves the request never
        // left; with no earlier attempt of ours nothing can exist.
        const neverSent = err instanceof Error && isFetchFailedMessage(err.message);
        return { kind: 'alone', root: neverSent && !own?.code
          ? { status: 'failed', code: failureCode(err), outcomeOpen: false }
          : { status: 'pending', code: failureCode(err) } };
      }
    });
    if (result.kind === 'unread') return unreadState;
    return result.kind === 'alone' ? result.root : (result.states.get(item.key) ?? unreadState);
  };
  const run: Step<TreeItem> = async (item, before) => {
    const parentId = item.after ? before?.nodeId : rootId;
    if (!parentId) return { status: 'failed', code: 'parent_failed' };
    const own = plan.state.get(item.key);
    // A collection this plan just created has only what this plan put there;
    // nothing below it can exist unless a step of ours was attempted before.
    const mayExist = !item.after || before?.status !== 'created' || Boolean(own?.code);
    try {
      if (mayExist) {
        const children = await listing(parentId);
        if (!children) return { status: 'pending', code: 'not_checked' };
        const found = children.get(normTitle(item.title));
        if (found) {
          // Our own earlier, unanswered attempt is not a conflict.
          if (onExisting === 'fail' && !own?.code) return { status: 'failed', nodeId: found, code: 'exists' };
          // …and it is not "existing" either: that create never reached the part
          // that writes description and metadata. Finish it, and say what landed.
          if (own?.code && (item.description || item.extra)) {
            const check = await completeCollection(found, fieldsOf(item));
            if (check.status !== 'ok') log.warn('collection tree: a landed create is not fully confirmed', { path: item.key, nodeId: found, detail: check.detail });
            return check.status === 'ok' ? { status: 'created', nodeId: found } : { status: 'unverified', nodeId: found, code: check.status };
          }
          return { status: 'existing', nodeId: found };
        }
      }
      const result = await lane(parentId, () => createCollection(parentId, fieldsOf(item)));
      if (result.status === 'failed') {
        log.warn('collection tree step failed', { path: item.key, detail: result.detail });
        // A refused create is not proof that nothing exists: the lock above
        // covers OUR creates, not someone else's under the same parent, and that
        // collision answers 500 while creating. So look before saying "failed".
        const listing = await subCollectionsByTitle(parentId);
        // A listing that did not answer is no proof either way — and "failed"
        // over a collection that exists is how a second one gets created. The
        // step stays open; the next call looks again (bounded by `MAX_OPEN_TRIES`).
        if (!listing) return { status: 'pending', code: 'not_checked' };
        const landed = listing.get(normTitle(item.title));
        if (landed) return { status: 'unverified', nodeId: landed, code: 'upstream_error' };
        // The repository's own "no" (a 4xx other than 429) created nothing and
        // says so. A 5xx, a 429 or an accepted answer without an id (no status)
        // is no verdict — a proxy answers 502 while the create lands a moment
        // AFTER the look above. The step then stays open WITH its code: the code
        // is what makes the next call look for the title under the parent
        // (`mayExist`) before it creates again; `MAX_OPEN_TRIES` ends it as
        // failed-and-open. The code is read from the STATUS, not from the
        // repository's text.
        const status = result.httpStatus ?? 0;
        return wroteNothing(status)
          ? { status: 'failed', code: failureCode(`HTTP ${status}`), outcomeOpen: false }
          : { status: 'pending', code: status ? failureCode(`HTTP ${status}`) : 'upstream_error' };
      }
      if (result.check.status === 'ok') return { status: 'created', nodeId: result.nodeId };
      // WHICH field did not land is in the detail; the code alone is not actionable.
      log.warn('collection tree: created, not fully confirmed', { path: item.key, nodeId: result.nodeId, detail: result.check.detail });
      return { status: 'unverified', nodeId: result.nodeId, code: result.check.status };
    } catch (err) {
      // Open, not failed: the next call looks before it creates again.
      if (isOutcomeOpen(err)) return { status: 'pending', code: 'timeout' } satisfies ItemState;
      log.warn('collection tree step failed', { path: item.key, error: err instanceof Error ? err.message : String(err) });
      // Not open by `isOutcomeOpen`: a `fetch failed` that reaches this line
      // proves its request never LEFT. With no earlier attempt of ours on this
      // step, nothing can exist: failed, and said so. Anything else — an earlier
      // attempt still open, or a throw nobody can place — is no proof that
      // nothing was created; the step stays open and the next call looks first.
      const neverSent = err instanceof Error && isFetchFailedMessage(err.message);
      return neverSent && !own?.code
        ? { status: 'failed', code: failureCode(err), outcomeOpen: false }
        : { status: 'pending', code: failureCode(err) };
    }
  };
  return async (item, before) => {
    const parentId = item.after ? before?.nodeId : rootId;
    // The subtree route first, where the repository has it. A collection created
    // inside a subtree stands in the request's order (`order=true`), so only the
    // level of a subtree's root — beside collections that were there — is ordered here.
    let state: ItemState | undefined;
    let ordered = false;
    const group = parentId && (await bulkAvailable()) ? groupOf(item) : undefined;
    if (group && parentId) {
      if (item.key === group.root.key) state = await bulkRoot(item, group, parentId);
      else {
        state = await belowRoot(item, group, rootParent(group));
        ordered = state !== undefined;
      }
    }
    state ??= await run(item, before);
    return parentId && !ordered ? withOrder(item, parentId, state) : state;
  };
}

/** Statuses of a step whose collection is there — the ones a level's order waits for. */
const ORDERED: ReadonlySet<string> = new Set(['created', 'existing', 'unverified']);
