/**
 * tools/curation/curation-add-many.texts.ts - the words `add_to_collections` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationAddManyTexts = {
  'add_to_collections.title':
    'Materialien in Sammlungen aufnehmen',
  'add_to_collections.description':
    'Nimm viele vorhandene Materialien in Sammlungen auf — bis zu {max} Paare {nodeId, collectionId} mit EINER Bestätigung. Eine Sammlung enthält Verweise; das Material selbst bleibt, wo es ist.\n'
    + 'Ohne Schlüssel: Vorschau mit jedem Paar. Mit confirmToken: bis zu ~40 s je Aufruf; ist es nicht fertig, kommt complete: false mit continuationToken (fortsetzen ohne neue Bestätigung, 30 min). Ein Schlüssel darf erneut vorgelegt werden.\n'
    + 'Eine Verknüpfungs-id wird als ihr Original aufgenommen; schon Enthaltenes kommt als already zurück; ein gescheitertes Paar hält die übrigen nicht auf. Antwort: pairs [{nodeId, collectionId, filedId?, status, code?}].\n'
    + 'UMSORTIEREN: je Paar optional removeFrom — erst aufnehmen und zurücklesen, dann aus dieser Sammlung nehmen (moved). Scheitert das Entfernen: Code not_removed, es liegt dann in BEIDEN.\n'
    + 'Darf die Anmeldung an einem Ziel nur lesen, wird dort VORGESCHLAGEN (proposed, noch nicht aufgenommen). Die Vorschau nennt, was noch nicht öffentlich ist.\n'
    + 'Einzeln: add_to_collection.',
  'add_to_collections.param.pairs':
    'Die Paare aus Material und Sammlung, höchstens {max}.',
  'add_to_collections.param.nodeId':
    'nodeId des Materials (oder einer Verknüpfung auf es).',
  'add_to_collections.param.collectionId':
    'nodeId der Sammlung, in die es aufgenommen wird.',
  'add_to_collections.param.removeFrom':
    'Quell-Sammlung, aus der das Material NACH dem Aufnehmen herausgenommen wird (Umsortieren).',
  'add_to_collections.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'add_to_collections.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
