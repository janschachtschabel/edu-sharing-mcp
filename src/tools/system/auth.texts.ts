/**
 * tools/system/auth.texts.ts - the words the tools of `auth.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const authTexts = {
  'auth_status.title':
    'Anmeldestatus',
  'auth_status.description':
    `Sag, mit welchen Rechten dieser MCP-Server gerade auf das Repository zugreift. Nutze dies, wenn die Nutzerin fragt, ob sie angemeldet ist, warum sie bestimmte Inhalte (nicht) sieht, oder bevor du erklärst, dass etwas nicht zugänglich ist.
"mode": "anonymous" = nur öffentliche Daten (Standard); "service" = ein fest konfiguriertes Dienstkonto, dieselben Rechte für alle Nutzenden; "user" = die Rechte der angemeldeten Person.
WICHTIG: "authenticated" ist eine EIGENE Aussage. Ist mode="service" oder "user", aber authenticated=false, dann lehnt das Repository die hinterlegten Zugangsdaten ab. Dann schlagen ALLE Abfragen fehl — es kommen nicht etwa nur öffentliche Inhalte, sondern gar keine. Das ist ein Konfigurationsfehler; nenne ihn, statt zu sagen, es gebe zum Thema nichts.`,
} as const satisfies Record<string, string>;
