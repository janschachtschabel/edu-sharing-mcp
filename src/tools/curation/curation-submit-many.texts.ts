/**
 * tools/curation/curation-submit-many.texts.ts - the words `submit_contents` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationSubmitManyTexts = {
  'submit_contents.title':
    'Inhalte zur Prüfung einreichen',
  'submit_contents.description':
    'Reiche viele vorhandene Datensätze zur redaktionellen Prüfung ein — bis zu {max} mit EINER Bestätigung, etwa nach einem Upload. Nur einzelne Datensätze, keine Sammlungen oder Ordner.\n'
    + 'Ohne Schlüssel: Vorschau mit jedem Datensatz und dem Empfänger. Mit confirmToken: läuft bis zu ~40 s je Aufruf; ist es nicht fertig, kommt complete: false mit continuationToken (fortsetzen ohne neue Bestätigung, 30 min ab Bestätigung). Ein Schlüssel darf erneut vorgelegt werden — er setzt fort oder liefert dasselbe Ergebnis, reicht nie doppelt ein.\n'
    + 'Ein Datensatz, der schon zur Prüfung vorliegt, kommt als already zurück und wird nicht erneut eingereicht; ein gescheiterter Eintrag hält die übrigen nicht auf. Die Notiz gilt für alle. Antwort: items [{nodeId, status, code?}] — submitted, already, not_stored (mit Erfolg beantwortet, aber nicht in der Warteschlange), unverified, failed.\n'
    + 'Danach liegen die Datensätze bei der Redaktion und können nicht unbemerkt zurückgezogen werden. Für einen einzelnen: submit_content.',
  'submit_contents.param.items':
    'Die Datensätze, die eingereicht werden, höchstens {max}.',
  'submit_contents.param.nodeId':
    'nodeId des Datensatzes.',
  'submit_contents.param.comment':
    'Notiz für die Redaktion, an jedem der Datensätze.',
  'submit_contents.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'submit_contents.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
