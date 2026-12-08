/**
 * tools/nodes/node-details.texts.ts - the words the tools of `node-details.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const nodeDetailsTexts = {
  'get_node_details.title':
    'Knoten-Details',
  'get_node_details.description':
    `Die DETAILANSICHT eines Datensatzes: Titel, Fach, Bildungsstufe, Lizenz, Anbieter, Link — die Metadaten, nicht der Inhalt. Für ein Material schnell (~0,3 s).
Wer „den Inhalt", „den ganzen Text" oder eine Zusammenfassung will, braucht get_content_text — nicht dieses Werkzeug. Dort kommt der Text notfalls von der verlinkten Seite und es wird gesagt, warum keiner da ist; \`includeTextContent\` hier ist die schnelle Variante ohne den Rückfall.
Liefert dieselben Felder wie die Suchwerkzeuge, als lesbare Labels. Optional: textContent, parents (Sammlungen des Datensatzes), accessInfo (Login nötig? Kosten? Werbung? Barrierefreiheit? OER-Status), qualityInfo (redaktionelle Bewertungen) und raw — Letzteres nur die gespeicherten Vokabularwerte und den Lizenzschlüssel ({rawProperties}), NICHT den ganzen Property-Bag.`,
  'get_node_details.param.skillContext':
    'Arbeitszusammenhang, zu dem die für diese Sammlung freigegebenen Skills gezeigt werden sollen (Kontextname aus dem Registry-Dokument, z. B. „Redaktionsumgebung"). Liefert zusätzlich die Anleitung der Redaktion dazu und spart den Aufruf von get_skill_registry. Kostet 2 Abrufe, rund 1,0–1,4 Sekunden. Passt der Name nicht, kommt trotzdem der vollständige Katalog samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  'get_node_details.param.nodeId':
    'Node ID of a content item or collection (from search results)',
  'get_node_details.param.includeTextContent':
    'Also fetch the stored full-text content of the node (crawled webpage/PDF text)',
  'get_node_details.param.includeParents':
    'Also fetch the parent collections this node belongs to',
  'get_node_details.param.includeRaw':
    'Include the unresolved vocabulary URIs and the licence key alongside the resolved labels',
  'get_node_details.param.includeQualityInfo':
    'Redaktionelle Qualitätsbewertung des Datensatzes mitgeben: Sachrichtigkeit, Didaktik, Sprache, Medien, Neutralität, Transparenz, Aktualität, Datenschutz, Bildungsrelevanz, Urheber-/Straf-/Persönlichkeitsrecht, Jugendschutz — als lesbare Bewertungen ("✰✰✰ gute Methodik", "keine Auffälligkeiten gefunden (Maschine)"). Nur wenige Datensätze sind bewertet; ein unbewertetes Feld fehlt in der Antwort. Standard: false.',
  'get_node_details.param.includeAccessInfo':
    'Also report access conditions (login? cost? advertising?), accessibility conformance (WCAG/BITV) and OER status. Costs no extra request. Only what the record carries.',
  'get_node_details.param.outputFormat':
    '"markdown" (default, human-readable) or "json" (structured data, easier to parse for callers)',
  'get_nodes_details.description':
    `Bulk-fetch metadata for multiple node IDs in parallel.
Saves N round-trips (e.g. resolving cards from a search).
Same FormattedNode shape as get_node_details (json mode), keyed by nodeId.

Optionally enrich each entry, as in get_node_details:
- includeTextContent: adds \`textContent\` (crawled/stored full text, capped) per node — the
  full text is the SLOW read, so it is fetched for at most the first {textEnrichMax} nodes;
  the rest are named in \`textContentSkipped\`. Ask for fewer ids, or use get_content_text.
- includeParents: adds \`parents\` (the collections each node belongs to) per node
- includeAccessInfo: adds \`accessInfo\` (login? cost? advertising? WCAG/BITV? OER status?)
  per node — no extra request
- includeQualityInfo: adds \`qualityInfo\` (editorial ratings: correctness, didactics,
  law, protection of minors) per node — no extra request either

Failed lookups (deleted node, network error) are returned in the \`failed\` array, not as
overall errors — so a single bad nodeId doesn't ruin the whole batch.`,
  'get_nodes_details.param.nodeIds':
    'Array of node IDs to fetch (max 50 per call).',
  'get_nodes_details.param.includeTextContent':
    'Also fetch the stored full-text content of each node (crawled webpage/PDF text)',
  'get_nodes_details.param.includeParents':
    'Also fetch the parent collections each node belongs to',
  'get_nodes_details.param.includeQualityInfo':
    'Redaktionelle Qualitätsbewertung des Datensatzes mitgeben: Sachrichtigkeit, Didaktik, Sprache, Medien, Neutralität, Transparenz, Aktualität, Datenschutz, Bildungsrelevanz, Urheber-/Straf-/Persönlichkeitsrecht, Jugendschutz — als lesbare Bewertungen ("✰✰✰ gute Methodik", "keine Auffälligkeiten gefunden (Maschine)"). Nur wenige Datensätze sind bewertet; ein unbewertetes Feld fehlt in der Antwort. Standard: false.',
  'get_nodes_details.param.includeAccessInfo':
    'Also report access conditions (login, cost, advertising), accessibility conformance and OER status per node. Costs no extra request.',
  'get_nodes_details.title':
    'Inhaltsdetails (Bulk)',
} as const satisfies Record<string, string>;
