/**
 * tools/curation/curation-fulltexts.texts.ts - the words `attach_fulltexts` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationFulltextsTexts = {
  'attach_fulltexts.title':
    'Volltexte für viele Datensätze anhängen',
  'attach_fulltexts.description':
    'Lege Volltexte (Markdown) für viele Datensätze mit EINER Bestätigung im textContent ab — bis zu {maxItems} Einträge, zusammen höchstens {maxBytes} Bytes (je Text {maxTextBytes}); mehr = mehrere Aufrufe. Je Datensatz dieselben Regeln wie attach_fulltext (Datensatz mit Datei abgelehnt, verlinkter Datensatz abgelehnt, zurückgelesen).\n'
    + 'Ohne Schlüssel: Vorschau mit counts {new, replaced, unchanged, refused}, refused [{nodeId, code, reason?}], unchangedItems. Mit confirmToken: liest jeden Datensatz erneut (kostet bei vielen Einträgen Zeit), schreibt dann ~40 s je Aufruf; complete: false → continuationToken (oder derselbe Aufruf) setzt ohne neue Bestätigung fort. Antwort: items [{nodeId, targetId?, status, code?, outcomeOpen?}]. Erfordert eine Anmeldung.',
  'attach_fulltexts.param.items':
    'Die Volltexte, höchstens {maxItems}.',
  'attach_fulltexts.param.nodeId':
    'nodeId des Datensatzes (eine Sammlungs-Verknüpfung wird am Original geändert).',
  'attach_fulltexts.param.markdown':
    'Der Volltext als Markdown.',
  'attach_fulltexts.param.source':
    'binary = aus der Datei gewonnen, website = von einer Webseite, manual = von Hand.',
  'attach_fulltexts.param.sourceUrl':
    'Quelle des Texts (http/https), bei website.',
  'attach_fulltexts.param.language':
    'Sprachcode, z. B. "de".',
  'attach_fulltexts.param.replace':
    'Vorhandene Volltexte ersetzen.',
  'attach_fulltexts.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'attach_fulltexts.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
