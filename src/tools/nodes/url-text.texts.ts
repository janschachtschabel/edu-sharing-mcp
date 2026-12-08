/**
 * tools/nodes/url-text.texts.ts - the words the tools of `url-text.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const urlTextTexts = {
  'get_url_text.title':
    'Volltext einer Webseite',
  'get_url_text.description':
    `Hole den Text einer BELIEBIGEN Webseite — auch einer Wikipedia-Seite — über den Extraktionsdienst. Damit lässt sich eine Seite zusammenfassen, vergleichen oder als Grundlage für Aufgaben und neue Datensätze nutzen.
NIMM DIES statt einer Websuche, sobald die Adresse bekannt ist — auch für den vollen Artikeltext einer Wikipedia-Seite; get_wikipedia_summary liefert nur den Anriss.
NICHT für Material aus diesem Repository: dafür get_content_text mit der nodeId — schneller, und es funktioniert auch dort, wo dieses Werkzeug scheitert.
Kein Text ist ein normales Ergebnis, kein Fehler: "reason" sagt warum. Bei "extraction_failed" lohnt genau ein zweiter Versuch mit dem anderen "method" (geschützte Seiten, Crawling-Sperren, reine Video-/Audiodateien).
UNSICHER (unsafe): ruft eine vom Aufrufer gewählte Adresse über einen fremden Dienst ab; abschaltbar per DISABLE_UNSAFE_TOOLS.`,
  'get_url_text.param.url':
    'Vollständige http(s)-Adresse der Webseite.',
  'get_url_text.param.method':
    '"browser" rendert JavaScript (Standard, langsamer); "simple" holt nur das HTML. ' +
      'Scheitert der eine Weg, ist der andere der sinnvolle zweite Versuch.',
  'get_url_text.param.maxChars':
    `Maximale Zeichenzahl (Standard {maxChars}). Längere Texte werden an einer Wortgrenze gekürzt und über "truncated" gemeldet.`,
} as const satisfies Record<string, string>;
