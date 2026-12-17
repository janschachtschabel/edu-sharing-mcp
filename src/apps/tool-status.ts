/**
 * apps/tool-status.ts – Per-tool invocation status strings (ChatGPT UX polish).
 *
 * ChatGPT shows a short label while a tool runs and after it finishes, read from
 * the OpenAI-extension `_meta` keys `openai/toolInvocation/invoking` and
 * `openai/toolInvocation/invoked` (each ≤ 64 chars; no MCP-standard equivalent).
 * They are stamped onto every tool by name via `applyReadOnlyToolDefaults`
 * (`tool-defaults.ts`), so the copy lives in one readable table here.
 *
 * German copy, matching the widget and launcher copy; the repositories this
 * server targets serve German-speaking audiences. A host that is not ChatGPT
 * ignores these `openai/*` keys.
 */

import { REPOSITORY_NAME } from '../server/server-identity.js';

/** Max length the Apps-SDK allows for each status string. */
export const TOOL_STATUS_MAX = 64;

interface ToolStatus {
  invoking: string;
  invoked: string;
}

/**
 * The status line of a repository-wide search, naming the repository. A name
 * too long for the status budget falls back to the generic word, so the line is
 * never cut mid-name.
 */
export function searchingStatus(name: string = REPOSITORY_NAME): string {
  const named = `${name} wird durchsucht…`;
  return named.length <= TOOL_STATUS_MAX ? named : 'Repository wird durchsucht…';
}

/** Tool name → {invoking, invoked}. Keep each string ≤ TOOL_STATUS_MAX. */
export const TOOL_STATUS: Readonly<Record<string, ToolStatus>> = {
  search_all: { invoking: searchingStatus(), invoked: 'Ergebnisse bereit' },
  search_content: { invoking: 'Inhalte werden gesucht…', invoked: 'Inhalte gefunden' },
  search_collections: { invoking: 'Sammlungen werden gesucht…', invoked: 'Sammlungen gefunden' },
  search_within_collection: { invoking: 'Sammlung wird durchsucht…', invoked: 'Ergebnisse bereit' },
  search_topic_pages: { invoking: 'Themenseiten werden gesucht…', invoked: 'Themenseiten gefunden' },
  get_collection_contents: { invoking: 'Sammlung wird geladen…', invoked: 'Sammlung geladen' },
  list_top_collections: { invoking: 'Sammlungen der obersten Ebene werden geladen…', invoked: 'Sammlungen geladen' },
  browse_collection_tree: { invoking: 'Sammlung wird geöffnet…', invoked: 'Geladen' },
  get_topic_page_content: { invoking: 'Themenseite wird geladen…', invoked: 'Themenseite geladen' },
  get_node_details: { invoking: 'Details werden geladen…', invoked: 'Details geladen' },
  get_nodes_details: { invoking: 'Details werden geladen…', invoked: 'Details geladen' },
  get_related_content: { invoking: 'Verwandte Inhalte werden gesucht…', invoked: 'Verwandte Inhalte gefunden' },
  get_node_breadcrumb: { invoking: 'Pfad wird ermittelt…', invoked: 'Pfad ermittelt' },
  get_node_collections: { invoking: 'Sammlungen werden ermittelt…', invoked: 'Sammlungen ermittelt' },
  get_collection_stats: { invoking: 'Statistik wird berechnet…', invoked: 'Statistik bereit' },
  get_collection_overview: { invoking: 'Sammlungsübersicht wird geladen…', invoked: 'Sammlungsübersicht geladen' },
  list_collection_tree: { invoking: 'Sammlungsbaum wird gelesen…', invoked: 'Sammlungsbaum gelesen' },
  search_content_many: { invoking: 'Mehrere Suchen laufen…', invoked: 'Suchen abgeschlossen' },
  count_content_matches: { invoking: 'Treffer werden gezählt…', invoked: 'Treffer gezählt' },
  find_content_by_url: { invoking: 'Adressen werden geprüft…', invoked: 'Adressen geprüft' },
  lookup_vocabulary: { invoking: 'Vokabular wird geladen…', invoked: 'Vokabular geladen' },
  lookup_publishers: { invoking: 'Anbieter werden ermittelt…', invoked: 'Anbieter ermittelt' },
  get_collection_text: { invoking: 'Sammlungstext wird geladen…', invoked: 'Text geladen' },
  get_content_text: { invoking: 'Volltext wird geladen…', invoked: 'Volltext geladen' },
  get_url_text: { invoking: 'Webseite wird gelesen…', invoked: 'Webseitentext bereit' },
  get_wikipedia_summary: { invoking: 'Wikipedia wird abgefragt…', invoked: 'Zusammenfassung bereit' },
  search_skill: { invoking: 'Skills werden gesucht…', invoked: 'Skills gefunden' },
  get_skill: { invoking: 'Skill-Anleitung wird geladen…', invoked: 'Skill-Anleitung bereit' },
  get_skill_registry: { invoking: 'Skill-Registry wird gelesen…', invoked: 'Skill-Registry bereit' },
  get_skill_for_task: { invoking: 'Passender Skill wird gesucht…', invoked: 'Skill-Anleitung bereit' },
  auth_status: { invoking: 'Anmeldestatus wird geprüft…', invoked: 'Anmeldestatus geprüft' },
  health_check: { invoking: 'Verbindung wird geprüft…', invoked: 'Status geprüft' },
  search: { invoking: searchingStatus(), invoked: 'Ergebnisse bereit' },
  fetch: { invoking: 'Inhalt wird geladen…', invoked: 'Inhalt geladen' },

  // The curation tools. They have been listed for every caller since
  // 2026-08-05, so their status copy is no longer optional.
  //
  // Deliberately non-committal about the outcome: each of these is two-step, so
  // the FIRST call only produces a preview and writes nothing. "Gespeichert"
  // would be a lie on that call — and the second call may still report that the
  // repository dropped the value. What actually landed is in the reply text.
  update_content: { invoking: 'Änderung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  update_contents: { invoking: 'Änderungen werden vorbereitet…', invoked: 'Ergebnis liegt vor' },
  create_content: { invoking: 'Inhalt wird angelegt…', invoked: 'Ergebnis liegt vor' },
  submit_content: { invoking: 'Einreichung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  submit_contents: { invoking: 'Einreichungen werden vorbereitet…', invoked: 'Ergebnis liegt vor' },
  attach_fulltext: { invoking: 'Volltext wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  attach_fulltexts: { invoking: 'Volltexte werden vorbereitet…', invoked: 'Ergebnis liegt vor' },
  create_collection: { invoking: 'Sammlung wird angelegt…', invoked: 'Ergebnis liegt vor' },
  rename_collection: { invoking: 'Sammlung wird umbenannt…', invoked: 'Ergebnis liegt vor' },
  create_collection_tree: { invoking: 'Sammlungsbaum wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  add_to_collection: { invoking: 'Material wird eingeordnet…', invoked: 'Ergebnis liegt vor' },
  add_to_collections: { invoking: 'Materialien werden eingeordnet…', invoked: 'Ergebnis liegt vor' },
  remove_from_collection: { invoking: 'Material wird herausgenommen…', invoked: 'Ergebnis liegt vor' },
  remove_from_collections: { invoking: 'Materialien werden herausgenommen…', invoked: 'Ergebnis liegt vor' },
  update_collection_text: { invoking: 'Sammlungstext wird bearbeitet…', invoked: 'Ergebnis liegt vor' },
  set_topic_page: { invoking: 'Themenseiten-Variante wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  suggest_metadata: { invoking: 'Vorschlag wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  list_suggestions: { invoking: 'Vorschläge werden geladen…', invoked: 'Vorschläge geladen' },
  decide_suggestion: { invoking: 'Vorschlag wird entschieden…', invoked: 'Ergebnis liegt vor' },
  delete_content: { invoking: 'Löschung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  delete_collection: { invoking: 'Löschung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  delete_collections: { invoking: 'Löschung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  delete_own_content: { invoking: 'Löschung wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  start_flow: { invoking: 'Auftrag wird vorbereitet…', invoked: 'Ergebnis liegt vor' },
  list_flows: { invoking: 'Aufträge werden abgefragt…', invoked: 'Aufträge geladen' },
  flow_status: { invoking: 'Stand wird abgefragt…', invoked: 'Stand liegt vor' },
  cancel_flow: { invoking: 'Auftrag wird abgebrochen…', invoked: 'Ergebnis liegt vor' },
};

/**
 * The `_meta` status keys for a tool, or `{}` when the tool has no entry (so the
 * caller can spread it unconditionally).
 */
export function toolStatusMeta(name: string): Record<string, string> {
  const status = TOOL_STATUS[name];
  if (!status) return {};
  return {
    'openai/toolInvocation/invoking': status.invoking,
    'openai/toolInvocation/invoked': status.invoked,
  };
}
