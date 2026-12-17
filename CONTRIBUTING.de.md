# Contributing (Beitragen)

> 🇩🇪 Deutsch · 🇬🇧 [English version](CONTRIBUTING.md)

Kurzleitfaden für Änderungen an diesem Repository. Ziel: kleine, verifizierte,
gut lesbare Änderungen, die das Projekt wartbar halten.

## Workflow

1. Vor dem Coden: die betroffenen Dateien lesen, kleinste sinnvolle Änderung planen.
2. Bei neuer Logik oder Bugfixes: **Test zuerst** (`node:test`), rot sehen, dann grün.
3. Vor „fertig“: alle vier Prüfungen unten laufen lassen — grün, und den Output
   ansehen. Genau diese laufen in CI; was hier rot ist, ist dort ein roter PR.
4. Docs (README, CHANGELOG, Kommentare) in derselben Änderung mitziehen.

```bash
npm install
npm run build      # tsc (strict)
npm run typecheck  # Typ-Gate über src + tests + Widget-Einstiegspunkte
npm run lint       # ESLint, nur Korrektheitsregeln
npm test           # Offline-Suite (node:test), kein Netzwerk nötig
```

`npm run test:live` gibt es ebenfalls und gehört bewusst **nicht** zu den
Prüfungen: es schreibt wirklich gegen das Staging-Repositorium und braucht
Dienst-Zugangsdaten aus `.env`, die CI nicht hat. Laufen lassen, wer die
Schreib-Pipeline ändert — die Offline-Suite fälscht das Upstream und belegt
damit, was wir senden, nie was das Repositorium annimmt.

`npm test` läuft zweimal — unter dem WLO-Profil und unter dem Standardprofil
`edu-sharing-default`. Ein neuer Test muss unter beiden bestehen, außer er prüft
absichtlich WLO-Daten: dann mit `wloTest(...)` aus `tests/profile-scope.ts` markieren
(oder eine ganze Datei mit `@profile wlo — <Grund>` im Kopf). Ein Test, der nur auf
Standard fehlschlägt, ist häufiger ein Kern-Fehler als ein WLO-Test.

„Kein Netzwerk nötig" ist erzwungen, nicht bloß beabsichtigt: `npm test` lädt
`tests/netguard.mjs`, das jeden Fetch an einen Nicht-Loopback-Host abbricht, den
kein `installFetchMock` abgefangen hat. Erscheint `netguard: the test suite must
not reach the network`, fehlt dem Test darunter sein Mock — ein echter
Upstream-Aufruf macht die Suite von einem laufenden Repository abhängig und kann
einen Test aus dem falschen Grund grün werden lassen (eine Zusicherung, die nur
prüft „irgendetwas ist fehlgeschlagen", unterscheidet einen Validierungsfehler
nicht von einem Verbindungsfehler).

## Sprache

- **Code-Bezeichner** (Variablen, Funktionen, Typen): Englisch.
- **Code-Kommentare** (`//`, `/* */`, JSDoc): **Englisch.** Bestehende deutsche
  Kommentare werden nicht flächig übersetzt — nur Kommentare, die man neu schreibt
  oder anfasst, sind englisch.
- **Nutzer-sichtbare Produkttexte** (Tool- und Parameter-Beschreibungen,
  Laufzeitausgaben): dürfen Deutsch sein (Zielgruppe WLO).
- Titel, Beschreibungen und Parameter-Beschreibungen eines Tools stehen nicht inline, sondern in
  `src/tools/<kategorie>/<modul>.texts.ts` neben dem Tool-Modul und werden beim Registrieren mit
  `toolText('<tool>.<feld>')` gelesen (siehe ARCHITECTURE §5, „Tool texts“). Schemas und Typen
  bleiben im Modul.
- Kommentare erklären **warum**, nicht was der Code offensichtlich tut.

## Tests

- Nur externe Grenzen mocken (Netzwerk via `tests/fetchMock.ts`), nie die zu
  testende Einheit selbst.
- Tests sind deterministisch (kein `Date.now()`/Zufall/Timing-Abhängigkeit ohne Not).
- Keinen Test abschwächen/skippen, nur um die Suite grün zu bekommen.

## Sicherheit

- Keine Secrets im Code — alles über Env.
- Externe Eingaben an Vertrauensgrenzen validieren (zod-Schemata der Tools).
- IDs vor der Interpolation in URLs kodieren (`encodeURIComponent`).
- Alle Upstream-Requests über `repoFetch` (erzwingt Timeout).
- Logging nur über `src/server/logger.ts` (JSON-Zeilen; im HTTP-Modus nach **stdout**, im
  stdio-Modus nach **stderr**, weil stdout dort dem MCP-Protokoll gehört).

## Commits

- [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`,
  `refactor:`, `test:`, `docs:`, `chore:`, `ci:`, `build:`.
- Eine logische Änderung pro Commit; keine gebündelten Feature+Refactor+Format-Sweeps.
- Kein Debug-Output, keine auskommentierten Code-Reste, keine Secrets committen.

## Umgebungsvariablen

Neue Env-Variablen immer in `README.md` (Tabelle), `.env.example`, `docker-compose.yml` **und** im Helm-Chart
(`deploy/helm/edusharing-mcp/`) dokumentieren — `tests/guards/helm-chart.test.ts`
schlägt fehl, wenn sich eine Variable, die Compose durchreicht, im Chart nicht setzen lässt.

## Abhängigkeiten

Die Laufzeit besteht bewusst aus zwei Paketen (`@modelcontextprotocol/sdk`,
`zod`). Vor einem dritten prüfen, ob Standardbibliothek, eine vorhandene
Abhängigkeit oder vorhandener Projektcode das schon abdeckt.

Updates innerhalb der Version (`npm update`) sind Routine. Zwei Majors werden
absichtlich zurückgehalten — sie gehören in eine eigene Änderung mit eigenem
Testlauf, nicht als Nebenwirkung fremder Arbeit:

| Paket | Bleibt auf | Grund |
|---|---|---|
| `@types/node` | 22.x | Muss die ÄLTESTE unterstützte Laufzeit beschreiben (`engines.node: ">=22"`). Neuere Typen ließen Code gegen APIs typprüfen, die Node 22 nicht hat. |
| `typescript` | 5.x | Ein Compiler-Major; bewusst hochziehen, mit voller Suite und Build als Gate. |
