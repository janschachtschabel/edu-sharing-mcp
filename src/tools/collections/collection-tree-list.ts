/**
 * tools/collections/collection-tree-list.ts – list_collection_tree. Schema and
 * rendering only; the walk lives in `services/collection-tree-flat.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { registerMcpTool } from '../../apps/register.js';
import { nodeIdLine, oneLine } from '../../nodes/formatter.js';
import { COLLECTION_ORDERS } from '../../services/collection-position.js';
import { RESTRICTED_NOTICE } from '../../services/collection-traversal.js';
import {
  FLAT_TREE_DEPTH_MAX, FLAT_TREE_LISTINGS_MAX, FLAT_TREE_PAGE_MAX, FLAT_TREE_PARENTS_NAMED_MAX, FLAT_TREE_SKIP_MAX,
  NotACollectionError, listCollectionTree, type FlatTree,
} from '../../services/collection-tree-flat.js';
import { withResolvedCollection } from '../../apps/outputSchemas.js';
import { codedErrorResult, toolError } from '../shared.js';
import { collectionArgSchema, withCollectionByName } from './collection-arg.js';
import { toolText } from '../tool-text.js';

/**
 * Said when a listing below the start collection did not answer. Carries the
 * wording a client recognises an outage by ("ließ sich gerade nicht lesen").
 */
export const TREE_INCOMPLETE_NOTICE = 'Hinweis: Mindestens eine Unterliste ließ sich gerade nicht lesen — der Zweig darunter fehlt '
  + 'in dieser Liste. Das ist KEIN Befund „mehr gibt es nicht“; bitte später erneut versuchen. Solange das so ist, '
  + 'gelten auch die Positionen für skipCount nicht verlässlich.';

/** Said when the walk stopped at its bound on listings before the page was full. */
export const TREE_CAPPED_NOTICE = `Hinweis: Der Lauf hat seine Obergrenze von ${FLAT_TREE_LISTINGS_MAX} Abfragen erreicht — tiefere `
  + 'Ebenen fehlen in dieser Liste. Für den Rest eine Untersammlung als Start nehmen (nodeId aus dieser Liste) oder depth verkleinern.';

/** Said instead of "nächste Seite" when the next page would start past the largest offset the tool takes. */
export const TREE_SKIP_LIMIT_NOTICE = `Hinweis: Die Liste geht weiter, aber skipCount reicht nur bis ${FLAT_TREE_SKIP_MAX} — die folgenden `
  + 'Einträge sind von hier aus nicht abrufbar. Für den Rest eine Untersammlung als Start nehmen (nodeId aus dieser Liste) oder depth verkleinern.';

/** A repository-supplied title in quotes, so a title that reads like a sentence cannot pass for the server's own words. */
function quoted(title: string): string {
  return `„${title}“`;
}

/**
 * Follows an order-of-`position` answer's head line: which rule, and — where it
 * is known — which of its two cases held on the first level. Not over an empty
 * page: an order of nothing says nothing.
 */
function orderNotice(tree: FlatTree): string[] {
  if (tree.count === 0) return [];
  const first = tree.root.childrenPositioned === undefined ? ''
    : tree.root.childrenPositioned ? ' Erste Ebene: in gesetzter Reihenfolge.' : ' Erste Ebene: nach Titel (keine unterscheidenden Positionen gesetzt).';
  return [`Reihenfolge: gesetzte Position, sonst Titel.${first}`];
}

/**
 * The same for `stored` (the default), which sorts nothing: only which case
 * held on the first level — never "nach Titel", which this order is not.
 */
function storedNotice(tree: FlatTree): string[] {
  if (tree.root.childrenPositioned === undefined || tree.count === 0) return [];
  return [tree.root.childrenPositioned ? 'Erste Ebene: in gesetzter Reihenfolge.' : 'Erste Ebene: keine unterscheidenden Positionen gesetzt.'];
}

/**
 * WHERE the walk could not read, after the notice that says THAT it could not.
 * An id is repository-supplied like a title — one line.
 */
function parentsNotice(lead: string, ids: string[], total: number | undefined, rootId: string): string {
  const listed = ids.map(id => `${nodeIdLine(id)}${id === rootId ? ' (Start-Sammlung)' : ''}`).join(', ');
  return oneLine(`${lead} bei: ${listed}${total ? ` (die ersten ${ids.length} von ${total})` : ''}.`);
}

export const collectionTreeListSchema = z.object({
  root: z.object({
    nodeId: z.string(), title: z.string(),
    childrenPositioned: z.boolean().optional().describe('As on an item, for the start collection\'s own sub-collections.'),
  }),
  depth: z.number(),
  count: z.number(),
  skipCount: z.number(),
  items: z.array(z.object({
    nodeId: z.string(),
    title: z.string(),
    path: z.array(z.string()).describe('Titles from the start collection down to this one, both included.'),
    depth: z.number().describe('1 = a direct sub-collection of the start collection.'),
    parentId: z.string(),
    contentCount: z.number().optional(),
    childrenUnread: z.literal(true).optional(),
    childrenRefused: z.literal(true).optional(),
    contentsRefused: z.boolean().optional(),
    contentsUnread: z.boolean().optional(),
    childrenPositioned: z.boolean().optional().describe(
      'With order="stored" or "position": true = at least two of the item\'s sub-collections hold different set positions (they are '
      + 'in that order); false = THIS call listed them to their end and positions order nothing there ("position" then lists them by '
      + 'title, "stored" as the repository does — sort them yourself). Absent = not listed to the end, nothing known — absent also '
      + 'when there are fewer than two.'),
  })),
  more: z.object({ nextSkipCount: z.number() }).optional(),
  skipLimitReached: z.literal(true).optional().describe('The list goes on past the largest skipCount this tool takes — never beside more.'),
  incomplete: z.literal(true).optional(),
  restricted: z.literal(true).optional(),
  walkCapped: z.literal(true).optional(),
  unreadParents: z.array(z.string()).optional().describe(
    'nodeIds of every parent whose sub-collection listing did not answer (in whole or from a later page on) in THIS call\'s walk, '
    + `in walk order — the start collection and parents on other pages included. At most ${FLAT_TREE_PARENTS_NAMED_MAX}. `
    + 'A parent the walk never asked (full page, walkCapped) is not listed.'),
  refusedParents: z.array(z.string()).optional().describe('The same for a listing the repository refused (401/403/404).'),
  unreadParentsTotal: z.number().optional().describe('How many there are — set only where unreadParents names fewer.'),
  refusedParentsTotal: z.number().optional().describe('How many there are — set only where refusedParents names fewer.'),
});

export function registerCollectionTreeListTool(server: McpServer): void {
  const bounds = {
    depthMax: String(FLAT_TREE_DEPTH_MAX), pageMax: String(FLAT_TREE_PAGE_MAX), listingsMax: String(FLAT_TREE_LISTINGS_MAX),
  };
  registerMcpTool(server, {
    name: 'list_collection_tree',
    title: toolText('list_collection_tree.title'),
    description: toolText('list_collection_tree.description', bounds),
    ...collectionArgSchema({
      nodeId: z.string().max(200).optional().describe(toolText('list_collection_tree.param.nodeId')),
      depth: z.number().int().min(1).max(FLAT_TREE_DEPTH_MAX).optional().default(FLAT_TREE_DEPTH_MAX)
        .describe(toolText('list_collection_tree.param.depth', bounds)),
      maxItems: z.number().int().min(1).max(FLAT_TREE_PAGE_MAX).optional().default(FLAT_TREE_PAGE_MAX)
        .describe(toolText('list_collection_tree.param.maxItems', bounds)),
      skipCount: z.number().int().min(0).max(FLAT_TREE_SKIP_MAX).optional().default(0)
        .describe(toolText('list_collection_tree.param.skipCount')),
      includeContentCounts: z.boolean().optional().default(false)
        .describe(toolText('list_collection_tree.param.includeContentCounts')),
      order: z.enum(COLLECTION_ORDERS).optional().default('stored').describe(toolText('list_collection_tree.param.order')),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    }, 'discipline'),
    outputSchema: withResolvedCollection(collectionTreeListSchema),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({ idParam: 'nodeId', disciplineParam: 'discipline', requireCollection: true }, async (params) => {
      const order = params.order ?? 'stored';
      try {
        const tree = await listCollectionTree({
          rootId: String(params.nodeId).trim(),
          depth: params.depth ?? FLAT_TREE_DEPTH_MAX,
          maxItems: params.maxItems ?? FLAT_TREE_PAGE_MAX,
          skipCount: params.skipCount ?? 0,
          includeContentCounts: params.includeContentCounts ?? false,
          order,
        });
        // Not a caveat: it must not keep an empty list from saying that it is empty.
        const said = order === 'position' ? orderNotice(tree) : [];
        const notices = [
          ...(tree.incomplete ? [TREE_INCOMPLETE_NOTICE] : []),
          ...(tree.unreadParents ? [parentsNotice('Unterliste gerade nicht gelesen', tree.unreadParents, tree.unreadParentsTotal, tree.root.nodeId)] : []),
          ...(tree.restricted ? [RESTRICTED_NOTICE] : []),
          ...(tree.refusedParents ? [parentsNotice('Unterliste mit dieser Anmeldung nicht lesbar', tree.refusedParents, tree.refusedParentsTotal, tree.root.nodeId)] : []),
          ...(tree.walkCapped ? [TREE_CAPPED_NOTICE] : []),
          ...(tree.skipLimitReached ? [TREE_SKIP_LIMIT_NOTICE] : []),
        ];
        // AFTER the notices: with the default order every answer carries this line.
        const after = order === 'stored' ? storedNotice(tree) : [];
        if (params.outputFormat === 'json') {
          // Block 0 is the payload; prose inside it breaks every parser. The
          // blocks after it are the notices only — the order lines repeat
          // `root.childrenPositioned`, which block 0 carries.
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(tree) }, ...notices.map(text => ({ type: 'text' as const, text }))],
            structuredContent: tree,
          };
        }
        return { content: [{ type: 'text' as const, text: render(tree, notices, said, after) }], structuredContent: tree };
      } catch (err) {
        if (err instanceof NotACollectionError) {
          return codedErrorResult('not_a_collection', oneLine(err.message), {}, { json: params.outputFormat === 'json' });
        }
        return toolError('Fehler beim Lesen des Sammlungsbaums', err, { json: params.outputFormat === 'json' });
      }
    }),
  });
}

/** One line per collection: what the server knows first, the titles last and quoted. */
function render(tree: FlatTree, notices: string[], said: string[], after: string[]): string {
  const range = tree.count ? `Einträge ${tree.skipCount + 1}–${tree.skipCount + tree.count}` : 'keine Einträge';
  const head = `Sammlungsbaum unter ${nodeIdLine(tree.root.nodeId)} (bis Tiefe ${tree.depth}): ${range} — ${quoted(tree.root.title)}`;
  // The server's own sentences BEFORE the repository's titles.
  const lines: string[] = [oneLine(head), ...said, ...notices, ...after];
  if (tree.more) {
    // Page sizes that do not divide the largest offset: the last reachable page
    // starts INSIDE this one. Said, or the repeated rows read as a second set.
    const overlap = tree.skipCount + tree.count - tree.more.nextSkipCount;
    lines.push(overlap > 0
      ? `Es gibt weitere Einträge — nächste Seite mit skipCount=${tree.more.nextSkipCount} (weiter reicht skipCount nicht; `
        + `die ersten ${overlap} Einträge dort wiederholen das Ende dieser Seite).`
      : `Es gibt weitere Einträge — nächste Seite mit skipCount=${tree.more.nextSkipCount}.`);
  } else if (!tree.count && !notices.length) {
    lines.push(tree.skipCount ? 'Ab dieser Position gibt es keine weiteren Untersammlungen.' : 'Diese Sammlung hat keine Untersammlungen.');
  }
  for (const item of tree.items) {
    const count = item.contentCount !== undefined ? ` [${item.contentCount} Inhalte]`
      : item.contentsRefused ? ' [Inhalte mit dieser Anmeldung nicht lesbar]'
        : item.contentsUnread ? ' [Inhalte ließen sich gerade nicht lesen]' : '';
    const children = item.childrenRefused ? ' [Unterthemen mit dieser Anmeldung nicht lesbar]'
      : item.childrenUnread ? ' [Unterthemen ließen sich gerade nicht lesen]' : '';
    lines.push(oneLine(`- ${nodeIdLine(item.nodeId)} [Ebene ${item.depth}]${count}${children} — ${item.path.map(quoted).join(' › ')}`));
  }
  return lines.join('\n');
}
