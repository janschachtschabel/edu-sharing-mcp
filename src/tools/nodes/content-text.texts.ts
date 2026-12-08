/**
 * tools/nodes/content-text.texts.ts - the words the tools of `content-text.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const contentTextTexts = {
  'get_content_text.title':
    'Volltext',
  'get_content_text.description':
    `Der INHALT eines Materials — der eigentliche Text des Arbeitsblatts, Artikels oder Dokuments, nicht seine Metadaten. Der Knopf „Volltext anzeigen" führt hierher.
NIMM DIES, sobald es um den Inhalt geht: „zeig mir den Inhalt", „was steht in dem Arbeitsblatt", „den ganzen Text", „lies das Dokument", „zusammenfassen", „mach Aufgaben daraus", „passe es an Klasse 7 an". Auch dann, wenn die nodeId schon aus einer früheren Antwort im Gespräch stammt — dann genügt sie.
NICHT get_node_details: das liefert nur Metadaten (Titel, Fach, Lizenz, Link) und ist die Detailansicht, nicht der Inhalt.
Der Text kommt aus dem Repository (~0,3 s) oder, bei extern verlinktem Material, von der verlinkten Seite (\`source\`). Lange Texte werden gekürzt (\`truncated\`, \`maxChars\`).
Gibt es keinen Text, kommt \`source: "none"\` mit \`reason\` (\`access_denied\`, \`no_text_no_url\`, \`extraction_failed\`, \`node_not_found\`). Das ist kein Fehler, sondern die Auskunft, dass es wirklich keinen Text gibt: dann sag das — und **erfinde keinen Inhalt**.`,
  'get_content_text.param.nodeId':
    'nodeId of the material (from any search result).',
  'get_content_text.param.maxChars':
    `Max characters returned (default {maxChars}). Longer texts are cut at a word boundary and flagged via "truncated".`,
  'get_content_text.param.outputFormat':
    '"markdown" (default, the text with a short provenance header) or "json" (structured).',
} as const satisfies Record<string, string>;
