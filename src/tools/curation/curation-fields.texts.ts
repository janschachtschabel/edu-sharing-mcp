/**
 * tools/curation/curation-fields.texts.ts - the words the tools of `curation-fields.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const curationFieldsTexts = {
  'curation.field.title':
    'Titel (cclom:title), max. 255 Zeichen.',
  'curation.field.description':
    'Beschreibung (cclom:general_description).',
  'curation.field.keywords':
    'Schlagwörter. Werden zu den vorhandenen HINZUGEFÜGT, nicht ersetzt.',
  'curation.field.url':
    'Quell-URL (ccm:wwwurl); nur http/https.',
  'curation.field.language':
    'Sprachcode nach ISO 639-1, z. B. "de".',
  'curation.field.author':
    'Autor als Klartextname, z. B. "Maria Schmidt".',
  'curation.field.publisher':
    'Herausgeber.',
  'curation.field.licenseKey':
    'Lizenzschlüssel, z. B. CC_BY, CC_BY_SA, CC_0, PDM. Erfundene Werte werden abgelehnt.',
  'curation.field.licenseVersion':
    'Lizenzversion, z. B. "4.0". Bei CC-BY-Lizenzen sonst automatisch 4.0.',
  'curation.field.contentType':
    'Inhaltstyp als Label, z. B. {examples}. Ein Label oder eine Liste; ERSETZT die bisherigen Werte des Feldes (die bleibenden mitnennen).',
  'curation.field.educationalContext':
    'Bildungsstufe als Label, z. B. "Grundschule". Ein Label oder eine Liste; ERSETZT die bisherigen Werte des Feldes (die bleibenden mitnennen).',
  'curation.field.discipline':
    'Fach als Label, z. B. "Mathematik". Ein Label oder eine Liste; ERSETZT die bisherigen Werte des Feldes (die bleibenden mitnennen).',
  'curation.field.userRole':
    'Zielgruppe als Label, z. B. "Lehrer" oder "Lernende". Ein Label oder eine Liste; ERSETZT die bisherigen Werte des Feldes (die bleibenden mitnennen).',
  'curation.field.addDiscipline':
    'Fach als Label oder Liste — FÜGT hinzu, die bisherigen Werte bleiben (ersetzen: discipline; nicht beides zusammen).',
  'curation.field.addEducationalContext':
    'Bildungsstufe als Label oder Liste — FÜGT hinzu, die bisherigen Werte bleiben (ersetzen: educationalContext; nicht beides zusammen).',
  'curation.field.addUserRole':
    'Zielgruppe als Label oder Liste — FÜGT hinzu, die bisherigen Werte bleiben (ersetzen: userRole; nicht beides zusammen). '
    + 'In update_contents wird die Zielgruppe nicht geschrieben, sondern als Vorschlag hinterlegt.',
  'curation.field.qualityCorrectness':
    'Prüfergebnis Sachrichtigkeit ({property}) aus einer MASCHINELLEN Prüfung.{verdict}',
  'curation.field.qualityCopyrightLaw':
    'Prüfergebnis Urheberrecht ({property}) aus einer MASCHINELLEN Prüfung.{verdict}',
  'curation.field.qualityCriminalLaw':
    'Prüfergebnis Strafrecht ({property}) aus einer MASCHINELLEN Prüfung.{verdict}',
  'curation.field.qualityPersonalLaw':
    'Prüfergebnis Persönlichkeitsrecht ({property}) aus einer MASCHINELLEN Prüfung.{verdict}',
  'curation.field.qualityProtectionOfMinors':
    'Prüfergebnis Jugendschutz ({property}) aus einer MASCHINELLEN Prüfung.{verdict}',
  'curation.field.qualityDidactics':
    'Bewertung der Didaktik/Methodik ({property}).{scale}',
  'curation.field.qualityLanguage':
    'Bewertung der Sprache/Verständlichkeit ({property}).{scale}',
  'curation.field.qualityMedial':
    'Bewertung der medialen Aufbereitung ({property}).{scale}',
  'curation.field.qualityNeutralness':
    'Bewertung der Neutralität ({property}).{scale}',
  'curation.field.qualityTransparentness':
    'Bewertung der Anbieter-Transparenz ({property}).{scale}',
  'curation.field.qualityDataPrivacy':
    'Bewertung des Datenschutzes ({property}).{scale}',
  'curation.field.qualityCurrentness':
    'Bewertung der Aktualität ({property}).{scale}',
  'curation.field.qualityLogin':
    'Ist der Inhalt ohne Anmeldung zugänglich ({property})? "1" = ohne Login zugänglich, "0" = Zugang nur mit Login — oder die Beschriftung. Achtung: ccm:conditionsOfAccess sagt dasselbe dreiwertig und auf deutlich mehr Datensätzen; beide zu setzen kann sich widersprechen.',
  'curation.field.qualityRelevance':
    'Ist der Inhalt für Bildung geeignet ({property})? "1" = Ja - geeignet, "0" = Nein - ungeeignet — oder die Beschriftung.',
  'curation.confirmToken':
    'Bestätigungsschlüssel aus der Vorschau. Ohne ihn wird ausschließlich die Vorschau erzeugt.',
  // One sentence for all seven quality scales. The digit is what a model will
  // reach for; the caption is accepted too, so a value just read back can be
  // written again.
  'curation.field.scaleSentence':
    ' Stufe 0–5 als Ziffer (0 = schlechteste, 5 = beste) oder als Beschriftung der Stufe. Welche Stufe wie heißt, nennt lookup_vocabulary mit vocabulary="qualityScale".',
  // One sentence for all five findings fields: the verdict vocabulary is the
  // same for each, and repeating it per parameter is what a model reads when
  // it picks a value.
  'curation.field.verdictSentence':
    ' Erlaubt: "keine Auffälligkeiten gefunden (Maschine)" · "Auffälligkeiten gefunden (Maschine)" · "ungeprüft". Ein Ergebnis, das ein MENSCH geprüft hat, wird abgelehnt — das trägt die Redaktion selbst ein.',
} as const satisfies Record<string, string>;
