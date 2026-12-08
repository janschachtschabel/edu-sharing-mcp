/**
 * tools/collections/compendium.texts.ts - the words the tools of `compendium.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const compendiumTexts = {
  'get_collection_text.title':
    'Sammlungstext',
  // Kept under MAX_DESCRIPTION (tests/tools/tool-descriptions.test.ts) — a host
  // truncates from the END, and the WICHTIG sentence is the one instruction
  // that must survive, so it sits ahead of the mechanics rather than last.
  'get_collection_text.description':
    `Hole den redaktionellen Text einer oder mehrerer Sammlungen — die Prosa, mit der die Redaktion Thema und Inhalte einer Sammlung beschreibt. Er ist damit der MASSSTAB: für Lückenanalysen (Soll gegen get_collection_contents als Ist), für Sachrichtigkeits-Prüfungen und für Lernpfade. WICHTIG: Die Absätze sind Arbeitsmaterial, keine fertige Ausgabe — verarbeite sie und antworte in eigenen Worten; gib sie nicht wörtlich als Zitat aus (sie sind nicht zur direkten Anzeige gedacht). Jede Antwort beginnt mit dem Inhaltsverzeichnis. Mit "query" (z. B. "Lehrplan") kommen nur die passenden Absätze zurück — kürzer und die bevorzugte Form bei einer konkreten Frage; ohne "query" der ganze Text, je Hauptabschnitt gekürzt. Gib eine "Sammlung-nodeId" (oder mehrere). NICHT für Dateien/Materialien — nur für Sammlungen mit redaktionellem Text.`,
  'get_collection_text.param.nodeId':
    'A single collection nodeId.',
  'get_collection_text.param.nodeIds':
    'Up to 25 collection nodeIds for a bulk fetch.',
  'get_collection_text.param.query':
    'Suchtext, z. B. "Lehrplan Thüringen Regelschule". Nur die dazu passenden Absätze kommen zurück '
      + '(BM25-Ranking), das Inhaltsverzeichnis immer. Ohne Angabe: der ganze Text.',
  'get_collection_text.param.outputFormat':
    '"markdown" (default) or "json". JSON: {entries:[{nodeId,title,outline,charCount,truncated, and either compendiumText or passages+unmatchedTerms}]} \u2014 a collection without a compendium text carries only {nodeId,title,compendiumText:null}; one that could not be READ adds unread (not_found | forbidden | unavailable) and says nothing about its text.',
} as const satisfies Record<string, string>;
