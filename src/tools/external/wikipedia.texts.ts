/**
 * tools/external/wikipedia.texts.ts - the words the tools of `wikipedia.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const wikipediaTexts = {
  'get_wikipedia_summary.description':
    `Wikipedia zu einem Begriff — Anriss (Vorgabe) oder der GANZE Artikeltext.
Für Hintergrundwissen neben Repository-Material, z.B. "was ist Photosynthese?".
fullText=true holt den vollständigen Artikel als Klartext, direkt von Wikipedia:
zum Zusammenfassen, für Aufgaben oder als Grundlage für einen neuen Datensatz.
{noWebSearch} Lange Artikel werden
gekürzt (maxChars, Vorgabe {defaultMaxChars}); die volle Länge wird genannt.
NICHT zum Suchen von Unterrichtsmaterial: dafür search_all.`,
  'get_wikipedia_summary.noWebSearch':
    'Dafür ist KEINE Websuche und kein get_url_text nötig.',
  'get_wikipedia_summary.noWebSearchWithoutUrlText':
    'Dafür ist KEINE Websuche nötig.',
  'get_wikipedia_summary.param.query':
    'Topic or article title, e.g. "Photosynthese".',
  'get_wikipedia_summary.param.language':
    'Wikipedia language edition (ISO-639 code). Default "de".',
  'get_wikipedia_summary.param.sections':
    'Leading paragraphs of the LEAD EXTRACT (1-3, default 1). Ignored when fullText=true.',
  'get_wikipedia_summary.param.fullText':
    'true = the whole article as plain text instead of the lead extract. Costs one extra request, because the title is resolved and relevance-checked first.',
  'get_wikipedia_summary.param.maxChars':
    'Only with fullText: cap on the returned text (default {defaultMaxChars}). Cut at a word boundary; the full length is disclosed. Real articles run to ~120.000 characters.',
  'get_wikipedia_summary.param.outputFormat':
    '"markdown" (default) or "json" ({query, found, summary}).',
  'get_wikipedia_summary.title':
    'Wikipedia-Zusammenfassung',
} as const satisfies Record<string, string>;
