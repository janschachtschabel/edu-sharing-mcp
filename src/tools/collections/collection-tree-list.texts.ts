/**
 * tools/collections/collection-tree-list.texts.ts - the words `list_collection_tree` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. The bounds come in as placeholders from the service's constants.
 */

export const collectionTreeListTexts = {
  'list_collection_tree.title': 'Sammlungsbaum als Liste',
  'list_collection_tree.description':
    `Der Teilbaum unter EINER Sammlung als flache Liste: je Untersammlung nodeId, Titel, Pfad (Titel von der Start-Sammlung abwärts), Tiefe und parentId — bis {depthMax} Ebenen tief, in der Reihenfolge des Repositorys (anders mit \`order\`), Ebene für Ebene. Gedacht zum RECHNEN: einen Entwurf gegen den Bestand abgleichen, einen angelegten Baum zurücklesen, Kennungen für Folgeschritte holen. Nicht je Elternknoten gekürzt; lange Listen kommen in Seiten (\`more.nextSkipCount\` → \`skipCount\`).
Zum Anschauen und Stöbern ist browse_collection_tree gedacht, für die Inhalte get_collection_contents.
\`incomplete\` / \`restricted\`: ein Zweig ließ sich nicht lesen bzw. ist mit dieser Anmeldung nicht lesbar (WO: \`unreadParents\` / \`refusedParents\`); \`walkCapped\`: der Lauf hat seine Obergrenze ({listingsMax} Abfragen) erreicht — die Liste ist dann NICHT vollständig. Eine Inhaltszahl, die fehlt, steht nur am Eintrag (\`contentsRefused\` / \`contentsUnread\`).`,
  'list_collection_tree.param.nodeId': 'nodeId of the start collection.',
  'list_collection_tree.param.depth':
    'How many levels below the start collection (1–{depthMax}, default {depthMax}). Each collection above the last level costs one listing call.',
  'list_collection_tree.param.maxItems': 'Page size (1–{pageMax}, default {pageMax}).',
  'list_collection_tree.param.skipCount':
    'Offset into the list — take it from `more.nextSkipCount`. The list keeps its order between calls as long as the tree is not '
    + 'changed and no call is `incomplete` (a branch that answers on one call and not on the next shifts every later position).',
  'list_collection_tree.param.includeContentCounts':
    'When true, each item of the page carries `contentCount` (its direct contents) — one extra call per item.',
  'list_collection_tree.param.order':
    'Order of each parent\'s sub-collections. "stored" (default): as the repository lists them — the position someone set, else the order of creation. '
    + '"title": alphabetical. "position": the set position, else (and among equal positions) the title.',
} as const satisfies Record<string, string>;
