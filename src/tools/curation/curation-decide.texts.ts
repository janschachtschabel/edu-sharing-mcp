/**
 * tools/curation/curation-decide.texts.ts - the words the tools of `curation-decide.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationDecideTexts = {
  'decide_suggestion.title':
    'Vorschlag annehmen oder ablehnen',
  'decide_suggestion.description':
    'Entscheide über einen hinterlegten Metadaten-Vorschlag. "accept" schreibt den Wert in den Datensatz, liest ihn zurück und vermerkt den Vorschlag erst dann als angenommen — kommt der Wert nicht an, bleibt der Vorschlag offen und das wird berichtet. "decline" vermerkt nur die Ablehnung und lässt den Datensatz unberührt. Die ID kommt aus list_suggestions. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
  'decide_suggestion.param.nodeId':
    'nodeId des Datensatzes.',
  'decide_suggestion.param.suggestionId':
    'ID des Vorschlags aus list_suggestions.',
  'decide_suggestion.param.decision':
    'accept übernimmt den Wert, decline lehnt ihn ab.',
} as const satisfies Record<string, string>;
