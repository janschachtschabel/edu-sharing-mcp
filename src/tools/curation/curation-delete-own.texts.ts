/**
 * tools/curation/curation-delete-own.texts.ts - the words the tool of `curation-delete-own.ts` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationDeleteOwnTexts = {
  'delete_own_content.title':
    'Eigene Inhalte löschen',
  'delete_own_content.description':
    'Lösche EIGENE Datensätze aus dem persönlichen Bereich — nur die. Der Server prüft je Knoten, in der Vorschau und noch einmal direkt vor dem Löschen: ein Datensatz (keine Sammlung, kein Ordner, keine Verknüpfung), von DIESER Anmeldung angelegt, im persönlichen Bereich (auch in einem Ordner dort), nirgends verwendet und nicht öffentlich. Bis zu {max} nodeIds; nur mit der eigenen Anmeldung, nie über ein gemeinsames Konto. Ein Knoten, der eine Bedingung verletzt, bleibt: status kept mit code not_found, is_a_collection, is_a_folder, not_a_record, is_reference, not_own, not_in_home, in_use, is_public oder not_checked — eine Antwort je Knoten, kein Fehler. ZWEISTUFIG: ohne confirmToken nur Vorschau je Knoten (ist nichts löschbar, ohne Schlüssel). Mit confirmToken: items [{nodeId, status, code?}] — deleted, kept, failed, unverified. Nicht verlässlich wiederherstellbar. Für alles, was diese Anmeldung löschen darf: delete_content.',
  'delete_own_content.param.nodeIds':
    'nodeIds der eigenen Datensätze. Reihenfolge egal.',
  'delete_own_content.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
} as const satisfies Record<string, string>;
