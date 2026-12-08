/**
 * tools/curation/curation-delete.texts.ts - the words the tools of `curation-delete.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationDeleteTexts = {
  'curation_delete.param.nodeId':
    'nodeId des zu löschenden Eintrags.',
  'curation_delete.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'delete_content.title':
    'Inhalt löschen',
  'delete_content.description':
    'Lösche einen Datensatz endgültig. ZWEISTUFIG: ohne confirmToken wird nur gezeigt, was gelöscht würde, und nichts passiert. NICHT verwenden, um ein Material aus einer Sammlung zu nehmen — dafür gibt es remove_from_collection. Mit der id des Datensatzes verschwindet das Material aus allen Sammlungen, in denen es vorkommt. Mit der id einer Sammlungs-Verknüpfung (das ist es, was Sammlungslisten liefern) verschwindet nur die Verknüpfung, und der Datensatz bleibt bestehen — die Vorschau sagt, welcher der beiden Fälle vorliegt. Erfordert eine Anmeldung.',
  'delete_collection.title':
    'Sammlung löschen',
  'delete_collection.description':
    'Lösche eine Sammlung endgültig, samt ihrer Untersammlungen. Die darin verlinkten Materialien bleiben bestehen — eine Sammlung enthält Verweise, nicht die Inhalte selbst. ZWEISTUFIG: ohne confirmToken wird nur gezeigt, was gelöscht würde. Erfordert eine Anmeldung.',
} as const satisfies Record<string, string>;
