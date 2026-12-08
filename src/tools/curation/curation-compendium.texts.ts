/**
 * tools/curation/curation-compendium.texts.ts - the words the tools of `curation-compendium.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationCompendiumTexts = {
  'update_collection_text.title':
    'Sammlungstext bearbeiten',
  'update_collection_text.description':
    'Schreibe oder ersetze den redaktionellen Text einer Sammlung (Markdown) — die Übersichts-Prosa zur Sammlung. Mit remove=true wird der Text entfernt; die Sammlung und ihre Inhalte bleiben dabei unangetastet. ZWEISTUFIG: ohne confirmToken nur Vorschau, es wird nichts geschrieben. Danach wird zurückgelesen und berichtet, ob der Text wirklich ankam. Gilt nur für Sammlungen, nicht für einzelne Materialien. Erfordert eine Anmeldung.',
  'update_collection_text.param.nodeId':
    'nodeId der Sammlung.',
  'update_collection_text.param.text':
    'Der neue Sammlungstext als Markdown.',
  'update_collection_text.param.remove':
    'true entfernt den vorhandenen Text.',
  'update_collection_text.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
} as const satisfies Record<string, string>;
