/**
 * tools/bapi/bapi-flows.texts.ts - the words the tools of `bapi-flows.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const bapiFlowTexts = {
  'start_flow.title':
    'Auftrag (b-api-Flow) starten',
  'start_flow.description':
    'Starte einen freigegebenen Auftrag der b-api als die angemeldete Person, etwa „{flow}“: erzeugt Metadaten für Materialien und ÜBERSCHREIBT damit Titel, Beschreibung, Schlagworte, Fach, Bildungsstufe, Zielgruppe, Ressourcentyp und Sprache; jede Änderung legt eine neue Version an. Die Vorschau nennt jeden Datensatz, aber keine Feldwerte — die erzeugt der Auftrag erst beim Laufen. Was er schreibt, liest dieser Server NICHT selbst zurück; den Bericht liefert flow_status. ZWEISTUFIG: ohne confirmToken nur Vorschau, es wird nichts gestartet. Der Auftrag läuft danach im Hintergrund. Welche Aufträge es gibt: list_flows. Nur mit der eigenen Anmeldung.',
  'start_flow.param.flow':
    'Name des Auftrags, namespace/id — etwa „{flow}“. Welche es gibt: list_flows.',
  'start_flow.param.inputs':
    'Eingaben des Auftrags als JSON-Objekt (höchstens {maxKb} KB). Für {flow}: {"node_ids": [1–{max} nodeIds eigener, schreibbarer Materialien], "language": "{languages}"}.',
  'start_flow.param.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  'list_flows.title':
    'Freigegebene Aufträge',
  'list_flows.description':
    'Die Aufträge (b-api-Flows), die diese Anmeldung über diesen Server starten darf, je mit Beschreibung und Eingabeschema. Nur lesend, nur mit der eigenen Anmeldung.',
  'flow_status.title':
    'Stand eines Auftrags',
  'flow_status.description':
    'Der Stand eines eigenen Auftrags: running, succeeded (mit outputs, etwa dem Bericht je Material), failed, cancelled, unknown. Gibt den Bericht der b-api weiter; was der Auftrag geschrieben hat, liest dieser Server NICHT selbst zurück. Nur Aufträge, die diese Anmeldung über diesen Server gestartet hat; nach einem Neustart des Servers sind sie hier unbekannt. Nur lesend, nur mit der eigenen Anmeldung.',
  'flow_status.param.jobId':
    'jobId des Auftrags, wie sie beim Start zurückkam.',
  'cancel_flow.title':
    'Auftrag abbrechen',
  'cancel_flow.description':
    'Brich einen eigenen, noch laufenden Auftrag ab. Ohne Bestätigung — es geht nur um den eigenen Auftrag. Was er bis dahin geschrieben hat, bleibt. Nur mit der eigenen Anmeldung.',
  'cancel_flow.param.jobId':
    'jobId des Auftrags, wie sie beim Start zurückkam.',
} as const satisfies Record<string, string>;
