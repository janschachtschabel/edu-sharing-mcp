/**
 * tools/nodes/node-relations.texts.ts - the words the tools of `node-relations.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const nodeRelationsTexts = {
  'get_related_content.title':
    'Ähnliche Inhalte',
  'get_related_content.description':
    `Finde ähnliche Materialien zu einem Inhalt — "mehr wie dieses" / "was passt noch dazu" nach einer Suche oder Detailansicht. Andere Materialien mit gleichem Fach und gleicher Bildungsstufe. Der Widget-Knopf „Ähnliche Inhalte" führt hierher.
Gib die nodeId eines Inhalts oder einer Sammlung; das Tool liest deren Fächer/Stufen und sucht Material mit gleichem Profil (der Ausgangsknoten wird ausgeschlossen). Optional \`includeSiblings\` — die weiteren Inhalte der Eltern-Sammlung.`,
  'get_related_content.param.skillContext':
    'Arbeitszusammenhang, zu dem die für diese Sammlung freigegebenen Skills gezeigt werden sollen (Kontextname aus dem Registry-Dokument, z. B. „Redaktionsumgebung"). Liefert zusätzlich die Anleitung der Redaktion dazu und spart den Aufruf von get_skill_registry. Kostet 2 Abrufe, rund 1,0–1,4 Sekunden. Passt der Name nicht, kommt trotzdem der vollständige Katalog samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  'get_related_content.param.nodeId':
    'Seed node ID (content item or collection) to find related material for.',
  'get_related_content.param.maxResults':
    'Maximum number of related items (1–30, default 8).',
  'get_related_content.param.includeSiblings':
    'Also return the other contents of the seed\'s primary parent collection as "siblings".',
  'get_node_breadcrumb.description':
    `Zeige, WO eine Sammlung im Themenbaum sitzt — der Pfad von der Wurzelsammlung bis zum Knoten (Breadcrumb). Nutze dies zur Orientierung nach einem tiefen Drilldown.
Gilt für Sammlungs-Knoten; Datei-/Inhalts-Knoten (ccm:io) haben hier keinen Breadcrumb und liefern einen leeren Pfad.`,
  'get_node_breadcrumb.param.nodeId':
    'Collection node ID to build the breadcrumb for.',
  'get_node_collections.title':
    'Sammlungen eines Materials',
  'get_node_collections.description':
    'Zeigt, in WELCHEN Sammlungen ein Material geführt wird — die Antwort auf "wo ist das eingeordnet?" und "wo finde ich mehr davon?". Führt vom einzelnen Fundstück zurück zur kuratierten Sammlung, die es enthält. Gilt für Material-/Inhalts-Knoten; für die Einordnung einer SAMMLUNG im Themenbaum ist get_node_breadcrumb zuständig. Ein Material kann in mehreren Sammlungen liegen; in keiner ist ebenfalls ein normales Ergebnis und wird als solches benannt. Die nodeId aus einem Sammlungs-Listing funktioniert genauso wie die aus einer Suche.',
  'get_node_collections.param.nodeId':
    'nodeId des Materials. Die ID aus einem Sammlungs-Listing funktioniert genauso wie die aus einer Suche — der Server löst intern auf.',
  'get_node_breadcrumb.title':
    'Pfadnavigation',
} as const satisfies Record<string, string>;
