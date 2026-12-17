/**
 * tools/curation/curation-delete-own.ts – delete_own_content.
 *
 * A tool of its own, not a mode of `delete_content`: a client allows tools by
 * NAME, and a client that keeps the general deletion out of its flows can
 * still offer this one, which can reach nothing but the person's own,
 * unused, private records. The rules live in `services/write/delete-own.ts`.
 *
 * One confirmation covers every node the preview lists: the change set carries
 * one line per node (`items`), and the key is bound to all of them. Between
 * preview and confirmation the verdicts are read again; a node whose verdict
 * changed makes the key not fit, so nothing is deleted that the preview did
 * not name as deleted.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { currentCredential } from '../../auth/credential.js';
import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import {
  KEEP_TEXT, OWN_DELETE_MAX, deleteOwn, ownDeleteLine, resolveOwnDeletions, type OwnDeleteResult, type OwnItem,
} from '../../services/write/delete-own.js';
import { mapPool } from '../../server/concurrency.js';
import { quotedTitle } from '../../nodes/formatter.js';
import {
  confirmOrExplain, errorText, previewReply, registerCurationTool, timeoutOrError, type WriteAuthChallenge,
} from './curation-shared.js';
import { toolText } from '../tool-text.js';

const TOOL = 'delete_own_content';
const DELETE_POOL = 4;

const OWN_ONLY = 'Eigene Inhalte löschen geht nur mit der eigenen Anmeldung — nicht über ein gemeinsames Konto, '
  + 'für das es kein „eigen“ gibt. Es wurde nichts gelöscht.';

/** Said in the preview, and never contradicted afterwards. */
const NO_WAY_BACK = 'Das lässt sich über dieses Werkzeug nicht rückgängig machen. Ob das Repository eine Archivkopie '
  + 'behält, ist ungeprüft — bitte davon ausgehen, dass die Löschung endgültig ist.';

const RESULT_TEXT: Record<OwnDeleteResult['status'], string> = {
  deleted: 'gelöscht',
  kept: 'bleibt bestehen',
  failed: 'vom Repository abgelehnt, nichts gelöscht',
  unverified: 'offen — Ausgang unbekannt, bitte prüfen',
};

function resultLine(r: OwnDeleteResult, title: string): string {
  const why = r.status === 'kept' ? ` — ${KEEP_TEXT[r.code]}` : '';
  return `- ${r.nodeId} ${quotedTitle(title)}: ${RESULT_TEXT[r.status]}${why}`;
}

/** The structured form of one node's outcome. */
function itemOf(r: OwnDeleteResult): Record<string, unknown> {
  return {
    nodeId: r.nodeId, status: r.status,
    ...('code' in r ? { code: r.code } : {}),
    ...('outcomeOpen' in r ? { outcomeOpen: r.outcomeOpen } : {}),
  };
}

export function registerCurationDeleteOwnTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'delete_own_content',
    title: toolText('delete_own_content.title'),
    description: toolText('delete_own_content.description', { max: OWN_DELETE_MAX }),
    inputSchema: {
      nodeIds: z.array(z.string().min(1).max(200)).min(1).max(OWN_DELETE_MAX)
        .describe(toolText('delete_own_content.param.nodeIds')),
      confirmToken: z.string().max(200).optional().describe(toolText('delete_own_content.param.confirmToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    handler: async (params) => {
      try {
        requireWrite();
        // The write gate may let the shared service account through
        // (`ALLOW_SERVICE_WRITES`); "own" still has no meaning for it.
        if (currentCredential()?.source !== 'user') {
          return {
            ...errorText('auth_required', OWN_ONLY, { reason: 'personal_login_required' }),
            _meta: { 'mcp/www_authenticate': [challenge] },
          };
        }
        // Sorted once: the preview's lines are part of the fingerprint, and the
        // order the caller named them in must not decide the key.
        const ids = [...new Set((params['nodeIds'] as string[]).map(id => id.trim()))].sort();
        const resolved = await resolveOwnDeletions(ids);
        if (!resolved) {
          return errorText('upstream_error', 'Wer angemeldet ist oder wo der persönliche Bereich liegt, ließ sich gerade '
            + 'nicht lesen. Es wurde nichts gelöscht; bitte später erneut versuchen.');
        }
        const { own, items } = resolved;
        const candidates = items.filter(i => !i.kept);
        if (!candidates.length) return nothingDeletable(items);

        const keptCount = items.length - candidates.length;
        const cs = buildChangeSet(TOOL, 'content', {}, {}, {
          destructive: true,
          action: `Löscht ${candidates.length} eigene ${candidates.length === 1 ? 'Datensatz' : 'Datensätze'}`
            + (keptCount ? `; ${keptCount} ${keptCount === 1 ? 'bleibt' : 'bleiben'} bestehen` : '')
            + '. Unmittelbar vor dem Löschen wird jede Bedingung noch einmal geprüft:',
          items: items.map(ownDeleteLine),
        });
        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) return previewReply(cs, 'Zum Löschen bitte bestätigen.', [NO_WAY_BACK]);
        const notConfirmed = confirmOrExplain(token, cs);
        if (notConfirmed) return notConfirmed;

        const deleted = await mapPool(candidates, DELETE_POOL, i => deleteOwn(i.nodeId, own));
        const byId = new Map(candidates.map((c, i) => [c.nodeId, deleted[i] ?? {
          nodeId: c.nodeId, status: 'unverified' as const, outcomeOpen: true as const, detail: 'keine Antwort',
        }]));
        const results = items.map((i): OwnDeleteResult =>
          i.kept ? { nodeId: i.nodeId, status: 'kept', code: i.kept } : byId.get(i.nodeId)!);
        const titles = new Map(items.map(i => [i.nodeId, i.title]));
        const count = results.filter(r => r.status === 'deleted').length;
        const open = results.filter(r => r.status === 'unverified').length;
        const head = `Eigene Inhalte löschen: ${count} von ${candidates.length} gelöscht`
          + (open ? `, ${open} offen — bitte im Repository nachsehen, bevor erneut gelöscht wird` : '') + '.';
        return {
          content: [{ type: 'text' as const, text: [head, ...results.map(r => resultLine(r, titles.get(r.nodeId) ?? r.nodeId))].join('\n') }],
          structuredContent: { items: results.map(itemOf) },
        };
      } catch (err) {
        return timeoutOrError('Eigene Inhalte konnten nicht gelöscht werden', err,
          'Ob schon Datensätze gelöscht wurden, ist offen');
      }
    },
  });
}

/**
 * Nothing to approve. An answer, not an error: each node says why it stays.
 * What could not be checked is said as such — "not reachable" is not "not
 * deletable".
 */
function nothingDeletable(items: OwnItem[]) {
  const unchecked = items.filter(i => i.kept === 'not_checked').length;
  const head = unchecked
    ? `${unchecked} von ${items.length} Knoten ${unchecked === 1 ? 'ließ' : 'ließen'} sich gerade nicht prüfen — es wurde `
      + 'nichts gelöscht; bitte später erneut versuchen.'
    : `Keiner der ${items.length} Knoten ist löschbar — es wurde nichts gelöscht.`;
  return {
    content: [{ type: 'text' as const, text: [head, ...items.map(i => `- ${ownDeleteLine(i)}`)].join('\n') }],
    structuredContent: { items: items.map(i => ({ nodeId: i.nodeId, status: 'kept', code: i.kept })) },
  };
}
