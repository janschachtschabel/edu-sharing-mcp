/**
 * tools/curation/curation-collections.texts.ts - the words the tools of `curation-collections.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationCollectionsTexts = {
  'curation_collections.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'create_collection.title':
    'Sammlung anlegen',
  'create_collection.description':
    'Lege eine neue Sammlung an — eine kuratierte Themenseite. Ohne parentId entsteht sie auf oberster Ebene, mit parentId als Untersammlung. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
  'create_collection.param.title':
    'Titel der Sammlung.',
  'create_collection.param.description':
    'Kurzbeschreibung.',
  'create_collection.param.parentId':
    'nodeId der übergeordneten Sammlung; weglassen für oberste Ebene.',
  'rename_collection.title':
    'Sammlung umbenennen',
  'rename_collection.description':
    'Ändere Titel und Beschreibung einer Sammlung. ZWEISTUFIG: ohne confirmToken nur Vorschau mit altem und neuem Titel. Erfordert eine Anmeldung.',
  'rename_collection.param.nodeId':
    'nodeId der Sammlung.',
  'rename_collection.param.title':
    'Neuer Titel.',
  'rename_collection.param.description':
    'Neue Beschreibung.',
  'add_to_collection.title':
    'Material in Sammlung aufnehmen',
  'add_to_collection.description':
    'Nimm ein vorhandenes Material in eine Sammlung auf. Das Material bleibt dabei dort, wo es ist — eine Sammlung enthält Verweise, es wird nichts verschoben oder kopiert. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
  'add_to_collection.param.collectionId':
    'nodeId der Sammlung.',
  'add_to_collection.param.nodeId':
    'nodeId des Materials.',
  'remove_from_collection.title':
    'Material aus Sammlung nehmen',
  'remove_from_collection.description':
    'Nimm ein Material aus einer Sammlung heraus. Das Material selbst wird NICHT gelöscht und bleibt in allen anderen Sammlungen erhalten — entfernt wird nur der Verweis aus dieser einen Sammlung. Zum wirklichen Löschen eines Materials gibt es delete_content. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
  'remove_from_collection.param.collectionId':
    'nodeId der Sammlung.',
  'remove_from_collection.param.nodeId':
    'nodeId des Materials.',
} as const satisfies Record<string, string>;
