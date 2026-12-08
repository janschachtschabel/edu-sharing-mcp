/**
 * tools/curation/curation-topic-page.texts.ts - the words the tools of `curation-topic-page.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationTopicPageTexts = {
  'set_topic_page.title':
    'Themenseiten-Variante festlegen',
  'set_topic_page.description':
    'Lege fest, WELCHE VARIANTE eine Themenseite öffentlich rendert. Eine Themenseite kann mehrere Varianten haben (z. B. für verschiedene Zielgruppen); dieses Werkzeug bestimmt die aktive. Die Variantenliste selbst wird nicht verändert — es werden keine Varianten angelegt, gelöscht oder umsortiert. Die passenden variantId-Werte liefert get_topic_page_content bzw. search_topic_pages. ACHTUNG: Die Änderung ist sofort öffentlich sichtbar. ZWEISTUFIG: ohne confirmToken nur Vorschau, es wird nichts geschrieben. Danach wird zurückgelesen und berichtet, ob die Seite die Variante wirklich rendert. Erfordert eine Anmeldung.',
  'set_topic_page.param.collectionId':
    'nodeId der Sammlung, zu der die Themenseite gehört.',
  'set_topic_page.param.variantId':
    'nodeId der Variante, die künftig gerendert werden soll.',
  'set_topic_page.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
} as const satisfies Record<string, string>;
