/**
 * tools/collections/browse.texts.ts - the words the tools of `browse.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const browseTexts = {
  'list_top_collections.heading':
    'Sammlungen der obersten Ebene: {count}',
  'list_top_collections.title':
    'Sammlungen der obersten Ebene',
  'list_top_collections.description':
    `Zeige, WELCHE Sammlungen auf der obersten Ebene des Repositorys liegen — die Einstiegspunkte des Sammlungsbaums, oft Fächer oder Themenbereiche. Nutze dies für Anfragen wie "welche Fächer gibt es?" oder als Einstieg für geführtes Stöbern ("zeig mir Mathe" → Sammlung → Unter-Sammlungen → Inhalte).
Liefert deterministische alphabetische Reihenfolge, je Sammlung nodeId, Name, Beschreibung, optional Themenseiten-URL und die zugeordneten Fächer/Bildungsstufen.`,
  'list_top_collections.param.educationalContext':
    'Filter by educational level (e.g. "Sekundarstufe I"). Most top-level collections span multiple levels — the filter only excludes collections where the level is explicitly different.',
  'list_top_collections.param.includeContentCounts':
    'When true, also fetch the number of direct sub-collections per collection (extra round-trip).',
  'browse_collection_tree.title':
    'Sammlungsbaum',
  'browse_collection_tree.description':
    `Navigiere durch die Unterthemen einer Sammlung — für geführtes Stöbern wie "zeig mir die Unterthemen von Mathematik" oder "was steckt in dieser Sammlung". Gib ENTWEDER eine \`nodeId\` (beliebige Sammlung) ODER einen \`subject\`-Namen (Fach-Sammlung der obersten Ebene wie "Mathematik"/"Mathe") — Letzterer wird server-seitig aufgelöst. Ohne beides beginnt der Baum auf der obersten Sammlungsebene des Repositorys.
Liefert die direkten Unter-Sammlungen (depth=1, Default) oder zwei Ebenen (depth=2), optional mit Datei-Anzahl je Knoten. Deterministisch (alphabetisch, nodeId als Tie-Breaker).
Die Übersicht ist bewusst auf zwei Ebenen und eine begrenzte Breite je Knoten gedeckelt. Zweige mit \`hasMoreChildren\` enthalten mehr, als hier steht — sag der Nutzerin/dem Nutzer das und öffne einen Zweig gezielt mit einem erneuten Aufruf (\`nodeId\` des Zweigs), statt die Auswahl als vollständig darzustellen.`,
  'browse_collection_tree.param.nodeId':
    'Parent collection nodeId (any collection). Without nodeId and subject the tree starts at the repository\'s top level.',
  'browse_collection_tree.param.subject':
    'NAME of a top-level subject collection (e.g. "Mathematik" or "Mathe"), resolved to its nodeId server-side. Alternative to nodeId.',
  'browse_collection_tree.param.depth':
    '1 = direct sub-collections only (fast); 2 = also include grand-children (more API calls).',
  'browse_collection_tree.param.includeContentCounts':
    'When true, fetch the number of files (Inhalte) inside each sub-collection (extra round-trip per node).',
  'browse_collection_tree.param.includeContentPreview':
    'When set (1–5), attach the first N content items (Inhalte) of each sub-collection as a "contentPreview" array — a peek at what is inside without a second call. Bounded extra fetches.',
} as const satisfies Record<string, string>;
