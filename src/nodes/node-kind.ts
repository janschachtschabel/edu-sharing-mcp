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

export function isCollectionNode(node: EduNode): boolean {
  return node.type === 'ccm:map' && (node.aspects ?? []).includes('ccm:collection');
}
