/**
 * tools/curation/curation-remove-many.ts – remove_from_collections.
 *
 * Many materials out of collections under ONE approval, on the plan runner and
 * with the answer shape of `add_to_collections`. The rules of the plan and the
 * step live in `services/write/remove-plan.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import type { PairInput } from '../../services/write/filing-plan.js';
import {
  REMOVE_MAX_PAIRS, removalLine, removeStep, resolveRemovals, type RemoveItem,
} from '../../services/write/remove-plan.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import type { ToolResult } from '../../apps/register.js';
import { previewReply, rejectionReply, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { toolText } from '../tool-text.js';

const KIND = 'remove-from-collections';

const STATUS_LABEL: Record<string, string> = {
  removed: 'herausgenommen', absent: 'war nicht enthalten', unverified: 'offen — nicht bestätigt',
  failed: 'nicht herausgenommen', pending: 'offen',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL, {}, { where: 'in der Sammlung' });

function answer(plan: StoredPlan<RemoveItem>, report: PlanReport): ToolResult {
  return planReply('Herausnehmen aus Sammlungen:', report, plan.expiresAt, plan.items.map(i => ({
    id: { nodeId: i.requestedId, collectionId: i.collection.nodeId },
    text: `„${i.materialTitle}“ (${i.requestedId}) aus „${i.collection.title}“`,
    state: plan.state.get(i.key)!,
  })), label, 'pairs');
}

export function registerCurationRemoveManyTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'remove_from_collections',
    title: toolText('remove_from_collections.title'),
    description: toolText('remove_from_collections.description', { max: String(REMOVE_MAX_PAIRS) }),
    inputSchema: {
      pairs: z.array(z.object({
        nodeId: z.string().trim().min(1).max(200).describe(toolText('remove_from_collections.param.nodeId')),
        collectionId: z.string().trim().min(1).max(200).describe(toolText('remove_from_collections.param.collectionId')),
      })).min(1).max(REMOVE_MAX_PAIRS).describe(toolText('remove_from_collections.param.pairs', { max: String(REMOVE_MAX_PAIRS) })),
      confirmToken: z.string().max(200).optional().describe(toolText('remove_from_collections.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('remove_from_collections.param.continuationToken')),
    },
    // Not destructive: only a reference goes, the material stays (the single tool says the same).
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      const pairs = params['pairs'] as PairInput[];
      return runPlannedCall<RemoveItem>({
        kind: KIND, params,
        args: canonicalArgs(pairs.map(p => [p.nodeId.trim(), p.collectionId.trim()])),
        step: () => removeStep,
        answer,
        prepare: async () => {
          const resolved = await resolveRemovals(pairs);
          if (!resolved.ok) return { reply: rejectionReply(resolved.reasons, { refused: resolved.refused }) };
          const { items, absent } = resolved;
          const open = items.filter(i => !absent.has(i.key));
          if (!open.length) {
            // Nothing to approve. An answer, not an error: for a batch "not in there" is done.
            return { reply: {
              content: [{ type: 'text' as const, text: [
                `Keines der ${items.length} Materialien liegt in der genannten Sammlung — es wurde nichts geändert.`,
                ...items.map(i => `- ${removalLine(i, false)}`),
              ].join('\n') }],
              structuredContent: {
                complete: true, progress: { done: items.length, total: items.length },
                pairs: items.map(i => ({ nodeId: i.requestedId, collectionId: i.collection.nodeId, status: 'absent' as const })),
              },
            } };
          }
          const cs = buildChangeSet('remove-from-collections', 'collection', {}, {}, {
            action: `Nimmt ${open.length} Materialien aus Sammlungen heraus`
              + (absent.size ? ` (${absent.size} weitere liegen nicht in der genannten Sammlung)` : '')
              + '. Die Materialien selbst bleiben bestehen und werden nicht gelöscht:',
            items: items.map(i => removalLine(i, absent.has(i.key))),
          });
          const initial = new Map<string, ItemState>([...absent].map(key => [key, { status: 'absent' }]));
          return { draft: { cs, items, initial, preview: () => previewReply(cs, 'Zum Herausnehmen bitte bestätigen.') } };
        },
        context: 'Fehler beim Herausnehmen aus Sammlungen',
        whatIsOpen: 'Ob schon Materialien herausgenommen wurden',
      });
    },
  });
}
