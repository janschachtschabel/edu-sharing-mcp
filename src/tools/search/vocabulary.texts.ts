/**
 * tools/search/vocabulary.texts.ts - the words the tools of `vocabulary.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`, and
 * `<tool>.vocabulary.<name>` for each vocabulary the lookup can offer.
 */

export const vocabularyTexts = {
  'lookup_vocabulary.description':
    `Look up the values a field of this repository accepts — for SEARCH filters and for WRITING.
Lists the valid labels and URIs of one vocabulary; the \`vocabulary\` parameter names the
ones this repository offers.
Useful before calling a search tool, create_content, update_content or
suggest_metadata.`,
  'lookup_vocabulary.param.vocabulary':
    'Which vocabulary to list: {entries}',
  'lookup_vocabulary.vocabulary.educationalContext': '"educationalContext" (Bildungsstufen)',
  'lookup_vocabulary.vocabulary.discipline': '"discipline" (Schulfächer)',
  'lookup_vocabulary.vocabulary.userRole': '"userRole" (Zielgruppen)',
  'lookup_vocabulary.vocabulary.lrt': '"lrt" (Lernressourcentypen aggregiert)',
  'lookup_vocabulary.vocabulary.license': '"license" (CC-Lizenzen)',
  'lookup_vocabulary.vocabulary.targetGroup': '"targetGroup" (Themenseiten-Zielgruppen: teacher/learner/general)',
  'lookup_vocabulary.vocabulary.universitySubject': '"universitySubject" (Hochschulfächersystematik — groß; mit `query` eingrenzen)',
  'lookup_vocabulary.vocabulary.qualityScale': '"qualityScale" (Qualitätsbewertungen 0–5 bzw. 0–1 mit Beschriftung — zum Schreiben)',
  'lookup_vocabulary.vocabulary.qualityFinding': '"qualityFinding" (Prüfergebnisse einer Qualitätsprüfung — zum Schreiben)',
  'lookup_vocabulary.param.query':
    'Only for "universitySubject": a free-text term (e.g. "Maschinenbau") fuzzy-matched to candidate Hochschulfächer. Returns a pick-list of {label, URI}; the chosen URI is usable directly as a `discipline` filter. Ignored for the other vocabularies.',
  'lookup_publishers.description':
    `List the publishers/sources (Anbieter/Quellen) that provide content in this repository, with the
number of materials each has.
Use this to discover which institutions or platforms (e.g. "Serlo", "ZUM", "Bundeszentrale
für politische Bildung") publish here — for an overview, or to pick a valid value for the
\`publisher\` filter of the search tools. Optionally scope the counts to a topic via \`query\`
and/or a \`discipline\`/\`educationalContext\` filter ("who publishes biology material?").
Counts are facet aggregations over the live index, ordered by size.`,
  'lookup_publishers.param.query':
    'Optional free-text scope, e.g. "Photosynthese" — counts only publishers with matching content.',
  'lookup_publishers.param.discipline':
    'Optional subject filter (e.g. "Biologie", "Mathematik", or URI) to scope the publisher counts.',
  'lookup_publishers.param.educationalContext':
    'Optional educational level filter (e.g. "Sekundarstufe I", or URI) to scope the publisher counts.',
  'lookup_publishers.param.maxResults':
    'Maximum number of publishers to return (1–100, default 20; largest first).',
  'lookup_publishers.heading':
    '# Anbieter ({count})',
  'lookup_publishers.title':
    'Anbieter',
  'lookup_vocabulary.title':
    'Vokabular',
} as const satisfies Record<string, string>;
