/**
 * services/bapi/node-metadata-write.ts – what is checked before the b-api flow
 * that generates a record's metadata may be offered for approval.
 *
 * The flow is known to this server by its name only so that its inputs can be
 * checked; whether it may run here at all is the operator's `BAPI_FLOWS`,
 * like every other flow. It REPLACES title, description, keywords, language,
 * subject, level, audience and resource type of every node it is given, each
 * change a new version (its own description, read 2026-11-17). So the preview
 * states that, and the ids are checked first, as the person who asks:
 *
 *   - 1–50 ids, none twice (a caller splits larger sets);
 *   - each a record (`ccm:io`) — not a collection, not a folder;
 *   - not a reference inside a collection: the flow would write onto the copy
 *     and the original stays as it was (the rule "metadata goes to the
 *     original", which a flow that takes ids cannot follow — so the id is
 *     refused);
 *   - writable for the person (`access` names `Write`).
 *
 * A read that did not answer is not a "no": such an id is reported as
 * unchecked, and the whole set is `upstream_error`, worth trying again.
 */

import { mapPool } from '../../server/concurrency.js';
import { isCollectionNode, isRecordNode, isReferenceNode } from '../../nodes/node-kind.js';
import { nodeTitle } from '../../nodes/node-match.js';
import { readNodeMetadata } from '../../repo/repo-node.js';
import { sanitizeText } from '../../text/text-sanitize.js';

/** The flow whose inputs this module checks. Not released by naming it here — only by `BAPI_FLOWS`. */
export const NODE_METADATA_WRITE = 'edusharing.chatbot/node-metadata-write';
export const MAX_NODES = 50;
export const LANGUAGES = ['de', 'en'] as const;
const READ_POOL = 6;

export type NodeProblem = 'not_found' | 'not_readable' | 'not_a_record' | 'is_reference' | 'not_writable' | 'unchecked';
export interface CheckedNode { nodeId: string; title: string }

export type NodeCheck =
  | { ok: true; nodes: CheckedNode[]; language: 'de' | 'en' }
  | { ok: false; reason: 'bad_inputs' | 'upstream_error'; problems: Array<{ nodeId: string; problem: NodeProblem }>; message: string };

/** Shape of the inputs: `{node_ids: string[1..50], language?: "de"|"en"}`, nothing else. */
export function parseInputs(inputs: Record<string, unknown>):
  { ok: true; ids: string[]; language: 'de' | 'en' } | { ok: false; message: string } {
  const extra = Object.keys(inputs).filter(k => k !== 'node_ids' && k !== 'language');
  if (extra.length) return { ok: false, message: `Unbekannte Eingaben: ${extra.map(k => sanitizeText(k)).join(', ')}.` };
  const raw = inputs['node_ids'];
  if (!Array.isArray(raw) || raw.some(id => typeof id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(id))) {
    return { ok: false, message: 'node_ids muss eine Liste von nodeIds sein.' };
  }
  const ids = raw as string[];
  if (ids.length < 1 || ids.length > MAX_NODES) return { ok: false, message: `node_ids: 1 bis ${MAX_NODES} nodeIds je Auftrag.` };
  if (new Set(ids).size !== ids.length) return { ok: false, message: 'node_ids enthält eine nodeId doppelt.' };
  const language = inputs['language'] ?? 'de';
  if (language !== 'de' && language !== 'en') return { ok: false, message: 'language: nur "de" oder "en".' };
  return { ok: true, ids, language };
}

type Checked = { nodeId: string; problem: NodeProblem } | { nodeId: string; title: string };

async function checkOne(nodeId: string): Promise<Checked> {
  try {
    const { node, status } = await readNodeMetadata(nodeId, ['cclom:title', 'cm:title', 'cm:name']);
    if (!node) {
      const problem: NodeProblem = status === 404 ? 'not_found' : status === 401 || status === 403 ? 'not_readable' : 'unchecked';
      return { nodeId, problem };
    }
    if (!isRecordNode(node) || isCollectionNode(node)) return { nodeId, problem: 'not_a_record' };
    if (isReferenceNode(node, nodeId)) return { nodeId, problem: 'is_reference' };
    if (!Array.isArray(node.access)) return { nodeId, problem: 'unchecked' };
    if (!node.access.includes('Write')) return { nodeId, problem: 'not_writable' };
    return { nodeId, title: sanitizeText(nodeTitle(node)) };
  } catch {
    return { nodeId, problem: 'unchecked' };
  }
}

/** Read every id as the person and say which may be handed to the flow. */
export async function checkNodes(ids: string[], language: 'de' | 'en'): Promise<NodeCheck> {
  const checked = await mapPool(ids, READ_POOL, checkOne);
  // A slot without an answer (`mapPool` leaves null) is unchecked — never silently dropped.
  const results = checked.map((c, i): Checked => c ?? { nodeId: ids[i]!, problem: 'unchecked' });
  const problems = results.flatMap(c => ('problem' in c ? [{ nodeId: c.nodeId, problem: c.problem }] : []));
  if (problems.length) {
    const upstream = problems.every(p => p.problem === 'unchecked');
    return {
      ok: false, reason: upstream ? 'upstream_error' : 'bad_inputs', problems,
      message: upstream
        ? 'Die Datensätze konnten gerade nicht geprüft werden (keine Antwort des Repositorys). Es wurde nichts gestartet; bitte erneut versuchen.'
        : 'Nicht jeder Datensatz kann an den Auftrag gehen. Es wurde nichts gestartet.',
    };
  }
  const nodes = results.flatMap(c => ('title' in c ? [{ nodeId: c.nodeId, title: c.title }] : []));
  return { ok: true, nodes, language };
}

/** What the person approves, in one sentence (the preview names every record beside it). */
export function overwriteSentence(count: number): string {
  return 'Überschreibt Titel, Beschreibung, Schlagworte, Fach, Bildungsstufe, Zielgruppe, Ressourcentyp und Sprache '
    + `${count === 1 ? 'dieses Materials' : `dieser ${count} Materialien`} mit vom Metadaten-Agenten erzeugten Werten; `
    + 'jede Änderung legt eine neue Version an. Was der Auftrag schreibt, liest dieser Server nicht selbst zurück — '
    + 'den Bericht liefert flow_status.';
}
