/**
 * tools/collections/collection-overview.texts.ts - the words `get_collection_overview` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. `{partsSentence}` lists the parts this instance offers, `{parts}` their
 * names; both are filled at registration from the instance's capabilities.
 */

export const collectionOverviewTexts = {
  'get_collection_overview.title': 'Sammlung auf einen Blick',
  'get_collection_overview.description':
    `Alles Wesentliche zu EINER Sammlung in einem Aufruf: {partsSentence}. Die Teile laufen parallel; ein Teil, der nicht kam, steht in "missing" ({part, code}) — der Rest kommt trotzdem. Mit "include" nur die gewünschten Teile.
Nicht zum Blättern durch alle Inhalte (get_collection_contents) und nicht für einen tieferen Baum (browse_collection_tree, list_collection_tree).`,
  'get_collection_overview.part.head': 'Kopf',
  'get_collection_overview.part.breadcrumb': 'Pfad im Sammlungsbaum',
  'get_collection_overview.part.collectionText': 'Sammlungstext (nur die oberen zwei Gliederungsebenen und die Länge; den Text selbst liefert get_collection_text)',
  'get_collection_overview.part.stats': 'Statistik',
  'get_collection_overview.part.skills': 'freigegebene Skills (die ersten drei mit Beschreibung)',
  'get_collection_overview.part.subcollections': 'Untersammlungen mit Inhaltszahl',
  'get_collection_overview.part.contents': 'die ersten Inhalte',
  'get_collection_overview.param.collectionId': 'nodeId der Sammlung; eine Verknüpfungs-id wird aufs Original aufgelöst.',
  'get_collection_overview.param.include': 'Welche Teile (Vorgabe: alle): {parts}.',
  'get_collection_overview.param.maxContents': 'Wie viele Inhalte (0–{max}, Vorgabe 10).',
  'get_collection_overview.param.maxSubcollections':
    'Wie viele Untersammlungen (0–{max}, Vorgabe 30). Jede kostet einen Zählabruf für ihre Inhaltszahl — höher heißt langsamer.',
  'get_collection_overview.param.order':
    'Reihenfolge der Untersammlungen. "title" (Vorgabe): alphabetisch. "stored": wie das Repository sie listet. "position": gesetzte Position, sonst Titel.',
} as const satisfies Record<string, string>;
