/**
 * tools/curation/curation-delete-empty.ts – delete_collections.
 *
 * Many collections under ONE approval — but only those that are EMPTY. The
 * rules live in `services/write/delete-empty-plan.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import {
  DELETE_EMPTY_MAX, deleteEmptyStep, deleteLine, resolveDeletions, type DeleteItem,
} from '../../services/write/delete-empty-plan.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import type { ToolResult } from '../../apps/register.js';
import { previewReply, rejectionReply, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { quotedTitle } from '../../nodes/formatter.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { toolText } from '../tool-text.js';

const KIND = 'delete-empty-collections';

const STATUS_LABEL: Record<string, string> = {
  deleted: 'gelöscht', not_empty: 'nicht leer — bleibt bestehen', unverified: 'offen — nicht bestätigt',
  failed: 'nicht gelöscht', pending: 'offen',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL);

function answer(plan: StoredPlan<DeleteItem>, report: PlanReport): ToolResult {
  return planReply('Löschen leerer Sammlungen:', report, plan.expiresAt, plan.items.map(i => ({
    id: { nodeId: i.nodeId },
    text: quotedTitle(i.title),
    state: plan.state.get(i.key)!,
  })), label, 'items');
}

export function registerCurationDeleteEmptyTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'delete_collections',
    title: toolText('delete_collections.title'),
    description: toolText('delete_collections.description', { max: String(DELETE_EMPTY_MAX) }),
    inputSchema: {
      nodeIds: z.array(z.string().min(1).max(200)).min(1).max(DELETE_EMPTY_MAX).describe(toolText('delete_collections.param.nodeIds')),
      confirmToken: z.string().max(200).optional().describe(toolText('delete_collections.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('delete_collections.param.continuationToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      // Sorted once: the preview's lines are part of the fingerprint, and the
      // order the caller named the ids in must not decide the key.
      const ids = [...new Set((params['nodeIds'] as string[]).map(id => id.trim()))].sort();
      return runPlannedCall<DeleteItem>({
        kind: KIND, params,
        // Order does not matter to the caller, so it does not make another plan.
        args: canonicalArgs(ids),
        step: (plan) => deleteEmptyStep(plan),
        answer,
        prepare: async () => {
          const resolved = await resolveDeletions(ids);
          if (!resolved.ok) return { reply: rejectionReply(resolved.reasons, { refused: resolved.refused }) };
          const { items, notEmpty, unknown, viaChildren } = resolved;
          const candidates = items.filter(i => !notEmpty.has(i.key));
          if (!candidates.length) {
            // Nothing to approve. An answer, not an error: "not empty" is what was asked.
            return { reply: {
              content: [{ type: 'text' as const, text: [
                `Keine der ${items.length} Sammlungen ist leer — es wurde nichts gelöscht.`,
                ...items.map(i => `- ${deleteLine(i, notEmpty.get(i.key), false)}`),
              ].join('\n') }],
              structuredContent: {
                complete: true, progress: { done: items.length, total: items.length },
                items: items.map(i => ({ nodeId: i.nodeId, status: 'not_empty' as const })),
              },
            } };
          }
          const cs = buildChangeSet('delete-empty-collections', 'collection', {}, {}, {
            // What the key authorises IS a deletion: a client that shows its own
            // confirmation reads the preview's action, and "change" there would
            // undersell an irreversible batch.
            destructive: true,
            action: `Löscht ${candidates.length} leere Sammlungen`
              + (notEmpty.size ? `; ${notEmpty.size} sind nicht leer und bleiben bestehen` : '')
              + '. Eine Sammlung, die beim Löschen doch nicht leer ist, bleibt ebenfalls:',
            items: items.map(i => deleteLine(i, notEmpty.get(i.key), unknown.has(i.key), viaChildren.has(i.key))),
          });
          const initial = new Map<string, ItemState>([...notEmpty.keys()].map(key => [key, { status: 'not_empty' }]));
          return { draft: { cs, items, initial, preview: () => previewReply(cs,
            'Gelöschte Sammlungen lassen sich nicht verlässlich wiederherstellen.') } };
        },
        context: 'Fehler beim Löschen leerer Sammlungen',
        whatIsOpen: 'Ob schon Sammlungen gelöscht wurden',
      });
    },
  });
}
