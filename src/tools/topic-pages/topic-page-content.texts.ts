/**
 * tools/topic-pages/topic-page-content.texts.ts - the words the tools of `topic-page-content.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const topicPageContentTexts = {
  'get_topic_page_content.title':
    'Themenseiten-Inhalt',
  'get_topic_page_content.description':
    `Zeige eine Themenseite zu einem Thema mit ihren Schwimmlinien (swimlanes) — z.B. "zeig die Themenseite zu Optik". Der Widget-Knopf „Themenseite öffnen" führt hierher. Liefert die render-fertigen Abschnitte mit echten Inhaltskarten (die Schwimmlinien-Ansicht der Themenseite).

Gib EINES an:
- query: ein Themenname (z.B. "Optik") — das Tool findet die passende Themenseite
  selbst und liefert ihre Schwimmlinien in EINEM Aufruf. Nutze dies für eine
  direkte Anfrage wie "zeig die Themenseite zu Optik"; kein vorheriges
  search_topic_pages nötig.
- variantId (eine "Variante-ID") oder collectionId (eine "Sammlung-nodeId") aus
  search_topic_pages, wenn du diese Suche schon ausgeführt hast.`,
  'get_topic_page_content.param.skillContext':
    'Arbeitszusammenhang, zu dem die für diese Sammlung freigegebenen Skills gezeigt werden sollen (Kontextname aus dem Registry-Dokument, z. B. „Redaktionsumgebung"). Liefert zusätzlich die Anleitung der Redaktion dazu und spart den Aufruf von get_skill_registry. Kostet 2 Abrufe, rund 1,0–1,4 Sekunden. Passt der Name nicht, kommt trotzdem der vollständige Katalog samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  'get_topic_page_content.param.query':
    'Topic name (German), e.g. "Optik". Resolves the best matching Themenseite internally and renders its swimlanes in ONE call — no prior search_topic_pages needed. Alternative to variantId/collectionId.',
  'get_topic_page_content.param.collectionId':
    'Owning collection nodeId of the Themenseite (the "Sammlung-nodeId" from search_topic_pages).',
  'get_topic_page_content.param.variantId':
    'A specific page-variant nodeId (the "Variante-ID" from search_topic_pages). Faster than collectionId.',
  'get_topic_page_content.param.targetGroup':
    'When resolving by collectionId, pick the variant for this target group.',
  'get_topic_page_content.param.outputFormat':
    '"markdown" (default) or "json". JSON is RENDER-READY: each swimlane carries its heading + up to maxPerSwimlane real content cards (resolved by EXECUTING the swimlane widget\'s saved query) + a hasMore flag, plus variantTitle and a topicPageUrl jump link. Use JSON to show "Themenseiten-Inhalte".',
  'get_topic_page_content.param.maxPerSwimlane':
    'JSON only: max real content cards resolved per swimlane (default 3). hasMore signals there is more on the full topic page (topicPageUrl).',
} as const satisfies Record<string, string>;
