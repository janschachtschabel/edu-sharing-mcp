/**
 * tools/curation/curation-content.texts.ts - the words the tools of `curation-content.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationContentTexts = {
  'update_content.param.nodeId':
    'nodeId of the record to change.',
  'update_content.param.content':
    'Neuer Inhalt als Text (z. B. überarbeitetes Markdown). ERSETZT den vorhandenen Inhalt des Datensatzes; die bisherige Fassung bleibt in der Versionshistorie.',
  'update_content.param.contentFormat':
    'Format von content. Vorgabe: markdown. HTML wird nicht hochgeladen.',
  'update_content.param.fileBase64':
    'Neues Bild als Base64 oder data:-URL. ERSETZT den vorhandenen Inhalt. Erkannt werden PNG, JPEG, GIF und WebP — der Typ wird aus den Daten gelesen.',
  'update_content.param.commit':
    'true legt eine neue Version an (für den Abschluss einer Bearbeitung); false bearbeitet den Entwurf.',
  'update_content.param.versionComment':
    'Kommentar für die Versionshistorie, nur mit commit=true.',
  'create_content.param.title':
    'Titel des neuen Datensatzes. Pflichtangabe.',
  'create_content.param.url':
    'WEG 1 — das Material liegt woanders: Quell-URL (ccm:wwwurl), nur http/https. Der Inhalt bleibt extern und wird vom Repository erschlossen.',
  'create_content.param.content':
    'WEG 2 — der Datensatz trägt den Inhalt selbst: der Text, z. B. ein im Chat erstelltes Arbeitsblatt in Markdown. Für Inhalte ohne eigene URL.',
  'create_content.param.contentFormat':
    'Format von content. Vorgabe: markdown. HTML wird nicht hochgeladen.',
  'create_content.param.fileBase64':
    'WEG 2 für Bilder: die Bilddatei als Base64, wahlweise als data:-URL (data:image/png;base64,…) oder als reiner Base64-Text. Erkannt werden PNG, JPEG, GIF und WebP — der Typ wird aus den Daten gelesen, ein angegebener Typ wird ignoriert.',
  'submit_content.param.nodeId':
    'nodeId des Datensatzes, der zur Prüfung eingereicht werden soll.',
  'submit_content.param.comment':
    'Notiz für die Redaktion.',
  'update_content.title':
    'Inhalt bearbeiten',
  'update_content.description':
    'Ändere einen vorhandenen Datensatz: Metadaten (Titel, Beschreibung, Schlagwörter{dimensions} …) und/oder den INHALT selbst — mit content bzw. fileBase64 wird die hinterlegte Datei ERSETZT (z. B. ein überarbeitetes Arbeitsblatt); die bisherige Fassung bleibt in der Versionshistorie. Beides geht einzeln oder zusammen. ZWEISTUFIG: Ohne confirmToken wird nur eine Vorschau zurückgegeben und NICHTS geschrieben; erst ein zweiter Aufruf mit dem Schlüssel aus der Vorschau schreibt. Danach wird der Datensatz erneut gelesen und je Feld berichtet, was tatsächlich ankam. Eine id aus einer Sammlung ist eine Verknüpfung, nicht der Datensatz — geschrieben wird dann am Original, und die Vorschau nennt beide ids. Erfordert eine Anmeldung. NICHT für neue Inhalte (dafür create_content) und nicht zum Löschen.',
  'create_content.title':
    'Inhalt anlegen',
  'create_content.description':
    'Lege einen NEUEN Datensatz an. ZWEI WEGE: (1) url — das Material liegt woanders und wird verlinkt; vorher wird geprüft, ob es zu dieser URL schon einen Datensatz gibt, und dann nichts angelegt. (2) content oder fileBase64 — der Datensatz trägt den Inhalt selbst, als Datei. Das ist der Weg für im Chat erstellte Materialien (Arbeitsblatt als Markdown, erzeugtes Bild), die keine eigene URL haben. Genau eine Quelle angeben. ZWEISTUFIG: ohne confirmToken nur Vorschau, nichts wird angelegt; die Vorschau nennt bei einer Datei Name, Typ, Größe und Prüfsumme. Der Datensatz entsteht als Entwurf und geht NICHT automatisch in die redaktionelle Prüfung — dafür gibt es submit_content. Erfordert eine Anmeldung.',
  'submit_content.title':
    'Inhalt zur Prüfung einreichen',
  'submit_content.description':
    'Reiche einen vorhandenen Datensatz zur redaktionellen Prüfung ein (Workflow des Repositorys). Das ist ein eigener Schritt: Anlegen und Bearbeiten reichen NICHTS automatisch ein, damit kein Entwurf versehentlich in der Redaktions-Warteschlange landet. ZWEISTUFIG: ohne confirmToken nur Vorschau. Erfordert eine Anmeldung.',
} as const satisfies Record<string, string>;
