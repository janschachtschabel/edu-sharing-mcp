/**
 * services/compendium.ts – a collection's editorial text, and its bulk retrieval.
 *
 * A collection's text lives in up to two stores: the content property of the
 * profile (`collections.text.content`, read through the repository's
 * property-content endpoint, where the instance has it) and the ordinary
 * property (`collections.text.property`), which is the only store of an
 * instance without the endpoint and the fallback while texts have not moved.
 * `readCollectionText` is the ONE place that knows there are two; every reader
 * of the text goes through it.
 *
 * Search hits carry only the `hasCompendium` signal (2026-08-20); this is the
 * bulk delivery path behind `includeCompendium` and `/api/compendium`, and it
 * returns the untruncated text — the authoritative prose overview. One
 * projected metadata read per id (parallel, bounded), reused by REST + search
 * bundling.
 */

import { collectionTextContent, collectionTextOf } from '../profile/profile.js';
import { DISPLAY_PROPS, isRefusalStatus, readNodeMetadata, readPropertyContent, type EduNode } from '../repo/repo-api.js';
import { formatNode } from '../nodes/formatter.js';
import { mapPool } from '../server/concurrency.js';
import { contentStoreAvailable } from './repo-features.js';

/**
 * Why a collection could not be read: `not_found` (404, or an answered read
 * naming no node), `forbidden` (401/403 — not readable for this login), or
 * `unavailable` (an outage, a timeout, an unparseable answer).
 */
export type CompendiumUnread = 'not_found' | 'forbidden' | 'unavailable';

/** Which store a text was read from. */
export type CollectionTextSource = 'content' | 'legacy';

/** The answer of {@link readCollectionText}: the text and its store, or why nobody could say. */
export type CollectionTextRead =
  | { ok: true; text: string | null; source: CollectionTextSource | null }
  /** `status`: what the repository answered, where it answered. */
  | { ok: false; unread: CompendiumUnread; status?: number };

export interface CompendiumEntry {
  nodeId: string;
  title: string;
  compendiumText: string | null;
  /** The store the text came from; absent where there is none. */
  source?: CollectionTextSource;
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

/**
 * A collection's text: the content store where the profile names one and the
 * repository has it, else (or while that store is empty) the ordinary property
 * out of `props`, the property bag the caller has read.
 *
 * A content read that fails is `unread`, never "no text": the endpoint answers
 * a missing text with 200 and an empty body, so any other answer says we did
 * not look, and a legacy text beside it must not be offered as the answer to a
 * question the preferred store could not be asked.
 *
 * Never throws: a lost connection is `unavailable` like any other outage.
 */
export async function readCollectionText(
  nodeId: string,
  props?: Record<string, string[]>,
): Promise<CollectionTextRead> {
  const contentProperty = collectionTextContent();
  if (contentProperty && await contentStoreAvailable()) {
    try {
      const { status, text } = await readPropertyContent(nodeId, contentProperty);
      if (text === undefined) return { ok: false, unread: unreadOf(status), status };
      if (text.trim().length > 0) return { ok: true, text, source: 'content' };
    } catch {
      return { ok: false, unread: 'unavailable' };
    }
  }
  const legacy = collectionTextOf(props);
  return legacy ? { ok: true, text: legacy, source: 'legacy' } : { ok: true, text: null, source: null };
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
  const reads = await mapPool(nodeIds, COMPENDIUM_POOL, async (id): Promise<CompendiumEntry> => {
    let node: EduNode | undefined;
    try {
      const read = await readNodeMetadata(id, DISPLAY_PROPS);
      if (!read.node) return { nodeId: id, title: '', compendiumText: null, unread: unreadOf(read.status) };
      node = read.node;
    } catch {
      return { nodeId: id, title: '', compendiumText: null, unread: 'unavailable' };
    }
    const title = formatNode(node).title;
    const text = await readCollectionText(id, node.properties);
    if (!text.ok) return { nodeId: id, title, compendiumText: null, unread: text.unread };
    return { nodeId: id, title, compendiumText: text.text, ...(text.source ? { source: text.source } : {}) };
  });

  return nodeIds.map((id, i) => reads[i] ?? { nodeId: id, title: '', compendiumText: null, unread: 'unavailable' });
}
