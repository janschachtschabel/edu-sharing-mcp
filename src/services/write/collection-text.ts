/**
 * services/write/collection-text.ts – which store a collection text is written
 * to, and the text a person sees there today.
 *
 * A collection's text lives in up to two stores (`readCollectionText`,
 * `services/compendium.ts`). A write goes to the one the reader prefers: the
 * content store where the repository has the endpoint, the ordinary property
 * otherwise. Everything that writes the text — the editing tool and the
 * acceptance of a suggestion — asks here, so the choice is made once.
 */

import {
  collectionTextContent, collectionTextContentWriteProperty, collectionTextProperty, collectionTextWriteProperty,
} from '../../profile/profile.js';
import { contentStoreAvailable } from '../repo-features.js';
import { readCollectionText } from '../compendium.js';

/** The property a collection text is written to now, or `undefined` where this instance has no writable store. */
export async function activeTextProperty(): Promise<string | undefined> {
  const content = collectionTextContentWriteProperty();
  if (content && await contentStoreAvailable()) return content;
  return collectionTextWriteProperty();
}

/** Whether `property` is one of the ids the collection text goes by (content or ordinary). */
export function isCollectionTextProperty(property: string): boolean {
  return property === collectionTextContent() || property === collectionTextProperty();
}

/**
 * `before` with the active store's field holding the text a person sees today,
 * whichever store that comes from: a change set diffed against the store the
 * write goes to alone would call an older, still visible text "empty". `unread`
 * where that text could not be read — a preview over an unknown state is none.
 */
export async function withVisibleText(
  nodeId: string,
  before: Record<string, string[]>,
  property: string,
): Promise<{ ok: true; before: Record<string, string[]> } | { ok: false; unread: string }> {
  const current = await readCollectionText(nodeId, before);
  if (!current.ok) return { ok: false, unread: current.unread };
  return { ok: true, before: { ...before, [property]: current.text ? [current.text] : [] } };
}
