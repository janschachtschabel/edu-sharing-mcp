/**
 * tools/search/content-count.texts.ts - the words `count_content_matches` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. `{filterSentence}` is empty where the profile offers no filter.
 */

export const contentCountTexts = {
  'count_content_matches.title': 'Treffer zählen',
  'count_content_matches.description':
    `Zähle für bis zu {maxQueries} Suchanfragen zugleich, wie viele passende Inhalte es im Repository gibt, dazu bis zu {maxTop} Treffer je Anfrage — Grundlage für "Wo hat meine Gliederung Lücken?".
Eine Suche je Anfrage, ohne Varianten und Umsortierung: "total" ist die Zahl des Repositorys (dieselbe Anfrage, dieselbe Zahl). Sie zählt jeden Volltexttreffer, auch schwache — die Top-Treffer zeigen, wie gut sie zum Thema passt.{filterSentence}
Zählt über das ganze Repository, nicht in einer Sammlung, und ohne Lizenzfilter. Nicht zum Lesen der Inhalte — dafür search_content.`,
  'count_content_matches.filterSentence':
    '\nFilter je Anfrage: {filters}. Ein nicht auflösbarer Filter wird NICHT weggelassen — die Anfrage steht dann in "missing" (unresolved_filter, bzw. unsupported_filter für einen Filter, den dieses Repository nicht kennt).',
  'count_content_matches.param.id': 'Eigene Kennung, kommt unverändert zurück.',
  'count_content_matches.param.top': 'Treffer je Anfrage (0–{maxTop}, Vorgabe 2).',
};
