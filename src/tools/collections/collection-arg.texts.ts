/**
 * tools/collections/collection-arg.texts.ts - the words of the `collection`
 * argument shared by the tools that work on ONE collection.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of it.
 */

export const collectionArgTexts = {
  'collection_arg.param.collection':
    'Titel der Sammlung STATT ihrer nodeId, z. B. "Optik". Er muss genau stimmen (Groß-/Kleinschreibung egal, '
    + 'Leerzeichen und Bindestrich gelten als derselbe Trenner; ä/ae, ß/ss und ein fehlender Trenner nur, wenn sonst '
    + 'nichts passt — das wird dann gesagt) — es wird nie geraten. Trägt keine oder mehr als eine Sammlung diesen '
    + 'Titel, oder konnte die Suche das nicht sicher feststellen, kommen statt eines Ergebnisses bis zu fünf '
    + 'Kandidaten mit Pfad (Fehlercode ambiguous_collection, error.reason several|none|unverified). Wird ignoriert, '
    + 'sobald eine nodeId angegeben ist.',
  'collection_arg.param.discipline':
    'Nur zusammen mit `collection`: Fach der gesuchten Sammlung (Label oder URI), um gleichnamige Sammlungen zu '
    + 'unterscheiden. Trägt genau eine gleichnamige dieses Fach, wird sie genommen (die ohne Fachangabe nennt die '
    + 'Antwort); trägt keine es, wird eine ohne Fachangabe NICHT genommen. Ein nicht erkanntes Fach grenzt nichts ein '
    + 'und wird in der Antwort genannt.',
  'collection_arg.param.collectionDiscipline':
    'Nur zusammen mit `collection`: Fach der gesuchten Sammlung (Label oder URI), um gleichnamige Sammlungen zu '
    + 'unterscheiden. Trägt genau eine gleichnamige dieses Fach, wird sie genommen (die ohne Fachangabe nennt die '
    + 'Antwort); trägt keine es, wird eine ohne Fachangabe NICHT genommen. Ein nicht erkanntes Fach grenzt nichts ein '
    + 'und wird in der Antwort genannt. NICHT der Inhaltsfilter `discipline`.',
  'collection_arg.missing': 'Bitte {idParam} oder collection angeben.',
};
