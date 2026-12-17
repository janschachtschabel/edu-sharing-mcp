/**
 * tools/search/content-search-many.texts.ts - the words `search_content_many`
 * advertises and answers with.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. `{filterSentence}` is empty where the profile offers no filter.
 */

export const contentSearchManyTexts = {
  'search_content_many.title': 'Inhaltssuche (mehrere Anfragen)',
  'search_content_many.description':
    `Mehrere Inhaltssuchen in EINEM Aufruf — bis zu {maxQueries} Anfragen, je bis zu {maxResults} Treffer. Statt mehrerer search_content-Aufrufe: ein Material je Schritt eines Lernpfads, je Abschnitt, je Unterthema.
Jede Anfrage trägt eine eigene "id"; die Treffer stehen unter results[id] in KURZFORM (nodeId, Titel, URL, Beschreibung bis 200 Zeichen, Typ, Bildungsstufe, Lizenz).{filterSentence}
distinct: true zeigt jedes Material nur bei der Anfrage, zu der es am besten passt — die andere rückt aus ihren eigenen Treffern nach.
Was nicht beantwortet wurde, steht in "missing" (unresolved_filter, unsupported_filter, timeout …) und ist KEIN Befund „keine Treffer“; ein nicht auflösbarer Filter wird nie weggelassen.
NICHT: kein Blättern, keine Gesamtzahl, kein Volltext — "more" sagt nur: es gibt weitere. Mehr zu EINER Anfrage: search_content. Volle Details: get_nodes_details. Nur zählen: count_content_matches.`,
  'search_content_many.filterSentence':
    ' Filter ({filters}) gelten für alle Anfragen, ein Filter in einer Anfrage ersetzt dort den gemeinsamen.',
  'search_content_many.param.id': 'Eigene Kennung, eindeutig im Aufruf; Schlüssel der Antwort.',
  'search_content_many.param.query': 'Suchbegriff, das Thema ohne Rahmenwörter.',
  'search_content_many.param.filters': 'Filter nur für diese Anfrage; ersetzt den gleichnamigen gemeinsamen. Ein leerer Wert zählt als nicht angegeben.',
  'search_content_many.param.license': 'EINE Lizenz, z. B. "CC BY", "CC BY-SA", "CC0" oder der Schlüssel ("CC_BY"). Exakt geprüft. Eine Lizenzgruppe wie "OER" geht hier nicht.',
  'search_content_many.param.maxResults': 'Treffer je Anfrage (1–{max}, Vorgabe {default}).',
  'search_content_many.param.distinct': 'Jedes Material nur einmal, bei der am besten passenden Anfrage.',
};
