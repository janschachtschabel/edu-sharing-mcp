/**
 * tools/collections/collections.texts.ts - the words the tools of `collections.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const collectionsTexts = {
  'search_collections.title':
    'Sammlungssuche',
  'search_collections.description':
    `Finde Sammlungen zu einem Thema — kuratierte Bündel von Materialien nach Thema/Fach/Stufe. Für Anfragen wie "Themenseite Algebra", "Sammlung Klimawandel", "Sammlung Mathematik". Für einzelne Materialien (Videos/Arbeitsblätter) nutze stattdessen search_content oder search_all.
Sammlung und Themenseite sind NICHT dasselbe: eine Themenseite ist eine Sammlung, die zusätzlich ein kuratiertes Seiten-Layout mit Schwimmlinien trägt. Jede Themenseite ist eine Sammlung, aber nur manche Sammlungen haben eine. Dieses Werkzeug findet ALLE Sammlungen; geht es ausschließlich um Themenseiten, ist search_topic_pages das richtige.
Mit der nodeId weiter zu get_collection_contents (die Inhalte), get_topic_page_content (die Schwimmlinien).{filterSentence}`,
  'search_collections.filterSentence':
    '\nFilter ({filters}) nehmen deutsche Labels oder URIs und wirken auf die Metadaten der Sammlung — ohne passenden Eintrag fällt sie heraus.',
  'search_collections.param.query':
    'Search query in German, e.g. "Klimawandel" or "Algebra". Leave empty to browse top-level collections.',
  'search_collections.param.parentNodeId':
    'NodeId of a parent collection to search within (e.g. Mathematik nodeId to find "Algebra" inside it). Leave empty to search from the root collection. Returned by a previous search_collections call.',
  'search_collections.param.educationalContext':
    'Educational level (Bildungsstufe): e.g. "Primarstufe", "Sekundarstufe I", "Hochschule", or URI',
  'search_collections.param.discipline':
    'Subject (Fach/Schulfach): e.g. "Mathematik", "Biologie", "Informatik", or URI',
  'search_collections.param.maxResults':
    'Maximum number of results (1–50, default 5)',
  'search_collections.param.excludeNodeIds':
    'Skip these node IDs in the result (already-seen items, e.g. for paginated drill-downs). Max 200.',
  'search_collections.param.includeSkillRegistry':
    'Die freigegebenen Skills je Sammlung JETZT frisch abrufen, statt eine gemerkte Antwort zu nehmen (die bis zu 10 Minuten alt sein kann). Kostet 2 Abrufe je Sammlung, rund 1,0–1,4 Sekunden. NICHT nötig, damit der Katalog überhaupt kommt — der ist ohnehin in der Antwort. Nur nötig, wenn gerade eine Registry angelegt oder geändert wurde.',
  'search_collections.param.outputFormat':
    '"markdown" (default, human-readable) or "json" (structured)',
  'get_collection_contents.title':
    'Sammlungsinhalte',
  'get_collection_contents.description':
    `Liste die Inhalte einer Sammlung/Themenseite auf (per nodeId) — die Materialien und Unter-Sammlungen, die darin gebündelt sind. Der Widget-Knopf „Inhalte anzeigen" führt hierher. Nutze dies, wenn du eine Sammlung/Themenseite hast (nodeId aus search_collections, aus dem Themenbaum oder aus einer früheren Antwort) und zeigen willst, was konkret drinsteckt.
contentFilter="files" (Default) = Lernmaterialien, "folders" = Unter-Sammlungen (Unter-Themenseiten), "both" = alles. includeSubcollections=true durchläuft den gesamten Unterbaum rekursiv.`,
  'get_collection_contents.param.skillContext':
    'Arbeitszusammenhang, zu dem die für diese Sammlung freigegebenen Skills gezeigt werden sollen (Kontextname aus dem Registry-Dokument, z. B. „Redaktionsumgebung"). Liefert zusätzlich die Anleitung der Redaktion dazu und spart den Aufruf von get_skill_registry. Kostet 2 Abrufe, rund 1,0–1,4 Sekunden. Passt der Name nicht, kommt trotzdem der vollständige Katalog samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  'get_collection_contents.param.nodeId':
    'Collection node ID from search_collections results',
  'get_collection_contents.param.query':
    'Optional search/filter query to rerank results within the collection',
  'get_collection_contents.param.contentFilter':
    '"files" = Lernmaterialien (default), "folders" = Sub-Sammlungen, "both" = alles',
  'get_collection_contents.param.includeSubcollections':
    'Wenn true: Sub-Sammlungen rekursiv durchsuchen und alle Inhalte sammeln (nur für contentFilter="files"). Pagination erfolgt hier lokal; skipCount ist auf 400 begrenzt.',
  'get_collection_contents.param.maxResults':
    'Maximum number of items to return (1–100, default 20)',
  'get_collection_contents.param.skipCount':
    'Number of items to skip for pagination (default 0)',
  'get_collection_contents.param.excludeNodeIds':
    'Skip these node IDs in the result. Max 200.',
  'search_within_collection.title':
    'Suche in Sammlung',
  'search_within_collection.description':
    `Durchsuche/filtere die Inhalte INNERHALB einer bestimmten Sammlung — z.B. "welche Videos zu Zellteilung gibt es in dieser Sammlung?". Nutze dies, wenn du bereits eine Sammlung (nodeId) hast und sie per Volltext{filterClause} eingrenzen willst.
Für eine ungebundene Suche über das ganze Repository nutze search_content; um Inhalte ungefiltert zu listen get_collection_contents.
NOTE: Das Matching läuft über die direkten Inhalte der Sammlung (eine begrenzte Stichprobe von bis zu 100 Items, lokal geprüft — das Backend bietet keine sammlungsweite Suche). Die Ausgabe weist darauf hin, wenn die Sammlung größer ist.`,
  'search_within_collection.param.skillContext':
    'Arbeitszusammenhang, zu dem die für diese Sammlung freigegebenen Skills gezeigt werden sollen (Kontextname aus dem Registry-Dokument, z. B. „Redaktionsumgebung"). Liefert zusätzlich die Anleitung der Redaktion dazu und spart den Aufruf von get_skill_registry. Kostet 2 Abrufe, rund 1,0–1,4 Sekunden. Passt der Name nicht, kommt trotzdem der vollständige Katalog samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  'search_within_collection.filterClause':
    ' und Filtern ({filters})',
  'search_within_collection.param.nodeId':
    'The collection nodeId to search within (from search_collections).',
  'search_within_collection.param.query':
    'Full-text query, e.g. "Zellteilung". Empty = all contents (filtered).',
  'search_within_collection.param.educationalContext':
    'Bildungsstufe: "Primarstufe", "Sekundarstufe I", … or URI',
  'search_within_collection.param.discipline':
    'Fach: "Mathematik", "Biologie", … or URI',
  'search_within_collection.param.userRole':
    'Zielgruppe: ein Label aus dem Zielgruppen-Vokabular des Repositorys oder URI',
  'search_within_collection.param.learningResourceType':
    'Ressourcentyp: {examples}, … or URI',
  'search_within_collection.param.publisher':
    'Anbieter, wie er im Repository steht',
  'search_within_collection.param.license':
    'Lizenz: "CC BY 4.0", "gemeinfrei", … oder "OER" für alle frei nachnutzbaren (CC0/PDM/CC BY/CC BY-SA)',
  'search_within_collection.param.maxResults':
    'Maximum results (1–50, default 10)',
  'search_within_collection.param.skipCount':
    'Backend offset for "more results" paging (default 0)',
} as const satisfies Record<string, string>;
