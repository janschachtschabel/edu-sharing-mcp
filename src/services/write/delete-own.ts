/**
 * services/write/delete-own.ts – delete the person's OWN records, and only those.
 *
 * `delete_content` deletes whatever the login may delete — for an editorial
 * account far more than its own uploads. This deletes a record only when the
 * SERVER finds, in the preview and again right before the delete:
 *
 * - it is a record (`ccm:io`), not a collection, a folder or a collection's
 *   reference;
 * - its `cm:creator` is this login's account (measured 2026-11-20 on staging:
 *   the creator is the authority `-me-` reports; `cm:owner` is not), compared
 *   without case, as the repository's account names are;
 * - its primary parent is the person's home folder, or a plain folder there (a
 *   `ccm:map` without the collection aspect), up to `HOME_FOLDER_DEPTH`
 *   folders deep;
 * - it has no usage (`/usage/v1`: a reference into a collection, a course, an
 *   app) — a record in the home may still be referenced from a collection, and
 *   that reference does not change its primary parent (measured);
 * - it is not public — and only an explicit `isPublic: false` says so.
 *
 * The first condition not met is the node's code, and the node stays — an
 * answer per node, not a failure of the call. What cannot be found out keeps
 * the node too (`not_checked`): "not used" and "own" are decided by reading,
 * never by a missing answer. One function (`checkOwnDeletable`) decides for
 * the preview and for the delete, so the two cannot drift apart.
 */

import { readOwnArea, type OwnArea } from '../../auth/identity.js';
import { isCollectionNode, isRecordNode, isReferenceNode } from '../../nodes/node-kind.js';
import { nodeTitle } from '../../nodes/node-match.js';
import { quotedTitle } from '../../nodes/formatter.js';
import { isRefusalStatus, readNodeMetadata, readNodeUsageCount } from '../../repo/repo-node.js';
import { wroteNothing } from '../../repo/upstream-error.js';
import { mapPool } from '../../server/concurrency.js';
import { log } from '../../server/logger.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import { failureStatus, writeFailureFields } from '../failure-code.js';
import { deleteContentNode } from './nodes-lifecycle.js';
import { confirmDeleted } from './verify.js';

/** A handful of the person's own files per call — deliberately not a mass delete. */
export const OWN_DELETE_MAX = 10;
/** Folders between a record and the home that still count as "in the home". */
const HOME_FOLDER_DEPTH = 3;
const READ_POOL = 4;
const PROPS = ['cm:creator', 'virtual:primaryparent_nodeid', 'cclom:title', 'cm:title', 'cm:name'];

export type KeepCode =
  | 'not_found' | 'is_a_collection' | 'is_a_folder' | 'not_a_record' | 'is_reference'
  | 'not_own' | 'not_in_home' | 'in_use' | 'is_public' | 'not_checked';

export type Verdict =
  | { kind: 'ok'; title: string }
  | { kind: 'keep'; code: KeepCode; title: string }
  /** Not there (404), or refused to this login (`refused`) — only a 404 proves a delete. */
  | { kind: 'gone'; refused: boolean }
  | { kind: 'unknown'; title: string };

/** First value of a property. */
function first(props: Record<string, string[] | undefined> | undefined, key: string): string | undefined {
  return props?.[key]?.[0];
}

/** Is `parent` the home, or a plain folder that leads there? `null` = a folder on the way was not readable. */
async function inHome(parent: string | undefined, home: string): Promise<boolean | null> {
  let at = parent;
  for (let depth = 0; at; depth++) {
    if (at === home) return true;
    // Past the cap nothing more is read: deeper is not the home.
    if (depth >= HOME_FOLDER_DEPTH) return false;
    const folder = await readNodeMetadata(at, ['virtual:primaryparent_nodeid']).catch(() => ({ node: null, status: 0 }));
    if (!folder.node) return isRefusalStatus(folder.status) ? false : null;
    // Only a plain folder leads on: a collection on the way is a collection's
    // content, not the person's own area.
    if (folder.node.type !== 'ccm:map' || isCollectionNode(folder.node)) return false;
    at = first(folder.node.properties, 'virtual:primaryparent_nodeid');
  }
  return false;
}

/**
 * The one decision, for the preview and again right before the delete. The
 * conditions are checked in the order of the module head; the first one not
 * met is the code.
 */
export async function checkOwnDeletable(nodeId: string, own: OwnArea): Promise<Verdict> {
  const read = await readNodeMetadata(nodeId, PROPS).catch(() => ({ node: null, status: 0 }));
  const node = read.node;
  if (!node) {
    if (read.status === 404) return { kind: 'gone', refused: false };
    if (isRefusalStatus(read.status)) return { kind: 'gone', refused: true };
    return { kind: 'unknown', title: nodeId };
  }
  const title = sanitizeText(nodeTitle(node) || nodeId);
  const keep = (code: KeepCode): Verdict => ({ kind: 'keep', code, title });
  if (!isRecordNode(node)) {
    if (isCollectionNode(node)) return keep('is_a_collection');
    return keep(node.type === 'ccm:map' ? 'is_a_folder' : 'not_a_record');
  }
  if (isReferenceNode(node, nodeId)) return keep('is_reference');
  if ((first(node.properties, 'cm:creator') ?? '').trim().toLowerCase() !== own.account) return keep('not_own');
  const home = await inHome(first(node.properties, 'virtual:primaryparent_nodeid'), own.home);
  if (home === null) return { kind: 'unknown', title };
  if (!home) return keep('not_in_home');
  const usages = await readNodeUsageCount(nodeId);
  if (usages === null) return { kind: 'unknown', title };
  if (usages > 0) return keep('in_use');
  if (node.isPublic === true) return keep('is_public');
  // A missing field decides nothing: the node stays.
  if (node.isPublic !== false) return { kind: 'unknown', title };
  return { kind: 'ok', title };
}

export interface OwnItem {
  nodeId: string;
  title: string;
  /** Why the node stays; absent for a node that will be deleted. */
  kept?: KeepCode;
}

/**
 * Who is asking, and every named node's verdict. `null` when who is asking or
 * their home cannot be found out — then nothing is decided at all.
 */
export async function resolveOwnDeletions(ids: string[]): Promise<{ own: OwnArea; items: OwnItem[] } | null> {
  const own = await readOwnArea();
  if (!own) return null;
  const verdicts = await mapPool(ids, READ_POOL, id => checkOwnDeletable(id, own));
  const items = ids.map((nodeId, i): OwnItem => {
    const v = verdicts[i] ?? { kind: 'unknown' as const, title: nodeId };
    if (v.kind === 'gone') return { nodeId, title: nodeId, kept: 'not_found' };
    if (v.kind === 'keep') return { nodeId, title: v.title, kept: v.code };
    if (v.kind === 'unknown') return { nodeId, title: v.title, kept: 'not_checked' };
    return { nodeId, title: v.title };
  });
  return { own, items };
}

/** What the person is told a code means — in the preview and in the answer. */
export const KEEP_TEXT: Readonly<Record<KeepCode, string>> = {
  not_found: 'nicht gefunden oder nicht lesbar',
  is_a_collection: 'ist eine Sammlung, kein Datensatz',
  is_a_folder: 'ist ein Ordner, kein Datensatz',
  not_a_record: 'ist kein Datensatz',
  is_reference: 'ist eine Verknüpfung in einer Sammlung, nicht der Datensatz selbst',
  not_own: 'nicht von dieser Anmeldung angelegt',
  not_in_home: 'liegt nicht im persönlichen Bereich',
  in_use: 'wird verwendet (etwa in einer Sammlung)',
  is_public: 'ist öffentlich',
  not_checked: 'ließ sich gerade nicht prüfen',
};

/**
 * The preview line of one node — part of what the key authorises. The id
 * first, the title after it through `quotedTitle`: a title is the
 * repository's text, and a quote mark in it must not forge a second verdict.
 */
export function ownDeleteLine(item: OwnItem): string {
  return `${item.nodeId} ${quotedTitle(item.title)}: ${item.kept ? `bleibt — ${KEEP_TEXT[item.kept]}` : 'wird gelöscht'}`;
}

export type OwnDeleteResult =
  | { nodeId: string; status: 'deleted' }
  | { nodeId: string; status: 'kept'; code: KeepCode }
  /** The repository refused the delete (4xx): nothing happened. */
  | { nodeId: string; status: 'failed'; code: string; outcomeOpen: false; detail: string }
  /** Sent, and whether it took effect is not known. */
  | { nodeId: string; status: 'unverified'; outcomeOpen: true; detail: string };

/**
 * The conditions again, right before the delete; then the delete and the look
 * that proves it. Only a 404 after a delete WE sent is a deletion — a refused
 * look, a record still readable after a 5xx, or no answer leaves it open.
 */
export async function deleteOwn(nodeId: string, own: OwnArea): Promise<OwnDeleteResult> {
  const verdict = await checkOwnDeletable(nodeId, own);
  if (verdict.kind === 'gone') return { nodeId, status: 'kept', code: 'not_found' };
  if (verdict.kind === 'unknown') return { nodeId, status: 'kept', code: 'not_checked' };
  if (verdict.kind === 'keep') return { nodeId, status: 'kept', code: verdict.code };

  try {
    const outcome = await deleteContentNode(nodeId);
    if (outcome.status === 'ok') return { nodeId, status: 'deleted' };
    if (outcome.status === 'failed') {
      log.warn('own delete refused or failed', { nodeId, detail: outcome.detail });
      const status = failureStatus(new Error(outcome.detail));
      if (status !== null && wroteNothing(status)) {
        return { nodeId, status: 'failed', code: writeFailureFields(new Error(outcome.detail)).code,
          outcomeOpen: false, detail: outcome.detail };
      }
      // A 5xx or 429 may come after the work: look again before saying anything.
      const look = await confirmDeleted(nodeId);
      if (look.status === 'ok') return { nodeId, status: 'deleted' };
      return { nodeId, status: 'unverified', outcomeOpen: true, detail: outcome.detail };
    }
    return { nodeId, status: 'unverified', outcomeOpen: true, detail: outcome.detail };
  } catch (err) {
    const fields = writeFailureFields(err);
    const detail = err instanceof Error ? err.message : String(err);
    log.warn('own delete failed', { nodeId, error: detail });
    if (!fields.outcomeOpen) return { nodeId, status: 'failed', code: fields.code, outcomeOpen: false, detail };
    return { nodeId, status: 'unverified', outcomeOpen: true, detail };
  }
}
