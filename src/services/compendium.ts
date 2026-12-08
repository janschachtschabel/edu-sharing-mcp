/**
 * services/compendium.ts – getCompendiumTexts:
 * Bulk retrieval of the FULL editorial compendium text
 * (`ccm:oeh_collection_compendium_text`) for one or more collection nodes.
 *
 * Search hits carry only the `hasCompendium` signal (2026-08-20); this is the
 * bulk delivery path behind `includeCompendium` and `/api/compendium`, and it
 * returns the untruncated text — the authoritative prose overview. One
 * projected metadata read per id (parallel, bounded), reused by REST + search
 * bundling.
 */

import { collectionTextOf } from '../profile/profile.js';
import { DISPLAY_PROPS, isRefusalStatus, readNodeMetadata, type EduNode } from '../repo/repo-api.js';
import { formatNode } from '../nodes/formatter.js';
import { mapPool } from '../server/concurrency.js';

/**
 * Why a collection could not be read: `not_found` (404, or an answered read
 * naming no node), `forbidden` (401/403 — not readable for this login), or
 * `unavailable` (an outage, a timeout, an unparseable answer).
 */
export type CompendiumUnread = 'not_found' | 'forbidden' | 'unavailable';

export interface CompendiumEntry {
  nodeId: string;
  title: string;
  compendiumText: string | null;
  /**
   * Set when the collection could not be READ, with the reason. `compendiumText:
   * null` alone then says nothing: "no compendium text" is a statement about a
   * collection somebody looked at, and a 403 or a 503 looked at none.
   */
  unread?: CompendiumUnread;
}

/** Reads at once — the same width the bulk metadata helper uses. */
const COMPENDIUM_POOL = 8;

function unreadOf(status: number): CompendiumUnread {
  if (status === 404 || (status >= 200 && status < 300)) return 'not_found';
  return isRefusalStatus(status) ? 'forbidden' : 'unavailable';
}

export async function getCompendiumTexts(nodeIds: string[]): Promise<CompendiumEntry[]> {
  if (nodeIds.length === 0) return [];

  // Projected, not `-all-`: this reads two fields and `DISPLAY_PROPS` names
  // both, including the full compendium text (the 500-char cap elsewhere is our
  // renderer's, not the API's). Measured read-only against the editorial
  // repository on 2026-08-03 — a `propertyFilter` returns every field it names
  // byte-identical to the `-all-` read, including a 4914-character description,
  // so the filter bounds WHICH properties come back and never their content.
  // The responses shrink ~43%.
  //
  // One read per id WITH its status: a bulk helper that drops every node that
  // did not resolve leaves a list that cannot tell a collection without a text
  // from one that was refused or behind an outage. One entry per REQUESTED id,
  // order preserved; a node that did not load yields a null-text entry that
  // says why, rather than vanishing.
  const reads = await mapPool(nodeIds, COMPENDIUM_POOL, async (id): Promise<EduNode | CompendiumUnread> => {
    try {
      const { node, status } = await readNodeMetadata(id, DISPLAY_PROPS);
      return node ?? unreadOf(status);
    } catch {
      return 'unavailable';
    }
  });

  return nodeIds.map((id, i) => {
    const node = reads[i] ?? 'unavailable';
    if (typeof node === 'string') return { nodeId: id, title: '', compendiumText: null, unread: node };
    // The property directly, not FormattedNode: since 2026-08-20 `formatNode`
    // carries only the `hasCompendium` signal — this service IS the delivery
    // path the signal points at, so it must not read through the type that
    // deliberately dropped the text (found by the gap-fill test the moment the
    // drop landed: the tool would have answered null for every collection).
    const text = collectionTextOf(node.properties);
    return { nodeId: id, title: formatNode(node).title, compendiumText: text ?? null };
  });
}
