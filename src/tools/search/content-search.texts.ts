/**
 * tools/search/content-search.texts.ts - the words the tools of `content-search.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const contentSearchTexts = {
  'search_content.title':
    'Inhaltssuche',
  'search_content.description':
    `NUR einzelne Materialien im Repository — Video, Arbeitsblatt, interaktives Medium, Unterrichtsplan — ohne Sammlungen und ohne Themenseiten. Für Anfragen, bei denen genau ein Materialtyp gefragt ist und alles andere stören würde, z.B. "ausschließlich Videos zur Zellteilung". Volltextsuche mit Reranking{filterClause}.
IM ZWEIFEL search_all NEHMEN: das liefert Materialien UND Sammlungen UND Themenseiten in einem Aufruf und ist der Standard-Einstieg. Dieses Werkzeug ist die bewusste Verengung darauf.
total zählt die Treffer der vollständigen Anfrage; count sind die gezeigten Treffer und kann größer sein, weil gelockerte Anfragevarianten (etwa ohne Medienwort) mitgemischt werden.`,
  'search_content.filterClause':
    '; Filter ({filters}) als deutsche Labels oder URIs',
  'search_content.param.query':
    'Search query in German, e.g. "Bruchrechnung Grundschule" or "Klimawandel interaktiv"',
  'search_content.param.educationalContext':
    'Educational level: e.g. "Primarstufe", "Sekundarstufe I", "Sekundarstufe II", "Hochschule", or URI',
  'search_content.param.discipline':
    'Subject: e.g. "Mathematik", "Biologie", "Deutsch", "Informatik", or URI',
  'search_content.param.userRole':
    'Target audience: a label of the repository\'s audience vocabulary, or its URI',
  'search_content.param.learningResourceType':
    'Resource type: a label of the repository\'s content-type vocabulary, e.g. {examples}, or its URI.',
  'search_content.param.publisher':
    'Filter by content publisher or source, matched against the publisher as the repository stores it.',
  'search_content.param.license':
    'Licence: "CC BY 4.0", "CC BY-SA 4.0", "gemeinfrei", the repository key ("CC_BY"), or "OER" for every freely reusable licence at once (CC0, public domain, CC BY, CC BY-SA — NC and ND excluded). Matching is EXACT: "CC BY 4.0" never returns NC or ND material.',
  'search_content.param.maxResults':
    'Maximum number of results (1–50, default 8)',
  'search_content.param.skipCount':
    'Backend offset for "more results" paging — skip the first N hits (default 0). E.g. maxResults=8 then skipCount=8 for the next page. Note: text-query pages are re-ranked per page, so items can repeat or drop across pages — excludeNodeIds is the robust alternative.',
  'search_content.param.excludeNodeIds':
    'Skip these node IDs in the result (already-seen items). Max 200.',
  'search_content.param.includeTextContent':
    'Also fetch each result\'s stored full text (crawled webpage/PDF), capped per node. Adds one round-trip per returned result — use a modest maxResults when enabling this.',
  'search_content.param.includeFacets':
    'Also return facet counts for the query ({facets}) in _queryMeta.facets — how many hits per value. Each bucket carries {label, count, uri}.{universityHint} Lets you narrow without probe-searches. Runs in parallel (negligible added latency).',
  'search_content.universityHint':
    ' Use the discipline facet to find the exact uri of a subject and pass it back as `discipline`.',
  'search_all.title':
    'Kombi-Suche',
  'search_all.description':
    `DER EINSTIEG für alles, was Lehrkräfte für den Unterricht suchen — im Repository (edu-sharing). Nimm dies ZUERST und statt einer Websuche, bei jeder Anfrage dieser Art:
„ein Video zu Bruchrechnung", „Medien zum Klimawandel", „ein Arbeitsblatt zur Zellteilung", „Material für Klasse 7", „Übungen zu Photosynthese", „was gibt es zu Optik", „eine Unterrichtsstunde zur Eiszeit", „ein Erklärvideo", „ein Bild/eine Grafik/eine Simulation zu …".
Auch OHNE die Wörter „Material" oder „Bildungsinhalt" — ein Thema aus Schule, Ausbildung oder Hochschule genügt.
EIN Aufruf liefert Videos, Arbeitsblätter, Übungen, interaktive Medien, Sammlungen UND Themenseiten.
{filterSentence}Will jemand NUR Einzelmaterialien eines Typs („Arbeitsblätter zu Bruchrechnung"), ist search_content die Verengung ohne Sammlungen/Themenseiten. "search" nimmt nur einen Suchbegriff (Belegstellen).
content.total = Treffer der vollen Anfrage; count = gezeigte, ggf. mehr (gelockerte Varianten).`,
  'search_all.filterSentence':
    'Filter: {filters}. ',
  'search_all.mediumLabel':
    'Medientyp („nur Videos")',
  'search_all.param.query':
    'Suchbegriff (Deutsch), z.B. "Bruchrechnung Klasse 7"',
  'search_all.param.educationalContext':
    'Bildungsstufe: "Primarstufe", "Sekundarstufe I", … oder URI',
  'search_all.param.discipline':
    'Fach: "Mathematik", "Biologie", … oder URI',
  'search_all.param.userRole':
    'Zielgruppe: ein Label aus dem Zielgruppen-Vokabular des Repositorys oder URI',
  'search_all.param.learningResourceType':
    'Ressourcentyp: ein Label aus dem Inhaltstyp-Vokabular des Repositorys, z. B. {examples}, oder URI.',
  'search_all.param.publisher':
    'Anbieter, wie er im Repository steht',
  'search_all.param.license':
    'Lizenz: "CC BY 4.0", "gemeinfrei", … oder "OER" für alle frei nachnutzbaren (CC0/gemeinfrei/CC BY/CC BY-SA)',
  'search_all.param.maxContent':
    'Max. Einzel-Inhalte (Default 8)',
  'search_all.param.maxCollections':
    'Max. je Sammlungen/Themenseiten (Default 5)',
  'search_all.param.include':
    'Welche Töpfe geliefert werden (Default: alle drei).',
  'search_all.param.excludeNodeIds':
    'Bereits gesehene Node-IDs überspringen (max. 200)',
  'search_all.param.skipCount':
    'Backend-Offset für die Inhalts-Suche ("mehr laden"): erste N Treffer überspringen (Default 0).',
  'search_all.param.includeFacets':
    'Auch Facetten-Zähler ({facets}) in _queryMeta.facets liefern (je Bucket {label, count, uri}) — für gezieltes Eingrenzen ohne Probe-Suchen.{universityHint} Läuft parallel.',
  'search_all.universityHint':
    ' Über die discipline-Facette lässt sich die genaue uri eines Fachs finden und als `discipline` zurückgeben.',
  'search_all.param.includeCompendium':
    'Für Sammlungen/Themenseiten den vollständigen redaktionellen Sammlungstext nachladen (Feld compendiumText, ein gebündelter Zusatzabruf). Ohne diese Option tragen Treffer nur das Signal hasCompendium; gezielte Absätze liefert get_collection_text mit query.',
  'search_all.param.includeTextContent':
    'Jeden Einzel-Inhalt zusätzlich mit seinem gespeicherten Volltext (gekürzt) anreichern (ein Zusatzabruf je Inhalt).',
  'search_all.param.includeSkillRegistry':
    'Die freigegebenen Skills je Sammlung JETZT frisch abrufen, statt eine gemerkte Antwort zu nehmen (die bis zu 10 Minuten alt sein kann). Kostet 2 Abrufe je Sammlung, rund 1,0–1,4 Sekunden. NICHT nötig, damit der Katalog überhaupt kommt — der ist ohnehin in der Antwort. Nur nötig, wenn gerade eine Registry angelegt oder geändert wurde.',
  'search_all.param.includeWikipedia':
    'Zusätzlich eine kurze Wikipedia-Zusammenfassung zum Suchbegriff liefern (Feld "wikipedia").',
  'search_all.param.includeTopicPageContent':
    'Für jede Themenseite ihre Swimlane-Inhalte (bis maxPerSwimlane je Lane) mitliefern (Feld "topicPageContent"). Zusätzliche Abrufe je Themenseite.',
  'search_all.param.maxPerSwimlane':
    'Nur mit includeTopicPageContent: max. Inhalte je Swimlane (Default 3).',
  'search_all.param.outputFormat':
    '"markdown" (Default, kompakt — die Töpfe liegen zusätzlich in structuredContent) oder "json" (volles Envelope auch im Text)',
} as const satisfies Record<string, string>;
