# edu-sharing MCP Server — Referenz

Stellt die offenen Bildungsinhalte von WirLernenOnline (edu-sharing) über das
Model Context Protocol bereit: Suche, Sammlungen, Themenseiten, Volltexte,
KI-Skills — und, nach Anmeldung, das Kuratieren von Datensätzen.

| | |
|---|---|
| **Endpunkt** | `https://wlo-mcp.87.106.195.152.nip.io/mcp` |
| **Quellcode** | <https://github.com/janschachtschabel/wlo-mcp-sc> |
| **Transport** | Streamable HTTP (`POST /mcp`), SSE optional · stdio lokal |
| **Werkzeuge** | 33 lesend · 23 kuratierend = **56** (Standard-edu-sharing: 26 + 22 = 48) |
| **Widgets** | 4 |
| **Env-Schlüssel** | siehe §3 und §7 (Server) bzw. `docker-compose.yml` (Container) |

Erhoben aus dem Quellcode, nicht aus dem Gedächtnis: Werkzeugliste und
Parameter stammen aus `tools/list` des laufenden Servers, die Trefferzahlen aus
einem echten Aufruf gegen Staging (zuletzt 2026-08-20, nach dem Deploy mit
31 Proben am laufenden Server verifiziert).

---

## 1. Anschluss

Ein Client **ohne** `Authorization`-Header bekommt `200` und die **volle**
Werkzeugliste — alle 56, die Kuratier-Werkzeuge eingeschlossen. Das ist Absicht:
ein Modell, das ein Schreibwerkzeug nie sieht, ruft es nie auf, und dann fordert
nichts den Host je zur Anmeldung auf. Der *Aufruf* wird zur Laufzeit abgewiesen
und trägt die `WWW-Authenticate`-Aufforderung, die den Login startet.

Clients ohne Header-Feld (etwa der ChatGPT-Connector) nutzen OAuth 2.1: beide
Discovery-Dokumente und `/oauth/register` stehen bereit, die Registrierung ist
offen, PKCE ist Pflicht. Das Zugriffs-Token **ist** der verschlüsselte
Zugangsblock — es liegt kein Passwort auf der Platte und es gibt keinen
Session-Store.

---

## 2. Anmeldung: was womit geht

| Identität | Lesen | Schreiben | Wie |
|---|---|---|---|
| **anonym** | alle 33 | **nie** | kein Header. Die öffentliche Fläche bleibt lesend. |
| **eigenes WLO-Konto** | alle 33 | alle 23 | OAuth 2.1, oder ein `wlo2.…`-Block als `Bearer`, oder `Basic`. Jede Änderung ist einer Person zurechenbar. |
| **Dienstkonto** | alle 33 | nur mit `ALLOW_SERVICE_WRITES` | Sonst stünde in der Versionshistorie „wlo-mcp" für eine Änderung, die irgendwer wollte. |

Der Zugangsblock wird unter `/auth` geholt (das Passwort wird **im Browser**
verschlüsselt) und unter `/auth/revoke` widerrufen. Eingebettete Widgets, die
schon wissen, wer angemeldet ist, tauschen unter `POST /auth/ticket` ein
edu-sharing-Ticket gegen einen gewöhnlichen Block. Der ganze Mechanismus ist
aus, solange `AUTH_PRIVATE_KEY` nicht gesetzt ist.

**Jede Änderung ist zweistufig.** Ein Kuratier-Aufruf ohne `confirmToken` erzeugt
ausschließlich eine Vorschau der Änderungsmenge und einen einmalig gültigen
Schlüssel. Der Schlüssel bindet an einen Fingerabdruck genau dieser Menge — was
nicht in der Vorschau stand, kann nicht mitgeschrieben werden. Danach wird jeder
Schreibvorgang zurückgelesen, weil edu-sharing drei Wege kennt, eine Änderung zu
verwerfen und trotzdem `200` zu antworten.

---

## 3. An/Aus-Schalter

Alles über Umgebungsvariablen. Nur `SKILL_CACHE` ist **an** by default; alle
anderen Schalter sind aus, solange sie nicht gesetzt werden.

> **Zwei Standards, nicht einer.** Was der Code annimmt, wenn nichts gesetzt ist,
> und was `docker-compose.yml` in den Container reicht, ist bei zwei Schlüsseln
> **entgegengesetzt** (`DISABLE_UNSAFE_TOOLS`, `TRUST_PROXY`). Die Spalte
> „Standard" nennt deshalb beide, wo sie auseinandergehen. Maßgeblich für eine
> Installation ist der Container-Wert.

| Schalter | Standard | Wirkt auf | Effekt |
|---|---|---|---|
| `AUTH_PRIVATE_KEY` | **aus** | die gesamte Anmeldung | Ohne ihn gibt es keinen Zugangsblock, kein OAuth und keine `/auth`-Seiten. Der Server ist dann rein lesend — oder schreibt unter dem Dienstkonto, falls dessen Schalter gesetzt ist. |
| `ALLOW_SERVICE_WRITES` | **aus** | die 23 Kuratier-Werkzeuge im Dienstkonto-Modus | An: das geteilte Konto darf ändern. Aus: Absage zur Laufzeit. Betrifft auch **stdio** — dort kommen die Zugangsdaten aus der Umgebung und gelten deshalb als Dienstkonto, selbst wenn es das eigene Login ist. |
| `ALLOW_PREPARED_WRITES` | **aus** | die Antwortform der Kuratier-Werkzeuge | An: ein *angemeldeter* Aufrufer kann einen Schreibvorgang **vorbereiten** statt ausführen — die Antwort ist eine Beschreibung der Anfrage, die ein Widget mit der Sitzung der Nutzerin abschickt. Gibt keine Rechte, nur eine andere Antwortform. Anonyme bekommen auch damit nichts. |
| `DISABLE_UNSAFE_TOOLS` | Code: **aus** (Werkzeug AN)<br>Container: **`all`** (Werkzeug AUS) | `get_url_text` | `all`, `1`, `true`, `yes` oder `on` schaltet **jedes** als unsicher erklärte Werkzeug ab; sonst eine komma- oder leerzeichengetrennte Namensliste. Ein „all" irgendwo in der Liste gewinnt. Das Werkzeug verschwindet aus `tools/list`.<br><br>**Achtung, die beiden Standards sind entgegengesetzt.** Im Code sind unsichere Werkzeuge an (deshalb warnt der Start beim Registrieren jedes einzelnen); `docker-compose.yml` dreht das auf `all`, weil eine Installation genau der Ort ist, an dem das nicht schließbare Risiko zählt. Zum Einschalten im Container die Variable **ausdrücklich leer** setzen — compose nutzt `${VAR-all}` ohne Doppelpunkt, greift also nur bei *ungesetzt*. |
| `DISABLE_SKILL_SEARCH` | **aus** | `search_skill` | An: die repository-weite Skill-Suche entfällt — für eine Installation, die auf den Registry-Prozess umgestellt hat (ein Skill wird über die Sammlung erreicht, die ihn freigibt). `get_skill` und `get_skill_registry` bleiben unberührt: die Registry gibt nodeIds aus, und `get_skill` ist genau wofür sie da sind. Nur ein ausdrückliches Ja schaltet ab — die Zeichenkette `"false"` darf nicht als „ja" gelesen werden.<br><br>**Wirkt nur im `two-tool`-Modus.** Unter `SKILL_TOOL_MODE=one-tool` wird die Fahne **ignoriert**: dort *ist* `get_skill_for_task` die Suche, und sie abzuschalten ließe den Modus ohne jeden Weg, einen Skill zu finden. Gemessen 2026-08-19. |
| `SKILL_TOOL_MODE` | `two-tool` | `search_skill` ↔ `get_skill_for_task` | `one-tool` tauscht **die Suche allein** gegen ein Werkzeug, das den passenden Skill sucht *und* lädt. Die Werkzeuganzahl ändert sich **nicht**, und `get_skill` ist in **jedem** Modus registriert — es ist das einzige Werkzeug, das eine nodeId nimmt, und die Freigabelisten geben nodeIds aus.<br><br>**Hebt `DISABLE_SKILL_SEARCH` auf**, siehe dort. |
| `SEARCH_OUTPUT_MODE` | `lean` | `search` **und** `fetch` | `rich`: `search` liefert die vollen Töpfe von `search_all` samt Widget, `fetch` den vollen Datensatz samt Detailansicht. Der Schalter deckt beide, weil `search` → `fetch` ein Fluss ist — nur den ersten Schritt anzureichern ließe den zweiten nichts rendern. Die Konventionsform (ein einziger Parameter) bleibt in beiden Modi unangetastet. |
| `SKILL_CACHE` | **AN** | den Freigabekatalog an Sammlungs-Antworten | Hält die Registry jeder Sammlung im Hintergrund warm, damit ein Sammlungstreffer seinen Katalog kostenlos tragen kann. Nur ein ausdrückliches `0`, `false`, `no` oder `off` schaltet ab. Der Schalter deckt **Zeitgeber und Anfragepfad**: ohne Tick darf auch der Live-Rückfall nicht laufen, sonst zahlt jede Anfrage die volle Kinderliste, während nichts sie je verfallen ließe. |
| `TEXT_EXTRACTION_URL` | leer (kein Standard) | `get_url_text`, Volltext-Rückfall | Leer: der Extraktionsdienst ist aus, `get_url_text` steht nicht in `tools/list`, und Volltext kommt nur noch aus `/textContent` des Repositoriums. Der Start warnt. |
| `BAPI_FLOWS` | leer | `start_flow`, `list_flows`, `flow_status`, `cancel_flow` | Kommagetrennte Flow-Namen (`namespace/id`), die Personen über diesen Server starten dürfen. Leer: die Werkzeuge stehen nicht in der Liste. Immer mit der eigenen Anmeldung, nie mit dem Dienstkonto. |
| `SKILLS_COLLECTION_ID` | leer | `search_skill` | Verengt die Suche auf eine Sammlung — schaltet nichts ab. |

### Rezept: nur der Registry-Weg

Skill-Suche aus, Skills erreichbar über `get_skill_registry` und `get_skill`, der
Katalog kommt aus dem Cache, den gewöhnliche Sammlungs-Antworten füllen:

```dotenv
DISABLE_SKILL_SEARCH=1
```

Mehr nicht. `SKILL_TOOL_MODE` **ungesetzt lassen** (`one-tool` würde die
Suche als `get_skill_for_task` zurückbringen) und `SKILL_CACHE` ebenfalls —
er ist an, solange man ihn nicht abschaltet. `SKILLS_COLLECTION_ID` wird
gegenstandslos, weil es nur die Suche verengt.

Gemessen 2026-08-19 über `tools/list`, nach dem Deploy am 2026-08-20 live
bestätigt (55 Werkzeuge im Registry-Modus; Zahlen für das WLO-Profil mit gesetztem `TEXT_EXTRACTION_URL`):

| Konfiguration | Skill-Werkzeuge | Gesamt |
|---|---|---:|
| nichts gesetzt | `get_skill` · `get_skill_registry` · `search_skill` | 56 |
| **`DISABLE_SKILL_SEARCH=1`** | **`get_skill` · `get_skill_registry`** | **55** |
| dasselbe **+ `SKILL_TOOL_MODE=one-tool`** | `get_skill` · `get_skill_for_task` · `get_skill_registry` | 56 |

Den Cache füllen die Sammlungs-Antworten von `search_all`,
`search_collections`, `get_collection_contents`,
`search_within_collection`, `get_node_details` und `get_related_content` —
je gesehener Sammlung ein Eintrag, ohne Vorab-Durchlauf des Baums. Der
Hintergrund-Zeitgeber startet in `http.ts` bzw. `stdio.ts`.
`get_skill_registry` hängt **nicht** am Cache: es liest die Registry der
genannten Sammlung live und funktioniert auch bei abgeschaltetem Cache.

---

## 4. Was zurückkommt

Jedes Suchwerkzeug liefert drei Dinge nebeneinander:

1. einen **Textblock** — Markdown oder JSON, je `outputFormat`
2. **`structuredContent`** mit demselben Envelope
3. einen **`_queryMeta`**-Block mit `pagination {maxItems, skipCount, totalResults}`,
   den Suchkriterien, einer `searchUrl` sowie — falls vorhanden —
   `unresolvedFilters` (mit bis zu drei Vorschlägen) und `facets`

Ein Fehler kommt als `isError: true` mit `structuredContent.error {code, message}`
(bei `upstream_busy` dazu `retryAfter`, bei Schreibwerkzeugen immer `outcomeOpen`);
Teilantworten nennen Fehlendes in `missing`. Alle Codes: [ERROR-CODES.md](ERROR-CODES.md).

### Datensatz: 19 Felder

```
nodeId · title · description (400 Zeichen) · keywords (max. 10) · disciplines ·
educationalContexts · userRoles · learningResourceTypes · url · downloadUrl ·
contentUrl · previewUrl · previewIsIcon · mimeType · fileSize · license ·
publisher · nodeType · topicPageUrl
```

Gemessen an einem echten Treffer: **898 Zeichen JSON je Datensatz**, davon
**34 % allein die vier URL-Felder**. Optional kommen hinzu: `hasCompendium`
(nur das Signal — der Text selbst kommt über `get_collection_text` oder
`includeCompendium`; bis 2026-08-20 reiste er ungekappt mit, gemessen 37 428
Zeichen in einem einzigen Optik-Treffer), `compendiumText` (nur nach
`includeCompendium`), `textContent` (500 Z.), `skillRegistry` (der
Freigabekatalog — an Sammlungs- **und** Themenseiten-Treffern; ob die Prüfung
lief, sagen `collections.registryChecked` bzw. `topicPages.registryChecked`),
`compendiumPossible` (nur wenn der Treffer den Aspekt `ccm:ai_data` trägt und
keinen Text im alten Feld: ein Sammlungstext liegt dann möglicherweise im
Inhaltsspeicher des Repositorys, den weder Suche noch Metadaten zeigen —
Markdown: „Sammlungstext: möglicherweise vorhanden“; „möglicherweise“, weil der
Aspekt nach einem Entfernen bleibt), `originalId` (nur wenn der Datensatz eine Verknüpfung ist).

### Wie viele Treffer, und welche Zahl dazu

| Werkzeug | Standard | Max. | Gelieferte Zahl |
|---|---:|---:|---|
| `search_all` | 8 + 5 + 5 | 50 / 20 / 20 | `content.total` = **echte** Trefferzahl · `collections.total` und `topicPages.total` = gezeigte Anzahl |
| `search_content` | 8 | 50 | **echte** Backend-Trefferzahl |
| `search_collections` | 5 | 50 | gefundene Sammlungen vor dem Deckel — keine Korpuszahl |
| `get_collection_contents` | 20 | 100 | **echte** Kinderzahl der Sammlung |
| `search_within_collection` | 10 | 50 | lokal passende Kinder, begrenzt durch das Gelesene |
| `search_topic_pages` | 5 | 20 | gezeigte Anzahl |
| `get_related_content` | 8 | 30 | gezeigte Anzahl |
| `browse_collection_tree` | 50 | 100 | gezeigte Anzahl |
| `search` | 10 + 5 | fest | keine |

> **Nur drei Werkzeuge liefern eine echte Bestandszahl.** Überall sonst ist
> `total` das, was gezeigt wird. Eine Antwort mit `content.total: 1269` neben
> `collections.total: 5` stellt eine Korpuszahl neben eine Seitengröße — die
> Werkzeugbeschreibung sagt es („content.total = Treffer der vollen Anfrage; count = gezeigte, ggf. mehr"),
> am Feldnamen ist es nicht ablesbar. Eine typische Antwort trägt **8–20
> Datensätze**.

---

## 5. Werkzeuge

`*` = Pflichtparameter, `=n` = Standardwert.

### 5.1 Suche — ohne Anmeldung

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `search_all` | **Der Standard-Einstieg** für den Überblick: ein Aufruf liefert Materialien, Sammlungen und Themenseiten. Steht fest, dass NUR Einzelmaterialien eines Typs gewünscht sind, ist `search_content` die Verengung. | `query*` · discipline · educationalContext · userRole · learningResourceType · publisher · license · maxContent`=8` · maxCollections`=5` · include · excludeNodeIds · skipCount · includeFacets · includeCompendium · includeTextContent · includeSkillRegistry · includeWikipedia · includeTopicPageContent · maxPerSwimlane`=3` · outputFormat |
| `search_content` | Nur Einzelmaterialien, ohne Sammlungen und Themenseiten — die bewusste Verengung für „ausschließlich Videos zu …". | `query*` · dieselben Filter · maxResults`=8` · skipCount · excludeNodeIds · includeTextContent · includeFacets · outputFormat |
| `search_content_many` | Bis zu 8 Inhaltssuchen in einem Aufruf, je bis zu 5 Treffer in Kurzform; `distinct` zeigt jedes Material nur bei der am besten passenden Anfrage. Was nicht antwortete oder einen nicht auflösbaren Filter trägt, steht in `missing`. | `queries*` (id, query, filters) · dieselben Filter wie `search_content` (EINE Lizenz) · maxResults`=3` · distinct · outputFormat |
| `count_content_matches` | Wie viele Inhalte zu jeder von bis zu 30 Anfragen passen, mit bis zu 3 Treffern — eine Suche je Anfrage, ohne Varianten. Nicht auflösbare Filter landen in `missing`, statt weggelassen zu werden. | `queries*` (id, query, filters) · top`=2` |
| `find_content_by_url` | Gibt es zu bis zu 20 Web-Adressen schon einen Datensatz? `exact` oder `normalized` je Treffer, Fehler je Eintrag. Nur wo das Profil `search.sourceUrl` erklärt. | `urls*` · includeCollections |

> **Rahmenwörter und Medienwörter (seit 2026-08-21, beide Suchwerkzeuge).** Das
> Repository verundet jedes Wort der `query`, und Anfrage-Rahmenwörter stehen in
> fast keinem Datensatz — „Unterrichtsstunde Französische Revolution" fand 0 von
> 480 Treffern. Die Suche bildet deshalb intern eine zusätzliche Themen-Variante
> ohne diese Wörter. Nennt die `query` dabei ein **eindeutiges Medium** (Video,
> Arbeitsblatt, Übung, Bild, Simulation, Podcast) und ist `learningResourceType`
> nicht gesetzt, wird es als Inhaltstyp-Filter übernommen — „Arbeitsblatt KI"
> sucht nach *KI* und filtert auf *Arbeitsblätter*. Die Ableitung wird
> offengelegt: als Satz in der Antwort und als Feld `derivedResourceType`
> (top-level bzw. im `content`-Eimer neben `licenseFilter`). Ein explizit
> gesetzter Parameter gewinnt immer; generische Wörter (Material,
> Bildungsinhalte) leiten nichts ab. Eine Bildungsstufe wird bewusst **nicht**
> abgeleitet: 30–64 % der Datensätze tragen keine (gemessen 2026-08-21), ein
> Stufenfilter würde sie verbergen statt eingrenzen.

> **Angemeldete Suche und nicht-öffentliche Treffer (seit 22.08.2026).** Eine
> per OAuth/Block angemeldete Suche findet auch Datensätze, die anonym nicht
> lesbar sind. Solche Treffer tragen `isPublic: false`, die Textausgabe sagt
> „Sichtbarkeit: nicht öffentlich — Abruf nur mit Anmeldung", und die Widgets
> zeigen ein Schloss statt des Vorschaubilds — der Bildabruf eines Browsers ist
> immer anonym und bekäme vom Repository nur dessen Rechte-Schild. Für die
> ANGEMELDETE Person holt der Server die gesperrten Vorschauen selbst (mit
> ihrer Anmeldung; bis zu 8 je Antwort, nur Material-Kacheln, nur
> Repository-Adressen, je Bild ein eigenes 4-s-Budget) und liefert sie als
> eingebettete Bilder im widget-eigenen `_meta`-Kanal mit — auch bei
> `search`/`fetch` im rich-Modus. Die Kachel zeigt dann das echte Bild samt
> Sichtbarkeits-Zeile; eine nicht-öffentliche Sammlung trägt ein 🔒-Abzeichen
> (ihre Kachel hat kein Bild). Das Modell bekommt die Bilddaten nie zu sehen.
| `search` | Belegstellen-Suche nach der ChatGPT-Knowledge-Konvention. Minimal: ein Suchbegriff, keine Filter. | `query*` |
| `fetch` | Ein Datensatz per id als vollständiges Dokument (`{id, title, text, url, metadata}`) — die zweite Hälfte derselben Konvention. | `id*` |

Filter nehmen deutsche Labels **oder** URIs. Ein Label, das sich nicht auflösen
lässt, wird nicht still verworfen, sondern in `_queryMeta.unresolvedFilters`
gemeldet. `license: "OER"` fasst die vier frei nachnutzbaren Lizenzen zusammen
(CC0, gemeinfrei, CC BY, CC BY-SA) und filtert **exakt**: „CC BY 4.0" liefert nie
NC- oder ND-Material.

### 5.2 Sammlungen & Navigation — ohne Anmeldung

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `search_collections` | Kuratierte Bündel zu einem Thema finden. Fragt **beide** Repository-Indizes, weil keiner eine Obermenge des anderen ist. | query · parentNodeId · educationalContext · discipline · maxResults`=5` · excludeNodeIds · includeSkillRegistry · outputFormat |
| `get_collection_contents` | Was in dieser Sammlung liegt — Materialien und Unter-Sammlungen. | nodeId oder collection · discipline · query · contentFilter (files\|folders\|both) · includeSubcollections · maxResults`=20` · skipCount · excludeNodeIds · skillContext · outputFormat |
| `search_within_collection` | Innerhalb einer Sammlung suchen und filtern. | nodeId oder collection · collectionDiscipline · query · alle Filter · maxResults`=10` · skipCount · skillContext · outputFormat |
| `list_top_collections` | Welche Fächer/Themen es überhaupt gibt — die obersten Fach-Hubs. | educationalContext · includeContentCounts · outputFormat |
| `browse_collection_tree` | Geführtes Stöbern durch die Unterthemen eines Fachportals. | nodeId · collection · discipline · subject · depth`=1` · includeContentCounts · includeContentPreview · maxResults`=50` · outputFormat |
| `get_collection_stats` | Woraus eine Sammlung besteht: Anzahl Dateien und Unter-Sammlungen plus Aufschlüsselung. | `nodeId*` · outputFormat |
| `get_collection_overview` | Eine Sammlung auf einen Blick; die Teile laufen parallel, ein fehlender steht in `missing`. Textgliederung und Skills nur, wo das Profil sie kennt. | collectionId oder collection · discipline · include · maxContents`=10` · maxSubcollections`=30` · order`=title` |
| `list_collection_tree` | Teilbaum als flache Liste mit Pfad, Tiefe und parentId, bis 4 Ebenen, in Seiten. | nodeId oder collection · discipline · depth`=4` · maxItems`=250` · skipCount`=0` · includeContentCounts · order`=stored` · outputFormat |

### 5.3 Detail & Kontext — ohne Anmeldung

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `get_node_details` | Die Detailansicht: Metadaten als lesbare Labels. `includeQualityInfo` ergänzt die 14 redaktionellen Bewertungen, `includeAccessInfo` Zugang, Kosten, Werbung, Barrierefreiheit und OER-Status — beides **ohne zusätzlichen Abruf**. Kompendium: Markdown zeigt eine 500-Zeichen-Vorschau, JSON nur das Signal `hasCompendium`. | `nodeId*` · includeTextContent · includeParents · includeRaw · includeQualityInfo · includeAccessInfo · skillContext · outputFormat |
| `get_nodes_details` | Dasselbe für bis zu 50 ids parallel. Fehlschläge kommen in `failed` zurück, nicht als Gesamtfehler. | `nodeIds*` · includeTextContent · includeParents · includeQualityInfo · includeAccessInfo |
| `get_related_content` | „Mehr wie dieses" — ähnliche Materialien nach einer Suche oder Detailansicht. | `nodeId*` · maxResults`=8` · includeSiblings · skillContext · outputFormat |
| `get_node_breadcrumb` | Wo eine Sammlung im Themenbaum sitzt — der Pfad von der Wurzel. | `nodeId*` · outputFormat |
| `get_node_collections` | In welchen Sammlungen ein Material geführt wird — jede gefundene Sammlung nennt ihren Katalog freigegebener Skills gleich mit, in beiden Formaten. | `nodeId*` · outputFormat |

### 5.4 Texte — ohne Anmeldung

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `get_content_text` | Der eigentliche Text eines Materials. Notfalls von der verlinkten Seite — und wenn keiner da ist, wird gesagt warum. | `nodeId*` · maxChars`=200000` · outputFormat |
| `get_collection_text` | Redaktionelle Prosa einer Sammlung, typischerweise dreiteilig: Weltwissen · Lehrplan-Kompetenzen je Stufe/Bundesland · Vorstellung der Inhalte — der Maßstab für Lückenanalyse, Sachrichtigkeit und Lernpfade. **Mit** `query` kommen per BM25 nur die passenden Absätze, **ohne** der ganze Text mit je Hauptabschnitt gekapptem Umfang. Das Inhaltsverzeichnis geht in beiden Fällen mit (gerendert als `## Inhalt`) — sonst weiß ein Modell nicht, was es *nicht* gesehen hat. Nicht getroffene Suchwörter werden benannt. **Die Antwort wird im Chat nicht angezeigt:** die Absätze sind Arbeitsmaterial für das Modell, das Lese-Widget zeigt nur eine Übergabe-Zeile (`forModel`/`passageCount` in `structuredContent`). Das Modell erhält unverändert alles. Gelesen wird zuerst der Inhaltsspeicher des Repositorys (`ccm:ai_compendium`, ab edu-sharing 12.0), dann das alte Feld. **Die Sammlungssuche findet eine Sammlung nicht mehr über einen Text im Inhaltsspeicher:** er steht weder in den Metadaten noch im Suchindex, die mds-Abfrage `collections` sieht nur noch Texte im alten Feld. | nodeId · nodeIds · collection · discipline · query · outputFormat |
| `get_wikipedia_summary` | Anriss oder ganzer Artikeltext. Ein danebenliegender Treffer liefert lieber gar keinen Artikel als den nächstähnlichen String. | `query*` · language`=de` · sections`=1` · fullText · maxChars`=200000` · outputFormat |
| `get_url_text` ⚠️ **unsafe** | Text einer beliebigen Webseite über den Extraktionsdienst. **Nicht für den Produktivbetrieb:** die Seite wird nicht von uns geholt, sondern im Dienst — eine Umleitung ins private Netz ist auf dieser Ebene nicht sichtbar. Abschaltbar über `DISABLE_UNSAFE_TOOLS`. | `url*` · method (browser\|simple) · maxChars`=200000` · outputFormat |

`maxChars` liegt bei allen drei Volltext-Werkzeugen auf **200 000** Zeichen —
als Obergrenze **und** als Vorgabe (seit 2026-08-20; vorher Vorgabe 8 000,
Decken 50 000 bzw. 100 000): ein Aufruf ohne `maxChars` liefert den ganzen
Text, wer weniger will, sagt es. Die Quellen selbst kappen nicht:
`/textContent` und der Extraktionsdienst liefern ungekürzt. Das
Konventions-Werkzeug `fetch` hat einen festen Deckel von **100 000** Zeichen —
fest, weil es keinen Parameter hat und seine Antwort doppelt reist (Text
**und** `structuredContent`): der Deckel ist die einzige Schranke, die der
Chat-Kontext dort hat. Als Dokumentkörper liefert `fetch` das Kompendium der
Sammlung, sonst den Volltext, sonst die Beschreibung.

### 5.5 Themenseiten — ohne Anmeldung

Eine Themenseite ist eine Sammlung mit einem Seiten-Layout aus Schwimmlinien,
oft in Varianten für Lehrkraft, Lernende oder allgemein.

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `search_topic_pages` | Themenseiten finden, wahlweise auf eine Zielgruppe eingegrenzt. | query · targetGroup (teacher\|learner\|general) · educationalContext · collectionId · withinCollectionId · mergeVariants`=true` · sort · maxResults`=5` · includeContent · maxPerSwimlane`=3` · outputFormat |
| `get_topic_page_content` | Die Seite mit ihren Schwimmlinien und deren Inhalten, render-fertig. | query · collectionId · variantId · targetGroup · maxPerSwimlane`=3` · skillContext · outputFormat |

Zielgruppe und Bildungsstufe werden **lokal** gefiltert, und ein nicht gesetzter
Wert schließt nie aus: rund 90 % der Varianten tragen keinen von beiden, ein
serverseitiger Filter würde Seiten verstecken statt eingrenzen.

Eine Themenseite hängt an einer Sammlung, und deren Freigabekatalog reist mit
(seit 2026-08-20): Themenseiten-Treffer in `search_all` tragen den Katalog
wie Sammlungstreffer, und `get_topic_page_content` antwortet im Markdown in
**einem** Content-Block mit dem Katalog inline — mindestens ein realer
MCP-Client reicht dem Modell nur den ersten Block durch. Im JSON bleibt der
Katalog ein zweiter Block, weil Block 1 dort reines JSON ist.

### 5.6 Skills — ohne Anmeldung

Ein Skill ist ein Datensatz mit angehängter `SKILL.md` — eine kuratierte
Anleitung, die ein Modell laden kann.

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `search_skill` | Skills im Repository suchen. Entfällt mit `DISABLE_SKILL_SEARCH`; unter `SKILL_TOOL_MODE=one-tool` ersetzt `get_skill_for_task` dieses Werkzeug. | query · maxResults · collectionId · includeSubcollections · discipline · educationalContext · outputFormat |
| `get_skill` | Die Anleitung per nodeId laden — der Markdown-Volltext, wortgetreu und **nie gekürzt** (eine halbe Anleitung ist schlimmer als keine): bis 2 MiB vollständig, darüber wird die Datei **verweigert** (`contentRefused: "too_large"`) statt abgeschnitten — die nodeId stammt vom Aufrufer, und ohne Grenze lud der Server jede beliebige Datei ganz in den Speicher. In **jedem** Modus registriert. | `nodeId*` · includeFiles · outputFormat |
| `get_skill_registry` | Welche Skills für **eine** Sammlung freigegeben sind. Mit `context` nur der eine Arbeitszusammenhang samt Anleitung der Redaktion. | `collectionId*` · context · outputFormat |

Der Freigabekatalog reist **kostenlos** an jeder Sammlungs- und
Themenseiten-Antwort mit (aus dem Cache). Ein *benannter* `skillContext` kostet einen Live-Abruf von rund
1,0–1,4 s, weil die Prosa der Redaktion nicht im Cache liegt. Ein Fehlgriff
liefert die vollständige Antwort und nennt die vorhandenen Kontexte — nie einen
Fehler.

### 5.7 Vokabular & Betrieb — ohne Anmeldung

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `lookup_vocabulary` | Welche Werte ein Feld annimmt — für Filter **und** fürs Schreiben. `qualityScale` nennt jede Stufe jeder Qualitätsbewertung samt Beschriftung und Kuratier-Parameter, `qualityFinding` die Prüfergebnisse. | `vocabulary*` = educationalContext \| discipline \| userRole \| lrt \| license \| targetGroup \| universitySubject \| qualityScale \| qualityFinding · query *(nur für universitySubject)* |
| `lookup_publishers` | Welche Anbieter Inhalte liefern, mit Materialzahl je Anbieter — als Facetten-Aggregation über den echten Index. | query · discipline · educationalContext · maxResults`=20` · outputFormat |
| `health_check` | Ist das Repository erreichbar? Latenz in ms, aufgelöste Wurzel-nodeId, Status. | — |
| `auth_status` | Wer bin ich gerade, und darf ich schreiben? Der Einstieg, wenn ein Kuratier-Aufruf abgewiesen wurde. | — |

### 5.8 Kuratierung — Anmeldung erforderlich

Alle 23 sind für jeden Aufrufer **sichtbar** und werden zur Laufzeit abgewiesen.
Jeder Aufruf ohne `confirmToken` erzeugt nur die Vorschau.

| Werkzeug | Funktion | Parameter |
|---|---|---|
| `create_content` | Neuen Datensatz anlegen — mit Metadaten, optional Text oder Datei. | `title*` · description · keywords · url · language · author · publisher · licenseKey · licenseVersion · contentType · educationalContext · discipline · userRole · *14 Qualitätsfelder* · content · contentFormat · fileBase64 · confirmToken |
| `update_content` | Metadaten oder Inhalt ändern. Zeigt die Änderung auf eine Verknüpfung automatisch auf das **Original** um und sagt das in der Vorschau. | `nodeId*` · dieselbe Feldfläche · commit · versionComment · confirmToken |
| `update_contents` | Metadaten vieler Datensätze (bis 200) mit **einer** Bestätigung ändern. Direkt schreibbare Felder werden geschrieben und zurückgelesen, Redaktionsfelder als Vorschlag hinterlegt. Über eine Verknüpfung wird das Original geändert. Plan, siehe unten. | `items*` · confirmToken · continuationToken |
| `submit_content` | Einen Datensatz zur redaktionellen Prüfung einreichen. | `nodeId*` · comment · confirmToken |
| `submit_contents` | Viele Datensätze (bis 200) mit **einer** Bestätigung zur redaktionellen Prüfung einreichen. Plan. | `items*` · comment · confirmToken · continuationToken |
| `attach_fulltext` | Einen Volltext im `textContent` eines Datensatzes ohne Datei ablegen. | `nodeId*` · `markdown*` · `source*` · sourceUrl · language · replace · confirmToken |
| `attach_fulltexts` | Volltexte für viele Datensätze mit **einer** Bestätigung ablegen (bis 200 Einträge, zusammen 3 000 000 Bytes). Je Datensatz die Regeln von `attach_fulltext`. Plan. | `items*` · replace · confirmToken · continuationToken |
| `create_collection` | Sammlung anlegen. | `title*` · description · parentId · confirmToken |
| `rename_collection` | Sammlung umbenennen. | `nodeId*` · `title*` · description · confirmToken |
| `create_collection_tree` | Einen ganzen Baum von Untersammlungen unter einer bestehenden Sammlung anlegen; Wo das Repository den Baum-Endpunkt hat (edu-sharing 12.0), entsteht jeder neue Teilbaum in einer Anfrage und atomar, davor Sammlung für Sammlung; die Eingabereihenfolge bleibt erhalten. Plan. | `parentCollectionId*` · `tree*` · shared · onExisting · confirmToken · continuationToken |
| `add_to_collection` | Material einer Sammlung zuordnen. | `collectionId*` · `nodeId*` · confirmToken |
| `add_to_collections` | Viele Materialien (bis 200 Paare) mit **einer** Bestätigung in Sammlungen aufnehmen; an einer nur lesbaren Sammlung wird stattdessen vorgeschlagen, `removeFrom` sortiert um. Plan. | `pairs*` · confirmToken · continuationToken |
| `remove_from_collection` | Zuordnung lösen. | `collectionId*` · `nodeId*` · confirmToken |
| `remove_from_collections` | Viele Zuordnungen (bis 200 Paare) mit **einer** Bestätigung lösen; entfernt wird nur der Verweis. Plan. | `pairs*` · confirmToken · continuationToken |
| `update_collection_text` | Kompendiumstext einer Sammlung setzen oder entfernen. Geschrieben wird dort, wo das Repository den Text führt (Inhaltsspeicher `ccm:ai_compendium` ab edu-sharing 12.0, sonst die gewöhnliche Eigenschaft); **Entfernen leert beide Speicher**, und die Vorschau nennt, welche. Ein teilweises Entfernen kommt als `write_unverified` zurück und nennt, was noch steht. | `nodeId*` · text · remove · confirmToken |
| `set_topic_page` | Welche Variante eine Themenseite rendert. Das einzige Werkzeug, dessen Ergebnis **sofort öffentlich** ist. | `collectionId*` · `variantId*` · confirmToken |
| `suggest_metadata` | Metadaten *vorschlagen* statt schreiben — mit Begründung, zur Entscheidung durch die Redaktion. | `nodeId*` · `suggestions*` · confirmToken |
| `list_suggestions` | Offene, angenommene oder abgelehnte Vorschläge auflisten. | `nodeId*` · status (PENDING\|ACCEPTED\|DECLINED) |
| `decide_suggestion` | Vorschlag annehmen oder ablehnen. Annehmen schreibt und liest zurück, **bevor** der Vorschlag als angenommen markiert wird. | `nodeId*` · `suggestionId*` · `decision*` · confirmToken |
| `delete_content` | Material löschen. Über eine Verknüpfungs-id trifft es **nur die Verknüpfung** — die Vorschau sagt, welcher der beiden Fälle vorliegt. | `nodeId*` · confirmToken |
| `delete_collection` | Sammlung löschen. | `nodeId*` · confirmToken |
| `delete_collections` | Viele Sammlungen mit **einer** Bestätigung löschen — nur **leere** (kein Verweis, kein Material, keine nicht mitgenannte Untersammlung). Plan. | `nodeIds*` · confirmToken · continuationToken |
| `delete_own_content` | Bis zu 10 eigene, unbenutzte, nicht öffentliche Datensätze aus dem persönlichen Bereich löschen. | `nodeIds*` · confirmToken |

#### Pläne: viele Schreibvorgänge, eine Bestätigung

Die sieben Werkzeuge mit Mehrzahl im Namen (`update_contents`,
`submit_contents`, `attach_fulltexts`, `create_collection_tree`,
`add_to_collections`, `remove_from_collections`, `delete_collections`) laufen als
**Plan**:

1. Aufruf ohne `confirmToken`: die Vorschau nennt jeden Eintrag; der Server hält
   noch nichts.
2. Aufruf mit dem `confirmToken`: der Plan beginnt und läuft bis zu ca. 40 s.
   Ist er nicht fertig, antwortet er mit `complete: false`, dem Stand je
   Eintrag und einem `continuationToken`.
3. Jeder weitere Aufruf mit **demselben** Schlüssel (`confirmToken` oder
   `continuationToken`) setzt den Plan fort. Er kann nichts tun, was die
   bestätigte Vorschau nicht nannte, und jeder Eintrag trägt seinen eigenen
   Zustand — nichts wird doppelt angelegt.

Ein Schlüssel ist an die Identität gebunden, die die Vorschau erzeugt hat. Eine
andere Anmeldung mit derselben Änderungsmenge erhält `confirm_invalid` mit
`reason: "mismatch"`; der Schlüssel bleibt für die Besitzerin unverbraucht.

**Ausnahme vom Einmal-Token (bewusst):** die *gleiche* Identität darf einen
Plan-Schlüssel innerhalb von **30 Minuten** nach der Bestätigung erneut
vorlegen, um den Plan fortzusetzen oder sein Ergebnis noch einmal zu erhalten.
Ohne das kostet eine verlorene Antwort (Client-Timeout) den ganzen Plan.

Pläne liegen **im Arbeitsspeicher einer Instanz**; nach einem Neustart oder nach
30 Minuten antwortet ein Schlüssel mit `plan_expired` — der Weg zurück ist eine
neue Vorschau, die die Person erneut bestätigt. Eine fremde oder abweichende
Anfrage zu einem laufenden Plan: `plan_mismatch`. Fünf unfertige Pläne je
Anmeldung sind das Maximum (`too_many_plans`; der Schlüssel bleibt gültig). Alle
Codes: [ERROR-CODES.md](ERROR-CODES.md).

#### Die Qualitätsfläche: 14 Felder

**Neun Skalen** — sieben von 0–5 (`qualityDidactics`, `qualityLanguage`,
`qualityMedial`, `qualityNeutralness`, `qualityTransparentness`,
`qualityDataPrivacy`, `qualityCurrentness`) und zwei von 0–1 (`qualityLogin`,
`qualityRelevance`). Geschrieben wird die *deklarierte* Form, und die ist je Feld
verschieden: volle URI bei sechs Skalen, nackte Ziffer bei den übrigen drei.
Welche Stufe wie heißt, nennt `lookup_vocabulary` mit
`vocabulary="qualityScale"` — samt dem Kuratier-Parameter je Feld.

**Fünf Befundfelder** — `qualityCorrectness`, `qualityCopyrightLaw`,
`qualityCriminalLaw`, `qualityPersonalLaw`, `qualityProtectionOfMinors`. Sie
nehmen ausschließlich die **Maschinen-Werte**; ein Ergebnis, das ein Mensch
geprüft hat, wird abgelehnt — ein Modell kann nicht bezeugen, dass eine Person
hingesehen hat.

Die Bestätigungsvorschau beschriftet jeden Vokabularwert:
`Didaktik (Bewertung): (leer) → „✰✰✰✰ moderne, gute Methodik"` statt einer rohen
URI. Der Schlüssel bindet an genau diesen Satz, und eine technische id ist
nichts, was jemand prüfen kann.

---

## 6. Widgets

Vier gebaute Oberflächen, als `ui://`-Ressourcen ausgeliefert und über `_meta` an
die Werkzeuge gehängt, die sie anzeigen können. Die Ressourcen-URI ist
inhaltsadressiert: sie deckt HTML **und** Metadaten, damit eine reine
Konfigurationsänderung nicht in einem veralteten Host-Cache hängen bleibt.

| Widget | Zeigt | An welchen Werkzeugen |
|---|---|---|
| `search-results` | Sammlungs-Kacheln und Material-Karten mit aufklappbarer Detailansicht. | `search_all` · `search_content` · `search_collections` · `get_collection_contents` · `search_within_collection` · `get_node_details` · `search_topic_pages` · `get_related_content` · `search` und `fetch` *(nur unter `SEARCH_OUTPUT_MODE=rich`)* |
| `topic-page` | Titel und Beschreibung über den Schwimmlinien mit ihren Inhalten. | `get_topic_page_content` |
| `browse` | Interaktiver Sammlungsbaum zum Stöbern. | `list_top_collections` · `browse_collection_tree` |
| `reading` | Volltext eines Materials mit Herkunftsangabe und Schaltflächen zum Weiterarbeiten. Trägt die Nutzlast `forModel: true`, zeigt es **statt des Textes** eine Übergabe-Zeile („N Passagen an die KI übergeben") — nur `get_collection_text` setzt das. | `get_collection_text` · `get_content_text` |

---

## 7. Konfiguration

Vollständige Vorlage mit Begründungen: [`.env.example`](../.env.example).
Die An/Aus-Schalter stehen in **Abschnitt 3**.

### Repository und Identität

| Schlüssel | Standard | Wirkung |
|---|---|---|
| `REPOSITORY_URL` | — (Pflicht) | Die edu-sharing-Instanz; ohne sie startet der Server nicht. Der einzige Host, an den je ein Passwort geht. |
| `PROFILE` | `edu-sharing-default` | Metadatenprofil (eingebaute ID aus `profiles/`: `edu-sharing-default`, `wlo`; oder Pfad zu einer JSON-Datei). WirLernenOnline braucht `wlo`. Ein ungültiges Profil verhindert den Start. Siehe `docs/PROFILES.md`. |
| `MDS_ID` | aus dem Profil (`-default-`; `mds_oeh` bei `wlo`) | Metadatensatz der Such-Endpunkte. Ein Standard-edu-sharing braucht `-default-`. |
| `DERIVE_RESOURCE_TYPE` | an bei `mds_oeh`, sonst aus | Medienwort in der Anfrage wird zum Inhaltstyp-Filter; nur der OEH-Metadatensatz kennt das Kriterium. |
| `COLLECTION_TYPE` | `EDITORIAL` bei `mds_oeh`, sonst `default` | Sammlungstyp beim Anlegen und Umbenennen von Sammlungen. |
| `DISABLED_TOOLS` | — | Kommagetrennte Tool-Namen, die nicht angeboten werden; `*` am Ende ist ein Präfix (`delete_*`). |
| `MCP_SERVER_NAME` | `edu-sharing-mcp` | Name im MCP-Handshake, in `/health` und in den Logs. |
| `ROOT_COLLECTION_ID` | — | Sammlung, deren Kinder die oberste Ebene bilden. Ohne Wert: die öffentlichen Level-0-Sammlungen des Repositorys. WLO muss `5e40e372-735c-4b17-bbf7-e827a5702b57` setzen. |
| `SERVICE_USER` / `SERVICE_PASSWORD` | — | Dienstkonto für das Lesen nicht-öffentlicher Inhalte. |
| `INBOX_ID` | `-inbox-` | Ablageort für neu angelegte Inhalte im Dienstkonto-Modus. Ohne Angabe gilt der Repository-Alias `-inbox-`. |
| `REPOSITORY_NAME` | `edu-sharing` | Name des Repositorys in Instruktionen, Texten und Seiten (Buchstaben, Ziffern, Leerzeichen und `. , ' & ( ) _ -`, höchstens 60 Zeichen; sonst gilt der Standard). WLO setzt `WirLernenOnline`. |
| `REPOSITORY_ALIASES` | — | Weitere Namen, unter denen Nutzer dasselbe Repository kennen (kommagetrennt, höchstens 5). Die Instruktionen sagen dem Modell, dass alle diesen Server meinen. WLO setzt `WLO,openeduhub`. |
| `REVIEW_RECEIVER` | — | Empfänger (Benutzername oder `GROUP_…`), an den `submit_content` einreicht. Wird vor jeder Einreichung nachgeschlagen; bei 404 wird nichts eingereicht. WLO setzt `GROUP_ORG_WLO-Uploadmanager`. Ein ungültiger Wert zählt als nicht gesetzt. |

### Anmeldung

| Schlüssel | Standard | Wirkung |
|---|---|---|
| `AUTH_PRIVATE_KEY` | — | Der Hauptschalter, siehe Abschnitt 3. |
| `AUTH_PRIVATE_KEY_PREVIOUS` | — | Vorgängerschlüssel, damit eine Rotation ausgegebene Blöcke nicht sofort entwertet. |
| `AUTH_REGISTRY_PATH` | `/data/access-registry.json` | Die Erlaubnisliste — hält ids, nie Zugangsdaten. Der einzige Ort, an den zur Laufzeit geschrieben wird. |
| `PUBLIC_BASE_URL` | — | Der Aussteller-Ursprung für OAuth. Ohne ihn nur aus dem `Host`-Header, und nur unter `TRUST_PROXY`. |

### Betrieb

| Schlüssel | Standard | Wirkung |
|---|---|---|
| `PORT` · `BIND_ADDR` · `HOST_PORT` | 3000 · 127.0.0.1 · 3000 | Wo der Server lauscht. Die letzten beiden wertet **docker-compose** aus, nicht der Server. |
| `TRUST_PROXY` | Code: **0**<br>Container: **1** | Nur hinter einem eigenen Proxy einschalten — sonst fälscht jeder Client `X-Forwarded-For` und damit seine Rate-Limit-Identität. Der Container steht per Annahme hinter einem TLS-terminierenden Proxy und setzt deshalb 1. Bei direkter Freigabe (`BIND_ADDR=0.0.0.0`) **muss** wieder 0 gesetzt werden. |
| `MCP_SSE` | Code: **aus** (einzelner JSON-Körper)<br>Container: **1** | Server-Sent Events für den Transport. `docker-compose.yml` setzt 1 (`${MCP_SSE:-1}`), der Code ohne die Variable nicht. |
| `TRUSTED_PROXY_CIDRS` | — | Nur hinter der b-api: die Netze ihres Proxys (kommagetrennte CIDRs). Deren `X-Forwarded-For`-Stationen gelten bis zur ersten Adresse außerhalb, damit jeder Aufrufer sein eigenes Budget bekommt. Siehe `docs/AUTH.md` §2. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` oder `error`. Ein unbekannter Name behält `info` und wird beim Start gemeldet (HTTP-Modus). |
| `LOG_PERSONAL_DATA` | — | Standardmäßig erscheinen Client-Adressen, Kontonamen und Suchbegriffe im Log nur als kurze Pseudonyme je Prozess (`~3f9a…`). `plain` schreibt die Werte im Klartext — nur mit Rechtsgrundlage zur Speicherung. |
| `RATE_LIMIT_RPM` | 120 | Anfragen je Minute auf `/mcp`. |
| `API_RATE_LIMIT_RPM` | 30 | dito für `/api/*`. |
| `AUTH_CREDENTIAL_LIMIT` | 10 | Verschiedene Geheimnisse je Identität — der Rateversuchs-Deckel. Zählt bei `Basic` je Adresse, bei einem Zugangsblock je `jti`. |
| `TICKET_CREDENTIAL_LIMIT` | 200 | Eigenes Budget für den Ticket-Tausch eingebetteter Widgets. |
| `READY_PROBE_MS` | 30000 | Abstand der Repository-Probe hinter `/ready`; `0` = nur bei Bedarf. |
| `METRICS_TOKEN` | – | Schaltet `/metrics` auf dem öffentlichen Port ein (Bearer, ≥ 16 Zeichen). |
| `INTERNAL_PORT` · `INTERNAL_BIND_ADDR` · `INTERNAL_PATHS_PUBLIC` | 0 · alle · 1 | Zweiter Port nur für `/health`, `/ready`, `/metrics`; `INTERNAL_PATHS_PUBLIC=0` nimmt `/ready` und `/metrics` vom öffentlichen Port. |
| `MAX_BODY_BYTES` | 4 194 304 | Obergrenze des Anfragekörpers. |
| `FETCH_TIMEOUT_MS` | 20 000 | Zeitbudget je Repository-Abruf. Ein Schreibvorgang mit `ccm:wwwurl` bekommt intern 60 s, weil das Repository die Seite rendert. |
| `TEXT_TIMEOUT_MS` | 25 000 | dito für den Extraktionsdienst. |
| `POOL_SIZE` · `TOPIC_POOL` | 25 · 10 | Nebenläufigkeit der Fan-outs. |
| `SKILL_CACHE_REFRESH_MS` · `SKILL_CACHE_TTL_MS` | 300 000 · 600 000 | Auffrischung und Haltbarkeit des Freigabekatalog-Caches. Die TTL ist nie kleiner als das Auffrischintervall. |
| `COMPENDIUM_SECTION_MAX` | 2 000 | Kappung je Hauptabschnitt des Kompendiumstexts. Betreiber-Einstellung, kein Aufrufparameter. |
| `WIDGET_MIME` | `text/html;profile=mcp-app` | Notventil, falls ein Host noch `text/html+skybridge` erwartet. |
| `WIDGET_DOMAIN` | — | Nur wenn gesetzt, wird eine Widget-Domain in `_meta` ausgewiesen. |
| `WIDGET_IMAGE_DOMAINS` | `https://img.youtube.com` | Zusätzliche Origins für **Vorschaubilder** in der Widget-CSP (kommagetrennt). Nur `resource_domains`, nie `connect_domains`. Grund: das Repository leitet manche Vorschauen per `302` auf den Thumbnail-Host des Anbieters weiter, und die CSP prüft den Host bei jeder Weiterleitung neu. `none` schaltet es ab (Kachel zeigt dann ihr Symbol). |

---

## 8. HTTP-Endpunkte

| Pfad | Zweck | CORS |
|---|---|---|
| `POST /mcp` | Der MCP-Transport. Auch unter `/`. | ja |
| `GET /health` | Lebenszeichen. | ja |
| `GET /ready` | Antwortet das Repository? `200` oder `503` mit `Retry-After`; höchstens eine Probe je 30 s. | ja |
| `GET /openapi.yaml` | Die OpenAPI-Beschreibung der HTTP-Fläche genau dieser Instanz. | ja |
| `GET /metrics` | Prometheus-Metriken; nur mit `METRICS_TOKEN` (Bearer), auf `INTERNAL_PORT` immer. | ja |
| `/api/search` · `/api/collection` · `/api/compendium` · `/api/topic-page` · `/api/wikipedia` · `/api/skills` | REST-Fläche über denselben Diensten — für Widgets und Einbettungen. `/api/skills*` liefert die statischen REST-Anleitungsseiten des Profils (`profiles/pages/…/skills/`), keine Repository-Skills; ohne Seitenkatalog 404. | ja |
| `/auth` · `/auth/issue` · `/auth/revoke` | Zugangsblock holen und widerrufen. Das Passwort wird im Browser verschlüsselt. | **nein** |
| `POST /auth/ticket` | edu-sharing-Ticket gegen einen Zugangsblock tauschen — für eingebettete Widgets. | ja *(exakte Ausnahme)* |
| `/oauth/authorize` · `/oauth/register` · `/oauth/token` | OAuth 2.1 mit offener Registrierung und PKCE-Pflicht. | gemischt |

`/auth*` sendet **keinen** CORS-Header, und das ist keine Nachlässigkeit: beide
Missbrauchs-Zähler laufen je Client-Adresse, ein Wildcard-Ursprung ließe also
eine fremde Seite das Kontingent jeder Besucherin für einen Passwort-Rateversuch
ausgeben und das Ergebnis mitlesen. `/auth/ticket` ist die einzige Ausnahme —
exakt dieser Pfad, damit `/auth/ticket-irgendwas` sie nicht erbt.

---

*Stand: 2026-08-20 — nach dem Deploy live verifiziert (31 Proben am laufenden Server, alle grün).*
