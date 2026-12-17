/**
 * tools/curation/curation-add-many.ts – add_to_collections.
 *
 * Many materials into many collections under ONE approval, on the plan runner
 * (same answer shape and continuation as every planned tool). The rules of the
 * plan and the step live in `services/write/filing-plan.ts`; this module
 * validates the arguments and renders.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import {
  FILING_MAX_PAIRS, filingLine, filingStep, resolvePairs, type FilingItem, type PairInput,
} from '../../services/write/filing-plan.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import type { ToolResult } from '../../apps/register.js';
import { previewWithKey, rejectionReply, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { notPublicNote } from './curation-public.js';
import { toolText } from '../tool-text.js';

const KIND = 'add-to-collections';

const STATUS_LABEL: Record<string, string> = {
  added: 'aufgenommen', already: 'war schon enthalten', unverified: 'offen — nicht bestätigt',
  failed: 'nicht aufgenommen', pending: 'offen', moved: 'umsortiert — aufgenommen und aus der Quelle genommen',
  proposed: 'VORGESCHLAGEN — liegt noch nicht in der Sammlung, die Redaktion entscheidet',
};
/** What a code says about the SOURCE of a move — the status alone names only the filing. */
const CODE_NOTE: Record<string, string> = {
  not_removed: 'NICHT aus der Quelle genommen — liegt jetzt in BEIDEN Sammlungen',
  not_in_source: 'war in der Quelle nicht enthalten',
  already_proposed: 'war für diese Sammlung schon vorgeschlagen (offen oder bereits entschieden) — liegt NICHT in der Sammlung',
  source_is_original: 'liegt in der Quelle als Original, nicht als Verweis — dort NICHT herausgenommen (das würde das Material löschen); liegt jetzt in BEIDEN',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL, CODE_NOTE, { where: 'in der Sammlung' });

function answer(plan: StoredPlan<FilingItem>, report: PlanReport): ToolResult {
  return planReply('Aufnahme in Sammlungen:', report, plan.expiresAt, plan.items.map(i => ({
    id: {
      nodeId: i.requestedId,
      collectionId: i.collection.nodeId,
      ...(i.requestedId !== i.filedId ? { filedId: i.filedId } : {}),
      ...(i.source ? { removeFrom: i.source.nodeId } : {}),
    },
    text: `„${i.materialTitle}“ → „${i.collection.title}“${i.source ? ` (aus „${i.source.title}“)` : ''}`,
    state: plan.state.get(i.key)!,
  })), label, 'pairs');
}

export function registerCurationAddManyTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'add_to_collections',
    title: toolText('add_to_collections.title'),
    description: toolText('add_to_collections.description', { max: String(FILING_MAX_PAIRS) }),
    inputSchema: {
      pairs: z.array(z.object({
        nodeId: z.string().min(1).max(200).describe(toolText('add_to_collections.param.nodeId')),
        collectionId: z.string().min(1).max(200).describe(toolText('add_to_collections.param.collectionId')),
        removeFrom: z.string().min(1).max(200).optional().describe(toolText('add_to_collections.param.removeFrom')),
      })).min(1).max(FILING_MAX_PAIRS).describe(toolText('add_to_collections.param.pairs', { max: String(FILING_MAX_PAIRS) })),
      confirmToken: z.string().max(200).optional().describe(toolText('add_to_collections.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('add_to_collections.param.continuationToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      const pairs = params['pairs'] as PairInput[];
      return runPlannedCall<FilingItem>({
        kind: KIND, params,
        // The plan is bound to the pairs as NAMED — resolving them again for a
        // continuation would cost the reads the plan exists to save.
        args: canonicalArgs(pairs.map(p => [p.nodeId.trim(), p.collectionId.trim(), p.removeFrom?.trim() ?? ''])),
        step: () => filingStep,
        answer,
        prepare: async () => {
          const resolved = await resolvePairs(pairs);
          // `refused` names each unusable id with the code the single tool gives
          // for it: `rejected` alone cannot tell "does not exist" from "is not a
          // collection" to a program that reads only the code.
          if (!resolved.ok) return { reply: rejectionReply(resolved.reasons, { refused: resolved.refused }) };
          const items = resolved.items;
          const cs = buildChangeSet('add-to-collections', 'collection', {}, {}, {
            action: `Führt ${items.length} Aufnahmen aus (${new Set(items.map(i => i.filedId)).size} Materialien, `
              + `${new Set(items.map(i => i.collection.nodeId)).size} Sammlungen)`
              + (items.some(i => i.source) ? `; ${items.filter(i => i.source).length} davon werden danach aus ihrer bisherigen Sammlung herausgenommen` : '')
              + (items.some(i => i.propose) ? `; ${items.filter(i => i.propose).length} gehen als VORSCHLAG an eine Sammlung, an der diese Anmeldung nicht schreiben darf` : '')
              + '. Die Materialien selbst werden nicht verändert:',
            items: items.map(filingLine),
          });
          // Not public: said before the key, as a sentence and as data. Counted per MATERIAL.
          const notPublic = [...new Set(items.filter(i => i.notPublic).map(i => i.requestedId))];
          const notes = notPublic.length ? [notPublicNote(notPublic.length, new Set(items.map(i => i.requestedId)).size)] : [];
          return { draft: { cs, items, preview: () => {
            const { reply, key } = previewWithKey(cs, 'Zum Aufnehmen bitte bestätigen.', notes);
            // The same fact as data, for a client that renders the preview itself;
            // the key travels with it, or that client could never confirm.
            return notPublic.length && key
              ? { ...reply, structuredContent: { ...key, notPublic: notPublic.map(nodeId => ({ nodeId, public: false as const })) } }
              : reply;
          } } };
        },
        context: 'Fehler beim Aufnehmen in Sammlungen',
        whatIsOpen: 'Ob schon Materialien aufgenommen wurden',
      });
    },
  });
}
