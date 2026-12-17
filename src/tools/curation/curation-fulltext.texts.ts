/**
 * tools/curation/curation-fulltext.texts.ts - the words the tool of `curation-fulltext.ts` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationFulltextTexts = {
  'attach_fulltext.title':
    'Volltext anhängen',
  'attach_fulltext.description':
    'Lege einen Volltext (Markdown) im textContent eines vorhandenen Datensatzes ab — dort, wo get_content_text ihn liest. Für Volltexte aus einer Datei, einer Webseite oder von Hand (source), bis {maxBytes} Bytes. Nur für einen Datensatz OHNE Datei: das Schreiben ersetzt den Inhalt des Datensatzes, eine vorhandene Datei ginge dabei verloren. ZWEISTUFIG: ohne confirmToken nur Vorschau (Datensatz, Größe, Prüfsumme, ob ersetzt wird). Schon in der Vorschau abgelehnt (code rejected, mit reason): would_replace_file (Datensatz trägt eine Datei oder einen früheren Volltext), link_record (verlinkter Datensatz: dessen Text liest das Repository von der Seite), not_a_record (Sammlung oder Ordner), exists. Steht derselbe Text schon da: nothing_to_do. Unmittelbar vor dem Schreiben wird erneut geprüft (changed_since_preview), danach zurückgelesen; eine Verknüpfung wird am Original geändert. Erfordert eine Anmeldung.',
  'attach_fulltext.param.nodeId':
    'nodeId des Datensatzes (eine Sammlungs-Verknüpfung wird am Original geändert).',
  'attach_fulltext.param.markdown':
    'Der Volltext als Markdown.',
  'attach_fulltext.param.source':
    'binary = aus der Datei gewonnen, website = von einer Webseite, manual = von Hand.',
  'attach_fulltext.param.sourceUrl':
    'Quelle des Texts (http/https), bei website.',
  'attach_fulltext.param.language':
    'Sprachcode, z. B. "de".',
  'attach_fulltext.param.replace':
    'Einen vorhandenen Volltext ersetzen.',
  'attach_fulltext.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
} as const satisfies Record<string, string>;
