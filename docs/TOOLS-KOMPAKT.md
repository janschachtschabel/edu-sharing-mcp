# edu-sharing MCP Server — Werkzeuge kompakt

Ausführliche Referenz: [`TOOLS.md`](./TOOLS.md)

Die Zahlen gelten für das WLO-Profil (`PROFILE=wlo`). Auf einem Standard-edu-sharing
(`edu-sharing-default`) fehlen die Skill-Werkzeuge, `get_collection_text`,
`update_collection_text`, `lookup_publishers` und `find_content_by_url`; `get_url_text`
gibt es nur mit `TEXT_EXTRACTION_URL`. Siehe [PROFILES.md](PROFILES.md).

## Lesend (33)

### Suchen

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `search_all` | Sucht Materialien, Sammlungen und Themenseiten in einem Aufruf. | Core | Kern (Materialien, Sammlungen, Wikipedia) läuft lokal. WLO-Anteile: Filter `discipline`/`educationalContext` (`ccm:taxonid`, `ccm:educationalcontext`): wo das Profil sie nicht filtern kann (`-default-`), fehlen sie im Schema und ein trotzdem gesendeter Wert wird als `unsupported` gemeldet; Filter `publisher` (`ccm:oeh_publisher_combined`); Facetten über `ccm:oeh_lrt_aggregated`; Medienwort in der Anfrage wird zum Filter `ccm:oeh_lrt_aggregated` abgeleitet (nur bei `mds_oeh`, steuerbar über `DERIVE_RESOURCE_TYPE`, sonst keine Ableitung); Bucket `topicPages` gleicht die oberste Ebene mit der Anfrage ab (`ROOT_COLLECTION_ID`, ohne Wert die Level-0-Sammlungen); `includeCompendium` liest den Kompendiumstext (Inhaltsspeicher `ccm:ai_compendium`, wo das Repository ihn anbietet, sonst `ccm:oeh_collection_compendium_text`); Skill-Katalog der Sammlungen (WLO-Konzept, lokal leer); `includeTextContent` nutzt dieselbe Textkette wie `get_content_text`; der Rückfall auf den Textextraktions-Dienst (WLO) ist optional; Parameter `includeSkillRegistry` und Skill-Katalog der Sammlungen in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `search_content` | Sucht ausschließlich einzelne Materialien — Video, Arbeitsblatt, interaktives Medium. | Core | Filter `discipline`/`educationalContext` (`ccm:taxonid`, `ccm:educationalcontext`): vom Profil nicht angeboten, wo der Metadatensatz (`-default-`) sie nicht als Suchkriterien kennt — sie fehlen im Schema, ein gesendeter Wert wird als `unsupported` gemeldet; Filter `publisher` (`ccm:oeh_publisher_combined`): nur mit Profil-Dimension `publisher`, sonst `unsupported`; `includeTextContent` nutzt dieselbe Textkette wie `get_content_text`; der Rückfall auf den Textextraktions-Dienst (WLO) ist optional |
| `search_collections` | Sucht kuratierte Sammlungen zu einem Thema. | Core | Filter `discipline`/`educationalContext` (`ccm:taxonid`, `ccm:educationalcontext`): vom Profil nicht angeboten, wo der Metadatensatz (`-default-`) sie nicht als Suchkriterien kennt — sie fehlen im Schema, ein gesendeter Wert wird als `unsupported` gemeldet; ohne `parentNodeId` Start an der obersten Ebene: Kinder von `ROOT_COLLECTION_ID`, ohne Wert die öffentlichen Level-0-Sammlungen (lokal „Mathematik“); Parameter `includeSkillRegistry` und Skill-Katalog der Sammlungen in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `search_within_collection` | Durchsucht und filtert die Inhalte innerhalb einer bestimmten Sammlung. | Core | Läuft lokal; die Filter werden über die Kinder der Sammlung geprüft und wurden lokal nur mit `query` getestet; Parameter `skillContext` und Skill-Katalog der Sammlung in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `search_topic_pages` | Findet Themenseiten zu einem Thema, Fach oder einer Bildungsstufe. | Core | Themenseiten sind im edu-sharing-Core definiert (`ccm:page_variant`, `ccm:page_config`, `ccm:page_config_ref` in `ccmodel.xml`, Editor im Frontend); lokal keine Themenseiten angelegt, daher ungetestet; Die Suche gleicht die oberste Ebene (`ROOT_COLLECTION_ID`, ohne Wert die Level-0-Sammlungen) lokal mit der Anfrage ab; Variantensuche über `MDS_ID`; `targetGroup`/`educationalContext` werden lokal gefiltert |
| `search_content_many` | Mehrere Inhaltssuchen in einem Aufruf, je wenige Treffer in Kurzform. | Core | Drei Suchvarianten je Anfrage, ein gemeinsamer Pool von sechs Anfragen, Fristen je Anfrage und Aufruf; Filter nur, wo das Profil sie erlaubt — ein Filter, den `-default-` nicht kennt, landet als `unsupported_filter` in `missing`; eine Lizenzgruppe („OER“) wird abgelehnt |
| `count_content_matches` | Zählt für viele Suchanfragen zugleich, wie viele Inhalte passen. | Core | Eine Suche je Anfrage über `ngsearchword`; Filter nur, wo das Profil sie erlaubt — ein Filter, den `-default-` nicht kennt, landet als `unsupported_filter` in `missing` statt ungefiltert gezählt zu werden |
| `find_content_by_url` | Prüft, ob es zu Web-Adressen schon einen Datensatz gibt. | WLO | Braucht `ccm:wwwurl` als Suchkriterium (Profil `search.sourceUrl`); `-default-` antwortet HTTP 400 (lokal und 12.0-Enterprise gemessen 2026-12-08), daher dort nicht registriert |

### Sammlungen & Stöbern

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `get_collection_contents` | Listet auf, was eine Sammlung enthält — Materialien und Unter-Sammlungen. | Core | Läuft lokal (62 Dateien + 3 Unter-Sammlungen); keine WLO-Abhängigkeit gefunden; Parameter `skillContext` und Skill-Katalog der Sammlung in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `browse_collection_tree` | Navigiert durch die Unterthemen einer Sammlung oder eines Fachportals. | Core | Parameter `subject` sucht den Namen in der obersten Ebene (`ROOT_COLLECTION_ID`, ohne Wert die Level-0-Sammlungen); Der Skill-Katalog der Sammlungen in der Antwort ist WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal leer |
| `list_top_collections` | Zeigt, welche Fächer es gibt — die obersten Fach-Hubs. | WLO | Fachportale sind eine WLO-Struktur: die Kinder von `ROOT_COLLECTION_ID` (WLO: `5e40e372-…`); ohne Wert die Level-0-Sammlungen des Repositorys, die auf WLO nicht die Fachportale sind |
| `get_collection_stats` | Fasst zusammen, woraus eine Sammlung besteht, nach Typ, Fach und Stufe. | Core | Die Aufschlüsselung nach Typ, Fach und Stufe ist lokal leer, solange die Datensätze diese Felder nicht tragen |
| `get_collection_overview` | Zeigt EINE Sammlung auf einen Blick, mit allen Teilen in einem Aufruf. | Core | Teile `collectionText` (Profil `collections.text`) und `skills` (Profil `skills`) nur bei WLO; lokal: Kopf, Pfad, Statistik, Untersammlungen, Inhalte |
| `list_collection_tree` | Listet den Teilbaum unter einer Sammlung flach, mit Pfaden und in Seiten. | Core | `ccm:collection_ordered_position` ist Core (`ccmodel.xml`); Sortierung nach Position und `maxItems=0`-Zählung lokal gemessen 2026-12-08 |

### Details & Verwandtes

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `get_node_details` | Die Detailansicht eines Datensatzes: Titel, Fach, Stufe, Lizenz, Anbieter, Link. | Core | WLO-Metadaten: `ccm:oeh_lrt_aggregated`, `ccm:oeh_collection_compendium_text`, `includeQualityInfo` liest die redaktionellen Qualitätsfelder (`ccm:oeh_quality_*`, `node-quality.ts`), `includeAccessInfo` fünf Zugangs-/Rechtefelder (Kosten, Zugang, Werbung, Barrierefreiheit, OER-Status; `node-access.ts`); `includeTextContent` nutzt dieselbe Textkette wie `get_content_text`; der Rückfall auf den Textextraktions-Dienst (WLO) ist optional; Parameter `skillContext` und Skill-Katalog der Sammlung in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `get_nodes_details` | Dasselbe für mehrere nodeIds parallel, in einem Aufruf. | Core | `includeQualityInfo` (`ccm:oeh_quality_*`) und `includeAccessInfo` (fünf Zugangs-/Rechtefelder) wie bei `get_node_details`; `includeTextContent` nutzt dieselbe Textkette wie `get_content_text`; der Rückfall auf den Textextraktions-Dienst (WLO) ist optional |
| `get_related_content` | Findet ähnliche Materialien zu einem Inhalt. | Core | Sucht mit `ccm:taxonid`/`ccm:educationalcontext` als Kriterien: lokal HTTP 400 bei einer Sammlung als Ausgangsknoten (Metadatensatz `-default-`); ein Material ohne Fach/Stufe liefert 0 Treffer; Parameter `skillContext` und Skill-Katalog der Sammlung in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |
| `get_node_breadcrumb` | Zeigt den Pfad von der Wurzel bis zum Knoten im Themenbaum. | Core | Läuft lokal (Pfad „Mathematik › Algebra“); keine WLO-Abhängigkeit gefunden |
| `get_node_collections` | Zeigt, in welchen Sammlungen ein Material geführt wird. | Core | Der Skill-Katalog der Sammlungen in der Antwort ist WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal leer |

### Volltexte

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `get_content_text` | Der eigentliche Text eines Materials, nicht seine Metadaten. | Core | Text aus dem Repository (`/textContent`) ist Core; für extern verlinktes Material Rückfall auf den Textextraktions-Dienst (`TEXT_EXTRACTION_URL`, WLO-Erweiterung, `source: "external-extraction"`); Qualität hängt am Dienst (extrahierte Seiten können Banner enthalten) |
| `get_collection_text` | Der redaktionelle Kompendiumstext einer oder mehrerer Sammlungen — typischerweise dreiteilig (Weltwissen · Lehrplan-Kompetenzen · Inhaltsvorstellung), der Maßstab für Lückenanalyse und Sachrichtigkeit. Inhaltsverzeichnis immer, mit `query` nur die passenden Absätze. | WLO | Liest den Kompendiumstext aus dem Inhaltsspeicher (`ccm:ai_compendium`), wo das Repository ihn anbietet, sonst aus dem WLO-Feld `ccm:oeh_collection_compendium_text` (Profilblock `collections.text`; nicht im Metadatensatz `mds`); lokal liefert es für Sammlungen „Kein Kompendiumstext hinterlegt"; nicht gegen echte Kompendiumstexte getestet |
| `get_wikipedia_summary` | Wikipedia zu einem Begriff — Anriss oder ganzer Artikel. | Core |  |
| `get_url_text` | Der Text hinter einer beliebigen Web-Adresse (als unsicher deklariert, abschaltbar). | WLO | Holt Text ausschließlich über den Textextraktions-Dienst (`TEXT_EXTRACTION_URL`); als unsicher deklariert, abschaltbar über `DISABLE_UNSAFE_TOOLS` |

### Themenseiten

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `get_topic_page_content` | Rendert eine Themenseite mit ihren Schwimmlinien. | Core | Themenseiten sind im edu-sharing-Core definiert (`ccm:page_variant`, `ccm:page_config`, `ccm:page_config_ref` in `ccmodel.xml`, Editor im Frontend); lokal keine Themenseiten angelegt, daher ungetestet; Einordnung der Varianten stützt sich auf WLO-Messungen (z. B. `variantPreset` aus `ccm:page_variant_config`); Parameter `skillContext` und Skill-Katalog der Sammlung in der Antwort sind WLO (Registry-Dokument, `ccm:oeh_extendedType`); lokal ohne Wirkung |

### Vokabular & Anbieter

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `lookup_vocabulary` | Nennt die gültigen Werte eines Feldes — für Filter (Fach, Bildungsstufe, Inhaltstyp) und für die Qualitätsbewertungen beim Schreiben. | Core | Listet die Vokabulare des aktiven Profils: bei WLO kuratierte Tabellen (Profildaten `profiles/vocabularies/wlo/`, URIs `http://w3id.org/openeduhub/vocabs/…`), bei Standard-edu-sharing ein Snapshot des Metadatensatzes; ein lokales `mds` nutzt andere Werte (`ccm:educationalcontext`: `primary school`, `compulsory education` …; `ccm:taxonid`: Fächersystematik mit 1499 Einträgen, z. B. `020` Arbeitslehre), die WLO-Tabellen passen dort nicht — dort gilt der Snapshot bzw. das Profil |
| `lookup_publishers` | Listet die Anbieter der Inhalte, je mit Anzahl. | WLO | Facette über `ccm:oeh_publisher_combined`; nur mit Profil-Dimension `publisher` registriert, auf Standard-edu-sharing nicht in der Liste (das Feld gibt es im Metadatensatz `mds` nicht, dort heißt es `ccm:lifecyclecontributer_publisher`) |

### Skills

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `search_skill` | Sucht Skills (Inhaltsart „KI-Skill") mit angehängter Anleitung — passend zu einer Aufgabe. | WLO | Filtert nach dem Inhaltstyp `ccm:oeh_extendedType` (`…/contentTypes/ai_skill`); nur registriert, wo das Profil Skills markiert (`skills`); auf Standard-edu-sharing nicht in der Liste |
| `get_skill` | Lädt die Anleitung (SKILL.md) eines Skills zu seiner nodeId. | WLO | Liest die angehängte Datei eines Knotens ohne Typprüfung (lokal getestet: ein Knoten ohne Anleitung liefert „kein Anleitungstext abrufbar"); die Skill-Konvention (`SKILL.md`, Inhaltstyp `ai_skill`) ist WLO-spezifisch |
| `get_skill_registry` | Nennt die Skills, die eine Sammlung freigegeben hat; mit `context` nur die eines Arbeitszusammenhangs samt Anleitung. | WLO | Erkennt das Registry-Dokument über den Inhaltstyp `ccm:oeh_extendedType` (`ai_prompt`); lokal ohne Registry („keine Skill-Registry in den ersten 50 von 62 Dateien"), das Feld gibt es im Metadatensatz `mds` nicht |

Sammlungs-Werkzeuge (`get_collection_contents`, `search_within_collection`,
`get_node_details`, `get_topic_page_content`, `get_related_content`) nehmen
denselben Namen als `skillContext` und liefern Skills und Anleitung gleich mit.
Ein Name, der nicht trifft, liefert alles statt eines Fehlers.

### System

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `auth_status` | Sagt, mit welchen Rechten dieser Server gerade liest. | Core |  |
| `health_check` | Prüft, ob die Repository-API erreichbar ist. | Core | `ok` beruht auf `/rest/_about`; eine gesetzte `ROOT_COLLECTION_ID` wird nur zusätzlich als `rootResolved` gemeldet; ohne Wert `rootNodeId: null`, `rootSource: "level0"` |

### ChatGPT-Wissenskonvention

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `search` | Leichte Belegstellen-Treffer für belegte Antworten. | Core | Nutzt `search_all` mit festen Grenzen (10 Materialien, 5 Sammlungen); lokal getestet, es gelten dieselben WLO-Anteile wie bei `search_all` |
| `fetch` | Der Volltext zu einem Treffer per id. | Core | Läuft lokal; `text` ist bei Materialien ohne gespeicherten Text leer (kein Rückfall auf den Textextraktions-Dienst wie bei `get_content_text`), bei Sammlungen die Beschreibung |

## Kuratierend (23)

### Inhalte

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `create_content` | Legt einen neuen Datensatz an. | Core | WLO-Metadaten: `ccm:oeh_publisher_combined`, `ccm:oeh_lrt`, `ccm:oeh_quality_*` (14 Felder); Im Dienstkonto-Modus Ablage in `INBOX_ID` (nodeId eines Ordners), Standard `-inbox-`; lokal nicht getestet |
| `update_content` | Ändert Metadaten und/oder den Inhalt eines vorhandenen Datensatzes. | Core | WLO-Metadaten: `ccm:oeh_publisher_combined`, `ccm:oeh_lrt`, `ccm:oeh_quality_*` (14 Felder); Lokal getestet (Metadaten); über eine Verknüpfung wird das Original geändert |
| `update_contents` | Ändert die Metadaten vieler Datensätze mit einer Bestätigung; Redaktionsfelder werden vorgeschlagen. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; über eine Verknüpfung wird das Original geändert |
| `submit_content` | Reicht einen Datensatz zur redaktionellen Prüfung ein. | Core | Setzt `ccm:wf_*`-Workflow auf Status `200_tocheck` mit dem Empfänger aus `REVIEW_RECEIVER` (kein Standardwert, ohne ihn abgelehnt; WLO setzt `GROUP_ORG_WLO-Uploadmanager`); lokal meldet das Tool Erfolg, die Gruppe existiert dort vermutlich nicht (nicht geprüft) |
| `submit_contents` | Reicht viele Datensätze mit einer Bestätigung zur redaktionellen Prüfung ein. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; Empfänger wie bei `submit_content` (`REVIEW_RECEIVER`), ohne ihn abgelehnt |
| `attach_fulltext` | Legt einen Volltext im `textContent` eines Datensatzes ohne Datei ab. | Core | `POST …/textContent?mimetype=text/plain`, Rohtext; ersetzt sonst die Datei (gemessen 2026-11-13), deshalb nur an Datensätzen ohne Inhalt; Zurücklesen über `GET …/textContent` |
| `attach_fulltexts` | Legt Volltexte für viele Datensätze mit einer Bestätigung ab. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; je Datensatz die Regeln von `attach_fulltext`, höchstens 3 000 000 Bytes je Aufruf und 64 MiB über alle Pläne hinweg gehalten |
| `delete_content` | Löscht einen Datensatz endgültig. | Core | Lokal getestet; über eine Verknüpfung wird nur die Verknüpfung gelöscht |

### Sammlungen

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `create_collection` | Legt eine neue Sammlung an. | Core | Sammlungstyp per `COLLECTION_TYPE`; Vorgabe `EDITORIAL` bei `mds_oeh`, sonst `default`; lokal mit `default` getestet |
| `create_collection_tree` | Legt einen ganzen Baum von Untersammlungen mit einer Bestätigung an. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; wo das Repository den Baum-Endpunkt anbietet (`treeEndpointAvailable`), jeder neue Teilbaum in einer atomaren Anfrage, sonst Geschwister unter einer Elternsammlung nacheinander (parallel antwortet das Repository mit 500); Reihenfolge der Eingabe wird gesetzt |
| `rename_collection` | Ändert Titel und Beschreibung einer Sammlung. | Core | Baut denselben Body wie `create_collection` (Typ per `COLLECTION_TYPE`); `default` lokal nicht einzeln getestet (Anlegen mit `default` funktioniert) |
| `add_to_collection` | Nimmt ein vorhandenes Material in eine Sammlung auf. | Core | Lokal getestet |
| `add_to_collections` | Nimmt viele Materialien mit einer Bestätigung in Sammlungen auf. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; Vorschlag statt Aufnahme an lesegeschützten Sammlungen, `removeFrom` sortiert um |
| `remove_from_collection` | Nimmt ein Material wieder aus einer Sammlung heraus. | Core | Lokal getestet |
| `remove_from_collections` | Nimmt viele Materialien mit einer Bestätigung aus Sammlungen heraus. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; ein direkt abgelegtes Original wird abgelehnt (`is_original`) |
| `delete_collection` | Löscht eine Sammlung endgültig, samt Untersammlungen. | Core | Lokal getestet (Unter-Sammlungen werden mitgelöscht) |
| `delete_collections` | Löscht viele Sammlungen mit einer Bestätigung, aber nur leere. | Core | Plan in Abschnitten, Fortsetzung mit `continuationToken`; „leer“ wird aus beiden Listen gelesen und vor jedem Löschen erneut geprüft |
| `delete_own_content` | Löscht bis zu 10 eigene Datensätze aus dem persönlichen Bereich. | Core | Nur persönliche Anmeldung; `cm:creator` = Konto aus `-me-`, Primär-Elternknoten = Home (bis 3 Ordner tief), keine Nutzung (`/usage/v1`), `isPublic: false`; Papierkorb (`recycle=true`), danach 404 geprüft |

### b-api-Aufträge (nur mit `BAPI_FLOWS`)

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `start_flow` | Startet einen freigegebenen b-api-Flow. | Core | Über `{REPOSITORY_URL}/rest/bapi`, nur persönliche Anmeldung; Prüfung der Datensätze nur bei `node-metadata-write`; kein eigenes Zurücklesen; ungetestet gegen 12.0 (M1–M4 offen) |
| `list_flows` | Zeigt die freigegebenen Flows. | Core | Schnittmenge aus b-api-Freigabe und `BAPI_FLOWS` |
| `flow_status` | Stand eines eigenen Auftrags. | Core | Zuordnung Auftrag → Person im Speicher |
| `cancel_flow` | Bricht einen eigenen Auftrag ab. | Core | Ohne Bestätigung |

### Themenseiten & Kompendium

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `update_collection_text` | Schreibt oder ersetzt den Kompendialtext einer Sammlung. | WLO | Schreibt in den Inhaltsspeicher `ccm:ai_compendium`, wo das Repository ihn anbietet, sonst in das WLO-Feld `ccm:oeh_collection_compendium_text`; Entfernen leert beide; lokal nicht getestet |
| `set_topic_page` | Legt fest, welche Variante eine Themenseite öffentlich rendert. | Core | Themenseiten sind im edu-sharing-Core definiert (`ccm:page_variant`, `ccm:page_config`, `ccm:page_config_ref` in `ccmodel.xml`, Editor im Frontend); lokal keine Themenseiten angelegt, daher ungetestet; Schreibt `default` in `ccm:page_config`; das Repository prüft den Wert nicht, daher nur lokale Prüfungen im Tool |

### Vorschläge

| Tool | Funktion | Core / WLO | Notes |
|---|---|---|---|
| `suggest_metadata` | Schlägt Metadaten vor, ohne den Datensatz zu ändern. | Core | Endpunkt `/suggestions/v1` ist Core (`SuggestionsApi`); lokal getestet (Vorschlag anlegen, auflisten). Feldliste enthält WLO-Felder: `publisher` (`ccm:oeh_publisher_combined`), `contentType` (`ccm:oeh_lrt`) und die `quality*`-Felder (`ccm:oeh_quality_*`); Herkunftsmarke der Vorschläge ist `wlo-mcp`; ohne Schreibrechte auf dem Datensatz schlägt das Entscheiden fehl (HTTP 403 beim Ablehnen) |
| `list_suggestions` | Zeigt die hinterlegten Vorschläge zu einem Datensatz mit Begründung und Status. | Core | Endpunkt `/suggestions/v1` ist Core; lokal getestet; ohne Anmeldung nicht nutzbar (Aufruf wird abgelehnt) |
| `decide_suggestion` | Nimmt einen Vorschlag an oder lehnt ihn ab. | Core | Endpunkt `/suggestions/v1` ist Core; lokal getestet (annehmen und ablehnen); schreibt über die Verknüpfung in das Original; braucht Schreibrechte auf dem Datensatz (sonst HTTP 403 bzw. vom Repository verworfener Wert); schreibbare Felder siehe `suggest_metadata` |
