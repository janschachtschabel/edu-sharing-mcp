/**
 * tools/curation/curation-remove-many.texts.ts - the words `remove_from_collections` advertises.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationRemoveManyTexts = {
  'remove_from_collections.title':
    'Materialien aus Sammlungen nehmen',
  'remove_from_collections.description':
    'Nimm viele Materialien aus Sammlungen heraus — bis zu {max} Paare {nodeId, collectionId} mit EINER Bestätigung. Entfernt wird nur der Verweis; das Material bleibt bestehen und bleibt in allen anderen Sammlungen. Die nodeId darf die des Materials oder die des Verweises sein.\n'
    + 'Ohne Schlüssel: Vorschau mit jedem Paar. Mit confirmToken: bis zu ~40 s je Aufruf; ist es nicht fertig, kommt complete: false mit continuationToken (fortsetzen ohne neue Bestätigung, 30 min). Ein Schlüssel darf erneut vorgelegt werden.\n'
    + 'Ein Paar, das nicht in seiner Sammlung liegt, kommt als absent zurück; ein Material, das als Original direkt in der Sammlung liegt, wird nicht herausgenommen (failed, is_original — das würde es löschen); ein gescheitertes Paar hält die übrigen nicht auf. Antwort: pairs [{nodeId, collectionId, status, code?}].\n'
    + 'Umsortieren: add_to_collections mit removeFrom. Einzeln: remove_from_collection.',
  'remove_from_collections.param.pairs':
    'Die Paare aus Material und Sammlung, höchstens {max}.',
  'remove_from_collections.param.nodeId':
    'nodeId des Materials oder des Verweises in der Sammlung.',
  'remove_from_collections.param.collectionId':
    'nodeId der Sammlung, aus der es herausgenommen wird.',
  'remove_from_collections.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'remove_from_collections.param.continuationToken':
    'Schlüssel eines laufenden Plans aus der letzten Antwort (complete: false): setzt ihn ohne neue Bestätigung fort.',
} as const satisfies Record<string, string>;
