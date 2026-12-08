/**
 * tools/search/knowledge.texts.ts - the words the tools of `knowledge.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const knowledgeTexts = {
  'search.title':
    'Search',
  'search.param.query':
    'Search query, e.g. "Photosynthese Sekundarstufe I".',
  'fetch.title':
    'Fetch document',
  'fetch.param.id':
    'The node id (from a search result).',
  // `search`: both variants close on the SAME delimiting sentence, because the
  // boundary against `search_all` is not how much comes back - in rich mode
  // that is identical - but that this tool takes a single `query` by
  // convention and therefore cannot narrow anything.
  'search.delimitation':
    `NIMM search_all, SOBALD DIE ANFRAGE ETWAS EINGRENZT — ein Fach ("Biologie"), eine Stufe ("Klasse 7", "Sekundarstufe I"), einen Materialtyp ("nur Videos"), einen Anbieter, oder wenn weitere Treffer nachgeladen werden sollen. Dieses Werkzeug nimmt konventionsbedingt NUR einen Suchbegriff und hat für all das keinen Parameter; es würde die Einschränkung stillschweigend ignorieren.`,
  // Lean mode returns three fields per hit.
  'search.description.lean':
    `Belegstellen-Suche im Repository nach Unterrichtsmaterial — Video, Arbeitsblatt, Übung. Minimaler Einstieg nach der ChatGPT-Knowledge-Konvention: liefert je Treffer NUR {id, title, url}, danach fetch mit einer id für den Volltext. Gedacht für Zitate und Quellenangaben, meist modell-intern.
Liefert weder Vorschaubild, Lizenz, Fach und Stufe noch Sammlungen oder Themenseiten und kann die Oberfläche nicht anzeigen. {delimitation}`,
  // Rich mode adds the buckets and the widget - only the "delivers less" half drops.
  'search.description.rich':
    `Belegstellen-Suche im Repository nach Unterrichtsmaterial — Video, Arbeitsblatt, Übung. Nach der ChatGPT-Knowledge-Konvention: je Treffer {id, title, url} für Zitate, danach fetch mit einer id für den Volltext. Liefert zusätzlich dieselben Töpfe wie search_all (content/collections/topicPages mit Vorschaubild, Lizenz, Fach, Stufe) und zeigt die Oberfläche an.
{delimitation}`,
  // `fetch`, lean: the convention document, nothing rendered.
  'fetch.description.lean':
    `Fetch one node by its id and return the full document ({id, title, text, url, metadata}) for retrieval-augmented answers (the ChatGPT knowledge convention). Obtain ids from search first.
Carries fewer fields than get_node_details — no preview image, no download link, no keywords — and renders no interface. For compact metadata of MANY nodes use get_nodes_details.`,
  // `fetch`, rich: same document plus the node the results widget renders.
  'fetch.description.rich':
    `Fetch one node by its id and return the full document ({id, title, text, url, metadata}) for retrieval-augmented answers (the ChatGPT knowledge convention). Obtain ids from search first. Also returns the complete record (preview image, download link, licence, subject, level) and renders the detail view.
For compact metadata of MANY nodes use get_nodes_details.`,
} as const satisfies Record<string, string>;
