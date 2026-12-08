/**
 * tools/topic-pages/topic-pages.texts.ts - the words the tools of `topic-pages.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const topicPagesTexts = {
  'search_topic_pages.title':
    'Themenseiten-Suche',
  'search_topic_pages.description':
    `Finde Themenseiten im Repository — für „gibt es eine Themenseite zu Optik", „welche Themenseiten gibt es für die Grundschule".
Eine Themenseite IST eine Sammlung, die zusätzlich ein kuratiertes Seiten-Layout trägt (Schwimmlinien, nach Zielgruppe: Lehrkräfte, Lernende, Allgemein). Jede Themenseite ist eine Sammlung, aber nur manche Sammlungen haben eine — dieses Werkzeug liefert also eine TEILMENGE von search_collections. Wenn irgendeine Sammlung genügt, nimm jenes; wenn es um Material geht, search_all.

Vier Modi: collectionId (hat DIESE Sammlung eine Themenseite?), withinCollectionId (alle Themenseiten UNTERHALB einer Sammlung, z. B. einer Fach-Sammlung der obersten Ebene), query (Thema — sucht Sammlungen und prüft, welche eine haben), oder nur Filter (Zielgruppe/Bildungsstufe).
Kein „discipline"-Parameter: über educationalContext und targetGroup eingrenzen. Varianten einer Themenseite werden zusammengefasst; die erste ist die, die die Seite anzeigt (\`isDefault\`). Reihenfolge deterministisch.`,
  'search_topic_pages.param.query':
    'Thematic search query in German, e.g. "Physik" or "Farben". Searches collections and checks for linked Themenseiten. Leave empty to list all.',
  'search_topic_pages.param.targetGroup':
    'Target audience: "teacher" (Lehrkräfte), "learner" (Lernende), "general" (Allgemein). Variants that declare NO target group are kept — the field is usually unset, so excluding them would hide most of the catalogue.',
  'search_topic_pages.param.educationalContext':
    'Educational level: e.g. "Grundschule", "Sekundarstufe I", "Schule", or full URI. Variants that declare no educational context are kept, for the same reason as targetGroup.',
  'search_topic_pages.param.collectionId':
    'Directly check a specific collection (nodeId) for its Themenseite. Bypasses the search – useful when you already have a collection from search_collections.',
  'search_topic_pages.param.withinCollectionId':
    'List every Themenseite BELOW this collection (nodeId), including its sub-collections — e.g. all topic pages below a subject collection. Unlike collectionId, which only checks that one collection. Takes precedence over query; collectionId wins over both.',
  'search_topic_pages.param.mergeVariants':
    'When true (default), multiple variants of the same Themenseite (different target groups) are merged into a single entry with all variant URLs listed.',
  'search_topic_pages.param.sort':
    'Default: "relevance" when a query is given (keeps the reranked search order), "alpha" otherwise. NOTE: "alpha" sorts the fetched candidate set, not the whole catalogue — it is a deterministic order, not a global A-Z index.',
  'search_topic_pages.param.includeContent':
    'JSON only: resolve and attach each Themenseite\'s swimlane content (heading + up to maxPerSwimlane real cards per lane) as a "content" field, so you get the page structure in the same call. Adds bounded extra fetches per page.',
  'search_topic_pages.param.maxPerSwimlane':
    'Only with includeContent: max real content cards resolved per swimlane (default 3).',
  'search_topic_pages.param.outputFormat':
    '"markdown" (default) or "json" (structured)',
} as const satisfies Record<string, string>;
