/**
 * tools/curation/curation-suggestions.texts.ts - the words the tools of `curation-suggestions.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationSuggestionsTexts = {
  'suggest_metadata.title':
    'Metadaten vorschlagen',
  'suggest_metadata.description':
    'Schlage Metadaten für einen Datensatz VOR, ohne ihn zu ändern. Die Vorschläge werden mit Begründung im Repository hinterlegt und können später angenommen oder abgelehnt werden — nutze das, wenn jemand anders entscheiden soll oder die Entscheidung nicht jetzt fällt. Sollen die Werte direkt in den Datensatz, ist update_content das richtige Werkzeug. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
  'suggest_metadata.param.nodeId':
    'nodeId des Datensatzes, für den vorgeschlagen wird.',
  'suggest_metadata.param.suggestions':
    'Ein Eintrag je Feld. Für mehrere Schlagwörter mehrere Einträge mit field="keywords".',
  'suggest_metadata.param.suggestions.field':
    'Feld, z. B. "title", "description", "keywords".',
  'suggest_metadata.param.suggestions.value':
    'Der vorgeschlagene Wert. Labels werden wie beim Bearbeiten aufgelöst.',
  'suggest_metadata.param.suggestions.reason':
    'Warum dieser Wert besser ist. Wird mitgespeichert und ist das, worauf die prüfende Person entscheidet.',
  'suggest_metadata.param.suggestions.confidence':
    'Wie sicher der Vorschlag ist (0–1).',
  'list_suggestions.title':
    'Vorschläge ansehen',
  'list_suggestions.description':
    'Zeige die hinterlegten Metadaten-Vorschläge zu einem Datensatz mit Begründung, Status und der ID, die decide_suggestion braucht. Ändert nichts. Erfordert eine Anmeldung.',
  'list_suggestions.param.nodeId':
    'nodeId des Datensatzes.',
  'list_suggestions.param.status':
    'Filter; ohne Angabe werden alle gezeigt. PENDING = noch offen.',
} as const satisfies Record<string, string>;
