# Änderungen dieses Forks gegenüber `wlo-mcp-server` (Branch `core`)

Dieses Repository (`github.com/janschachtschabel/edu-sharing-mcp`) ist ein Fork von
`scm.edu-sharing.com/edu-sharing/projects/wlo/wlo-mcp-server`, Branch `core`.
Zweck: denselben Server als generischen edu-sharing-MCP auf einem Hostinger-VPS
(Docker Manager, „Compose from URL“) zu betreiben. Dort laufen zwei Instanzen
(WLO-Staging und edu-sharing 12.0) aus demselben Image, nur mit unterschiedlicher `.env`.

**Stand:** zuletzt abgeglichen mit `core` @ `fb77f3c` (docs: document every
environment variable, the Helm chart and the graceful stop). Der Fork verändert die
Anwendungslogik nur an einer Stelle (Abschnitt 4, Auth-Schlüssel). Alles andere
betrifft Deployment, CI, Namen und Doku.

Legende: **[upstream-tauglich]**: sinnvoll für `core` selbst. **[fork-spezifisch]**:
nur für Hostinger/GitHub gedacht.

---

## 1. Docker / Compose — `docker-compose.yml`

| Änderung | Warum | |
|---|---|---|
| `image: ${IMAGE:-ghcr.io/janschachtschabel/edu-sharing-mcp:latest}` statt `build: .`, dazu `pull_policy: always` | Hostinger behält nach dem Import nur `docker-compose.yml`, `Dockerfile` und `.env` in `/docker/<app>/`. Ein `build: .` scheitert dort bei jedem Redeploy. Lokaler Build bleibt über `docker-compose.build.yml` möglich (neu, 6 Zeilen). | [fork-spezifisch] |
| `PORT` wird jetzt in den Container durchgereicht (`PORT: "${PORT:-}"`), Portmapping `${BIND_ADDR}:${PORT}:${PORT}`, `HOST_PORT` entfällt | Container, Host-Freigabe und Traefik-Service-Label lesen dieselbe Variable und können nicht auseinanderlaufen. Mehrere Instanzen auf einem Host unterscheiden sich nur über `PORT`. Leer = Code-Vorgabe 3000 (kein Zahlen-Default im Compose, die Guard-Regel bleibt eingehalten). | [upstream-tauglich] |
| `BIND_ADDR` Vorgabe `0.0.0.0` statt `127.0.0.1` | Auf dem VPS gibt es keinen eigenen Proxy vor dem Container. Die direkte Freigabe `http://<IP>:<PORT>/mcp` dient zum Testen, HTTPS läuft über Traefik. `TRUST_PROXY` bleibt `1`. | [fork-spezifisch] |
| Traefik-Labels (`DOMAIN`, `PATH_PREFIX`, `TRAEFIK_NETWORK`, `TRAEFIK_ENTRYPOINT`, `TRAEFIK_CERTRESOLVER`), Router-/Middleware-Name `edu-sharing-mcp-${PORT}`, `stripprefix` für `PATH_PREFIX` | HTTPS kommt von Hostingers eigenem Traefik (Host-Netzwerkmodus, Let's Encrypt). Router-Namen sind in Traefik global, deshalb über `PORT` eindeutig. Leeres `DOMAIN` erzeugt nur Traefik-Logzeilen, der Deploy gelingt trotzdem. | [fork-spezifisch] |
| `networks.default.name: ${TRAEFIK_NETWORK:-edu-sharing-mcp-web}` | Festes Netz statt `external: true`. Ein fehlendes externes Netz bricht den Hostinger-Deploy ab. | [fork-spezifisch] |
| Dienst `edusharing-mcp` → `edu-sharing-mcp`, Volume `wlo-access-registry` → `access-registry` | Generischer Name. Das Volume wird von Compose ohnehin mit dem Projektnamen präfixiert. Achtung: Bei bestehenden Upstream-Deployments würde die Umbenennung des Volumes alle Zugangsblöcke ungültig machen. Deshalb **nicht** upstream übernehmen. | [fork-spezifisch] |
| Neue Upstream-Teile (`init: true`, `stop_grace_period`, Metrics/Ready/Log-Variablen) | Unverändert übernommen. | — |

`Dockerfile`: nur der Beispiel-Imagename im Kommentar geändert.

## 2. Konfiguration — `.env.example`

- **Abschnitt 0 „HOSTINGER“ (neu, oben):** zwei fertige Blöcke (WLO-Staging, edu-sharing
  12.0), die man im Panel-Editor komplett als `.env` einsetzt. Dazu kommen die
  Compose-Variablen aus Abschnitt 1 und der Hinweis auf Subdomains (Hostinger-VPS haben eine
  DNS-Wildcard `*.srvNNNNNN.hstgr.cloud`). Alle Zeilen sind auskommentiert;
  `REPOSITORY_URL` bleibt aktiv und leer, wie die Guard-Tests es verlangen. [fork-spezifisch]
- **`PORT`/`BIND_ADDR`:** Texte an Abschnitt 1 angepasst, `HOST_PORT` entfernt.
- **`AUTH_PRIVATE_KEY`:** Abschnitt 2 um `auto` und die tolerierten Formate ergänzt
  (siehe Abschnitt 4).
- **Zwei Einträge für Anmeldung und Schreiben** stehen in beiden Hostinger-Blöcken (auskommentiert)
  und werden in Abschnitt 2 erklärt:
  ```
  AUTH_PRIVATE_KEY=auto
  PUBLIC_BASE_URL=https://<DOMAIN>
  ```
  - `AUTH_PRIVATE_KEY=auto` schaltet die persönliche Anmeldung (Zugangsblöcke, `/auth`) und
    die OAuth-Oberfläche ein. Der Schlüssel wird beim ersten Start erzeugt (Abschnitt 4).
  - `PUBLIC_BASE_URL` ist die öffentliche Adresse genau so, wie Clients sie eintragen, also
    ohne Pfad. Die OAuth-Dokumente (`/.well-known/oauth-protected-resource`,
    `/.well-known/oauth-authorization-server`) nennen diese Adresse. Ohne die Zeile würde
    sie aus dem `Host`-Kopf der Anfrage abgeleitet, und den bestimmt der Aufrufer.
  - Eingesetzt sind sie auf den beiden Hostinger-Instanzen mit
    `PUBLIC_BASE_URL=https://mcp.srv2080721.hstgr.cloud` (WLO-Staging) und
    `https://mcp.srv1997791.hstgr.cloud` (edu-sharing 12.0). Beide melden diese Adresse in
    `/.well-known/oauth-protected-resource`.
- **Nur-Lesen-Instanz (optional):** Der Block für edu-sharing 12.0 nennt als Option eine
  `DISABLED_TOOLS`-Zeile mit Präfix-Mustern (`create_*,update_*,delete_*,…`) statt
  einzelner Namen. Eine Namensliste veraltet mit jedem Update: Nach `fb77f3c` blieben neun neue
  Schreib-Tools offen (`update_contents`, `attach_fulltext`, `delete_own_content`, …). Geprüft
  gegen die Tool-Liste: alle 22 Schreib-Tools gesperrt, kein Lese-Tool. Auf den
  Hostinger-Instanzen ist Schreiben für angemeldete Nutzer gewollt, deshalb dort ohne diese Zeile.
  Empfehlung für `core`: ein eigener Schalter für Nur-Lesen-Instanzen, damit das nicht an
  Namenskonventionen hängt.

## 3. Guard-Tests — `deploy-env-passthrough.test.ts`, `shared-rule-discipline.test.ts`

`shared-rule-discipline.test.ts`: `auth/key-material.ts` darf als zweites Modul auf Platte
schreiben, Begründung in Abschnitt 4.

`deploy-env-passthrough.test.ts`:

`NOT_FORWARDED` angepasst:
- `PORT` und `HOST_PORT` sind herausgenommen. `PORT` wird jetzt durchgereicht, `HOST_PORT` gibt es nicht mehr.
- Hinzugekommen sind die reinen Compose-Variablen `DOMAIN`, `PATH_PREFIX`, `IMAGE` und `TRAEFIK_*`.
- `BIND_ADDR` bleibt.

Alle übrigen Regeln gelten unverändert: Durchreichung, kein Zahlen-Default, `DISABLE_UNSAFE_TOOLS-` ohne
Doppelpunkt, leeres `REPOSITORY_URL`.

## 4. Auth-Schlüssel — einzige Code-Änderung [upstream-tauglich]

**Problem:** `AUTH_PRIVATE_KEY` ist eine mehrzeilige PEM. Panel-Editoren wie der Hostinger
Docker Manager oder Portainer haben einzeilige Felder. Dort kommt der Schlüssel zerlegt an,
`createPrivateKey` lehnt ab, und die Funktion bleibt aus. Außerdem braucht das Erzeugen
eine Shell mit openssl.

**Lösung:** neues Modul `src/auth/key-material.ts`, eingebunden in
`src/auth/access-setup.ts` (`resolveAccessSupport`):

- **`AUTH_PRIVATE_KEY=auto`:**
  - **Erzeugen:** Beim ersten Start wird ein RSA-2048-Schlüssel (PKCS#8, wie
    `openssl genpkey`) erzeugt und als `<Verzeichnis der Registry>/auth-private-key.pem`
    (Standard `/data/auth-private-key.pem`, Modus 0600) geschrieben. Das ist dasselbe
    Volume, in dem die Positivliste liegt.
  - **Wiederverwenden:** Bei jedem weiteren Start wird die Datei gelesen.
  - **Kein Überschreiben:** Eine vorhandene Datei wird **nie** überschrieben, auch eine kaputte nicht (sie wird
    laut abgelehnt). Geschrieben wird mit `wx`, das verhindert ein Rennen zwischen zwei Prozessen.
  - **Fehlerfall:** Ist das Verzeichnis nicht beschreibbar, bleibt die Funktion aus und
    der Grund steht im Log.
- **Tolerantes Einlesen** (`normalizePem`, pur, ohne I/O): Akzeptiert werden die echte PEM,
  dieselbe in Anführungszeichen, mit wörtlichem `\n`, mit Leerzeichen statt Zeilenumbrüchen,
  mit CRLF, base64 der ganzen PEM-Datei (`base64 -w0 authkey.pem`) und der nackte
  base64-Rumpf ohne BEGIN/END. Alle Formen werden zur PEM zurückgebaut. Was keiner
  dieser Formen entspricht, geht unverändert weiter und wird wie bisher laut abgelehnt.
  Es wird nichts geraten.
- **`AUTH_PRIVATE_KEY_PREVIOUS`:** wird ebenfalls über `normalizePem` gelesen, `auto`
  gilt dort nicht.
- **Keine neue Umgebungsvariable.** Der Pfad für `auto` ergibt sich aus
  `AUTH_REGISTRY_PATH`. Damit bleiben `.env.example`, Compose und Guard-Tests konsistent.
- **Tests:** `tests/auth/key-material.test.ts`. Sie prüfen alle Formen desselben Schlüssels,
  den Leerwert, die Ablehnung von Müll, dass `auto` genau einmal erzeugt und bei einem
  Neustart denselben Schlüssel liefert, dass `auto` nie überschreibt, und das Einschalten
  über `resolveAccessSupport`.

**Bewusste Abweichung vom Grundsatz „der Server speichert nichts“:**
`tests/guards/shared-rule-discipline.test.ts` erlaubt Schreibzugriffe bisher nur in
`auth/access-registry.ts`. Der Fork nimmt `auth/key-material.ts` in die Ausnahmeliste auf,
mit Begründung im Test. Geschrieben wird nur bei `auto`, genau eine Datei, im
bereits beschreibbaren `/data`-Volume. Es entsteht kein zusätzlicher Mount, und `read_only` bleibt.
Wer den Grundsatz strikt halten will, nutzt `auto` nicht, sondern den Einzeiler
`openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 | base64 -w0` und trägt
das Ergebnis direkt als `AUTH_PRIVATE_KEY=` ein. Dank `normalizePem` funktioniert das auch in
einzeiligen Editoren. Für `core` wäre „nur `normalizePem` übernehmen, `auto` weglassen“ die
konservative Variante.

Sicherheitsabwägung: Der Schlüssel liegt mit `auto` im selben Volume wie die
Registry statt in der `.env`. Wer das Volume lesen kann, hat ihn. Das ist dasselbe
Schutzniveau wie eine `.env` auf demselben Host. Die Sicherung des Volumes
umfasst damit Schlüssel und Liste zusammen, und beides gehört ohnehin zusammen.

## 5. CI und Images — `.github/workflows/ci.yml` [fork-spezifisch]

Die GitLab-CI (`.gitlab-ci.yml`) bleibt unverändert im Repo, läuft aber nur bei GitLab.
GitHub bekommt einen Workflow mit denselben Schritten:

- **Job `verify`:** `npm ci → build → typecheck → lint → test → audit` (`--omit=dev
  --audit-level=high` als Gate, voller Baum nur informativ).
- **Job `image`:** läuft nur, wenn `verify` grün ist. Bei einem Pull Request wird nur gebaut. Ein Push auf `main` erzeugt
  `:latest` und `:sha-<7>`, ein Tag `v*` zusätzlich SemVer-Tags.
- **Registries:** Veröffentlicht wird nach `ghcr.io/janschachtschabel/edu-sharing-mcp` und
  `docker.io/<DOCKERHUB_USERNAME>/edu-sharing-mcp`; die Secrets liegen im GitHub-Repo.
- **Smoke-Test:** Das veröffentlichte Image wird gestartet und muss auf `/health` antworten.

## 6. Zeilenenden und Snapshot-Fixtures [upstream-tauglich]

**Befund:** Die Widget-URIs (`ui://widget/<name>-<hash>.html`) sind Inhalts-Hashes über
das gebaute Widget-HTML. Unter Windows mit `core.autocrlf=true` liegen die Quellen mit CRLF
vor, daraus entstehen **andere Hashes** als auf Linux/CI. Die Snapshots
`tests/fixtures/tools-list*.json` passten deshalb je nach Rechner nicht.

**Änderung:** `.gitattributes` mit `* text=auto eol=lf`, Binärdateien ausgenommen. Danach
liefert jeder Checkout dieselben Bytes und dieselben Hashes. Die Fixtures werden aus einem
LF-Checkout erzeugt. Empfehlung für `core`: dieselbe `.gitattributes` übernehmen.

## 7. Namen und Doku

- **Paketname:** `package.json`/`package-lock.json` `name`: `edusharing-mcp` → `edu-sharing-mcp`.
- **Titel:** Die Überschriften von `README*.md`, `.env.example`, `docs/INTEGRATION.md`, `docs/MCP-REFERENZ.md`,
  `docs/PRIVACY.md`, `docs/TOOLS*.md` und `docs/apps-sdk-*.md` lauten „edu-sharing MCP Server“
  statt „WLO MCP Server“.
- **Beispielbefehle:** In `README*.md` und `docs/DEPLOYMENT.md` heißen Image und Volume `edu-sharing-mcp`.
- **README:** neuer Abschnitt „Hostinger deployment (this fork)“ vor dem Inhaltsverzeichnis.
- **Nicht angefasst:**
  - das Helm-Chart `deploy/helm/edusharing-mcp/` mit seinem eigenen Guard-Test,
  - `CHANGELOG.md` und `docs/plans/`,
  - Verweise auf frühere Deployments (`wlo-mcp.….nip.io`),
  - alle Inhalte des WLO-Profils.

## 8. So wird der Fork auf einen neuen `core`-Stand gebracht

1. `core` frisch klonen und einen Branch auf dem zuletzt abgeglichenen Commit anlegen
   (siehe „Stand“ oben).
2. Den Stand dieses Repos darüber committen. Das ergibt genau die Fork-Änderungen.
3. `git merge core` und die Konflikte lösen. Typisch sind die `docker build`-Zeilen in
   `README*.md` und die Fixtures.
4. Bei den Fixtures die Upstream-Version nehmen und in CI bzw. aus einem LF-Checkout
   prüfen. Neu erzeugen nur, wenn sich ausschließlich Widget-Hashes unterscheiden.
5. Den Baum ins GitHub-Repo übernehmen und „Stand“ hier aktualisieren.
6. Neue Upstream-Variablen landen automatisch in `docker-compose.yml`, sofern der Merge sauber
   ist. Der Guard-Test `deploy-env-passthrough` meldet Lücken.
