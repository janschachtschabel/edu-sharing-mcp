/**
 * tools/search/find-by-url.texts.ts - the words `find_content_by_url` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of it.
 */

export const findByUrlTexts = {
  'find_content_by_url.title': 'Datensatz zur Adresse',
  'find_content_by_url.description':
    `Prüfe für bis zu {maxUrls} Web-Adressen, ob es im Repository schon einen Datensatz dazu gibt (Feld ccm:wwwurl) — vor dem Erschließen oder Anlegen einer Seite.
Je Treffer "match": "exact" = dieselbe Adresse (bis auf Groß-/Kleinschreibung) — als Dublette behandeln; "normalized" = gleich erst nach Bereinigung (Schrägstrich am Ende, Fragment, utm_*/fbclid/gclid entfernt) — nachfragen, nicht still als Dublette werten. Kein Volltext-Vergleich: eine andere Seite derselben Domain ist kein Treffer. Es erscheint nur, was die anfragende Anmeldung lesen darf.
Fehler stehen je Eintrag ("invalid_url", "upstream_busy", "not_found", "forbidden", "timeout", "upstream_error"), nicht für den ganzen Aufruf. Ein Eintrag mit "error" lässt die Prüfung OFFEN; nur "matches": [] ohne "error" heißt: kein Datensatz.
includeCollections=true zählt je Treffer die Sammlungen (kostet je Treffer zwei Abrufe).
Nicht für die thematische Suche — dafür search_content.`,
  'find_content_by_url.param.urls': 'Die zu prüfenden Adressen (http/https).',
  'find_content_by_url.param.includeCollections': 'Je Treffer die Zahl der Sammlungen mitliefern.',
};
