/**
 * tools/collections/collection-stats.texts.ts - the words the tools of `collection-stats.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const collectionStatsTexts = {
  'get_collection_stats.description':
    `Verschaffe dir einen Überblick, WORAUS eine Sammlung besteht — wie viele Dateien (Inhalte) und Unter-Sammlungen, plus Aufschlüsselung der Dateien nach Materialtyp, Fach und Bildungsstufe. Nutze dies für einen schnellen Überblick vor dem Stöbern.
Die Aufschlüsselung zählt über bis zu 100 DIREKTE Kind-Dateien (Stichprobe, nicht der ganze Unterbaum); die Ausgabe weist darauf hin, wenn die Sammlung größer ist.`,
  'get_collection_stats.param.nodeId':
    'Collection node ID to profile.',
  'get_collection_stats.title':
    'Sammlungsstatistik',
} as const satisfies Record<string, string>;
