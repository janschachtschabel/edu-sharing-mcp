/**
 * tools/curation/curation-tree.texts.ts - the words `create_collection_tree` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationTreeTexts = {
  'create_collection_tree.title':
    'Sammlungsbaum anlegen',
  'create_collection_tree.description':
    'Lege einen ganzen Baum von Untersammlungen unter einer bestehenden Sammlung an — mit EINER Bestätigung.\n'
    + 'Ohne Schlüssel: Vorschau, die jeden Knoten mit Aktion nennt (anlegen / vorhanden). Mit confirmToken: der Plan läuft, bis zu ~40 s je Aufruf. Ist er nicht fertig, kommt complete: false mit continuationToken — derselbe Aufruf mit diesem Schlüssel setzt fort, ohne neue Bestätigung (30 min ab Bestätigung).\n'
    + 'Ein Schlüssel darf erneut vorgelegt werden (z. B. nach einem Abbruch): er setzt fort oder liefert dasselbe Ergebnis, legt nie doppelt an.\n'
    + 'onExisting: merge (Vorgabe) übernimmt eine vorhandene Untersammlung gleichen Titels (Groß/Klein und Leerzeichen egal); fail verweigert.\n'
    + 'Je Knoten optional {nodeMetadata}; `shared` setzt sie für den ganzen Baum, ein eigener Wert des Knotens ERSETZT ihn. Eine übernommene Sammlung bleibt unverändert.\n'
    + 'Grenzen: höchstens {maxChildren} Kinder je Knoten, Tiefe {maxDepth}, {maxNodes} Knoten. Antwort: nodes [{path, nodeId, status, code}], Pfad = Titel mit „/“.',
  'create_collection_tree.param.parentCollectionId':
    'Bestehende Sammlung, unter der der Baum entsteht.',
  'create_collection_tree.param.tree':
    'Knoten {title, description?, {nodeMetadata}, children?}, bis Tiefe {maxDepth}.',
  'create_collection_tree.param.discipline':
    'Fach als Label oder Liste, z. B. "Physik" — nur Name, Alias oder URI, kein Teilwort.',
  'create_collection_tree.param.educationalContext':
    'Bildungsstufe als Label oder Liste, z. B. "Sekundarstufe I".',
  'create_collection_tree.param.keywords':
    'Schlagwörter.',
  'create_collection_tree.param.shared':
    'Gemeinsame Werte für JEDEN neuen Knoten des Baums. Ein Knoten, der dasselbe Feld selbst nennt, ersetzt den gemeinsamen Wert (eine leere Liste schaltet ihn dort ab).',
  'create_collection_tree.param.onExisting':
    'merge (Vorgabe): eine vorhandene gleichnamige Untersammlung übernehmen. fail: verweigern.',
  'create_collection_tree.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'create_collection_tree.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
