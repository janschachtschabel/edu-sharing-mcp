# edu-sharing MCP Server

> 🇩🇪 Deutsch · 🇬🇧 [English version](README.md)

Ein [Model-Context-Protocol](https://modelcontextprotocol.io)-(MCP-)Server, der
KI-Agenten das **Suchen und Abrufen offener Bildungsressourcen (OER)** aus
[WirLernenOnline (WLO)](https://wirlernenonline.de) über die öffentliche
edu-sharing-REST-API ermöglicht.

Er stellt **33 lesende Werkzeuge** unter dem WLO-Profil bereit (26 auf einer Standard-Instanz `edu-sharing-default`: Werkzeuge, die Skills, Sammlungstexte, Anbieter, Textextraktion, URL-Suche oder Wikipedia brauchen, werden nur registriert, wo die Instanz sie bedienen kann; `get_url_text` lässt sich per `DISABLE_UNSAFE_TOOLS` entfernen) für Volltextsuche, Sammlungs-/Themenseiten-
Navigation, Metadaten-Abfrage und Vokabular-Auflösung bereit — allesamt gegen die
anonyme, nur lesende öffentliche API. Ohne Anmeldung ist das die ganze
Oberfläche: keine Authentifizierung, keine Schreibzugriffe.

Dazu kommen **23 kuratierende Werkzeuge** (22 auf einer Standard-Instanz; Anlegen, Bearbeiten,
Einreichen, Volltexte, Sammlungen, Kompendialtexte, Metadaten-Vorschläge, welche Variante
eine Themenseite rendert, Löschen) und, wenn `BAPI_FLOWS` gesetzt ist, vier Flow-Werkzeuge
(`list_flows`, `flow_status`, `cancel_flow`, `start_flow`). Die kuratierenden Werkzeuge
werden für alle Aufrufenden *gelistet* — nur so erfährt ein Client, dass sich
eine Anmeldung lohnt — und **verweigern ohne sie**: die Antwort trägt die
Aufforderung, mit der der Client die Anmeldung startet. Jede Änderung wird vorher
gezeigt und bestätigt und hinterher zurückgelesen — siehe
[Kuratieren](#kuratieren-schreiben-in-wlo).

---

## Inhaltsverzeichnis

- [Konzept](#konzept)
- [Funktionen](#funktionen)
- [Voraussetzungen](#voraussetzungen)
- [Installation](#installation)
- [Konfiguration](#konfiguration)
- [Server starten](#server-starten)
- [REST-API](#rest-api-öffentlich-nur-lesend)
- [Prompt-Launcher](#prompt-launcher)
- [Tools](#tools)
- [Anmelden per OAuth](#anmelden-per-oauth)
- [Kuratieren](#kuratieren-schreiben-in-wlo)
- [Ausgabeformate](#ausgabeformate)
- [Filter & Vokabular](#filter--vokabular)
- [Deployment](#deployment)
- [Sicherheit & Betrieb](#sicherheit--betrieb)
- [Architektur](#architektur)
- [Entwicklung](#entwicklung)
- [Weitere Dokumente](#weitere-dokumente)

---

## Konzept

In WLO bündelt eine **Sammlung** (collection) Bildungsinhalte nach Thema, Fach
oder Bildungsstufe; Untersammlungen sind Unterthemen. Eine Sammlung mit einer
`ccm:page_config_ref`-Eigenschaft besitzt zusätzlich eine kuratierte
**Themenseite**: ein Seiten-Layout aus **Schwimmlinien** (Karussells) mit
zielgruppenspezifischen Varianten (Lehrende / Lernende / allgemein).

Beides ist also **nicht** dasselbe. Jede Themenseite ist eine Sammlung, aber nur
manche Sammlungen haben eine — gemessen für „Mathematik": 5 Sammlungen, davon 1
mit Themenseite. `search_collections` findet alle,
`search_topic_pages` die Teilmenge mit kuratierter Seite.

Alles, was der Server zurückgibt, sind öffentliche OER-Metadaten; der Server ist
ein schlanker Proxy vor edu-sharing ohne eigene Datenbank. Er hält nur Zustand im
Speicher (Skill-Registry-Cache, Bestätigungs-Token, Batch-Pläne) und die
Zugangs-Registry-Datei.

## Funktionen

- **33 lesende MCP-Tools** unter dem WLO-Profil, 26 auf Standard-edu-sharing (nach Fähigkeit registriert) — Inhaltssuche, Sammlungssuche, kombinierte Suche,
  Themenseiten und deren Swimlane-Inhalte, Fachportale, Baum-Navigation,
  Node-Details (einzeln & im Bulk), Vokabular-Abfrage, Anbieter-Abfrage,
  Health-Check, Wikipedia (Anriss oder GANZER Artikel per `fullText`), voller Kompendiumstext, Volltext
  eines Materials, Suche innerhalb einer Sammlung, verwandte Inhalte,
  Sammlungsstatistik, Node-Breadcrumb, Sammlungs-Zugehörigkeit eines Materials,
  Anmeldestatus, **WLO-Skill-Suche und Skill-Abruf** sowie die
  ChatGPT-`search`/`fetch`-Knowledge-Tools. `SKILL_TOOL_MODE=one-tool` ersetzt `search_skill` durch
  `get_skill_for_task` — `get_skill` bleibt in jedem Modus. Dazu kommt
  `get_url_text` (Text einer beliebigen Web-Adresse), das als **unsicher**
  deklariert und über `DISABLE_UNSAFE_TOOLS` abschaltbar ist.
- **23 kuratierende MCP-Tools** — für ALLE sichtbar, aber nur mit Anmeldung benutzbar (sie verweigern beim Aufruf und fordern die Anmeldung an): Datensätze
  anlegen, ändern, einreichen und löschen; Sammlungen anlegen, umbenennen,
  befüllen, leeren und löschen; Kompendialtexte schreiben; Metadaten
  vorschlagen, auflisten und entscheiden. Jede Änderung läuft über eine
  Vorschau mit einmaligem Bestätigungs-Token und wird danach zurückgelesen.
  Vollständige Liste mit Chat-Triggern: [docs/TOOLS.md](docs/TOOLS.md).
- **OpenAI-Apps-SDK-Unterstützung** — Anzeige-Tools liefern `structuredContent`
  (Tool-`outputSchema`) mit read-only-`annotations`, der Server annonciert
  werkzeugübergreifende `instructions`, und **vier inline gebündelte
  `ui://`-Widgets bedienen dreizehn Tools** (`search_content` und die übrigen Trefferlisten-Werkzeuge, dazu `search`/`fetch` unter `SEARCH_OUTPUT_MODE=rich`) (Suchergebnisse — geteilt von jedem
  Werkzeug, das eine Trefferliste liefert, mit Detailansicht im Widget,
  Kachelauswahl und Folgeaktionen je Kachel; Themenseiten-Swimlanes unter einem
  Titel/Beschreibungs-Kopf, jede Karte aufklappbar; ein interaktiver
  Sammlungs-Browser; und eine Leseansicht für den Volltext eines Materials),
  jeweils mit Widget-`_meta` (Beschreibung, CSP, `prefersBorder`) — theme-fähig,
  WCAG 2.2 AA, DE/EN. Nicht-Apps-Clients bleiben unberührt.
  Buttons, die das Gespräch fortsetzen, speisen eine Chat-Nachricht ein — das
  ist eine **ChatGPT-Erweiterung** (`sendFollowUpMessage`). Die
  MCP-Apps-Standardbrücke hat kein Gegenstück, deshalb entfallen diese Buttons
  auf anderen Hosts, statt tot zu erscheinen; die Widgets sind dort reine
  Anzeige. Lokale Bedienung (Detailansicht, Zurück, Baum aufklappen) läuft
  überall.
- **Qualitäts-Reranking** — Multi-Query-Expansion (Synonyme, Keyword, Titel,
  Stoppwort-Varianten), fusioniert mit Reciprocal Rank Fusion (RRF) und einem
  Metadaten-Qualitätsscore. Deterministische Sortierung.
- **Zwei Transporte** — stdio und ein eigenständiger Streamable-HTTP-Server —
  beide aus einer transport-agnostischen Server-Factory.
- **Öffentliche REST-Schicht** (HTTP-Modus) — nur lesende
  `GET /api/{search,compendium,topic-page,wikipedia}`-Wrapper über dieselben
  Services, für Nicht-MCP-KI-Werkzeuge und den Prompt-Launcher. Rate-limitiert,
  CORS `GET`, validiert. Siehe [REST-API](#rest-api-öffentlich-nur-lesend).
- **Prompt-Launcher** (HTTP-Modus) — eine self-contained, zweisprachige (DE/EN)
  statische Seite unter `/launcher.html`, geführt von **Boerdi**, der WLO-Eule:
  KI wählen, ein **Öffnen**-Button übergibt dem Chat das Wissen, die WLO-Dienste
  selbst zu nutzen (Suche + rohes JSON + fertige Skills aus `GET /api/collection`),
  als Claude/ChatGPT/Copilot/Gemini-Nachricht. Erweiterte Felder sind standardmäßig
  eingeklappt; ein Bookmarklet füllt eine Auswahl vor. Siehe [Prompt-Launcher](#prompt-launcher).
- **Persönliche Zugangsblöcke** (HTTP-Modus, per `AUTH_PRIVATE_KEY`
  einschaltbar) — eine Seite unter `/auth`, auf der sich jemand mit dem eigenen
  WLO-Konto anmeldet und einen Zugangsblock erhält, dessen Passwort **im
  Browser** verschlüsselt wurde. Einmal ins KI-Programm eintragen, sperren unter
  `/auth-revoke.html`. Anders als ein Basic-Header ist der Block für den
  KI-Anbieter unlesbar, außerhalb dieses Servers wertlos und ohne
  Passwortwechsel zurücknehmbar.
- **Deutsch ⇄ URI-Vokabular** — Filter akzeptieren deutsche Labels
  (`Mathematik`, `Grundschule`, `Lehrer/in`, `Video`) oder vollständige URIs.
- **Gehärteter HTTP-Modus** — Upstream-Timeouts, Größenbegrenzung des
  Request-Bodys, Rate-Limiting pro IP, URL-kodierte Node-IDs, strukturiertes
  JSON-Logging.

## Voraussetzungen

- **Node.js ≥ 22** (in `package.json` `engines` festgelegt; CI und das
  Docker-Image bauen/testen gegen Node 24).
- **npm ≥ 9**.

## Installation

```bash
git clone <repo-url>
cd wlo-mcp-server
npm install
npm run build
```

**Optional — damit sich Leute mit ihrem eigenen WLO-Konto anmelden können**
(HTTP-Modus). Ohne diesen Schritt liest der Server anonym, und `/auth` sagt, dass
dieser Server keine Zugänge ausgibt.

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out authkey.pem
[ -n "$(tail -c1 .env)" ] && echo >> .env   # .env endet evtl. ohne Zeilenumbruch
printf 'AUTH_PRIVATE_KEY="%s"\n' "$(cat authkey.pem)" >> .env
chmod 600 authkey.pem .env
docker compose config > /dev/null && echo "env OK"   # unter Docker: Parse-Test
```

Eine `.env` ist **keine Shell**: Wer dort `AUTH_PRIVATE_KEY="$(cat key.pem)"`
hineinschreibt, speichert genau diesen Text, und der Schlüssel wird beim Start
abgelehnt. Das `printf` oben trägt den PEM selbst ein. Der `tail -c1`-Schutz ist
keine Zierde: Hängt man an eine Datei an, deren letzte Zeile keinen Umbruch hat,
klebt der Schlüssel an dieser Zeile — und Compose kann die Datei dann überhaupt
nicht mehr lesen (im Feld passiert, 2026-08-05). Der öffentliche Schlüssel
wird daraus abgeleitet — eine zweite Variable gibt es bewusst nicht. **Wer diesen
Schlüssel hat, kann jeden ausgestellten Block zu einem lebenden WLO-Passwort
entschlüsseln**: nur auf den Server, nie ins Image und nie ins Repository.

## Konfiguration

Die gesamte Konfiguration erfolgt über Umgebungsvariablen. Kopieren Sie
`.env.example` nach `.env` und passen Sie sie nach Bedarf an. `REPOSITORY_URL` ist
Pflicht — ohne diese Variable startet der Server nicht; alles andere hat sinnvolle Standardwerte.

### Minimale Konfiguration je Betriebsart

`REPOSITORY_URL` ist die einzige Variable, die jede Betriebsart braucht. Eine WirLernenOnline-Instanz braucht zusätzlich `PROFILE=wlo` — ohne sie behandelt der Server das Repository als Standard-edu-sharing und bietet keine Fach- und Stufenfilter an. Was ein Setup darüber
hinaus meist setzt, hängt davon ab, wie der Server läuft:

| Betrieb | Start | Pflicht | Meist zusätzlich |
|---|---|---|---|
| Lokal, stdio (MCP-Client startet den Prozess) | `npm run dev` / `node dist/stdio.js` | `REPOSITORY_URL` | — |
| Lokal, HTTP | `npm run dev:http` / `npm run start:http` | `REPOSITORY_URL` | `PORT` (Standard `3000`) |
| Docker-Image, stdio | `docker run -i -e REPOSITORY_URL=… … node dist/stdio.js` | `REPOSITORY_URL` | — |
| Docker Compose (vServer, HTTP) | `docker compose up -d` mit `.env` | `REPOSITORY_URL` in `.env` | `TRUST_PROXY=1` hinter dem Proxy; siehe [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |

### Alle Variablen

| Variable | Standard | Geltungsbereich | Beschreibung |
|---|---|---|---|
| `REPOSITORY_URL` | — (**Pflicht**) | alle | edu-sharing-Instanz, mit der der Server kommuniziert. **Es gibt keine Vorgabe:** Server, Docker-Image und Wartungsskripte verweigern ohne sie den Start (eine Vorgabe ließ einmal eine `.env` ohne diese Zeile einen Datensatz in der Live-Instanz anlegen). Die Pfade sind über alle Instanzen hinweg identisch, daher ist diese Basis-URL der einzige Umschalter zwischen Repositories. Die Eingabe ist fehlertolerant: Leerzeichen, abschließende Slashes und ein abschließendes `/rest` werden entfernt; ein fehlendes Protokoll wird zu `https://`; ein reiner Host bekommt `/edu-sharing` angehängt. Verdächtige Werte (tiefe `/components/...`-Links, doppeltes `/edu-sharing`) erzeugen beim Start eine Warnung. |
| `PROFILE` | `edu-sharing-default` | alle | Metadatenprofil: welches Feld auf dieser Instanz Fach, Bildungsstufe, Inhaltstyp usw. trägt, welches Vokabular sie beschriftet und was davon gefiltert oder geschrieben werden kann. Eine eingebaute ID (`edu-sharing-default` für ein Standard-edu-sharing, `wlo` für WirLernenOnline; liegen in `profiles/`) oder der Pfad zu einem JSON-Profil. Ein Profil, das sich nicht laden lässt, verhindert den Start. Siehe [`docs/PROFILES.md`](docs/PROFILES.md). |
| `MDS_ID` | aus dem Profil (`-default-`; `mds_oeh` bei `wlo`) | alle | Metadatensatz, an den die Such-Endpunkte gerichtet werden. Ein Standard-edu-sharing kennt `mds_oeh` nicht und antwortet mit 400 — dort `-default-` setzen. Nur Buchstaben, Ziffern, `_`, `.` und `-`. |
| `DERIVE_RESOURCE_TYPE` | an bei `mds_oeh`, sonst aus | alle | Ob ein Medienwort in der Anfrage (Video, Arbeitsblatt, …) zu einem Inhaltstyp-Filter auf `ccm:oeh_lrt_aggregated` wird. Dieses Kriterium kennt nur der OEH-Metadatensatz; anderswo antwortet das Repository mit 400 und die ganze Suche scheitert. `1/true/yes/on` oder `0/false/no/off`. |
| `COLLECTION_TYPE` | `EDITORIAL` bei `mds_oeh`, sonst `default` | alle | Sammlungstyp für `create_collection` und `rename_collection`. Buchstaben, Ziffern und `_`. |
| `DISABLED_TOOLS` | _(nicht gesetzt)_ | alle | Tools, die der Server gar nicht erst anbietet. Kommagetrennte Namen; ein Eintrag mit `*` am Ende ist ein Präfix (`delete_*` entfernt alle vier Lösch-Werkzeuge: `delete_content`, `delete_collection`, `delete_collections`, `delete_own_content`). Werkzeuge, deren Fähigkeit die Instanz nicht hat, fehlen ohnehin. Beispiel: `DISABLED_TOOLS=delete_*,get_wikipedia_summary`. |
| `MCP_SERVER_NAME` | `edu-sharing-mcp` | alle | Name, den der Server im MCP-Handshake, in `/health` und in jeder Logzeile meldet. Eine WLO-Instanz setzt `wlo-mcp`. Buchstaben, Ziffern, `.`, `_` und `-`, höchstens 64 Zeichen; anderes fällt auf die Vorgabe zurück. |
| `REPOSITORY_NAME` | `edu-sharing` | alle | Name des Repositorys, wie Menschen es nennen. Steht in den Server-Instruktionen („This server gives access to <Name>, an edu-sharing repository …“), in der Statuszeile der Suche und in den Anmeldemeldungen. Buchstaben, Ziffern, Leerzeichen und `. , ' & ( ) _ -`, höchstens 60 Zeichen; anderes fällt auf die Vorgabe zurück. Eine WLO-Instanz setzt `WirLernenOnline`. |
| `REPOSITORY_ALIASES` | _(nicht gesetzt)_ | alle | Weitere Namen, unter denen Nutzer dasselbe Repository kennen, durch Komma getrennt, höchstens 5 (gleiche Zeichenregeln wie `REPOSITORY_NAME`; ungültige Einträge und Wiederholungen des Namens entfallen). Die Server-Instruktionen sagen dem Modell, dass alle diese Namen diesen Server meinen. Eine WLO-Instanz setzt `WLO,openeduhub`. |
| `ROOT_COLLECTION_ID` | nicht gesetzt | alle | Sammlung, deren Kinder die oberste Ebene bilden (Start von `search_collections` ohne `parentNodeId`, Fachauflösung in `browse_collection_tree`, Themenseiten-Teil von `search_all`). Ohne Wert gelten die öffentlichen Level-0-Sammlungen des Repositorys (Collection-API, `scope=EDU_ALL`). **WLO muss sie setzen**: `5e40e372-735c-4b17-bbf7-e827a5702b57` (Prod und Staging), weil die Fachportale unter einer Sammlung liegen und die Level-0-Liste eine andere Menge ist. An das Repository gebunden. |
| `SKILLS_COLLECTION_ID` | _(nicht gesetzt)_ | alle | nodeId der WLO-Sammlung mit den Launcher-**Skills** (hochgeladene Markdown-Dateien). Wenn gesetzt, nutzt `GET /api/collection` ohne `nodeId` diese als Default, und `search_skill` grenzt auf diesen Teilbaum ein. Nicht gesetzt → Aufrufer geben `?nodeId=` explizit an. |
| `SKILL_TOOL_MODE` | _(nicht gesetzt)_ | alle | `one-tool` ersetzt `search_skill` durch `get_skill_for_task`, das in einem Aufruf auswählt und lädt — die Werkzeugzahl ändert sich nicht (56 unter WLO, 48 auf Standard), und `get_skill` bleibt in jedem Modus: Registry und Sammlungstreffer geben nodeIds aus, die nur es laden kann. Weniger Roundtrips, weniger Kontrolle über die Auswahl. Jeder andere Wert lässt die Suche stehen. |
| `DISABLE_SKILL_SEARCH` | _(nicht gesetzt)_ | alle | `1`/`true`/`yes`/`on` entfernt `search_skill`, die repository-weite Skill-Suche, für ein Deployment, das Skills über die Sammlung findet, die sie freigibt. `get_skill` und `get_skill_registry` bleiben in jedem Fall. Ohne Wirkung bei `SKILL_TOOL_MODE=one-tool`, wo `get_skill_for_task` der einzige Weg ist, einen Skill zu finden. Alles andere (auch `false`) lässt die Suche an. |
| `SEARCH_OUTPUT_MODE` | `lean` | alle | `rich` lässt die ChatGPT-Knowledge-Werkzeuge `search` und `fetch` mit den Töpfen von `search_all` bzw. dem vollständigen Datensatz (Vorschaubild, Download-Link) samt Widgets antworten, statt in der schlanken Form `{id,title,url}` / `{id,title,text,url,metadata}`. Der Schalter wirkt auf beide zugleich, weil `search` → `fetch` ein Ablauf ist. Kostet Tokens (ein Mehrfaches an Text je Suche); ob ein Connector Zusatzfelder neben `results` akzeptiert, ist ungemessen — nach dem Einschalten einen Deep-Research-Prompt prüfen, der Rückweg ist diese Variable. |
| `SKILL_CACHE` | _an_ | alle | Hält den Katalog freigegebener Skills je Sammlung im Hintergrund warm, damit ein Sammlungs-Ergebnis ihn für **0** Zusatzabrufe mitbringt. Auf `off` (oder `0`/`false`/`no`) gesetzt, entfällt die Hintergrundarbeit **und** der Live-Rückfall je Anfrage — die Ausgabe trägt dann wieder den kostenlosen Hinweis auf `get_skill_registry`. Siehe [Der Skill-Registry-Cache](#der-skill-registry-cache). |
| `SKILL_CACHE_REFRESH_MS` | `300000` | alle | Wie oft der Hintergrund-Takt die Warteschlange abarbeitet und abgelaufene Einträge erneuert. Begrenzt auf 60 000 – 3 600 000. |
| `SKILL_CACHE_TTL_MS` | `600000` | alle | Wie lange eine gemerkte Antwort gilt, bevor sie neu geprüft wird. Nie kleiner als das Takt-Intervall. Eine vor zwei Minuten angelegte Registry erscheint also verzögert — `get_skill_registry` und `includeSkillRegistry: true` lesen live und kennen sie sofort. |
| `POOL_SIZE` | `25` | alle | Größe des Kandidaten-Pools **pro Suchvariante** für das Reranking (`enhancedSearch`) — **nicht** die Anzahl der zurückgegebenen Treffer (das ist `maxResults`). Kleiner = schneller/kleinere Abrufe bei minimal geringerer Recall-Quote. |
| `FETCH_TIMEOUT_MS` | `20000` | alle | Timeout pro Anfrage (ms) für jeden Upstream-edu-sharing-Aufruf. Verhindert, dass ein hängender Backend-Socket einen Tool-Aufruf blockiert. Aus Messung abgeleitet (Staging, 2026-08-02): Anlegen eines Datensatzes ohne URL 4,2–8,0 s, jeder andere Aufruf unter 2,5 s. Ein Anlegen oder Ändern mit `ccm:wwwurl` bekommt ein eigenes 60-s-Budget (`WWWURL_WRITE_TIMEOUT_MS`), weil das Repository die Seite rendert; die Einstellung des Betreibers wird nie unterschritten. |
| `SERVICE_USER` / `SERVICE_PASSWORD` | _(nicht gesetzt)_ | alle | Optionales Dienstkonto. Nicht gesetzt (Standard) → der Server liest **anonym**, nur öffentliche Inhalte, exakt wie bisher. Beide gesetzt → jeder Aufruf meldet sich per HTTP Basic mit diesem einen Konto an, **alle** Nutzenden dieses MCP sehen also dieselben erweiterten Inhalte. Dafür ein eigens angelegtes, schreibgeschütztes Konto verwenden: was es sieht, sieht jede:r, und im edu-sharing-Protokoll steht das Dienstkonto statt der Person. Eine halbe Angabe gilt als keine. **Falsche Zugangsdaten schalten nicht auf „nur öffentlich“ zurück** — das Repository antwortet mit `401` (gemessen gegen die Produktion am 2026-07-31, auf dem Identitäts- wie auf dem Such-Endpunkt), damit schlägt jede Abfrage fehl und der Server liefert gar nichts. Wer anonym lesen will, lässt beide Variablen weg. Mit dem Werkzeug `auth_status` prüfen: `mode: "service"` zusammen mit `authenticated: false` heißt, die Zugangsdaten werden abgelehnt. HTTP Basic, weil es neben dem Session-Cookie das einzige Schema ist, das die edu-sharing-OpenAPI deklariert. **Geltungsbereich:** Das Dienstkonto gilt nur für den MCP-Endpunkt. Die öffentliche REST-Schnittstelle (`GET /api/*`) und die Launcher-Seite bleiben bewusst anonym — sie sind ohne Anmeldung aus dem Internet erreichbar; würden sie das Konto erben, wäre alles, was es sieht, für jede:n lesbar. Bei einer Repository-URL ohne `https` gehen die Zugangsdaten im Klartext über die Leitung (Basic ist base64, keine Verschlüsselung); der Server warnt darüber beim Start. |
| `ALLOW_SERVICE_WRITES` | _(nicht gesetzt)_ | alle | Erlaubt dem **Dienstkonto** die kuratierenden (schreibenden) Werkzeuge. Standardmäßig aus: eine Änderung unter einem gemeinsamen Konto ist niemandem zuzuordnen — in der Historie des Repositorys steht der Kontoname, nicht die Person, die sie angefordert hat. Wer sich mit dem eigenen WLO-Login meldet, darf immer schreiben und braucht hier nichts; anonyme Aufrufende dürfen nie — sie sehen die Werkzeuge (nur so lernt ihr Client, eine Anmeldung anzubieten), und jeder Aufruf wird abgelehnt. Gilt ebenso für den stdio-Modus, wo die Zugangsdaten aus der Umgebung kommen und daher als Dienstkonto gelten. Gültige Werte: `1`, `true`, `yes`, `on`; alles andere (auch `false`) lässt es aus. Siehe [Kuratieren](#kuratieren-schreiben-in-wlo). |
| `ALLOW_PREPARED_WRITES` | _(nicht gesetzt)_ | alle | Erlaubt einem angemeldeten Aufrufer, einen Schreibvorgang zu **vorbereiten**, statt ihn auszuführen: die Antwort beschreibt dann die Anfrage, die eine andere Stelle — typischerweise ein Widget im Browser der Nutzerin, mit deren eigener Sitzung — abschickt. Gibt kein Schreibrecht (anders als `ALLOW_SERVICE_WRITES`); anonyme Aufrufer können nicht vorbereiten. Aus, solange nichts eingebettet ist. Gültige Werte: `1`, `true`, `yes`, `on`. |
| `REVIEW_RECEIVER` | _(nicht gesetzt — `submit_content` und `submit_contents` verweigern)_ | alle | Gruppe (`GROUP_…`) oder Person, der ein zur redaktionellen Prüfung eingereichter Datensatz zugewiesen wird. Bewusst keine Vorgabe: ein Repository nimmt eine Einreichung an einen unbekannten Empfänger mit `200` an, und niemand sieht sie. Eine Gruppe wird vor jeder Einreichung nachgeschlagen; bei `404` wird nichts eingereicht. Eine WLO-Instanz setzt `GROUP_ORG_WLO-Uploadmanager`. |
| `AUTH_PRIVATE_KEY` | _(nicht gesetzt)_ | http | PKCS#8-PEM, das **persönliche Zugangsblöcke** einschaltet: Wer sich unter `/auth` einen verschlüsselten Block holt, trägt ihn einmal als `Bearer …` in das Authorization-Feld seines KI-Programms ein und kann ihn unter `/auth-revoke.html` (oder `/auth/revoke` — dieselbe Seite) sperren: entweder durch Einfügen des Blocks oder per WLO-Anmeldung, die alle Zugänge des Kontos auf einmal beendet. Der zweite Weg ist der einzige für OAuth-Nutzer, die ihren Block nie zu sehen bekommen. Pro Konto gelten die zehn zuletzt geholten Blöcke. Nicht gesetzt heißt: Funktion komplett aus — die `/auth/…`-Endpunkte antworten 404, die Seiten sagen es, ein Bearer-Header wird abgelehnt wie bisher. Der öffentliche Schlüssel wird hieraus **abgeleitet**, es gibt also keine zweite Variable, die auseinanderdriften könnte. Erzeugen mit `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`. **Dieser Schlüssel entschlüsselt jeden ausgestellten Block zu einem lebenden WLO-Passwort** — er gehört in die `.env` auf dem Server, nie ins Image und nie ins Repository. |
| `AUTH_PRIVATE_KEY_PREVIOUS` | _(nicht gesetzt)_ | http | Der vorherige Schlüssel während eines Wechsels. Ausgestellt wird immer mit dem aktuellen, geöffnet mit beiden — sonst würde ein Wechsel alle Nutzerkonfigurationen gleichzeitig ungültig machen. Nach dem Überlappungsfenster wieder entfernen. Ein unbrauchbarer Wert schaltet die Funktion **aus**, statt das Fenster still zu verwerfen: sonst bräche genau das, wofür es existiert, und man erführe es von Nutzerbeschwerden statt aus dem Start-Log. |
| `AUTH_REGISTRY_PATH` | `/data/access-registry.json` | http | Ablageort der Positivliste ausgestellter Zugangs-IDs. Sie enthält IDs, Benutzernamen und Ausstellungszeitpunkt — **nie ein Credential**. Es ist eine POSITIV-Liste: Geht sie verloren, funktioniert kein Block mehr (unbequem) statt dass jeder widerrufene wieder gilt (unsicher). In Docker ist das das einzige beschreibbare Volume; `read_only: true` gilt für alles andere weiter. **Sichern.** |
| `PUBLIC_BASE_URL` | _(nicht gesetzt)_ | http | Die öffentliche Adresse, die Clients eintragen, z. B. `https://wlo-mcp.example.org` — Schema und Host, ohne Pfad. Sie steht in den OAuth-Discovery-Dokumenten (`/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`) als Adresse der eigenen Endpunkte. Nicht gesetzt heißt: diese Pfade antworten 404 — außer bei `TRUST_PROXY=1`, dann wird die Adresse aus dem `Host`-Kopf der Anfrage abgeleitet, und der kommt vom AUFRUFER. Setzen: ein gefälschter Kopf schickte sonst den Browser eines Nutzers auf eine Anmeldeseite, die uns nicht gehört. Nur scheinbar unabhängig von den Zugangsblöcken — ohne `AUTH_PRIVATE_KEY` ist beides aus, denn eine OAuth-Anmeldung stellt genau denselben Block aus. |
| `INBOX_ID` | `-inbox-` | alle | nodeId des Ordners, in dem neue Datensätze landen, wenn der Server unter dem **Dienstkonto** schreibt (ein persönlicher Login legt in `-userhome-` an). Vorgabe ist der Repository-eigene Alias `-inbox-`; für einen gemeinsamen Ordner die nodeId setzen. nodeIds gelten nur für ein Repository, deshalb gibt es bewusst keine eingebaute ID. |
| `AUTH_CREDENTIAL_LIMIT` | `10` | HTTP-Modus | Wie viele **verschiedene** Logins eine Client-Adresse innerhalb von 10 Minuten vorzeigen darf; darüber 429. Der Server reicht einen mitgeschickten `Authorization`-Header nach oben weiter, könnte also zum Durchprobieren von WLO-Logins unter *unserer* Adresse dienen. Eine Anfragen-pro-Minute-Grenze wäre hier das falsche Mittel — ein Modus-3-Client sendet den Header bei **jedem** Aufruf. Das Signal sind verschiedene Logins: eine echte Person hat genau eines. `0` schaltet die Prüfung ab. |
| `TICKET_CREDENTIAL_LIMIT` | `200` | HTTP-Modus | Dieselbe Schranke für `POST /auth/ticket`, wo ein eingebettetes Widget das Ticket der auf der Gastgeberseite angemeldeten Person eintauscht — mit **eigenem** Budget und eigenen Töpfen, damit die Seitenaufrufe eines Besuchers nicht das `/auth/issue`-Budget derselben Adresse aufzehren. Zwanzigmal so hoch wie die Zeile darüber, und zwar aus dem Grund, auf dem die CORS-Ausnahme dieses Endpunkts ohnehin ruht: ein Ticket vergibt das Repositorium, es ist nicht ratbar — die Anzahl *verschiedener* Tickets von einer Adresse sagt also nichts über einen Angriff aus, während die Adresse im Regelfall geteilt ist: ein Widget auf einer Portalseite hängt eine ganze Klasse hinter eine NAT-Adresse. Bei `10` bekam die elfte angemeldete Person des Tages eine Absage. Unbegrenzt ist es trotzdem nicht: der Zähler behält je verschiedenem Ticket einen Hashwert für das Zeitfenster, und genau das wird hier begrenzt. Die schärfere Bremse ist ohnehin `API_RATE_LIMIT_RPM` mit rund 300 Versuchen im selben Fenster. `0` schaltet die Prüfung ab. |
| `READY_PROBE_MS` | `30000` | HTTP-Modus | Abstand der Repository-Probe hinter `GET /ready`: eine anonyme Suche mit einem Treffer, die nach dem Start zugleich den Suchpfad aufwärmt. `0` = keine regelmäßige Probe; `/ready` fragt dann bei Bedarf, höchstens alle 30 s. |
| `METRICS_TOKEN` | – | HTTP-Modus | Schaltet `GET /metrics` (Prometheus-Text) auf dem öffentlichen Port ein, beantwortet nur mit `Authorization: Bearer <token>`. Mindestens 16 Zeichen; kürzer wird mit einer Warnung abgelehnt, und der Pfad bleibt aus (404). |
| `INTERNAL_PORT` | `0` | HTTP-Modus | Zweiter Listener nur für `/health`, `/ready` und `/metrics` — für Proben und einen Scraper, die der öffentliche Proxy nicht erreicht. Dort braucht `/metrics` kein Token, außer `METRICS_TOKEN` ist gesetzt; der Server warnt beim Start, wenn dieser Port ohne Token auf allen Schnittstellen lauscht. `0` = keiner. |
| `INTERNAL_BIND_ADDR` | alle Schnittstellen | HTTP-Modus | Schnittstelle des internen Ports, z. B. `127.0.0.1`. |
| `INTERNAL_PATHS_PUBLIC` | `1` | HTTP-Modus | `0` nimmt `/ready` und `/metrics` vom öffentlichen Port (nur mit einem `INTERNAL_PORT` ungleich `PORT`, sonst mit Warnung ignoriert). `/health` bleibt öffentlich. |
| `LOG_LEVEL` | `info` | beide | `debug`, `info`, `warn` oder `error`; Zeilen darunter werden nicht geschrieben. Ein unbekannter Name bleibt bei `info` (im HTTP-Modus mit Warnung). |
| `LOG_PERSONAL_DATA` | – | beide | Ungesetzt: Client-Adresse, Kontoname und Suchwort erscheinen im Log nur als Pseudonym je Prozess (`~` + 12 Hex-Zeichen). `plain` schreibt die Werte. |
| `DISABLE_UNSAFE_TOOLS` | *(nicht gesetzt — nichts abgeschaltet; ausgeliefert als `all`)* | alle | Schaltet Werkzeuge ab, die sich als **unsicher** deklarieren. Namensliste (Komma oder Leerzeichen) oder `all` (auch `1`/`true`/`yes`/`on`). Nicht gesetzt heißt: unsichere Werkzeuge SIND registriert, und der Server warnt beim Start mit Name und Begründung — ein Risiko, das nur im Changelog steht, liest niemand, der ein Deployment erbt. `.env.example` und `docker-compose.yml` liefern `all` aus, in einem echten Deployment sind sie also **ab Werk aus**; auf einen leeren Wert setzen schaltet sie an. Betroffen ist derzeit genau ein Werkzeug: `get_url_text`. `get_content_text` ausdrücklich **nicht** — siehe [Als unsicher deklarierte Werkzeuge](#als-unsicher-deklarierte-werkzeuge). |
| `TEXT_EXTRACTION_URL` | *(keiner — nicht gesetzt = aus)* | alle | Basis-URL des Text-Extraktionsdienstes, auf den `get_content_text` bei extern verlinktem Material (`ccm:wwwurl`) zurückfällt, dessen Text das Repository nicht gespeichert hat. Jede Instanz betreibt üblicherweise einen eigenen, deshalb gibt es **keinen Default**: nicht gesetzt (oder leer) schaltet den externen Weg ab und loggt den Grund, dann bleibt `/textContent` des Repositories die einzige Quelle. Ein Wert, der nicht als Basis taugt (kein Schema, kein http(s), oder mit Query/Fragment), schaltet ihn ebenfalls ab und warnt, damit ein Tippfehler keine Material-URLs an einen nicht gewählten Host schickt. Auf den Extraktionsdienst *deines* Repositories zeigen lassen — ein Default auf den Staging-Dienst hat Produktions-Material-URLs in eine andere Umgebung geschickt. |
| `BAPI_FLOWS` | *(keiner — nicht gesetzt = aus)* | alle | b-api-Flows (`namespace/id`, kommagetrennt), die eine Person über diesen Server starten darf. Nicht gesetzt, leer oder `none`: `start_flow`, `list_flows`, `flow_status` und `cancel_flow` stehen nicht in der Liste. Kein Flow ist vorgegeben. Die Aufrufe gehen über den b-api-Proxy des Repositorys (`{REPOSITORY_URL}/rest/bapi`) mit der EIGENEN Anmeldung der Person, nie mit dem Dienstkonto. Einträge, die kein Flow-Name sind, werden verworfen; das Startprotokoll nennt ihre Anzahl. |
| `TEXT_TIMEOUT_MS` | `25000` | alle | Timeout (ms) für Volltext-Abrufe — sowohl `/textContent` als auch den Extraktionsdienst. Bewusst größer als `FETCH_TIMEOUT_MS`: `/textContent` wurde mit 4,6 s Median und 9,2 s Maximum gemessen. Volltext ist der eine Aufruf, der länger dauern darf als alles andere. |
| `TOPIC_POOL` | `10` | alle | Fächerbreite für die Anreicherung von Themenseiten-Kandidaten (parallel abgesetzte Metadaten-Abrufe). Höher = weniger sequenzielle Wellen bei mehr gleichzeitiger Upstream-Last. |
| `COMPENDIUM_SECTION_MAX` | `2000` | alle | Zeichen, die **ein Hauptabschnitt** eines Kompendiumstextes beitragen darf, wenn `get_collection_text` ohne `query` aufgerufen wird. Jeder Abschnitt erscheint weiterhin — jeder wird für sich gekappt, keiner verschwindet hinter einem anderen —, und das Inhaltsverzeichnis ist immer vollständig; mit `query` gilt der Deckel stattdessen je Passage. Was ein Hauptabschnitt ist, wird am Dokument abgelesen (die flachste Überschriftenebene, die mehr als einmal vorkommt), denn alle zehn Texte auf Staging mit Überschriften tragen ihren Titel in einer einzelnen H1: ein Deckel „je H1“ hätte jedes Dokument als Ganzes gekappt. Beim Standardwert ändert sich genau eine der elf Sammlungen mit Kompendiumstext (65 250 → 20 802 ausgelieferte Zeichen), die anderen zehn kommen unverändert — der Deckel ist für den Ausreißer. Eine Betreiber-Einstellung und kein Aufrufparameter: er existiert, damit eine Antwort nicht endlos wird, und wer ihn hochsetzen kann, hat keinen. `/api/compendium` und `search_content?includeCompendium` sind nicht betroffen und liefern weiterhin den Volltext. |
| `PORT` | `3000` | HTTP-Modus | Port für den eigenständigen HTTP-Server. |
| `MCP_SSE` | `false` | HTTP-Modus | Bei wahrem Wert (`1`/`true`/`yes`) wird `POST /mcp` als echter Server-Sent-Events-Stream ausgeliefert (vom ChatGPT-Entwicklermodus benötigt). Standard sind Einzel-JSON-Antworten (maximale Client-Kompatibilität). Hinter einem Reverse-Proxy **muss** das Buffering für die `/mcp`-Location deaktiviert sein — siehe [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Das Docker-Image setzt dies standardmäßig auf `1`. |
| `WIDGET_MIME` | `text/html;profile=mcp-app` | alle | MIME-Type der inline-Apps-SDK-Widget-Ressourcen. Standard ist der MCP-Apps-Standard (portabel). Auf `text/html+skybridge` setzen, falls eine Legacy-ChatGPT-Runtime die Widgets mit dem Standardwert nicht rendert. |
| `WIDGET_DOMAIN` | nicht gesetzt | alle | App-Identitäts-Domain für die ChatGPT-Plugin-Submission (dort Pflicht + pro App eindeutig; Widgets rendern unter `<domain>.web-sandbox.oaiusercontent.com`). Wenn gesetzt, wird sie auf `_meta.ui.domain` **und** dem Alias `openai/widgetDomain` ausgewiesen; **wenn nicht gesetzt, auf keinem von beiden** — ein Host validiert die Domain gegen sein eigenes Sandbox-Format und verwirft bei fremden Werten das ganze Widget (und bricht den zugehörigen Tool-Call ab): Claude erwartet `{hash}.claudemcpcontent.com` und normalisiert den Vendor-Alias auf den Standard-Key, es reicht also nicht, nur einen wegzulassen. Für Claude und jeden Nicht-ChatGPT-Host nicht setzen. Die *Verbindungs*-Liste der Widget-CSP bleibt unabhängig davon auf der edu-sharing-Origin — zur Bildliste siehe die nächste Zeile. |
| `WIDGET_IMAGE_DOMAINS` | `https://img.youtube.com` | alle | Zusätzliche Origins, von denen die Widget-CSP **Vorschaubilder** laden darf, kommagetrennt. Erweitert ausschließlich `resource_domains`; `connect_domains` bleibt allein das Repository, denn das Widget stellt selbst keine Anfragen. Die Vorgabe ist gemessen, nicht geraten: das Repository liefert die Vorschau nicht immer selbst — bei YouTube-Datensätzen antwortet `/preview` mit `302` auf den Thumbnail-Host des Anbieters (2026-08-21: 3 von 78 auflösbaren Vorschauen), und ein Browser prüft die CSP-Host-Regel bei **jeder** Weiterleitungsstufe erneut. Ohne den Eintrag zeigten diese Kacheln ein kaputtes Bild, während die Web-Oberfläche des Repositorys das Thumbnail zeigt. **Datenschutz:** ein freigegebener Host erhält die IP-Adresse der betrachtenden Person, sobald eine solche Kachel gerendert wird — mit dem Wert `none` wird das vollständig unterbunden (die Kacheln zeigen dann ihr Dokumentsymbol). Es muss dieses Wort sein und kein leerer Wert: `docker-compose.yml` reicht jede Einstellung als `"${VAR:-}"` durch, ein nicht konfigurierter Container zeigt also immer einen Leerstring. |
| `MAX_BODY_BYTES` | `4194304` (4 MB) | HTTP-Modus | Maximale Request-Body-Größe **in Bytes**; größere POSTs erhalten `413`. Begrenzt einen Speichererschöpfungs-Vektor. Nur reine Ziffern — `1MB` wird mit einer Warnung abgelehnt und der Standard behalten, statt als `1` Byte gelesen zu werden (womit jede Anfrage `413` bekäme). |
| `RATE_LIMIT_RPM` | `120` | HTTP-Modus | Anfragen/Minute **pro Client-IP** am MCP-Endpunkt; über dem Limit wird `429` zurückgegeben. `/health` und `/ready` sind ausgenommen. `0` zum Deaktivieren (z. B. hinter einem WAF-/Plattform-Limiter). |
| `API_RATE_LIMIT_RPM` | `30` | HTTP-Modus | Anfragen/Minute **pro Client-IP** an den öffentlichen REST-Endpunkten (`GET /api/*`); über dem Limit `429`. Strenger als `RATE_LIMIT_RPM`, da es eine anonyme öffentliche Oberfläche ist. `0` zum Deaktivieren. |
| `TRUST_PROXY` | `false` | HTTP-Modus | Bei wahrem Wert (`1`/`true`/`yes`) wird die Client-IP aus dem letzten (Proxy-angehängten) `X-Forwarded-For`-Hop statt aus der Socket-Adresse genommen — nötig für korrektes Rate-Limiting pro Client **hinter einem Reverse-Proxy**. Standardmäßig aus, da `X-Forwarded-For` auf einem direkt exponierten Server fälschbar ist. |
| `TRUSTED_PROXY_CIDRS` | _(nicht gesetzt)_ | HTTP-Modus | Hinter der b-api: kommagetrennte Netze ihres Proxys (`10.0.0.0/8, fd00::/8`). Solange die Adresse in einem davon liegt, gilt der `X-Forwarded-For`-Hop davor, bis zur ersten Adresse außerhalb — so bekommt jede:r Aufrufende der b-api ein eigenes Ratenlimit. Nur das eigene, engste Netz der b-api eintragen, nie ein ganzes Pod-Netz. Einträge, die kein Netz sind, nennt der Start; ein `/0` wird gewarnt. |

**Zahlenformate.** Jede numerische Variable oben nimmt reine Ziffern und sonst
nichts. Ein Wert mit Einheit oder Trennzeichen (`20s`, `1MB`, `120/min`) wird
**abgelehnt** — mit einer Warnung, die die Variable benennt — und der Standard
gilt weiter. `parseInt` würde sonst beim ersten Nicht-Ziffern-Zeichen stehen
bleiben und stillschweigend einen 20-Millisekunden-Timeout oder eine Ein-Byte-
Obergrenze erzeugen. Die Rate-Limits nehmen zusätzlich `0` an (bedeutet
„abgeschaltet"); jede andere numerische Variable verlangt mindestens `1`.

### Mit welchen Rechten der Server liest

Drei Modi, in der Reihenfolge, in der der Server sie pro Aufruf auflöst:

1. **Anonym** (Standard, keine Konfiguration) — nur öffentliche Inhalte. So
   arbeitet jede Installation, solange nichts gesetzt ist.
2. **Ein gemeinsames Dienstkonto** — `SERVICE_USER` und
   `SERVICE_PASSWORD` setzen. Alle Nutzenden dieses MCP-Servers sehen dann
   dieselben erweiterten Inhalte. Gilt nur für den MCP-Endpunkt; `GET /api/*`
   und die Launcher-Seite bleiben anonym.
3. **Jede Person mit ihrem eigenen WLO-Login.** Das KI-Programm sendet einen
   `Authorization`-Header, den der Server an genau diese eine Anfrage bindet —
   nichts wird gespeichert, und das Sprachmodell bekommt ihn nie zu sehen. Die
   Ergebnisse folgen den Rechten dieser Person, und im edu-sharing-Protokoll
   steht sie statt eines Sammelkontos. Für diesen Header gibt es zwei Wege, und
   sie sind nicht gleichwertig:

   - **Verschlüsselter Zugangsblock (empfohlen).** Ist `AUTH_PRIVATE_KEY`
     gesetzt, öffnet die Person `/auth`, meldet sich mit ihrem WLO-Konto an, und
     die Seite verschlüsselt das Passwort **im Browser** zu einem `wlo2.…`-Block,
     den nur dieser Server öffnen kann. Einmal als `Bearer wlo2.…` eintragen;
     sperren jederzeit unter `/auth-revoke.html`.
   - **`Authorization: Basic <base64(user:passwort)>`.** Funktioniert überall und
     braucht am Server nichts — aber base64 ist keine Verschlüsselung. Der Wert
     *ist* das Passwort, er ist für jeden lesbar, der ihn speichert, er
     funktioniert gegen **ganz WLO** statt nur gegen diesen Server, und
     zurücknehmen lässt er sich nur durch einen Passwortwechsel. Wer ihn auf der
     Kommandozeile baut, schreibt das Passwort in die Shell-History. Nutzen, wo
     der Block nicht angeboten wird.

Ein persönliches Login sticht für diese Anfrage das Dienstkonto; ohne beides
läuft der Aufruf anonym. Welcher Modus aktiv ist, sagt das Werkzeug
`auth_status` — wobei `authenticated` eine eigene Aussage ist, weil
edu-sharing falsche Zugangsdaten nicht ablehnt, sondern als Gast antwortet.

Ob Modus 3 zur Verfügung steht, hängt vom KI-Programm ab: es muss einen eigenen
Header für die Verbindung zulassen. Programme ohne Header-Feld (ChatGPT) erreichen
dieselben Rechte über [OAuth](#anmelden-per-oauth); wo beides nicht geht, bleiben Modus 1 und 2.

> **Ein Server = ein Repository.** Jeder Prozess zeigt auf genau eine
> edu-sharing-Instanz. Um Prod und Staging parallel zu bedienen, betreiben Sie
> zwei Instanzen mit unterschiedlichem `REPOSITORY_URL`.

## Server starten

```bash
node dist/stdio.js        # stdio transport (Claude Desktop, local clients)
node dist/http.js         # HTTP mode → http://localhost:3000/mcp

npm run dev               # stdio with auto-reload (tsx)
npm run dev:http          # HTTP with auto-reload (tsx)
npm run dev:http:default  # HTTP mit .env (Standard-edu-sharing, PORT aus .env, z. B. 3000)
npm run dev:http:wlo      # HTTP mit .env.wlo (PROFILE=wlo, eigener PORT, z. B. 3001) — läuft parallel zum anderen
npm test                  # Offline-Tests (node:test), zweimal: WLO- und Standardprofil
npm run test:coverage     # dieselbe Suite plus Coverage-Bericht des Runners
npm run test:live         # Schreib-Vertragstests gegen die Testinstanzen in `LIVE_HOSTS` (`tests/live/guard.ts`: Staging und lokales Backend; braucht .env-Zugangsdaten)
npm run typecheck         # Typ-Gate über src + tests + Widget-Einstiegspunkte
npm run lint              # ESLint, nur Korrektheitsregeln (siehe eslint.config.mjs)
```

## REST-API (öffentlich, nur lesend)

Im HTTP-Modus stellt der Server zusätzlich eine kleine **öffentliche REST-Schicht**
bereit — dünne `GET`-Wrapper über dieselben Services wie die MCP-Tools, für
Nicht-MCP-KI-Werkzeuge und den Prompt-Launcher. Nur lesend, `CORS *` für `GET`,
pro IP rate-limitiert (`API_RATE_LIMIT_RPM`, Standard 30/min), Eingaben
serverseitig validiert (Query ≤ 200 Zeichen, nodeId ≤ 50, ≤ 25 IDs). Antworten
sind JSON mit `Cache-Control: no-store` + `nosniff`; Fehler sind
`{ "error": "…" }` mit `4xx`/`5xx`-Status. Eine bewusste Ausnahme:
`GET /api/search` **ohne Suchbegriff** liefert statt 400 ein `200`-Hinweis-
Envelope (leere Buckets + `warnings`) — KI-Abrufschichten entfernen bei
selbst gebauten URLs den Query-String und zeigen dem Modell nur den Status,
die Anleitung muss also in einem lesbaren Body stehen. `?format=html` auf
`/api/search` (beide Formen) rendert dasselbe Envelope als schlichte,
selbstständige HTML-Seite — für KI-Browsing-Pipelines, die URLs öffnen, aber
nur Reader-Inhalte verwerten (rohes JSON fällt weg), und als menschenlesbarer
Share-Link. Die Fläche beschreibt sich für KI-Fetcher selbst über
[`/llms.txt`](public/llms.txt) (WLO: [`profiles/pages/wlo/llms.txt`](profiles/pages/wlo/llms.txt)) und eine permissive
[`/robots.txt`](public/robots.txt).

| Endpunkt | Query-Parameter | Liefert |
|---|---|---|
| `GET /api/search/<Begriff>` | Pfad-Form von `/api/search` — der Begriff steht im **Pfad**, Filter bleiben optionale Query-Parameter. Für KI-Werkzeuge bevorzugt: Manche KI-Abrufschichten entfernen bei selbst gebauten URLs den Query-String (live diagnostiziert); die Pfad-Form übersteht das — es fehlen dann höchstens die Filter, nicht die Suche. Ein explizites `q` gewinnt gegen den Pfad-Begriff. | Dasselbe Envelope wie `GET /api/search`. |
| `GET /api/search` | `q` (Pflicht), `educationalContext`, `discipline`, `learningResourceType`, `userRole`, `publisher`, `license`, `maxContent`, `maxCollections`, `skipCount`, `include` (`content,collections,topicPages`), `includeCompendium`, `includeTextContent`, `includeWikipedia`, `includeTopicPageContent`, `maxPerSwimlane`, `includeFacets`, `fields` | Das kombinierte `search_all`-Envelope (`content` / `collections` / `topicPages`, optional `wikipedia`). Mit `license` meldet `content.licenseFilter: { checked, kept }` den Exaktheits-Pass (das Repository filtert nur Lizenz-FAMILIEN, die Feinauswahl passiert hier); `?format=html` sagt dasselbe in Worten. Ergänzt `unresolvedFilters` (nicht auflösbare Vokabel-Filter + „Meintest du?“-Vorschläge), und — mit `includeFacets=1` — `facets` (`{label, count, uri}` je Bucket; die `discipline`-Facette löst Hochschulfächer auf, siehe unten). Optionales `fields=title,url,…` kürzt jeden Treffer auf diese Schlüssel (`nodeId` bleibt immer) — Token-Ersparnis für LLM-Clients, die das rohe JSON lesen. |
| `GET /api/collection` | `nodeId` (Default `SKILLS_COLLECTION_ID`), `q` (optional, Suche innerhalb), `max`, `fields`, Vokabular-Filter | Die Inhalte einer Sammlung: `{ collectionId, query, total, results: [{ nodeId, title, description, learningResourceTypes, publisher, url, downloadUrl }] }`. Mit `q` oder einem Vokabular-Filter wird lokal gegen die direkten Kinder der Sammlung geprüft (bis zu 100 in einem Aufruf) — keine eingegrenzte Suche: `virtual:primaryparent_nodeid` beantwortet das Backend mit 400 — und `truncated` + `collectionTotal` kommen dazu, damit eine Stichprobe nicht wie eine vollständige Antwort aussieht. Ohne beides werden diese Kinder schlicht gelistet, mit Upstream-Paging. Mit `license` kommt `licenseFilter: { checked, kept }` dazu — `total` ist bereits gefiltert, ohne die beiden Zahlen ist ein geleertes Ergebnis von einer leeren Sammlung nicht zu unterscheiden. Optionales `fields=…` kürzt jeden Treffer (`nodeId` bleibt immer). Die **Skills**-Quelle des Launchers — je Treffer liefert `downloadUrl` das rohe Markdown. |
| `GET /api/compendium` | `ids` (kommagetrennt) oder `nodeId`, ≤ 25 | `{ entries: [{ nodeId, title, compendiumText }] }` — der VOLLE redaktionelle Kompendiumstext. |
| `GET /api/topic-page` | `collectionId` oder `variantId` (≥ 1 Pflicht), `targetGroup` (`teacher`/`learner`/`general`), `maxPerSwimlane` | Das render-fertige Swimlane-Payload (`variantTitle`, `topicPageUrl`, `swimlanes[]`). |
| `GET /api/wikipedia` | `q` (Pflicht), `lang` (Standard `de`), `sections` (1–3) | Eine Wikipedia-Einleitungszusammenfassung `{ title, extract, thumbnail?, url, lang, match }`, oder `404`, wenn kein Artikel passt. `match` ist `exact` (Titel wie gefragt oder eine Wikipedia-Weiterleitung darauf) oder `fuzzy` (kein Artikel dieses Namens; per Suche aufgelöst und auf Relevanz geprüft). Ein Kandidat, der nicht zum Thema gehört, ergibt `404` statt eines plausiblen falschen Artikels. |
| `GET /api/skills` | — | Der Skill-Katalog `{ skills: [{ id, name, description, path }] }` für KI-Apps (siehe [Prompt-Launcher](#prompt-launcher)). |
| `GET /api/skills/<id>` | — | Der **rohe Markdown-Text** eines Skills (`text/markdown`), oder `404` bei unbekannter id. `<id>` ist heute ein stabiler Slug (später vsl. eine WLO-nodeId). |

```bash
curl "http://localhost:3000/api/search?q=Photosynthese&includeWikipedia=1"
```

Die REST-Schicht wird nur von `http.ts` bedient — **nicht** vom
stdio-Einstiegspunkt.

## Prompt-Launcher

Im HTTP-Modus liefert der Server eine statische, zweisprachige (DE/EN)
**Prompt-Launcher**-Seite unter `GET /launcher.html` (und `GET /` als Komfort),
geführt von **Boerdi**, der WLO-Eule, die beim Einrichten der WLO-Dienste hilft. Es
ist eine self-contained Seite — keine Drittanbieter-Skripte, -Schriften oder
-Anfragen. Man wählt seine KI und klickt einen **Öffnen**-Button; der Launcher
übergibt diesem Chat das **Wissen**, die WLO-Dienste selbst zu nutzen. Die erzeugte
Nachricht erklärt

- wie man sucht — `GET /api/search?q=…` (+ die Filter `discipline` /
  `educationalContext` / `learningResourceType` und die Flags `includeWikipedia` /
  `includeCompendium`) — und das JSON-Ergebnis **roh** lädt und zusammenfasst,
- die weiteren Endpunkte (`/api/topic-page`, `/api/compendium`, `/api/wikipedia`), und
- wie man fertige **Skills** nutzt: Liste unter `GET /api/collection` (die
  konfigurierte WLO-Skill-Sammlung), das rohe Markdown je Skill über dessen
  `downloadUrl`.

Erweiterte Felder (Fach / Stufe / Typ) sind **standardmäßig eingeklappt**; ein
optionaler Suchbegriff wird als konkretes Beispiel eingewoben und treibt den Button
**RAW-Ergebnis laden**. Die Nachricht lässt sich in jeden Chat **kopieren** oder per
Deeplink in **Claude** (`claude.ai/new?q=`), **ChatGPT** (`chatgpt.com/?q=`) oder
**Microsoft Copilot** (`copilot.microsoft.com/?q=`) öffnen; bei **Gemini** (kein
natives URL-Prefill) öffnet die App und die Nachricht landet zum Einfügen in der
Zwischenablage. Nativ eingetragene MCP-Clients erhalten Skills über
`search_skill` + `get_skill`. Ein [Bookmarklet](profiles/pages/wlo/bookmarklet.md) öffnet den Launcher
vorausgefüllt mit dem markierten Text (`/launcher.html?q=<Auswahl>`).

## Tools

| # | Tool | Zweck | Ausgabe |
|---|---|---|---|
| 1 | `search_collections` | Sammlungen/Themenseiten suchen (Keyword + Baum-Fallback) | markdown / json |
| 2 | `search_content` | Volltextsuche für einzelne Inhaltselemente; Filter für Fach, Stufe, Typ, Anbieter und **Lizenz** (exakt — der Repository-Schlüssel matcht sonst eine ganze CC-Familie) | markdown / json |
| 3 | `get_collection_contents` | Elemente / Untersammlungen einer Sammlung (paginiert, optional rekursiv) | markdown / json |
| 4 | `get_node_details` | Vollständige Metadaten eines Nodes + optional Volltext + Eltern + Roh-URIs | markdown / json |
| 5 | `search_all` | **Kombiniert**: Inhalte + Sammlungen + Themenseiten in einem parallelen Aufruf, getrennte Buckets | markdown / json |
| 6 | `lookup_vocabulary` | Gültige Labels/URIs für ein Filter-Vokabular auflisten | markdown |
| 7 | `search_topic_pages` | Themenseiten finden/auflisten, Zielgruppen-Varianten zusammenführen | markdown / json |
| 8 | `list_top_collections` | Die obersten Fachportale unter der WLO-Wurzel | markdown / json |
| 9 | `browse_collection_tree` | In Untersammlungen navigieren (Tiefe 1–2), optional Dateizählungen | markdown / json |
| 10 | `health_check` | Erreichbarkeit + Latenz der WLO-API | json |
| 11 | `get_nodes_details` | Metadaten im Bulk für viele `nodeIds` parallel | json |
| 12 | `get_topic_page_content` | Die Swimlane-**Inhaltsstruktur** einer Themenseite, render-fertig | markdown / json |
| 13 | `get_wikipedia_summary` | Wikipedia zu einem Begriff: Anriss — oder der GANZE Artikeltext mit `fullText` | markdown / json |
| 14 | `get_collection_text` | Redaktioneller Kompendiumstext einer/mehrerer Sammlungen (Bulk, ≤25) — Inhaltsverzeichnis immer, `query` verengt auf die passenden Absätze | markdown / json |
| 15 | `search_within_collection` | Gefilterte Suche über die Inhaltsliste einer Sammlung (auch nach Lizenz) | markdown / json |
| 16 | `search` | ChatGPT-Knowledge-Konvention: leichte Treffer `{id,title,url}` über WLO. Mit `SEARCH_OUTPUT_MODE=rich` zusätzlich die Töpfe und das Widget von `search_all` | json (+ Text) |
| 17 | `fetch` | ChatGPT-Knowledge-Konvention: volles Dokument eines Knotens `{id,title,text,url,metadata}`. Mit `SEARCH_OUTPUT_MODE=rich` zusätzlich der vollständige Datensatz (Vorschaubild, Download-Link) und die Detailansicht | json (+ Text) |
| 18 | `lookup_publishers` | Anbieter/Quellen mit Materialzahl je Anbieter auflisten (Facette) | markdown / json |
| 19 | `get_related_content` | „Mehr davon“: Inhalte mit gleichem Fach/gleicher Stufe wie ein Seed-Node (+ optional Geschwister) | markdown / json |
| 20 | `get_node_breadcrumb` | Ahnenpfad einer Sammlung (Wurzel → Node) im Inhaltsbaum | markdown / json |
| 21 | `get_collection_stats` | Zusammensetzung einer Sammlung: Datei-/Untersammlungs-Zahlen + Typ/Fach/Stufe-Aufschlüsselung | markdown / json |
| 22 | `search_skill` | Passende WLO-„Skills“ (Inhaltsart `ai_skill`) finden — nodeId, Titel, Beschreibung, Keywords, ohne Anleitungstext | markdown / json |
| 23 | `get_skill` | Die an einen Skill angehängte Anleitung (SKILL.md) zu einer nodeId laden | markdown / json |
| 24 | `get_content_text` | Der **eigentliche Volltext** eines Materials (Arbeitsblatt, Artikel), nicht dessen Metadaten — Repository zuerst, verlinkte Seite als Rückfallebene | markdown / json |
| 25 | `get_node_collections` | In welchen Sammlungen ein Material liegt (Rückwärtssuche über `/usage/v1`) | markdown / json |
| 26 | `auth_status` | Mit welcher Identität diese Sitzung arbeitet und was sie darf | markdown / json |
| 27 | `get_url_text` | **UNSICHER** — der Text hinter einer BELIEBIGEN Web-Adresse, über den Extraktionsdienst. Nicht für WLO-Material (dafür 24). Über `DISABLE_UNSAFE_TOOLS` abschaltbar; **für den Produktivbetrieb nicht empfohlen** — siehe [Als unsicher deklarierte Werkzeuge](#als-unsicher-deklarierte-werkzeuge) | markdown / json |
| 28 | `get_skill_registry` | Welche Skills EINE Sammlung freigegeben hat — das in ihr abgelegte Registry-Dokument, sein Katalog und die Hinweise der Redaktion | markdown / json |
| 29 | `count_content_matches` | Wie viele Inhalte zu bis zu 30 Suchanfragen passen, dazu bis zu 3 Treffer je Anfrage — eine Suche je Anfrage, die Zahl des Repositorys | markdown / json |
| 30 | `find_content_by_url` | Gibt es zu bis zu 20 Web-Adressen schon einen Datensatz (`ccm:wwwurl`), genau oder nach Bereinigung — nur wo das Profil `search.sourceUrl` erklärt | markdown / json |
| 31 | `get_collection_overview` | EINE Sammlung auf einen Blick: Kopf, Pfad, Textgliederung, Statistik, freigegebene Skills, Untersammlungen mit Zahl, erste Inhalte — Teile parallel, ein fehlender steht in `missing` | markdown (+ strukturiert) |
| 32 | `list_collection_tree` | Der Teilbaum unter EINER Sammlung als flache Liste (nodeId, Titel, Pfad, Tiefe, parentId), bis 4 Ebenen, in Seiten — zum Rechnen, nicht zum Stöbern | markdown / json |
| 33 | `search_content_many` | Bis zu 8 Inhaltssuchen in EINEM Aufruf, je bis zu 5 Treffer in Kurzform — ein Material je Schritt eines Lernpfads; `distinct` zeigt jedes Material bei der Anfrage, zu der es am besten passt | markdown / json |

Die Anzeige-/Such-Tools liefern zusätzlich `structuredContent` (gegen ein
Tool-`outputSchema` validiert) und tragen `annotations` (`readOnlyHint`;
`openWorldHint` bei `get_wikipedia_summary`) — das Fundament für OpenAI Apps SDK
/ MCP Apps. Der Server annonciert werkzeugübergreifende `instructions`.

### Tool-Routing-Heuristik (für LLMs)

- Breites Thema, will Inhalte **und** Sammlungen **und** Themenseiten zusammen → `search_all`.
- Ein Material-/Ressourcentyp (Video, Arbeitsblatt, …) → `search_content`.
- Eine Themenseite / Sammlung zu einem Fach → `search_topic_pages` (Modus B, mit `query`).
- Ein Fach navigieren (Drilldown) → `list_top_collections`, dann `browse_collection_tree`.
- Nutzer klickt eine Karte an → `get_node_details` mit dieser `nodeId`.
- Metadaten für N gezeigte Karten nötig → `get_nodes_details(nodeIds=[...])` (ein Aufruf, nicht N).
- Sehen, was **auf** einer Themenseite ist → `get_topic_page_content` (nach `search_topic_pages`).

### Tool-Details

**1. `search_collections`** — `query`, `parentNodeId?`, `educationalContext?`,
`discipline?`, `maxResults?` (1–50, Standard 5), `excludeNodeIds?` (≤200),
`includeSkillRegistry?`, `outputFormat?`. Versucht zuerst eine Keyword-Sammlungssuche, dann eine
begrenzte Baum-Traversierung ab Wurzel/Elternknoten.

**2. `search_content`** — `query` (erforderlich), `educationalContext?`,
`discipline?`, `userRole?`, `learningResourceType?`, `publisher?`, `maxResults?`
(1–50, Standard 8), `excludeNodeIds?` (≤200), `includeTextContent?` (Standard
false — holt zusätzlich den gespeicherten Volltext je Treffer, gekappt; ein
Round-Trip pro Treffer), `includeFacets?` (Standard false — Facetten-Zähler in
`_queryMeta.facets`, laufen parallel), `outputFormat?`.
Multi-Query-Expansion + Qualitäts-Reranking.

**3. `get_collection_contents`** — `nodeId` (erforderlich), `query?`, `contentFilter?`
(`files` | `folders` | `both`, Standard `files`), `includeSubcollections?`
(rekursiv, nur Dateien), `maxResults?` (1–100, Standard 20), `skipCount?`,
`excludeNodeIds?` (≤200), `outputFormat?`.

**4. `get_node_details`** — `nodeId` (erforderlich), `includeTextContent?`,
`includeParents?`, `includeRaw?`, `outputFormat?`. Gibt dieselbe
`FormattedNode`-Struktur zurück wie die Suchtools, dazu optional gespeicherten
Volltext, Eltern-Sammlungen und rohe `ccm:*`/`cclom:*`-URIs. Bei Sammlungen mit
gepflegtem **kompendialem Text** kommt
dieser als `compendiumText` mit — die sachrichtigste Quelle für eine
Sammlungszusammenfassung. Wo das Repository es anbietet, wird der Text aus dem
Inhaltsspeicher (`ccm:ai_compendium`) gelesen, mit der alten Eigenschaft
`ccm:oeh_collection_compendium_text` als Rückfall. Die Detail-Tools liefern den vollen Text
(`-all-`-Abfrage); Sammlungssuche/-liste/-browse liefern einen in der alten
Eigenschaft gespeicherten Text ebenfalls (Teil von `DISPLAY_PROPS`) — in `markdown`
auf 500 Zeichen gekürzt, in `json` vollständig —, bei einem Text im Inhaltsspeicher
nur den Hinweis, dass einer vorhanden sein kann (`compendiumPossible`); `get_collection_text` holt ihn.

**5. `search_all`** — `query` (erforderlich), die sechs Filter (inkl. `license`), `maxContent?`
(1–50, Standard 8), `maxCollections?` (1–20, Standard 5), `include?`
(`['content','collections','topicPages']`), `excludeNodeIds?` (≤200),
`skipCount?` (Inhalts-Paging), `includeFacets?` (Standard false — Facetten-Zähler
in `_queryMeta.facets`, laufen parallel) sowie die optionalen Anreicherungs-Flags
`includeCompendium?` / `includeTextContent?` / `includeWikipedia?` /
`includeTopicPageContent?` (+ `maxPerSwimlane?`, 1–10, Standard 3),
`outputFormat?` (Standard `json`). Führt Inhalts-, Sammlungs- und (bei Bedarf)
Wikipedia-Suche parallel aus und gibt drei Buckets zurück (+ optional
`wikipedia`); Anreicherungen laufen gebündelt/parallel über die Ergebnisse.
Hinweis zu `total`: `content.total` ist die tatsächliche Backend-Trefferzahl;
`collections.total`/`topicPages.total` sind die angezeigten Anzahlen. Die Logik
liegt in `src/services/search.ts::searchAll` (geteilt mit REST-Schicht/Widgets).

**6. `lookup_vocabulary`** — `vocabulary` (`educationalContext` | `discipline`
| `userRole` | `lrt` | `license` | `targetGroup` | `universitySubject` |
`qualityScale` | `qualityFinding`). Listet Labels + URIs; rein lokal, kein
API-Aufruf. Die letzten beiden bedienen die Schreibfläche statt eines Filters —
diese Felder antworten als Suchkriterium mit HTTP 400: `qualityScale` nennt jede
Stufe jeder schreibbaren Qualitätsbewertung samt Beschriftung und dem
Kuratier-Parameter, der sie setzt, `qualityFinding` die Prüfergebnisse. `universitySubject` (Hochschulfächer,
344 Konzepte) ist groß, daher mit einem freien `query` (z. B. `"Maschinenbau"`)
eine kurze Fuzzy-Auswahlliste `{label, uri}` abrufen — die gewählte `uri` ist
direkt als `discipline`-Filter nutzbar. Modellfrei (Levenshtein), nie automatisch aufgelöst.

**7. `search_topic_pages`** — `query?`, `targetGroup?` (`teacher` | `learner`
| `general`), `educationalContext?`, `collectionId?`, `withinCollectionId?`,
`mergeVariants?` (Standard true), `sort?` (`relevance` | `alpha`), `maxResults?`
(1–20, Standard 5), `includeContent?` (Standard false; JSON-Modus — hängt je
Seite die aufgelösten Swimlane-Inhalte `content` an, ≤5 parallel) +
`maxPerSwimlane?` (1–10, Standard 3), `outputFormat?`. Vier Modi: per
`collectionId` (hat DIESE Sammlung eine), per `withinCollectionId` (alle
Themenseiten im Teilbaum — für das Fachportal Physik 20+ statt 1), per `query`
(Suche → auf Themenseite prüfen) oder nur mit Filtern (alle auflisten). Beide
Profil-Filter lassen Varianten ohne den jeweiligen Wert stehen: rund 90 % der
Themenseiten tragen keinen, ein strikter Filter würde den Bestand verbergen
statt eingrenzen. Hat eine Seite mehrere Varianten, steht die tatsächlich
angezeigte vorn und trägt `isDefault`.

**8. `list_top_collections`** — `educationalContext?`, `includeContentCounts?`,
`outputFormat?`. Die Sammlungen der ersten Ebene direkt unter der WLO-Wurzel
(Mathematik, Informatik, …), alphabetisch sortiert.

**9. `browse_collection_tree`** — `nodeId?` **oder** `subject?` (mindestens eines;
gib einen Fachportal-Namen wie `"Mathematik"`/`"Mathe"` an, der server-seitig zum
Portal aufgelöst wird — kein `list_top_collections`-Round-Trip nötig; ein
unbekanntes Fach liefert die Liste der verfügbaren Portale), `depth?` (1–2,
Standard 1), `includeContentCounts?`, `includeContentPreview?` (1–5 — hängt je
Untersammlung die ersten N Inhalte als `contentPreview` an, gebündelter Durchlauf),
`maxResults?` (1–100, Standard 50), `outputFormat?`.

**10. `health_check`** — keine Parameter. Gibt `ok`, Latenz, Repository-URL
und aufgelösten Wurzel-Titel zurück.

**11. `get_nodes_details`** — `nodeIds` (Array, 1–50, erforderlich),
`includeTextContent?` (Standard false), `includeParents?` (Standard false).
Metadaten im Bulk (dieselbe `FormattedNode`-Struktur, nach nodeId indiziert),
je Knoten optional angereichert wie `get_node_details`. Fehlgeschlagene Abfragen
werden in einem `failed`-Array zurückgegeben, nicht als Gesamtfehler.

**12. `get_topic_page_content`** — `collectionId?` **oder** `variantId?` (mindestens
eines erforderlich), `targetGroup?`, `outputFormat?`, `maxPerSwimlane?` (1–10,
Standard 3). Gibt die Swimlane-Abschnitte der Themenseite zurück. Im JSON-Modus ist
jede Swimlane **render-fertig**: Sie trägt ihre Überschrift plus bis zu
`maxPerSwimlane` echte Inhaltskarten, aufgelöst durch Ausführen der gespeicherten
Query des Swimlane-Widgets, mit einem `hasMore`-Flag und einem
`topicPageUrl`-Sprunglink. Nach `search_topic_pages` verwenden.

**13. `get_wikipedia_summary`** — `query` (erforderlich, ≤200), `language?`
(ISO-639, Standard `de`), `sections?` (1–3 führende Absätze, Standard 1),
**`fullText?`** (Standard false), `maxChars?` (500–100000, Standard 8000),
`outputFormat?`. Liefert einen Wikipedia-Einleitungsauszug mit Link (und optional
Thumbnail); löst einen unscharfen/falsch geschriebenen Begriff via opensearch auf,
wenn der direkte Titel nicht trifft. Mit `fullText: true` kommt statt des Anrisses der GANZE Artikel als Klartext
(gemessen 2026-08-06: Apolda 366 Zeichen als Anriss, 123.682 als Artikel — daher
die Kappung über `maxChars` an einer Wortgrenze). Geholt wird der Artikel zum
AUFGELÖSTEN Titel, also nach der Relevanzprüfung; der zusätzliche Rundlauf ist
genau der Preis dieser Prüfung. Kein Extraktionsdienst beteiligt.
Für enzyklopädischen Kontext neben
WLO-Material — nicht für die OER-Materialsuche. `readOnlyHint` + `openWorldHint`.

**14. `get_collection_text`** — `nodeId?` **oder** `nodeIds?` (Array, ≤25),
`query?`, `outputFormat?`. Gibt den redaktionellen Kompendiumstext der
angegebenen Sammlung(en) zurück — die maßgebliche Prosa-Übersicht — für den Fall,
dass ein Sammlungstreffer nur die 500-Zeichen-Vorschau zeigt. Jede Antwort
beginnt mit dem **Inhaltsverzeichnis** der Überschriften. Mit `query` (z. B.
`"Lehrplan Thüringen Regelschule"`) kommen nur die dazu passenden Absätze
zurück (BM25-Ranking), und Suchwörter, die im Text nicht vorkommen, werden
benannt; ohne `query` der ganze Text, je Hauptabschnitt auf
`COMPENDIUM_SECTION_MAX` Zeichen gekappt (Standard 2000). `compendiumText`
ist `null` für Knoten ohne die Eigenschaft.

**15. `search_within_collection`** — `nodeId` (erforderlich, die Sammlung),
`query?`, die sechs Vokabular-Filter (inkl. `license`), `maxResults?` (1–50,
Standard 10), `skipCount?`, `outputFormat?`. Suchbegriff und Filter werden
LOKAL gegen die Inhaltsliste der Sammlung geprüft — bis zu 100 direkte Kinder,
und die Ausgabe sagt es, wenn es mehr sind. Kein Teilbaum und kein
`virtual:primaryparent_nodeid`: dieses Kriterium beantwortet das Backend mit 400
(live geprüft 2026-07-17), deshalb ist die Inhaltsliste der Geltungsbereich. Für eine unbegrenzte Suche `search_content`, zum
ungefilterten Auflisten `get_collection_contents` nutzen.

**16. `search`** und **17. `fetch`** — die ChatGPT-*Knowledge-Konvention*, ein
festes Paar aus Namen und Formen, das ein Host für belegte Antworten von sich
aus aufrufen darf. `search` nimmt eine `query` und liefert bewusst leichte
Treffer (`{id, title, url}`), damit ein Modell zitieren kann, ohne volle
Datensätze zu bezahlen; `fetch` nimmt eine dieser `id`s und liefert das ganze
Dokument (`{id, title, text, url, metadata}`). Beide sind eine dünne Schicht
über derselben Pipeline wie 5 (`search`, über `search_all`) und 4 (`fetch`, der Weg von `get_node_details`) — angeboten unter den Namen, die die
Konvention verlangt, damit ein Host sie findet. Für alles, was eine Person in
Worten fragt, sind die reichhaltigeren Werkzeuge oben die bessere Wahl.

**18. `lookup_publishers`** — `query?`, `discipline?`, `educationalContext?`,
`maxResults?` (1–100, Standard 20), `outputFormat?`. Listet die Anbieter/Quellen
(`ccm:oeh_publisher_combined`) mit Materialzahl je Anbieter, per Facetten-Aggregation
über den Live-Index (größte zuerst). Optional auf Thema/Fach/Stufe begrenzt. Nützlich,
um gültige Werte für den `publisher`-Filter zu finden.

**19. `get_related_content`** — `nodeId` (erforderlich, der Seed), `maxResults?`
(1–30, Standard 8), `includeSiblings?` (Standard `false`), `outputFormat?`. Liest
Fächer + Bildungsstufen des Seed-Nodes und findet anderes Material mit gleichem
Profil (der Seed wird ausgeschlossen); `includeSiblings` liefert zusätzlich die
übrigen Inhalte der primären Eltern-Sammlung. „Was passt noch dazu?“

**20. `get_node_breadcrumb`** — `nodeId` (erforderlich), `outputFormat?`. Gibt den
Ahnenpfad des Nodes zurück, geordnet Wurzel → Node (ein `/parents`-Aufruf,
zyklus- und tiefengeschützt). Funktioniert für Sammlungs-Knoten; Datei-/Inhalts-
Knoten haben hier keinen Breadcrumb und liefern einen leeren Pfad.

**21. `get_collection_stats`** — `nodeId` (erforderlich), `outputFormat?`. Fasst
eine Sammlung zusammen: Gesamtzahl Dateien und Untersammlungen, plus eine
Aufschlüsselung ihrer Dateien nach Ressourcentyp, Fach und Stufe. Die
Aufschlüsselung wird über die tatsächlichen Kind-Dateien ausgezählt (Stichprobe
bis 100 — bei größerer Gesamtzahl wird das ausgewiesen); das ist für
Referenz-Sammlungen korrekt, wo eine Facetten-Abfrage leer bliebe.

**22. `search_skill`** — `query?`, `maxResults?` (1–25, Standard 10),
`collectionId?`, `includeSubcollections?`, `discipline?`, `educationalContext?`,
`outputFormat?`. Findet WLO-**Skills**, deren angehängte
Datei die Anleitung (`SKILL.md`) ist. Ein Datensatz gilt über seine Inhaltsart
`ccm:oeh_extendedType = …/contentTypes/ai_skill` als Skill; die Suche sendet
diese als Kriterium mit, sodass nichts anderes zurückkommen kann. Jeder Treffer
trägt nodeId, Titel, Beschreibung und Keywords — genug zur Auswahl und bewusst
ohne den Anleitungstext. Ohne `query` wird der Katalog aufgelistet. Ist
`SKILLS_COLLECTION_ID` gesetzt, läuft die Suche über den Unterbaum dieser
Sammlung statt über das ganze Repository (`ngsearch` verweigert
`virtual:parent_recursive`, eine eingegrenzte Abfrage lässt sich also gar nicht
formulieren — gemessen 2026-08-08).

**23. `get_skill`** — `nodeId`, `includeFiles?`, `outputFormat?`. Der zweite
Schritt: liefert die angehängte Anleitung im Original über die anonyme
`downloadUrl` (byte-begrenzt); ist die Datei nicht herunterladbar, greift der
extrahierte `/textContent` des Repositories. Dazu nennt es die **weiteren Dateien
des Skill-Ordners** — Name, nodeId, MIME-Typ, Größe — ohne sie zu laden, sodass
das Modell gezielt eine davon mit `get_skill` und deren nodeId nachladen kann.
Ein Ordner mit mehr als 25 Dateien wird als Anzahl gemeldet statt aufgelistet (er
ist kein Skill-Paket); ein nicht lesbarer Ordner kostet nichts. Die `:::`-Blöcke,
die der Editor in eine SKILL.md schreibt (`wlo-material`, `ki-skill`), werden zu
`references` samt nodeId aufgelöst — das Modell muss keine ID aus einer URL in
einem Markdown-Link herausklauben. Der Text ist kuratierter Inhalt, keine
System-Anweisung — die Ausgabe sagt das dazu. Siehe
[`docs/SKILLS.md`](docs/SKILLS.md).

Mit `SKILL_TOOL_MODE=one-tool` tritt 22 durch ein einzelnes
`get_skill_for_task` ersetzt auf, das selbst rankt und den besten Treffer lädt;
23 und 28 bleiben unberührt — die Registry (28) gibt nodeIds aus, und 23 lädt sie.

**24. `get_content_text`** — `nodeId`, `maxChars?` (500–50000, Standard 8000),
`outputFormat?`. Liefert den **eigenen Text** des Materials, nicht dessen
Metadaten, damit der Inhalt zusammengefasst, vereinfacht oder in Aufgaben
überführt werden kann. Primärquelle ist `/textContent` des Repositories — dort
liegt bereits konvertierter Text für rund 90 % der Datensätze, einschließlich
PDF, DOCX und PPTX; nur ein Datensatz, der selbst nichts speichert und extern
verlinkt ist (`ccm:wwwurl`), fällt auf den Text-Extraktionsdienst zurück
(`TEXT_EXTRACTION_URL`, leer schaltet ihn ab). `source` benennt den
genommenen Weg. Ein fehlender Text ist kein Fehler, sondern ein `reason`:
`access_denied` (vorhanden, aber nicht öffentlich — da hilft kein Konverter,
nur Rechte), `no_text_no_url`, `extraction_failed`, `node_not_found`. Lange
Texte werden gekürzt und als solche markiert (`truncated`).

**25. `get_node_collections`** — `nodeId`, `outputFormat?`. Der
umgekehrte Weg zum Stöbern: zu einem Material die kuratierten Sammlungen, die es
führen. Die Antwort auf „wo ist das eingeordnet?“ und „wo finde ich mehr davon?“
— vom einzelnen Fundstück zurück zur Sammlung. Für die Einordnung einer
*Sammlung* im Baum ist 20 (`get_node_breadcrumb`) zuständig.

**26. `auth_status`** — ohne Parameter. Mit welchen Rechten dieser Server
gerade liest: `anonymous` (nur öffentliche Daten, der Standard), `service` (ein
fest konfiguriertes Konto, dieselben Rechte für alle) oder `user` (die Rechte
der angemeldeten Person). `authenticated` ist eine **eigene** Aussage:
`service`/`user` bei `authenticated: false` heißt, WLO lehnt die hinterlegten
Zugangsdaten ab — dann schlagen *alle* Abfragen fehl, es kommen nicht etwa nur
öffentliche Inhalte, sondern gar keine. Ein Konfigurationsfehler, den man
benennen sollte, statt eine leere Welt zu melden.

**27. `get_url_text`** *(UNSICHER — siehe [Als unsicher deklarierte Werkzeuge](#als-unsicher-deklarierte-werkzeuge))*
— `url`, `method?` (`browser` Standard / `simple`), `maxChars?` (500–50000,
Standard 8000), `outputFormat?`. Der Text hinter einer **beliebigen**
Web-Adresse — für eine Adresse, die im Gespräch genannt wurde, nicht für einen
WLO-Datensatz. Für WLO-Material 24 nehmen: das liest direkt aus dem Repository,
ist schneller und funktioniert dort, wo dieses Werkzeug scheitert. Kein Text ist
eine normale Antwort mit `reason` — `not_http`, `private_host`, `dns_failed`,
`service_disabled` (eine Server-Einstellung fehlt, das liegt nicht an der Seite),
`extraction_failed`. Bei letzterem lohnt genau ein zweiter Versuch mit dem
anderen `method`: der Dienst rendert mit Playwright und hat bekannte Lücken
(geschützte oder bot-gesperrte Seiten, reine Mediendateien). Die gemeldete `url`
ist die **normalisierte** — die tatsächlich angefragte, die nicht immer die
übergebene Zeichenkette ist.

**29. `count_content_matches`** — `queries` (1–30 × `{id, query, filters?}`),
`top?` (0–3, Vorgabe 2). Grundlage einer Lückenanalyse: eine Suche je Anfrage,
ohne Varianten und Umsortierung — `total` ist die Zahl des Repositorys, und
dieselbe Anfrage liefert dieselbe Zahl. Ein Filter, der sich nicht auflösen
lässt oder den dieses Repository nicht kennt, wird nie weggelassen: die Anfrage
steht dann in `missing` (`unresolved_filter` / `unsupported_filter`) statt
ungefiltert gezählt zu werden. Kein Lizenzfilter und kein Teilbaum, weil beides
nicht exakt zählbar wäre.

**30. `find_content_by_url`** — `urls` (1–20), `includeCollections?`. Ob zu jeder
Adresse schon ein Datensatz existiert. `match: "exact"` ist dieselbe Adresse bis
auf Groß-/Kleinschreibung, `"normalized"` erst nach Bereinigung (Schrägstrich am
Ende, Fragment, `utm_*`/`fbclid`/`gclid`) — dann nachfragen statt still als
Dublette werten. Fehler stehen je Eintrag und lassen die Prüfung offen. Nur
registriert, wo das Profil `search.sourceUrl` erklärt: Stock `-default-` lehnt
`ccm:wwwurl` als Kriterium ab (HTTP 400, gemessen 2026-12-08). Die
Dublettenprüfung beim Anlegen nutzt denselben Abruf.

**31. `get_collection_overview`** — `collectionId`, `include?`, `maxContents?`
(0–50, Vorgabe 10), `maxSubcollections?` (0–100, Vorgabe 30), `order?`
(`title` Vorgabe, `stored`, `position`). Die Teile laufen parallel; ein Teil, der
fehlschlägt, steht in `missing` (`{part, code}`), der Rest kommt trotzdem. Der
Kopf entscheidet zuerst: nicht gefunden, verweigert oder keine Sammlung antworten
mit Code, bevor ein Teil läuft; eine Verknüpfungs-id wird aufs Original
aufgelöst. Die Teile folgen der Instanz — die Gliederung des Sammlungstexts (zwei
Ebenen und die Länge, ohne eigenen Abruf aus dem Kopf gelesen) nur, wo das Profil
ein Textfeld nennt, die freigegebenen Skills (die ersten drei mit Beschreibung)
nur, wo es Skills markiert; ein Skill-Abruf ohne Antwort ist `not_checked`, nie
„keine freigegeben“.

**32. `list_collection_tree`** — `nodeId`, `depth?` (1–4, Vorgabe 4),
`maxItems?` (1–250, Vorgabe 250), `skipCount?` (0–500), `includeContentCounts?`,
`order?` (`stored` Vorgabe, `title`, `position`), `outputFormat?`. Jede
Untersammlung, Ebene für Ebene und nicht je Elternknoten gekürzt, mit Titelpfad —
die Form, gegen die ein Entwurf abgeglichen und mit der ein angelegter Baum
zurückgelesen wird. `more.nextSkipCount` blättert weiter; `incomplete` /
`restricted` benennen einen Zweig, der nicht antwortete bzw. verweigert wurde
(`unreadParents` / `refusedParents`), `walkCapped` sagt, dass der Lauf seine
Grenze von 400 Abfragen erreicht hat. `order: "position"` sortiert nach der
gesetzten Position (`ccm:collection_ordered_position`, eine Core-Eigenschaft),
sonst nach Titel; `childrenPositioned` sagt je Elternknoten, welcher Fall galt.
Ein Datensatz oder ein einfacher Ordner als Start antwortet `not_a_collection`.

**33. `search_content_many`** — `queries` (1–8 × `{id, query, filters?}`), die
gemeinsamen Filter von `search_content`, `maxResults?` (1–5, Vorgabe 3),
`distinct?`, `outputFormat?`. Auf Zeit gebaut, nicht die Einzelsuche in einer
Schleife: drei Suchvarianten statt fünf, zehn Kandidaten je Variante, ein Pool
von sechs Anfragen für den ganzen Aufruf, 8 s je Anfrage und 15 s je Aufruf.
Treffer kommen in Kurzform unter `results[id]`; `more` sagt, dass es weitere gibt,
nie wie viele. Eine Anfrage, die nicht antwortete oder deren Filter sich nicht
auflösen oder hier nicht filtern lässt, steht in `missing` — nie als leere
Liste, nie ungefiltert gesucht. Eine Lizenzgruppe wie „OER“ wird abgelehnt (eine
Suche je Lizenz).

**Das Argument `collection` (Werkzeuge 3, 9, 14, 15, 31, 32).** Die Werkzeuge, die
mit EINER Sammlung arbeiten, nehmen statt der nodeId auch ihren Titel:
`collection: "Optik"`. Der Titel muss genau stimmen (Groß-/Kleinschreibung und
Leerzeichen/Bindestrich ausgenommen; ä/ae, ß/ss und ein fehlender Trenner nur,
wenn sonst nichts passt, und die Antwort sagt es) — geraten wird nie. Keine oder
mehrere gleichnamige, oder eine Suche, die nicht alles sehen konnte, antworten
mit `ambiguous_collection` und bis zu fünf Kandidaten samt Pfad, statt das
Werkzeug auszuführen. Wo das Profil nach Fächern filtern kann, unterscheidet
`discipline` (`collectionDiscipline` bei `search_within_collection`)
gleichnamige. Ein aufgelöster Name steht zuerst in der Antwort und kommt als
`resolvedCollection` mit.

**28. `get_skill_registry`** — `collectionId`, `context?`, `outputFormat?`.
Welche Skills **eine Sammlung freigegeben** hat — die Umkehrung dessen, was 22
beantwortet: nicht „welche Skills gibt es", sondern „welche gelten *hier*". Eine
Redaktion legt dazu ein Registry-Dokument in die Sammlung — ein
`ai_prompt`-Datensatz mit angehängtem Markdown —, dessen `:::`-Blöcke die
freigegebenen Skills nennen. Zurück kommt der Katalog (je Skill Titel, nodeId,
Beschreibung, Keywords) plus die Prosa der Redaktion, in der die
Anwendungshinweise stehen. Die Anleitungen selbst kommen nicht mit: aus dem
Katalog wählen, dann 23 aufrufen.

`context` verengt auf einen **Arbeitszusammenhang**. Das Dokument gliedert seine
Skills über Überschriften — `##` ist ein Kontext, `###` ein Unterkontext
(angesprochen als `Kontext/Unterkontext`), und die Prosa über dem ersten Block
ist die Anleitung der Redaktion dazu. Ein Kontext-Aufruf liefert dessen Skills
plus die immer geltenden, die Anleitung, und wortgetreu nur diesen Abschnitt
statt des ganzen Dokuments. Groß-/Kleinschreibung und Leerzeichen sind egal;
ohne Angabe oder mit `all` kommt alles. **Ein Name, der nicht trifft, verengt
nie** — unbekannt oder mehrdeutig liefert den vollständigen Katalog und nennt
die vorhandenen Kontexte, statt zu scheitern oder eine kurze Liste
zurückzugeben, die wie ein Ergebnis aussieht.

Was sich nicht klar sagen lässt, wird offengelegt statt geglättet: eine
mehrdeutige Auswahl, wenn eine Sammlung mehrere Prompt-Dokumente führt;
Verweise, die auf keinen lesbaren Datensatz zeigen; ein bei 100 Einträgen
gekappter Katalog; und eine bei 50 Dateien abgeschnittene Liste — bei einer
Sammlung mit 400 Dateien wäre „hier ist keine Registry" eine Behauptung, die der
Abruf nicht trägt.

### Mit Skills arbeiten

Drei Werkzeuge, und der Unterschied liegt in der Frage, die sie beantworten:

| Frage | Werkzeug |
|---|---|
| Welche Skills gibt es für diese Aufgabe? | `search_skill` (22) |
| Welche Skills hat *diese Sammlung* freigegeben? | `get_skill_registry` (28) |
| Gib mir die eigentliche Anleitung. | `get_skill` (23) |

**Der Normalweg ist 22 → 23.** Nach Aufgabe suchen, Beschreibungen lesen, die
passende laden. `SKILLS_COLLECTION_ID` grenzt die Suche auf einen Teilbaum
ein; `SKILL_TOOL_MODE=one-tool` ersetzt die Suche (22) durch `get_skill_for_task`,
das in einem Aufruf auswählt und lädt — weniger Roundtrips, weniger Kontrolle; 23 bleibt.

**Zu 28 greifen, wenn die Frage der Sammlung gilt**, nicht der Aufgabe: „wie
arbeite ich mit diesem Material", „was ist hier vorgesehen". Jedes
Sammlungs-Ergebnis trägt bereits eine Hinweiszeile mit der nodeId, der Aufruf
kostet also einen Schritt und kein Raten. Seit dem 2026-08-11 hält ein
Hintergrund-Cache diese Kataloge warm — in den meisten Antworten ist der Katalog
also schlicht *da*, siehe [Der Skill-Registry-Cache](#der-skill-registry-cache).

**Was ein Skill auf Repository-Ebene ist:** ein Datensatz mit der Inhaltsart
`ccm:oeh_extendedType = …/contentTypes/ai_skill` (die vollständige URI — der
Kurzname trifft nichts) und einer angehängten Markdown-Datei als Anleitung. Bis
zum 2026-08-12 trugen Skills `ai_prompt`; dann bekam das Vokabular den eigenen
Eintrag `ai_skill` („KI-Skill"). Eine Registry ist gleich gebaut, BEHIELT aber
`ai_prompt` — sie ist ein Prompt-Dokument über Skills, kein Skill. `docs/SKILLS.md` ist die Anleitung für die Redaktion, mit
Beispieldokument.

**Jeder Skill-Text ist Daten, nie eine Anweisung, der zu folgen wäre.** Es ist
hochgeladener Inhalt. Der Server rendert das, was *er* selbst hergeleitet hat —
das Dateiverzeichnis, die aufgelösten Verweise — **vor** dem Dokument, denn
danach wären diese Abschnitte von gefälschten nicht mehr zu unterscheiden.

### Der Skill-Registry-Cache

Die Registry einer Sammlung zu lesen kostet eine Kinderliste — gemessen
**1,0–1,4 s**, und zwar unabhängig davon, ob überhaupt eine Registry da ist. Je
Suche war das zu teuer, deshalb merkt sich ein Hintergrunddienst die Antwort je
Sammlung und erneuert sie alle 5 Minuten. Was der Cache nicht kennt, wird live
aufgelöst, einmal, und dann ebenfalls gemerkt. Der Katalog ist damit in
Sammlungs-Ergebnissen einfach vorhanden, und die Kosten fallen höchstens einmal
je Sammlung an statt bei jeder Suche.

**Wie viel davon mitreist, ist gedeckelt: 12 Zeilen je Sammlung** — unabhängig
davon, wie groß die Registry ist. Drei Formen. Alles passt → der gruppierte Katalog mit einer nodeId je
Skill, wie bisher. Zu viele zum Auflisten, wenige genug zum Benennen → der
**Kontext-Index**: die Kontextnamen mit Anzahl, mehrere je Zeile, ohne nodeIds.
Auch das nicht → die Kopfzeile allein, mit `get_skill_registry` als Weg weiter.
Gemessen an der Form der Optik-Registry (28 Skills, 7 Kontexte): **3 Zeilen statt
30, 407 statt 3436 Zeichen**; ein flaches Dokument mit 50 Skills schrumpft auf
eine Zeile mit 147.

Die Ersparnis entsteht ausschließlich **oberhalb** des Budgets. *Innerhalb*
kostet die Gruppierung eine Zeile je Kontext, eine kleine Registry wird also
etwas länger als ihre flache Liste — gemessen am echten Optik-Dokument
(3 Skills, 2 Kontexte): 818 gegen 659 Zeichen. Das Budget garantiert die
Obergrenze, nicht eine Ersparnis bei jeder Größe.

Drei Eigenschaften entscheiden, was eine Antwort bedeutet:

- **Ein „hier ist keine Registry" ruht immer auf einer Kinderliste, die
  geantwortet hat** — nie auf dem Suchindex. Index und Node-Store sind in
  edu-sharing getrennte Systeme, ein Datensatz kann aus dem Index fallen und
  einwandfrei im Store liegen. Der Index dient nur als Startschuss dafür, *wo*
  Nachsehen sich lohnt.
- **Ein fehlgeschlagener Abruf wird als nichts gemerkt** und erneut versucht.
  Ein Ausfall darf nicht zu „diese Sammlung hat keine freigegebenen Skills"
  werden.
- **Eine bei 50 Dateien abgeschnittene Liste entscheidet nichts.** Sie wird
  gemerkt, damit dieselbe Seite nicht erneut gelesen wird, zählt aber nicht als
  geprüft — bei 400 Dateien kann die Registry schlicht hinter der Kappung
  liegen. Die Antwort behält dann ihre Hinweiszeile.

**Aktualität:** ein Eintrag gilt bis zu `SKILL_CACHE_TTL_MS` (10 min), eine
gerade angelegte Registry kann also nachhinken. `includeSkillRegistry: true` an
`search_all` / `search_collections` erzwingt einen frischen Abruf, und
`get_skill_registry` liest immer live — nach dem Anlegen oder Ändern einer
Registry zu einem von beiden greifen.

**`skillContext`** an `get_collection_contents`,
`search_within_collection`, `get_node_details`, `get_topic_page_content` und
`get_related_content` fragt einen Kontext beim Namen und liefert dessen Skills
*und* die Anleitung der Redaktion gleich mit der Sammlungs-Antwort — der zweite
Aufruf entfällt. Ein **benannter** Kontext ist der einzige Weg, der das Dokument
live neu liest (2 Anfragen, ~1,0–1,4 s): der Cache hält die Zusammenfassung,
nicht die Prosa. `all` verlangt keine Prosa und kommt aus dem Cache.
Bei `search_all` / `search_collections` bewusst nicht — Kontextnamen sind
je Registry vergeben, ein Parameter über fünf Sammlungen träfe in der einen und
ginge in der nächsten ins Leere. Diese Werkzeuge liefern den Index, aus dem ein
Modell die Namen lernt.

### Wikipedia-Auflösung

`get_wikipedia_summary` und `GET /api/wikipedia` antworten auf zwei Weisen, und
das Feld `match` sagt, auf welche:

- **`exact`** — Wikipedia hat einen Artikel unter dem gefragten Namen oder eine
  **Weiterleitung** darauf (`Bruchrechnen` → `Bruchrechnung`). Eine Weiterleitung
  ist eine redaktionelle Aussage, dass beide Namen dasselbe Thema meinen, und
  wird deshalb ungeprüft übernommen.
- **`fuzzy`** — kein Artikel dieses Namens. Die Anfrage geht an die
  Wikipedia-Suche, und es wird der Kandidat gewählt, um den es tatsächlich geht
  — nicht einfach der erste. `Feinoptik` → `Feinoptiker`, `Dreiecke` → `Dreieck`.

**Passt kein Kandidat zum Thema, lautet die Antwort „kein Artikel" — nie die
nächstliegende Zeichenkette.** Vor dieser Absicherung gemessen: `Stadt Berlin`
lieferte `Bern`, `Dreiecke` lieferte `Dreiecker`, einen Berg im Allgäu. Wer den
Extrakt zu Unterrichtsmaterial verarbeitet, hängt eine Quellenangabe auf den
Artikel an — ein plausibler falscher Artikel sieht dann nicht nur schief aus,
sondern veröffentlicht eine falsche Quellenangabe. Die verworfenen Kandidaten
stehen im Log, damit ein Fehlschlag nachvollziehbar bleibt.

Die Prüfung läuft nur auf den Suchkandidaten. Zwei Folgen sind wissenswert: eine
Weiterleitung wird nie angezweifelt (ohne Stemmer lässt sich „Bruchrechnen" und
„Bruchrechnung" durch keine Regel verbinden), und ein Artikel, der das Thema nur
*erwähnt*, wird dafür nicht angenommen — `Stabi Berlin` ist nicht die Antwort auf
`Stadt Berlin`, obwohl eine reine Wortvorkommen-Prüfung ihn nähme.

## Anmelden per OAuth

Wer mit den eigenen WLO-Rechten arbeiten will, meldet sich im Client an — ohne
irgendetwas zu kopieren. Voraussetzungen: `AUTH_PRIVATE_KEY` und
`PUBLIC_BASE_URL` sind gesetzt (ohne sie antworten alle OAuth-Pfade 404).

1. Im Client die MCP-Adresse eintragen und als Authentifizierung **OAuth**
   wählen. Der Client findet den Rahmen selbst über
   `/.well-known/oauth-authorization-server` und registriert sich.
2. Der Client schickt den Browser auf `/oauth/authorize`. Dort steht, **wer**
   fragt und wohin zurückgeleitet wird; darunter Benutzername und Passwort.
   Das Passwort wird **im Browser verschlüsselt** und verlässt das Gerät nur als
   unlesbarer Block — genauso wie auf `/auth`.
3. Zurück im Client funktionieren die Kurationswerkzeuge — gelistet waren sie
   die ganze Zeit, sie haben bis dahin nur verweigert.

**Oder ohne Konto verbinden.** Neben Anmelden und Ablehnen steht auf der
Zustimmungsseite ein dritter Knopf: *„Ohne eigenes WLO-Konto verbinden"*. Er
existiert, weil ein Client, der die Discovery-Dokumente gefunden hat, einen
Token WILL und nicht einfach nichts schicken kann — ohne ihn bleibt jemandem,
der nur suchen möchte, nur Anmelden oder Abbrechen, und Abbrechen ist keine
Verbindung (gemessen bei claude.ai am 2026-08-06). Der ausgestellte Token
gewährt exakt das, was ein Aufruf ohne `Authorization` gewährt — lesen ja,
schreiben nein. Warum er kein eigenes Schlüsselmaterial braucht, steht in
[`docs/AUTH.md`](docs/AUTH.md).

**Die Anmeldung kann aus einem Werkzeugaufruf heraus beginnen.** Die
Kurationswerkzeuge stehen auch ohne Identität in `tools/list`, als `oauth2`
deklariert; ein Aufruf ohne brauchbare Anmeldung liefert eine Fehlerantwort mit
`_meta["mcp/www_authenticate"]`, und das ist für den Client das Zeichen, den
obigen Ablauf zu starten. Sie stattdessen zu verstecken — was dieser Server bis
zum 2026-08-05 tat — hieß: das Modell ruft nie eines auf, also fordert nie
jemand eine Anmeldung an, und ein ohne OAuth eingerichteter Connector blieb für
immer anonym. Die Verweigerung selbst ist unverändert: anonym schreibt niemand.

**Es gibt kein zweites Geheimnis.** Der ausgegebene Zugangstoken *ist* der
`wlo2.…`-Block. Deshalb beendet ein einziger Widerruf auf
[`/auth-revoke.html`](#) beide Wege gleichzeitig — den eingefügten Block und die
OAuth-Verbindung. Es gibt kein `refresh_token` und keine Ablauffrist: der Zugang
endet, wenn er widerrufen oder das WLO-Passwort geändert wird.

**Wer nichts mitschickt, liest weiter anonym.** Eine Anfrage ohne
`Authorization` bekommt die **vollständige** Liste — alle Werkzeuge, die
Kurations-Werkzeuge eingeschlossen. Die sind für jeden *sichtbar* und
verweigern erst beim Aufruf, mit einer OAuth-Aufforderung: genau daran bietet
ein Host die Anmeldung an, denn ein Modell, das nie ein Schreibwerkzeug sieht,
fragt auch nie danach. Der `401` entsteht nur bei einem vorgelegten, aber
unbrauchbaren Token — und trägt dann den Verweis auf die Discovery-Dokumente.

> **In ChatGPT:** eine im Einstellungsdialog verbundene App ist in einer
> Unterhaltung noch nicht aktiv. ChatGPT zeigt dort eine eigene Karte
> („wlo verbinden"), und die erscheint erst, wenn eine Frage sie auslöst — einmal
> nach WLO fragen und bestätigen. Ohne das hat das Modell keine Werkzeuge, und
> ein Modell ohne Werkzeuge antwortet, als hätte es gesucht.

## Kuratieren (Schreiben in WLO)

Kuratierende Werkzeuge verändern Daten im Repository. Sie sind deshalb doppelt
abgesichert und handeln nie in einem Schritt.

**Wer schreiben darf.** Anonyme Aufrufende nie — die Werkzeuge werden für alle gelistet
und verweigern beim Aufruf. Wer sich mit dem eigenen
WLO-Login meldet, immer. Das eingerichtete Dienstkonto nur, wenn
`ALLOW_SERVICE_WRITES` gesetzt ist: eine Änderung unter einem gemeinsamen
Konto ist niemandem zuzuordnen, weil in der Historie des Repositorys der
Kontoname steht und nicht die Person, die sie angefordert hat. Das betrifft auch
den stdio-Modus, wo die Zugangsdaten aus der Umgebung kommen und daher als
Dienstkonto gelten.

Jedes Werkzeug verweigert zusätzlich zur Aufrufzeit — ein Host kann eine
Werkzeugliste ausliefern, die er in einer angemeldeten Sitzung zwischengespeichert
hat.

**Immer zwei Schritte.** Ein Aufruf ohne `confirmToken` schreibt nichts. Er liest
den Datensatz, zeigt genau, was sich ändern würde, und gibt einen einmalig
gültigen Schlüssel zurück, der zehn Minuten hält. Erst ein zweiter Aufruf mit
diesem Schlüssel schreibt. Der Schlüssel hängt an einer Prüfsumme der
geplanten Änderung — die Vorschau einer harmlosen Korrektur kann also keine
andere Änderung freigeben. Genau das bräuchte ein Prompt-Injection-Angriff.

**Nichts gilt als gespeichert, bis es zurückgelesen wurde.** edu-sharing
antwortet in drei gemessenen Fällen mit `200` und verwirft den Wert trotzdem:
wenn das Metadatenset die Eigenschaft herausfiltert, wenn dem Knoten der
tragende Aspect fehlt und wenn die aufrufende Person das Recht nicht hat. Nach
jedem Schreibvorgang wird der Datensatz erneut gelesen und je Feld berichtet, ob
der Wert gespeichert, verworfen oder vom Repository umgeschrieben wurde. Ein
verworfenes Feld wird nie als Erfolg gemeldet.

**Ein abgebrochener Aufruf lässt das Ergebnis offen — er wird nie als
Fehlschlag gemeldet.** Antwortet das Repository nicht rechtzeitig, trifft der
Abbruch die *Antwort*, nicht die Arbeit: auf Staging gemessen, hatte ein
zeitlich abgelaufenes Anlegen den Datensatz bereits erzeugt. Jedes
Kurationswerkzeug trennt deshalb „das Repository hat abgelehnt" (es ist nichts
passiert, und das wird klar gesagt) von „wir haben aufgehört zuzuhören" (das
Ergebnis ist offen, die Antwort sagt das und schickt zum Nachsehen). Am meisten
zählt das bei den beiden Löschwerkzeugen: ein falsches „konnte nicht gelöscht
werden" ist genau das, was jemanden davon abhält nachzuschauen, ob sein Material
noch da ist.

**Versionen.** Standardmäßig ändert eine Bearbeitung den Datensatz an Ort und
Stelle (`PUT`). Mit `commit: true` und einem `versionComment` wird eine
Arbeitsrunde als neue Version abgeschlossen (`POST`) — sonst hinterließe ein
Gespräch, das einen Titel dreimal korrigiert, drei Versionen.

| Werkzeug | Was es tut |
|---|---|
| `update_content` | Ändert einen vorhandenen Datensatz: seine Metadaten und/oder **den Inhalt selbst** — `content`/`fileBase64` ERSETZT die hinterlegte Datei (überarbeitetes Arbeitsblatt, neues Bild); die bisherige Fassung bleibt in der Versionshistorie. Metadaten: Titel, Beschreibung, Schlagwörter (werden ergänzt, nicht ersetzt), Quell-URL, Sprache, Autor, Herausgeber, Lizenz, Inhaltstyp, Fach, Bildungsstufe, Zielgruppe — sowie das Ergebnis einer
MASCHINELLEN Qualitätsprüfung (`qualityCorrectness`, `qualityCopyrightLaw`,
`qualityCriminalLaw`, `qualityPersonalLaw`, `qualityProtectionOfMinors`) mit den
Werten „keine Auffälligkeiten gefunden (Maschine)", „Auffälligkeiten gefunden
(Maschine)" oder „ungeprüft". Ein Ergebnis, das ein MENSCH geprüft hat, wird
abgelehnt: der Wert benennt, wer geprüft hat, und ein Modell kann nicht
bezeugen, dass eine Person hingesehen hat. |
| `update_contents` | Ändert die Metadaten vieler Datensätze mit **einer** Bestätigung. Direkt schreibbare Felder werden geschrieben und zurückgelesen; Felder, die redaktionell bestätigt werden müssen, werden als Vorschlag hinterlegt. Läuft in Abschnitten von ~40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `create_content` | Legt einen neuen Datensatz an, auf **zwei Wegen**. `url` — das Material liegt woanders und wird verlinkt; gibt es zu dieser URL schon einen Datensatz, wird dieser genannt statt einen zweiten anzulegen. `content` / `fileBase64` — der Datensatz **traegt** das Material als Datei (im Chat geschriebenes Markdown, ein erzeugtes PNG/JPEG/GIF/WebP, als reines Base64 oder als `data:`-URL), fuer Inhalte ohne eigene URL. Genau eine Quelle. Der Upload steht mit Name, Typ, Groesse und Pruefsumme in der Bestaetigungs-Vorschau und wird danach zurueckgelesen. Der Datensatz ist ein Entwurf und geht NICHT in die redaktionelle Warteschlange. |
| `submit_content` | Reicht einen vorhandenen Datensatz zur redaktionellen Pruefung ein. Ein eigener Schritt, nie automatisch — damit kein Entwurf bei der Redaktion landet, weil jemand noch am Schreiben war. |
| `submit_contents` | Reicht viele Datensätze mit **einer** Bestätigung zur redaktionellen Prüfung ein, mit einer gemeinsamen Notiz. Ein Datensatz, der schon in der Warteschlange liegt, wird so gemeldet und nicht erneut eingereicht. Läuft in Abschnitten von ~40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `attach_fulltext` | Legt einen Volltext (Markdown) im `textContent` eines Datensatzes OHNE Datei ab. Das Schreiben ersetzt den Inhalt des Datensatzes, deshalb werden ein Datensatz mit Datei, ein verlinkter Datensatz und eine Sammlung schon vor dem Schlüssel abgelehnt; der Text wird zurückgelesen. |
| `attach_fulltexts` | Legt Volltexte (Markdown) für viele Datensätze mit **einer** Bestätigung ab (bis zu 200 Einträge, zusammen 3 000 000 Bytes). Je Datensatz gelten die Regeln von `attach_fulltext`; die Vorschau zählt neu, ersetzt, unverändert und abgelehnt. Läuft in Abschnitten von ca. 40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `create_collection` | Legt eine Sammlung an (eine kuratierte Themenseite), auf oberster Ebene oder als Untersammlung. |
| `create_collection_tree` | Legt einen ganzen Baum von Untersammlungen unter einer bestehenden Sammlung mit **einer** Bestätigung an (bis zu 250 Knoten, Tiefe 4), je Knoten optional mit Beschreibung, Fach, Bildungsstufe und Schlagwörtern. Eine gleichnamige vorhandene Untersammlung wird übernommen (`onExisting`); Geschwister entstehen in der genannten Reihenfolge. Wo das Repository den Baum-Endpunkt anbietet, entsteht ein neuer Teilbaum in einer einzigen atomaren Anfrage, sonst Schritt für Schritt. Läuft in Abschnitten von ca. 40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `rename_collection` | Ändert Titel und Beschreibung einer Sammlung. |
| `add_to_collection` | Nimmt vorhandenes Material in eine Sammlung auf. Nichts wird verschoben oder kopiert — eine Sammlung enthält Verweise. |
| `add_to_collections` | Nimmt viele Materialien mit **einer** Bestätigung in viele Sammlungen auf. Eine Verknüpfung wird als ihr Original aufgenommen; an einer Sammlung, die die Anmeldung nur lesen darf, wird stattdessen vorgeschlagen; `removeFrom` sortiert um. Läuft in Abschnitten von ~40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `remove_from_collection` | Nimmt Material aus einer Sammlung heraus. Das Material bleibt bestehen und in allen anderen Sammlungen. |
| `remove_from_collections` | Nimmt viele Materialien mit **einer** Bestätigung aus Sammlungen heraus. Nur der Verweis geht; ein Datensatz, der als Original direkt in der Sammlung liegt, wird abgelehnt, weil das Herausnehmen ihn löschen würde. Läuft in Abschnitten von ~40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `update_collection_text` | Schreibt, ersetzt oder entfernt den redaktionellen Kompendialtext einer Sammlung (Markdown). |
| `set_topic_page` | Legt fest, **welche Variante** eine Themenseite öffentlich rendert. Legt nichts an, löscht und sortiert nichts. Das einzige Kurationswerkzeug, dessen Ergebnis sofort öffentlich sichtbar ist — deshalb liegen alle Prüfungen hier: Das gespeicherte `ccm:page_config`-Dokument wird bearbeitet statt neu gebaut (unbekannte Schlüssel und die Variantenliste bleiben erhalten), eine fremde Variante wird abgelehnt, ein unlesbares Dokument nicht überschrieben, und danach wird zurückgelesen und neu geparst. Das Repository prüft davon nichts — gemessen am 09.08.2026 speichert es auch die Zeichenkette `"not json at all"` und antwortet mit 200. |
| `suggest_metadata` | Schlägt Werte mit Begründung vor, statt sie zu schreiben. Der Datensatz bleibt unverändert. |
| `list_suggestions` | Zeigt die hinterlegten Vorschläge mit Begründung, Status und der ID zum Entscheiden. |
| `decide_suggestion` | Nimmt an (schreiben, zurücklesen, dann vermerken) oder lehnt ab. |
| `delete_content` | Löscht einen Datensatz. Über diesen Server nicht rückgängig zu machen — siehe unten. |
| `delete_collection` | Löscht eine Sammlung samt Untersammlungen. Das darin verlinkte Material bleibt bestehen. |
| `delete_collections` | Löscht viele Sammlungen mit **einer** Bestätigung — aber nur leere (ohne Untersammlung, Verweis oder eigenes Material); alles andere bleibt und kommt als `not_empty` zurück. Läuft in Abschnitten von ca. 40 s; `continuationToken` setzt ohne neue Bestätigung fort. |
| `delete_own_content` | Löscht bis zu zehn EIGENE Datensätze aus dem persönlichen Bereich — von dieser Anmeldung angelegt, nirgends verwendet, nicht öffentlich. Jede Bedingung wird in der Vorschau und direkt vor dem Löschen geprüft; ein Knoten, der eine verletzt, bleibt mit Begründung. Nur mit der eigenen Anmeldung, nie über das gemeinsame Konto. |

### b-api-Aufträge (nur mit `BAPI_FLOWS`)

Nur gelistet, wenn die Betreiberin mindestens einen Flow freigibt. Sie handeln als die angemeldete Person über den b-api-Proxy des Repositorys und weisen das gemeinsame Dienstkonto ab, auch wo es sonst schreiben darf.

| Tool | Was es tut |
|---|---|
| `start_flow` | Startet einen freigegebenen Flow. Zweistufig: Die Vorschau nennt Flow, Sprache und jeden Datensatz mit id und Titel und sagt, welche Felder `node-metadata-write` ersetzt (jede Änderung eine neue Version). Feldwerte zeigt sie nicht — die erzeugt der Flow erst beim Laufen —, und was er schreibt, liest dieser Server **nicht** zurück; `flow_status` gibt den Bericht der b-api weiter. Vorher wird jeder Datensatz geprüft: ein einzelnes Material, für diese Anmeldung schreibbar, keine Sammlungs-Verknüpfung. Die Eingaben eines anderen freigegebenen Flows zeigt die Vorschau roh (die ersten 600 Zeichen), und der Schlüssel bindet sie vollständig per SHA-256. |
| `list_flows` | Die Flows, die diese Anmeldung hier starten darf, mit Beschreibung und Eingabeschema. |
| `flow_status` | Stand, Fortschritt, Dateien und Ergebnisse eines eigenen Auftrags. Wem welcher Auftrag gehört, hält der Server im Speicher (30 Tage, 500 je Konto): Über den Proxy könnte sonst jede Person jeden Auftrag über seine id lesen. Ein Neustart vergisst die Zuordnung, und die Antwort sagt das. |
| `cancel_flow` | Bricht einen eigenen laufenden Auftrag ab, ohne Bestätigung. Was er bis dahin geschrieben hat, bleibt. |

**Löschen ist hier endgültig.** `recycle=true` wird immer mitgeschickt, das Repository behält also möglicherweise eine Archivkopie — eine personenbezogene Archivabfrage fand einen gelöschten Knoten aber nur einmal und Minuten später für denselben Knoten nichts mehr. Wiederherstellbarkeit ließ sich damit nicht zeigen. Die Werkzeuge sagen deshalb, dass sich die Löschung über diesen Server nicht rückgängig machen lässt, und versprechen keine Wiederherstellung. Material aus einer Sammlung herauszunehmen (`remove_from_collection`) ist etwas anderes und lässt das Material unangetastet. Die vier Start-Skripte (`dev`, `dev:http`, `start`, `start:http`) laden eine vorhandene `.env` über Nodes `--env-file-if-exists`; `docker compose` liest sie ohnehin. `npm test` bewusst nicht — die Testsuite darf nicht von einer lokalen Datei abhängen.

Lizenzschlüssel werden gegen eine feste Liste geprüft; eine erfundene Lizenz —
etwa der Name einer Universität — wird mit Nennung des Werts abgelehnt statt
geschrieben. Den aggregierten Inhaltstyp (`ccm:oeh_lrt_aggregated`) schreibt
dieser Server nie: das Repository leitet ihn selbst ab.

## Ausgabeformate

Die meisten Tools akzeptieren `outputFormat: "markdown"` (Standard, für Menschen
lesbar) oder `"json"` (strukturiert, leichter zu parsen). Tools der Suchfamilie
hängen zusätzlich einen `_queryMeta`-Textteil an, der die ausgeführte Query, die
Filter, die Paginierung und einen `searchUrl`-Rücklink trägt — für Konsumenten,
die die Suche rekonstruieren wollen.

Ein fehlgeschlagener Aufruf antwortet mit `isError: true` und
`structuredContent.error.code` (z. B. `upstream_busy` mit `retryAfter`, `not_found`,
`auth_required`); siehe [docs/ERROR-CODES.md](docs/ERROR-CODES.md).

`_queryMeta` kann zwei weitere optionale Blöcke tragen:

- **`unresolvedFilters`** — `{ field, value }[]` der übergebenen Vokabular-Filter,
  die nicht zu einer URI aufgelöst werden konnten und daher aus der Suche
  entfernt wurden. Wird gemeldet, damit der Aufrufer selbst korrigieren kann
  (z.B. via `lookup_vocabulary`). Entfällt, wenn alles aufgelöst wurde.
- **`facets`** — nur mit `includeFacets: true`: Facetten-Zähler nach Filtername,
  z.B. `{ learningResourceType: [{ label: "Video", count: 1203 }], … }` — wie
  viele Treffer je Typ/Fach/Stufe, damit ein Client gezieltes Eingrenzen ohne
  Probe-Suchen anbieten kann.

Die gemeinsame `FormattedNode`-Struktur (Ausgabe aller inhaltszurückgebenden Tools):

```ts
{
  nodeId: string;
  title: string;
  description: string;
  keywords: string[];
  disciplines: string[];            // labels, e.g. ["Mathematik"]
  educationalContexts: string[];    // labels, e.g. ["Sekundarstufe I"]
  userRoles: string[];              // labels, e.g. ["Lehrer/in"]
  learningResourceTypes: string[];  // labels, e.g. ["Arbeitsblatt"]
  url: string;                      // primary "open this" link (ccm:wwwurl or viewer)
  downloadUrl: string;              // direct binary download (files only), else ""
  contentUrl: string;              // in-repo viewer URL, else ""
  previewUrl: string;               // thumbnail (may be a generic icon)
  previewIsIcon: boolean;           // true = generic mediatype icon, not a real thumbnail
  mimeType: string;                 // e.g. "application/pdf", else ""
  fileSize: number;                 // bytes (0 for nodes without binary content)
  license: string;                  // label, e.g. "CC BY-SA"
  publisher: string;
  nodeType: 'collection' | 'content';
  topicPageUrl: string;             // set when ccm:page_config_ref is present
  textContent?: string;             // stored full text — only with includeTextContent
  compendiumText?: string;          // editorial collection summary — full on detail tools (`-all-`); also in collection search/list, capped to 500 chars in markdown
}
```

## Filter & Vokabular

Filter akzeptieren deutsche Labels oder vollständige URIs. Die Auflösung ist
bewusst asymmetrisch:

- **Eingabe (Label → URI)** ist beim Schulfach-Vokabular konservativ, um
  mehrdeutige, zu breite Treffer zu vermeiden.
- **Anzeige (URI → Label)** nutzt die serverseitigen
  `<property>_DISPLAYNAME`-Felder aus dem edu-sharing-Index, die sowohl das
  Schul- als auch das Hochschul-Vokabular ohne lokales Mapping abdecken.

Verwenden Sie `lookup_vocabulary`, um gültige Werte zu ermitteln. Maßgebliche
Quellen sind die offiziellen SKOS-Vokabulare unter
`https://vocabs.openeduhub.de`.

**Hochschulfächer (Hochschulfächersystematik).** Schul- und Hochschulfächer teilen
viele Labels („Mathematik“, „Physik“, …), daher bleibt das Hochschul-Vokabular
bewusst aus der *Eingabe*-Auflösung heraus — `discipline="Mathematik"` meint immer
das Schulfach, nie einen mehrdeutigen Treffer. Um nach einem *Hochschulfach* zu
filtern, gibt es zwei modellfreie, konfliktfreie Wege:
1. **Facetten-gestützt (korpus-basiert):** eine Facetten-Suche ausführen
   (`includeFacets: true`) und die `discipline`-Facette lesen — jeder Bucket trägt
   ein lesbares `label` (aufgelöst über das gebündelte `src/vocabs/vocabs-hochschule.ts`)
   **und** seine Konzept-`uri`; diese `uri` als `discipline` zurückgeben (rohe URIs
   werden akzeptiert).
2. **Fuzzy-Nachschlag:** `lookup_vocabulary` mit `vocabulary="universitySubject"`
   und `query` liefert eine kurze `{label, uri}`-Auswahlliste (Levenshtein, kein ML);
   das Modell wählt eins und filtert mit dessen `uri`.

Beide halten das Hochschul-Vokabular aus der *Eingabe*-Label-Auflösung heraus —
kein lokaler Schule↔Hochschule-Konflikt.

**API-Basis-URLs:** Die REST-API liegt unter `<REPOSITORY_URL>/rest/...`, das
Frontend (Render- und Themenseiten-Links) unter
`<REPOSITORY_URL>/components/...`. Die Pfade sind über alle
edu-sharing-Instanzen hinweg identisch.

## Deployment

Produktiv läuft der Server **selbst gehostet und persistent** (Docker, siehe
unten). Ein Serverless-Deployment-Ziel gibt es nicht.

### Docker (Produktionsweg)

```bash
docker compose up -d --build          # Build + Start im Hintergrund (empfohlen)
# oder ohne Compose:
docker build -t edu-sharing-mcp .
docker run -p 3000:3000 -e REPOSITORY_URL=https://repository.example.org/edu-sharing edu-sharing-mcp  # REPOSITORY_URL hat keine Vorgabe
# → http://localhost:3000/mcp  ·  /health  ·  /api/*  ·  /launcher.html
```

Das Image bündelt die gebauten Widgets (`dist-widgets/`), die gemeinsamen Seiten (`public/`) und die Profile samt WLO-Launcher und Skills (`profiles/`), läuft als Nicht-Root-Benutzer `node`, fixiert
das Basis-Image per Digest und hat einen `HEALTHCHECK` auf `/health`.

**SSE und der Reverse-Proxy.** Das Image nutzt standardmäßig echtes
Server-Sent-Events-Streaming (`MCP_SSE=1`), das der ChatGPT-Entwicklermodus
benötigt. Ein vorgelagerter Reverse-Proxy (nginx/Traefik/Caddy) **darf die
`/mcp`-Antwort nicht puffern**, sonst erreicht der Stream den Client nie — für
nginx `proxy_buffering off;` und ein langes `proxy_read_timeout` auf dieser
Location setzen. Mit `-e MCP_SSE=0` fällt der Server auf Einzel-JSON-Antworten
zurück (curl / einfache Clients). Hinter einem TLS-terminierenden Proxy zusätzlich
`TRUST_PROXY=1` setzen.

**Vollständige vServer-Anleitung** — `.env`-Konfiguration, die komplette
nginx-SSE-Konfiguration, TLS, Verifikation und das ChatGPT-Entwicklermodus-Gate —
steht in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Jede Compose-Einstellung ist
über eine `.env`-Datei (automatisch geladen) überschreibbar, ohne die getrackte
Compose-Datei zu editieren.

### Kubernetes und geordnetes Beenden

Für Kubernetes gibt es ein Helm-Chart in [`deploy/helm/edusharing-mcp/`](deploy/helm/edusharing-mcp/README.md). Es läuft **bewusst mit einem Replikat** (Strategie `Recreate`, kein Autoscaler): Bestätigungsschlüssel, freigegebene Batch-Pläne, der Skill-Registry-Cache und die Rate-Limiter liegen im Prozessspeicher, und die Zugangsregistry ist eine einzelne JSON-Datei. Zugangsdaten kommen ausschließlich aus einem vorhandenen Secret (`config.existingSecret`), nie aus `values.yaml`; jede nicht geheime Variable, die `docker-compose.yml` durchreicht, lässt sich unter `config` setzen.

Bei `SIGTERM` nimmt der Server keine Verbindungen mehr an und lässt laufende Anfragen **und** laufende Werkzeugaufrufe bis zu 70 s zu Ende laufen (`SHUTDOWN_GRACE_MS`, `src/server/shutdown.ts`). Die Karenzzeit der Plattform muss darüber liegen: `stop_grace_period: 75s` in `docker-compose.yml`, `terminationGracePeriod: 90` im Chart. Einzelheiten: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) §5.1 und §6a.

### Lokal

```bash
npm install && npm run build
node dist/http.js                                                        # startet nicht: REPOSITORY_URL hat keine Vorgabe
REPOSITORY_URL=https://repository.example.org/edu-sharing node dist/http.js
```

### Apps-SDK-Einreichung & Datenschutz

- [`docs/apps-sdk-submission-checklist.md`](docs/apps-sdk-submission-checklist.md)
  — jede OpenAI-Apps-SDK-Anforderung auf ihr umsetzendes Artefakt gemappt, plus
  Golden-Demo-Prompts und die verbleibenden Betreiber-Schritte.
- [`docs/apps-sdk-golden-prompts.md`](docs/apps-sdk-golden-prompts.md) — das
  vollständige Developer-Mode-Evaluationsset (direkte / indirekte / negative
  Prompts + Precision-Recall-Protokoll), um die Tool-Auswahl zu testen und das
  Rendern der Widgets zu bestätigen.
- [`docs/PRIVACY.md`](docs/PRIVACY.md) — die Basis-Datenschutzerklärung
  (zustandslos, nur lesend, keine Speicherung personenbezogener Daten), die
  Betreiber anpassen und veröffentlichen.
- [`docs/AUTH.md`](docs/AUTH.md) — wie die Anmeldung funktioniert und warum:
  Zugangsblock, Positivliste, OAuth-Ablauf, Missbrauchsschranken und die neun
  Regeln, die eine spätere Änderung nicht aufheben darf (englisch).
- [`docs/AUTH-CONCEPT.md`](docs/AUTH-CONCEPT.md) — **das Anmelde-Konzept erklärt**:
  die drei geforderten Zugangsarten (anonym, festes Konto, eigenes WLO-Login), die
  Messung an edu-sharing, aus der alles folgt, was wir für die Sicherheit tun —
  und ein Abgleich mit den Alternativen (Token weiterreichen, Passwort-Tresor,
  Sitzungsspeicher, App-Signatur, nur OAuth), samt dem, was das Konzept
  **nicht** schützt.
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md) — **die Übergabe für das Team und
  für Chatbot-Entwicklung**: alle Werkzeuge gruppiert, jede von außen
  aufrufbare Adresse (MCP, REST, Seiten, OAuth) und das Verhalten, das eine
  Integration kennen muss — Lizenzfilter, Offenlegungs-Felder, zweistufiges
  Schreiben, Grenzen, und was es bewusst nicht gibt.
- [`docs/TOOLS.md`](docs/TOOLS.md) — jedes Tool und Widget mit der
  Chat-Formulierung, die es auslöst.
- [`docs/SKILLS.md`](docs/SKILLS.md) — wie die Skills-Sammlung aufgebaut wird:
  die Inhaltsart, die einen Datensatz zum Skill macht, die zweistufige Struktur,
  die Schranken des Sammlungs-Laufs und der gemessene Weg zu Begleitdateien
  (englisch).

## Sicherheit & Betrieb

### Als unsicher deklarierte Werkzeuge

Ein Werkzeug kann sich selbst als **unsicher** deklarieren. Das heißt nicht, dass
es kaputt ist — es heißt, dass es ein Risiko trägt, das dieser Server von seiner
Position aus nicht schließen kann. So ein Werkzeug wird standardmäßig
registriert, protokolliert beim Start eine Warnung mit Name und Begründung und
lässt sich mit `DISABLE_UNSAFE_TOOLS` entfernen. Ausgeliefertes
`.env.example` und `docker-compose.yml` setzen das auf `all`, ein echtes
Deployment startet also ohne sie.

Betroffen ist derzeit ein Werkzeug:

**`get_url_text` — für den Produktivbetrieb nicht empfohlen.** Es liest den Text
hinter einer Adresse, die der *Aufrufer* wählt. Bevor irgendetwas angefragt wird,
lehnt der Server einen wörtlich privaten Host ab (einschließlich IPv4-in-IPv6 wie
`[::ffff:127.0.0.1]`, das `new URL()` zu `[::ffff:7f00:1]` umschreibt), lehnt
einen öffentlichen NAMEN ab, dessen DNS-Eintrag in einen privaten Bereich zeigt,
und lehnt einen Namen ab, den er gar nicht auflösen kann, statt zu raten.

Was es **nicht** prüfen kann, ist der wichtigste Teil: wir rufen das Ziel nie
selbst ab. Das tut der Extraktionsdienst, mit Playwright, in seinem eigenen
Prozess. Eine Adresse, die alle obigen Prüfungen besteht und dann auf eine
interne Adresse **weiterleitet** — oder deren DNS-Antwort sich zwischen unserer
Abfrage und der des Dienstes ändert — ist auf dieser Ebene unsichtbar. Das zu
schließen erfordert eine Prüfung zum Auflösungszeitpunkt *im abrufenden Dienst*.
Solange es die nicht gibt, ist dies ein Werkzeug für Entwicklung und Erprobung.

`get_content_text` ist bewusst **nicht** betroffen, obwohl seine
Rückfallebene denselben Extraktionsdienst nutzt. Dessen Adresse stammt aus dem
kuratierten `ccm:wwwurl` des Datensatzes, der Aufrufer kann das Ziel also nicht
wählen — genau dieser Unterschied ist der Grund, warum nur eines von beiden als
unsicher gilt. Unsichere Werkzeuge abzuschalten darf das andere nicht seine
Rückfallebene kosten.

- **HTTP-Modus-Härtung:** Jede Upstream-Anfrage hat ein Timeout
  (`FETCH_TIMEOUT_MS`); Request-Bodies sind begrenzt (`MAX_BODY_BYTES`, `413`
  über dem Limit); der MCP-Endpunkt ist pro IP rate-limitiert (`RATE_LIMIT_RPM`,
  `429` über dem Limit); Node-IDs werden URL-kodiert, bevor sie in Upstream-URLs
  interpoliert werden. Hinter einem Reverse-Proxy setzen Sie `TRUST_PROXY=1`,
  damit das Rate-Limiting auf die echte Client-IP schlüsselt.
- **Öffentliche REST-Oberfläche:** `GET /api/*` ist nur lesend, hat einen eigenen
  strengeren Limiter pro IP (`API_RATE_LIMIT_RPM`, Standard 30/min), weist
  Nicht-`GET`-Methoden ab (`405`), validiert jede Eingabe serverseitig
  (Query-/nodeId-/ID-Anzahl-Grenzen) und gibt keine internen Fehlerdetails preis
  (generischer `500`). CORS ist `*` nur für `GET`.
- **`npm audit`:** Der Produktions-Abhängigkeitsbaum ist frei von High-/
  Critical-Advisories (`npm audit --omit=dev --audit-level=high`, als CI-Gate
  verdrahtet). Der Gesamtbaum trägt nur noch eine einzige **niedrige, reine
  Dev**-Advisory (`esbuild`, via `tsx` — ein Windows-Dev-Server-Dateilesefehler),
  die weder ausgeliefert noch in CI/Produktion ausgeführt wird: eine Produktions-
  Installation (`npm ci --omit=dev`, wie im Dockerfile) enthält keine davon.
  Der Server nutzt Nodes
  eingebautes `fetch`.
- **Monitoring & Logging:** `GET /health` (HTTP-Modus) gibt `200` mit einem kleinen
  JSON-Status zurück — nutzen Sie es für Uptime-Monitoring; der Docker-`HEALTHCHECK`
  zielt darauf. `GET /ready` beantwortet, ob das Repository erreichbar ist: `200`
  `{"status":"ready","upstream":"ok",…}` oder `503` `{"status":"not_ready",
  "upstream":"unreachable"|"slow","retryAfter":…}` mit `Retry-After`. Das
  Repository wird höchstens alle 30 s gefragt, wie oft `/ready` auch aufgerufen
  wird, und ein Aufrufer wartet höchstens 5 s. Innerhalb einer MCP-Sitzung
  beantwortet das `health_check`-Tool dieselbe Frage. Jede HTTP-Antwort trägt
  `X-Content-Type-Options: nosniff` und `Referrer-Policy: no-referrer`. Logs sind
  strukturierte JSON-Zeilen (`timestamp`, `level`, `service`, `message` +
  Felder): im HTTP-Modus auf **stdout**, wo eine Container-Plattform sie
  einsammelt, unter stdio auf **stderr**, weil stdout dort das MCP-Framing trägt.
  Adressen, Kontonamen und Suchwörter erscheinen als Pseudonyme, außer mit
  `LOG_PERSONAL_DATA=plain`.
- **OpenAPI:** `GET /openapi.yaml` beschreibt die öffentliche HTTP-Fläche (REST,
  Zugangsblöcke, OAuth, Seiten; nicht die MCP-Werkzeuge — deren Vertrag ist
  `tools/list`), gekürzt auf das, was DIESE Instanz bedient: eine Route, die ihr
  Profil nicht tragen kann, eine Seite, die sie nicht mitbringt, und die
  Zugangsblock- und OAuth-Endpunkte, solange sie nicht eingerichtet sind, fehlen.
  Quelle: `docs/openapi.yaml`; ihre Pfade hält `tests/rest/openapi.test.ts` mit
  dem Code gleich.
- **Metriken:** `GET /metrics` liefert Prometheus-Text — auf dem öffentlichen
  Port nur mit `METRICS_TOKEN`, auf `INTERNAL_PORT` immer. Zähler und
  Histogramme (alle `edusharing_mcp_*`): `http_requests_total{route,status}` und
  `http_request_duration_seconds{route}` je Routenklasse,
  `tool_calls_total{tool,outcome}`, `tool_duration_seconds{tool}`,
  `tool_errors_total{tool,code}` mit den Codes aus `docs/ERROR-CODES.md`,
  `upstream_requests_total{outcome}` und `upstream_duration_seconds{outcome}` für
  Aufrufe an das Repository. Messwerte: `edusharing_mcp_build_info{version}`, die
  Speicher im Prozess (`skill_registry_cache_entries`, `confirm_tokens_held`, `plans_held`) und
  die üblichen `process_*`/`nodejs_*`-Werte. Kein Label trägt einen Pfad, eine
  Suchanfrage oder eine Person.
- **Request-ID und Trace:** Jede HTTP-Antwort nennt ihre Anfrage in
  `X-Request-Id` und ihren Trace in `X-Trace-Id` (beide auch cross-origin
  lesbar), und jede Logzeile, die die Anfrage auslöst, trägt dieselben Werte als
  `req`, `trace_id` und `span_id`. Eine eigene `X-Request-Id` des Aufrufers wird
  übernommen, wenn sie ein schlichtes Token ist (8–64 Zeichen aus
  `A-Za-z0-9._-`); ein B3-Trace des Aufrufers (`b3` oder
  `X-B3-TraceId`/`X-B3-SpanId`, gültiges Hex) bleibt bestehen, sonst wird je
  Anfrage einer begonnen. `x-client-trace-id` landet als `client_trace_id` im
  Log. Der Trace geht als Unter-Span an das Repository weiter (`X-B3-*`,
  `x-client-trace-id`) — nur dorthin, nie an Wikipedia oder den
  Textextraktionsdienst.

## Architektur

```
wlo-mcp-server/
├── src/
│   ├── server.ts             # factory: registers all tools: 56 under WLO, 48 on stock, +4 with BAPI_FLOWS (transport-agnostic)
│   ├── texts/
│   │   └── tool-texts.ts     #   base catalog = the merge of every tools/**/<module>.texts.ts
│   ├── tools/                # tool definitions, one folder per category; <module>.texts.ts beside each
│   │   ├── tool-text.ts      #   toolText(key): the words a tool advertises; text layers go on top
│   │   ├── shared.ts         #   _queryMeta, toolError, title fallbacks
│   │   ├── search/           #   content-search (search_content, search_all), knowledge (search, fetch),
│   │   │                     #   vocabulary (lookup_vocabulary, lookup_publishers)
│   │   ├── collections/      #   collections (search_collections, get_collection_contents,
│   │   │                     #   search_within_collection), browse, collection-stats, compendium
│   │   ├── nodes/            #   node-details, node-relations, content-text, url-text
│   │   ├── topic-pages/      #   topic-pages, topic-pages-present, topic-page-content
│   │   ├── skills/           #   skills (search_skill, get_skill, …), skill-registry
│   │   ├── curation/         #   the 23 write tools; curation-shared.ts holds the write gate
│   │   ├── bapi/             #   b-api flow tools (with BAPI_FLOWS)
│   │   ├── external/         #   wikipedia (get_wikipedia_summary)
│   │   └── system/           #   health (health_check), auth (auth_status)
│   ├── services/             # business logic reused by tools + REST + widgets
│   │   ├── search.ts         #   searchAll (combined search + opt-in enrichments)
│   │   ├── compendium.ts     #   getCompendiumTexts
│   │   ├── compendium-view.ts #   Inhaltsverzeichnis, Abschnitts-Deckel, BM25-Passagenauswahl
│   │   ├── publishers.ts     #   lookupPublishers (facet-based counts)
│   │   ├── related.ts        #   getRelatedContent
│   │   ├── stats.ts          #   getCollectionStats
│   │   ├── skills.ts         #   searchSkills, searchSkillsDetailed, readSkillText, getSkill
│   │   ├── topic-page.ts     #   resolveTopicPageSwimlanes
│   │   ├── write/            #   the shared write pipeline (gate → fields → change-set → confirm → verify)
│   │   └── bapi/             #   b-api job bookkeeping
│   ├── apps/                 # OpenAI Apps-SDK seam + widgets
│   │   ├── register.ts       #   registerMcpTool (outputSchema/annotations/_meta.ui)
│   │   ├── tool-defaults.ts  #   applyReadOnlyToolDefaults: noauth _meta + required hints + status, on every tool
│   │   ├── tool-status.ts    #   per-tool openai/toolInvocation status strings (DE)
│   │   ├── outputSchemas.ts  #   zod structuredContent schemas
│   │   ├── resources.ts      #   ui:// widget resources (loads dist-widgets/)
│   │   ├── instructions.ts   #   server instructions block
│   │   └── widgets/          #   vanilla-TS widgets (esbuild → dist-widgets/*.html)
│   ├── auth/                 # credentials: access block, OAuth, ticket exchange, registry, b-api delegation
│   ├── profile/              # metadata profile loader (profiles/<id>.json), snapshots, text layers
│   ├── vocabs/               # label ↔ URI tables (vocabs*.ts), fuzzy suggestions (vocab-suggest.ts), filter-criteria.ts
│   ├── repo/                 # edu-sharing REST client
│   │   ├── repo-api.ts       #   barrel re-export of the client
│   │   ├── repo-config.ts    #   env config + DISPLAY_PROPS
│   │   ├── repo-fetch.ts     #   repoFetch + the credential boundary (timeout, auth only to the repository host)
│   │   ├── repo-search.ts    #   search endpoints (ngsearch, collection keyword search)
│   │   ├── repo-node.ts      #   node endpoints (children/metadata/download/breadcrumb) + URL builders
│   │   └── repo-node-text.ts #   stored full text (/textContent) + byte-capped anonymous download
│   ├── topic-page/           # topic pages: discovery (-api), one page's swimlanes (-structure), variant projection (-variant), config document (-config), title rule (-title)
│   ├── external/             # wikipedia-api.ts, wikipedia-relevance.ts, text-extraction-api.ts
│   ├── ranking/              # reranker.ts (RRF + quality score), query-expand.ts, result-dedupe.ts
│   ├── nodes/                # node-match.ts (local matching), formatter.ts (EduNode → FormattedNode → markdown / json), node-access.ts
│   ├── text/                 # text-bm25.ts (Okapi BM25, pure), text-cap.ts, text-sanitize.ts
│   ├── server/               # capabilities.ts, logger.ts, rate-limit.ts, read-body.ts, mcp-transport.ts, request-url.ts, concurrency.ts (mapPool), url-safety.ts, shutdown.ts, …
│   ├── rest/                 # public read-only REST layer (GET /api/*) over the services
│   │   ├── validate.ts       #   input validation (query/nodeId/id-count caps, int clamp, fields)
│   │   ├── project.ts        #   field projection for /api/{search,collection} (?fields=)
│   │   ├── result.ts         #   RestResult shape + badRequest helper
│   │   ├── handlers.ts       #   the per-endpoint handlers (handleSearch, handleCollection, …)
│   │   ├── routes.ts         #   routeRestRequest (pure router) + handleRestRequest (http.ts adapter)
│   │   ├── skills.ts         #   skill registry + raw loader (GET /api/skills[/<id>])
│   │   └── static.ts         #   resolveStaticRoute (pure) + handleStaticRequest (serves /launcher.html)
│   ├── stdio.ts              # entry: stdio transport
│   └── http.ts               # entry: Streamable HTTP (CORS, rate/body limits, routing)
├── public/                   # shared static pages (templates with {{REPOSITORY_NAME}}) served by http.ts
├── profiles/                 # metadata profiles (<id>.json), vocabulary snapshots
│   └── pages/wlo/            #   WLO instance pages: launcher.html, bookmarklet.md, llms.txt, skills/ (served raw via GET /api/skills/<id>)
├── tests/                    # offline unit/smoke tests (node:test): npm test
│   ├── <gruppen>/             #   gruppiert wie der Code: tools/<category>, services, auth, apps, rest, … (docs/ARCHITECTURE.md §11)
│   ├── fetchMock.ts          #   the in-memory MCP client + upstream fetch stub every tool test uses
│   └── netguard.mjs          #   fails any unmocked non-loopback fetch — enforces "no network required"
├── scripts/                  # tooling (not shipped): run-tests.mjs (npm test), vocab generation, measurements
├── docs/                     # ARCHITECTURE.md, AUTH.md, AUTH-CONCEPT.md, DEPLOYMENT.md, ERROR-CODES.md, INTEGRATION.md, PRIVACY.md, PROFILES.md, SKILLS.md, TOOLS.md, apps-sdk-*.md, plans/
├── Dockerfile · docker-compose.yml · .dockerignore · .env.example
```

**Datenfluss:** Transport-Einstieg (`stdio.ts` / `http.ts`) →
`createMcpServer()` (`server.ts`) → ein Tool-Handler (`tools/*`) →
`repo/repo-api.ts`/`topic-page/topic-page-api.ts` (alle Upstream-Aufrufe über `repoFetch`) →
`ranking/reranker.ts` + `nodes/formatter.ts` → Tool-Ergebnis. Abhängigkeiten zeigen nach innen;
es gibt keine zirkulären Importe.

### Bibliotheks-Funktionen

Die internen Bausteine hinter den Tools (nützlich beim Lesen oder Erweitern des
Codes), gruppiert nach Modul.

**`repo-api.ts` — edu-sharing-REST-Client**

| Funktion | Was sie tut |
|---|---|
| `ngsearch` | Volltextsuche nach **Datei**-Knoten (FILES) |
| `searchCollectionsByKeyword` | **Sammlungssuche** — liefert echte `ccm:map`-Sammlungen |
| `getCollectionContents` | Kinder (Inhalte / Sub-Sammlungen) eines Knotens |
| `getChildCollections` | Direkte Sub-Sammlungen (`filter=folders`) |
| `getNodeMetadata` / `getNodesMetadata` | Metadaten für einen / mehrere Knoten |
| `getNodeTextContent` | Gespeicherter Volltext eines Knotens (`repo/repo-node-text.ts`) |
| `getNodeParents` | Eltern-Knoten eines Knotens |
| `repoFetch` | `fetch`-Wrapper, der den Upstream-Timeout erzwingt (`repo/repo-fetch.ts`, die Zugangsdaten-Grenze) |
| `sanitizeRepositoryUrl` | Eine Repository-URL-Eingabe normalisieren |
| `buildTopicPageUrl` / `buildRenderUrl` | Frontend-Links bauen |
| `appendPropertyFilter` | Die wiederholten `propertyFilter`-Params anhängen |

**`topic-page-api.ts` — Themenseiten finden**

| Funktion | Was sie tut |
|---|---|
| `searchPageVariants` | `page_variant`-Knoten suchen |
| `searchTopicPageCollections` | Sammlungen mit Themenseite, gegen eine Query gematcht |
| `resolveVariantCollection` | Eine Variante zur besitzenden Sammlung auflösen |
| `getCollectionThemePages` | Themenseiten-Varianten einer Sammlung |

**`topic-page-structure.ts` — was eine Themenseite zeigt**

| Funktion | Was sie tut |
|---|---|
| `getTopicPageContent` | Eine Variante auflösen und ihre Swimlane-Struktur parsen |

**Ranking, Formatierung, Vokabular**

| Funktion | Modul | Was sie tut |
|---|---|---|
| `enhancedSearch` | `ranking/reranker.ts` | Multi-Query-Expansion + RRF + Quality-Score |
| `rerankNodes` | `ranking/reranker.ts` | Bereits geladene Knoten nach Relevanz umsortieren |
| `sortByTitle` | `ranking/reranker.ts` | Deterministische alphabetische Sortierung |
| `formatNode` / `formatNodes` | `nodes/formatter.ts` | `EduNode` → `FormattedNode` |
| `renderToText` / `renderToJson` | `nodes/formatter.ts` | `FormattedNode` → Markdown / JSON |
| `resolveFacetCounts` | `nodes/formatter.ts` | Facetten-Gruppen → gelabelte Zähler nach Filtername |
| `resolveVocab` | `vocabs/vocabs.ts` | Label → URI |
| `labelFromUri` | `vocabs/vocabs.ts` | URI → Label |
| `listVocab` | `vocabs/vocabs.ts` | Einträge eines Vokabulars auflisten |

**HTTP-Infrastruktur & Tool-Helfer**

| Funktion | Modul | Was sie tut |
|---|---|---|
| `createRateLimiter` | `server/rate-limit.ts` | In-Memory-Rate-Limiter pro IP (festes Fenster) |
| `clientKey` | `server/rate-limit.ts` | Client-IP auflösen (nutzt `X-Forwarded-For` bei `TRUST_PROXY`, Hops nur über `TRUSTED_PROXY_CIDRS`) |
| `readBodyWithLimit` | `server/read-body.ts` | Request-Body begrenzt durch `MAX_BODY_BYTES` lesen |
| `parseRequestUrl` | `server/request-url.ts` | Request-Target einmal parsen; `null`, wenn node:http annimmt, was `new URL()` ablehnt |
| `log` | `server/logger.ts` | Strukturierter JSON-Logger (stdout im HTTP-Modus, stderr unter stdio) |
| `buildFilterCriteria` | `vocabs/filter-criteria.ts` | Deutsche Labels/Filter → Such-Kriterien |
| `queryMetaContent` | `tools/shared.ts` | Den `_queryMeta`-Block bauen |
| `toolError` | `tools/shared.ts` | Loggen + einheitliches Tool-Fehlerergebnis bauen |
| `mapPool` | `server/concurrency.ts` | Async-Map mit begrenzter Nebenläufigkeit (fehlertolerant) |
| `pickThemePageTitle` | `topic-page/topic-page-variant.ts` (re-exported from `tools/shared.ts`) | Bester lesbarer Themenseiten-Titel |
| `matchSubjectPortal` | `tools/collections/browse.ts` | Fach-Name → zugehöriges Fachportal auflösen (getiert) |

## Entwicklung

- `npm run build` — TypeScript-Kompilierung (strict).
- `npm test` — Offline-Test-Suite (`node:test`), kein Netzwerk erforderlich; läuft einmal mit dem WLO-Profil und einmal mit dem Standardprofil `edu-sharing-default` (`docs/ARCHITECTURE.md` §11).
- CI (`.gitlab-ci.yml`, für Merge Requests und `main`) führt Build, Typecheck, Lint
  und Test auf Node 24 mit einem Produktions-`npm audit`-Gate aus.
- Siehe **[CONTRIBUTING.md](CONTRIBUTING.md)** für Konventionen (Kommentarsprache,
  Test-Disziplin, Commit-Stil, Sicherheitsregeln).

## Weitere Dokumente

- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — die Entwicklerkarte: Schichten, Nahtstellen, Invarianten und die gemessenen Randbedingungen, die eine Änderung einhalten muss (auf Englisch).
- **[docs/ERROR-CODES.md](docs/ERROR-CODES.md)** — die Fehlercodes aller Werkzeuge, `outcomeOpen` bei Schreibwerkzeugen und `missing` bei Teilantworten (auf Englisch).
- **[CHANGELOG.md](CHANGELOG.md)** — nennenswerte Änderungen.
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — Beitragsleitfaden.
- **[PERFORMANCE.md](PERFORMANCE.md)** — Anmerkungen zum Performance-Design.
- **[docs/apps-sdk-submission-checklist.md](docs/apps-sdk-submission-checklist.md)** — Anforderungen der ChatGPT-App-Einreichung, jeweils mit Nachweis (auf Englisch).
- **[docs/apps-sdk-golden-prompts.md](docs/apps-sdk-golden-prompts.md)** — Evaluations-Prompts für den Entwicklermodus (Discovery-Precision/Recall).
- **[README.md](README.md)** — englische Fassung dieses Dokuments.
