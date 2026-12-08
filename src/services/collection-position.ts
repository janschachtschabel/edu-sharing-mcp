/**
 * services/collection-position.ts – "the set position, else the title": the
 * third order of sub-collections, and the flag that says which case held.
 *
 * `stored` is the repository's own order — the position where one was set,
 * else the order of CREATION. For a curriculum someone arranged that is right;
 * for a branch nobody arranged it is arbitrary, and a listing alone does not
 * say which of the two it was.
 *
 * Measured on WLO staging (67 parents, 2026-11-15, release/v1.7.0): the
 * children listing carries `ccm:collection_ordered_position` per child when the
 * projection asks for it — one string holding an integer; a child without a
 * position has NO such property. Positions TIE far more often than they order:
 * 46 of the 57 parents whose children carry one hold the same value twice, only
 * 9 hold two different values. So a position alone does not mean somebody
 * arranged the branch — equal positions fall back to the title, and the flag
 * asks for two DIFFERENT ones.
 */

import type { EduNode } from '../repo/repo-types.js';
import { ORDER_POSITION_PROPERTY } from '../repo/repo-node.js';
import { sortByTitle } from '../ranking/reranker.js';

/** `stored`: as the repository lists them. `title`: alphabetical. `position`: this module's rule. */
export type CollectionOrder = 'title' | 'stored' | 'position';

export const COLLECTION_ORDERS = ['stored', 'title', 'position'] as const satisfies readonly CollectionOrder[];

/**
 * The position set on a child, or undefined: absent, empty, or anything but a
 * plain integer. `Number()` would also take "0x10", "1e3" and "1.5", and past
 * 2^53 two different values compare equal — so only digits within the
 * safe-integer range count.
 */
export function positionOf(node: EduNode): number | undefined {
  const raw = node.properties?.[ORDER_POSITION_PROPERTY]?.[0]?.trim();
  if (raw === undefined || !/^-?\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * The children of ONE parent: those with a position in position order, then
 * those without one by title — and equal positions by title too, in the
 * collation `title` uses.
 *
 * Where positions order nothing (`positionsDecide` is false) the whole list is
 * by title, unpositioned children included. Measured on WLO staging
 * (2026-12-08, Optik): four children hold "1" and two hold none; putting the
 * four first answered with an order nobody arranged while the flag beside it
 * said "nach Titel".
 */
export function sortByPosition(nodes: EduNode[]): EduNode[] {
  const titled = sortByTitle(nodes);
  if (!positionsDecide(nodes)) return titled;
  // `Array.prototype.sort` is stable: the title order survives among equals.
  const placed = titled.filter(n => positionOf(n) !== undefined).sort((a, b) => positionOf(a)! - positionOf(b)!);
  return [...placed, ...titled.filter(n => positionOf(n) === undefined)];
}

/** At least two of these children hold different positions. */
export function positionsDecide(nodes: EduNode[]): boolean {
  const seen = new Set<number>();
  for (const node of nodes) {
    const position = positionOf(node);
    if (position !== undefined) seen.add(position);
    if (seen.size > 1) return true;
  }
  return false;
}

/**
 * The flag an answer carries for ONE parent (`childrenPositioned`), from the
 * children that were `seen` and whether the listing was read to its end.
 *
 * - `true` whenever two different positions were SEEN: a fact whatever follows.
 * - `false` only over a listing read to its END. The listing comes
 *   position-ascending, so a cut prefix of equal positions is exactly where the
 *   unseen tail may differ.
 * - undefined otherwise, and for fewer than two children: there is nothing to
 *   order.
 */
export function positionedFlag(seen: EduNode[], readToEnd: boolean): boolean | undefined {
  if (positionsDecide(seen)) return true;
  return readToEnd && seen.length >= 2 ? false : undefined;
}
