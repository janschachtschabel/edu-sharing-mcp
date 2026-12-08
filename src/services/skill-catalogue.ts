/**
 * services/skill-catalogue.ts – what makes a record a skill, and how a skills
 * collection is enumerated.
 *
 * Split out of `skills.ts` when that file passed 300 lines. The seam is real:
 * this module follows how the REPOSITORY behaves — which field marks a skill,
 * what a collection listing costs, where a walk has to stop — while `skills.ts`
 * follows the skill contract (what a search returns, how it ranks, what
 * `get_skill` hands over). The same split `collection-traversal.ts` was
 * extracted for: a bounded traversal is an algorithm, not a tool's schema.
 */

import type { EduNode } from '../repo/repo-api.js';
import { DISPLAY_PROPS, getChildCollections, getCollectionContents } from '../repo/repo-api.js';
import { skillMarker } from '../profile/profile.js';
import { mapPool } from '../server/concurrency.js';
import { log } from '../server/logger.js';

/**
 * What marks a record as a skill and a document as a skill REGISTRY: a property
 * carrying a marker value, both named by the profile (`skills`). An instance
 * whose profile has no `skills` block has no skills, and every lookup below
 * answers "none" without asking the repository.
 *
 * Three measurements on WirLernenOnline shaped the WLO profile's values, and
 * they bind any profile that copies its pattern. (1) The marker is the FULL
 * vocabulary URI: the short form is not indexed (2026-08-08, `ai_prompt` alone
 * matched 0). (2) The index takes a value the metadata set does not list yet —
 * `ai_skill` was absent from staging's `mds_oeh` dropdown and still re-indexed
 * 28 records within ~45 s (2026-08-12). (3) Skill and registry need DIFFERENT
 * values: they shared one until 2026-08-12, and a registry is a prompt document
 * ABOUT skills, not a skill. Counts differ by identity (service user 31 skills
 * and 2 registries, anonymous 28 and 1), so quote the identity with a number.
 */
const MARKER = skillMarker();

/** The property that marks skills and registries; empty where the instance has none. */
export const SKILL_TYPE_PROPERTY: string = MARKER?.property ?? '';

/** The marker value of a skill record; empty where the instance has none. */
export const SKILL_CONTENT_TYPE_URI: string = MARKER?.skillValue ?? '';

/** The marker value of a registry document; empty where the instance has none. */
export const REGISTRY_CONTENT_TYPE_URI: string = MARKER?.registryValue ?? '';

/** Whether a node carries the marker `value`. Always false without a marker. */
function hasMarker(node: EduNode, value: string): boolean {
  return !!MARKER && (node.properties?.[MARKER.property]?.includes(value) ?? false);
}

/** Whether a node is a skill record. */
export function isSkillNode(node: EduNode): boolean {
  return hasMarker(node, SKILL_CONTENT_TYPE_URI);
}

/** Whether a node is a skill registry document. */
export function isRegistryNode(node: EduNode): boolean {
  return hasMarker(node, REGISTRY_CONTENT_TYPE_URI);
}

/** Whether a list of marker values names a skill — for callers holding the values, not the node. */
export function namesSkill(values: readonly string[]): boolean {
  return !!MARKER && values.includes(SKILL_CONTENT_TYPE_URI);
}

/**
 * The search criterion selecting skills (`kind: 'skill'`) or registries, or
 * `null` where the instance has none — a caller then answers "none" instead of
 * sending a criterion on an empty property name.
 */
export function markerCriterion(kind: 'skill' | 'registry'): Array<{ property: string; values: string[] }> | null {
  if (!MARKER) return null;
  return [{ property: MARKER.property, values: [kind === 'skill' ? MARKER.skillValue : MARKER.registryValue] }];
}

/**
 * Projection for skill reads: what the formatter needs, the marker property,
 * and `ccm:original` — without which a skill reached through a collection
 * looks like an original, and its companion files are never found.
 */
export const SKILL_PROPS = [...DISPLAY_PROPS, ...(MARKER ? [MARKER.property] : []), 'ccm:original'];
/**
 * How many levels BELOW the configured root the walk follows.
 *
 * The documented structure is root → skillsets → skill records (`docs/SKILLS.md`),
 * so level 1 is the last one that has to be read; level 2 is slack for a nested
 * skillset. A tree deeper than that is not a skills collection, and following it
 * is how a lookup turns into a crawl: pointed at a subject portal, the walk read
 * 30 collections and 717 records where the structure would have cost two.
 */
const SKILL_DEPTH_MAX = 2;

/** Collections one scoped walk may read — a curated skills tree is small. */
export const SKILL_VISIT_MAX = 30;
/** Page size for both listings a collection produces: its files and its sub-collections. */
const SKILL_PAGE_MAX = 50;
/** Candidates gathered before ranking. */
const SKILL_CATALOGUE_MAX = 200;
/**
 * Collections read concurrently. The walk used to be sequential, and a live run
 * over a subject portal (30 collections, two calls each) took **90 s** — past
 * any client's patience for one tool call. Per level the reads are independent,
 * so they belong in a pool.
 */
const SKILL_POOL = 10;

/**
 * Breadth-first walk of a skills root: its own file children plus those of its
 * skillset sub-collections, filtered to actual skills.
 *
 * `collectRecursiveContents` is deliberately not reused — it stops once it has
 * gathered its row target, which with a filter applied afterwards would return
 * an arbitrary window that may hold no skills at all, and its fixed projection
 * carries no `ccm:oeh_extendedType` to filter on.
 */
export async function collectSkillNodes(rootId: string, includeSubcollections: boolean): Promise<EduNode[]> {
  const visited = new Set<string>([rootId]);
  const found: EduNode[] = [];
  let candidates = 0;
  let level = [rootId];
  let depth = 0;
  let skipped = 0;   // sub-collections the visit cap refused
  let failed = 0;    // collections whose read threw
  let read = 0;      // collections successfully read

  while (level.length && depth <= SKILL_DEPTH_MAX && found.length < SKILL_CATALOGUE_MAX) {
    // A collection's files and its sub-collections are two independent reads,
    // and the collections of one level are independent of each other. Restricted
    // to one collection, the sub-collection listing is not requested at all —
    // "the skills of THIS topic" is one call, and it should cost one.
    const results = await mapPool(level, SKILL_POOL, async (id) => Promise.all([
      getCollectionContents(id, 'files', SKILL_PAGE_MAX, 0, SKILL_PROPS),
      includeSubcollections
        ? getChildCollections(id, SKILL_PAGE_MAX, 0, ['sys:node-uuid'])
        : Promise.resolve([] as EduNode[]),
    ]));

    const next: string[] = [];
    for (const result of results) {
      if (!result) { failed += 1; continue; }   // mapPool nulls a failed collection
      read += 1;
      const [listing, subs] = result;
      candidates += listing.nodes.length;
      for (const n of listing.nodes) {
        if (isSkillNode(n)) found.push(n);
      }
      for (const sub of subs) {
        const subId = sub.ref?.id ?? sub.properties?.['sys:node-uuid']?.[0];
        if (!subId || visited.has(subId)) continue;
        // Claimed at scheduling time, so the cap bounds what is READ rather than
        // what was queued — two parents sharing a child enqueue it once.
        if (visited.size >= SKILL_VISIT_MAX) { skipped += 1; continue; }
        visited.add(subId);
        next.push(subId);
      }
    }
    level = next;
    depth += 1;
  }

  // Nothing readable at all is a statement about the SERVER, and returning []
  // would turn it into a statement about the catalogue ("no skills here"). Same
  // reasoning as `getCollectionContents`, which throws rather than degrading.
  if (read === 0 && failed > 0) {
    throw new Error(`Die Sammlung ${rootId} ist derzeit nicht abrufbar.`);
  }

  // Any bound biting means the listing is incomplete, and silence would present
  // it as the whole catalogue. `skipped` matters on its own: the visit cap can
  // refuse every child of the LAST level read, which leaves no next level and
  // therefore no other trace.
  if (level.length || skipped > 0 || failed > 0) {
    log.warn('skills: the subtree could not be read completely — listing may be incomplete', {
      rootId, collectionsRead: read, notVisited: skipped + level.length, unreadable: failed,
      depthReached: depth, depthMax: SKILL_DEPTH_MAX, visitMax: SKILL_VISIT_MAX,
    });
  }

  // An empty answer over a non-empty subtree is almost always missing metadata
  // rather than an empty collection — say so, or the operator sees "no skills"
  // and has nothing to look at.
  if (!found.length && candidates > 0) {
    log.warn('skills: the collection subtree holds content, but none of it is marked as a skill', {
      rootId, candidates, expected: SKILL_CONTENT_TYPE_URI,
    });
  }
  return found;
}
