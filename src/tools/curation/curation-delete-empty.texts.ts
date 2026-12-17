/**
 * tools/curation/curation-delete-empty.texts.ts - the words `delete_collections` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationDeleteEmptyTexts = {
  'delete_collections.title':
    'Leere Sammlungen löschen (Stapel)',
  'delete_collections.description':
    'Lösche viele Sammlungen mit EINER Bestätigung — aber NUR leere: ohne Untersammlung, ohne Verweis, ohne eigenes Material. Gedacht zum gefahrlosen Zurücknehmen eines falsch angelegten Baums; bis zu {max} nodeIds.\n'
    + 'Eine Sammlung, deren einziger Inhalt mitgenannte leere Untersammlungen sind, zählt als leer (Kinder werden zuerst gelöscht). Alles andere bleibt und kommt als not_empty zurück — das ist eine Antwort, kein Fehler. „Leer“ wird direkt gelesen, für die Vorschau und noch einmal unmittelbar vor jedem Löschen — es heißt: nichts, was DIESE Anmeldung sehen kann.\n'
    + 'Ohne Schlüssel: Vorschau mit jeder Sammlung und dem, was mit ihr geschieht. Mit confirmToken: läuft bis zu ~40 s je Aufruf; ist es nicht fertig, kommt complete: false mit continuationToken. Antwort: items [{nodeId, status, code?}] — deleted, not_empty, unverified, failed.\n'
    + 'Gelöschtes lässt sich nicht verlässlich wiederherstellen. Für EINE Sammlung samt Inhalt: delete_collection.',
  'delete_collections.param.nodeIds':
    'nodeIds der Sammlungen. Reihenfolge egal.',
  'delete_collections.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'delete_collections.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
