/**
 * nodes/node-kind.ts – whether a node is a COLLECTION.
 *
 * A collection is a `ccm:map` carrying the aspect `ccm:collection`. The type
 * alone is not enough: a plain folder is a `ccm:map` too (a user's home
 * folder, a crawler's import folder), and "keine Untersammlungen" over one of
 * those answers a question nobody asked. Measured on stock `-default-`
 * (2026-12-08): collections carry the aspect, records (`ccm:io`) do not; the
 * aspect is returned under every property filter, so no projection has to ask
 * for it.
 */

import type { EduNode } from '../repo/repo-types.js';
import { sanitizeText } from '../text/text-sanitize.js';

export function isCollectionNode(node: Pick<EduNode, 'type' | 'aspects'>): boolean {
  return node.type === 'ccm:map' && (node.aspects ?? []).includes('ccm:collection');
}

/**
 * Whether a node is a single RECORD (`ccm:io`) — the only kind that carries a
 * file or a full text of its own. A collection, a folder and a node whose type
 * the repository does not name are not records: a write that puts content on
 * one of those passes every check that looks for a file or a link, because a
 * container has neither.
 */
export function isRecordNode(node: EduNode): boolean {
  return node.type === 'ccm:io';
}

/**
 * Whether a node is a collection's REFERENCE to a record rather than the
 * record itself. Two marks say so and either one suffices: the aspect
 * `ccm:collection_io_reference`, and a DTO `originalId` that names another
 * node (`resolveWriteTarget` reads the same field for the same question).
 */
export function isReferenceNode(node: EduNode, nodeId: string): boolean {
  if ((node.aspects ?? []).includes('ccm:collection_io_reference')) return true;
  return node.originalId !== undefined && node.originalId !== nodeId;
}

/** Why a node is not what a write works on — a code for a program, a German clause for a person. */
export interface KindMismatch {
  code: 'not_a_collection' | 'is_a_collection' | 'is_a_folder' | 'refused';
  /** Completes "„<id>“ …". */
  reason: string;
}

/**
 * Why this node is not what the caller needs, or null when it is. The
 * repository checks none of this: each endpoint takes whatever id it is handed.
 * `collection` means a COLLECTION, not any `ccm:map`. One function for the
 * tools and the services behind the batch tools, so the same wrong id is
 * refused with the same code whichever tool it reaches.
 */
export function wrongKind(
  node: Pick<EduNode, 'type' | 'aspects'>,
  expected: 'content' | 'collection',
): KindMismatch | null {
  const collection = isCollectionNode(node);
  const record = node.type === 'ccm:io';
  const container = node.type === 'ccm:map';
  if (expected === 'collection') {
    if (collection) return null;
    if (record) return { code: 'not_a_collection', reason: 'ist keine Sammlung, sondern ein einzelner Datensatz.' };
    return container
      ? { code: 'not_a_collection', reason: 'ist keine Sammlung, sondern ein Ordner.' }
      : { code: 'not_a_collection', reason: `ist keine Sammlung (Typ ${sanitizeText(node.type ?? 'unbekannt')}).` };
  }
  if (record) return null;
  if (collection) return { code: 'is_a_collection', reason: 'ist eine Sammlung, kein einzelner Datensatz.' };
  return container
    ? { code: 'is_a_folder', reason: 'ist ein Ordner, kein einzelner Datensatz.' }
    : { code: 'refused', reason: `ist kein Datensatz (Typ ${sanitizeText(node.type ?? 'unbekannt')}).` };
}
