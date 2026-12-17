/**
 * tools/curation/curation-update-many.texts.ts - the words `update_contents` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationUpdateManyTexts = {
  'update_contents.title':
    'Metadaten für viele Datensätze ändern',
  'update_contents.description':
    'Ändere die Metadaten vieler vorhandener Datensätze — bis zu {max} — mit EINER Bestätigung. Je Eintrag nodeId und Felder wie bei update_content.\n'
    + 'Der Server entscheidet je Feld: {direct} werden direkt GESCHRIEBEN und zurückgelesen; alles, was redaktionell bestätigt werden muss (Lizenz, Urheber, Herausgeber, Quell-URL, Sprache, Zielgruppe, Qualität), wird als VORSCHLAG hinterlegt (reason = Begründung). Verknüpfung → Original; auch Sammlungen.\n'
    + 'Ohne Schlüssel: Vorschau je Datensatz (was geschrieben, was vorgeschlagen wird), unchanged, refused. Mit confirmToken: liest jeden Datensatz erneut (kostet bei vielen Zeit), schreibt dann ~40 s je Aufruf; complete: false → continuationToken (oder derselbe Aufruf) setzt ohne neue Bestätigung fort. Antwort: items [{nodeId, targetId?, status, code?, outcomeOpen?, written, suggested}], status stored|suggested|partly|not_stored|unverified|failed.\n'
    + 'Für einen einzelnen Datensatz oder Dateiinhalt: update_content.',
  'update_contents.param.items':
    'Die Datensätze und ihre Änderungen, höchstens {max}.',
  'update_contents.param.nodeId':
    'nodeId des Datensatzes (oder der Sammlung), der geändert werden soll.',
  'update_contents.param.reason':
    'Begründung für die VORSCHLÄGE dieses Datensatzes (Pflicht im Repository; ohne Angabe ein Standardtext).',
  'update_contents.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'update_contents.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
