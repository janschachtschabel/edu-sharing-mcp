/**
 * tools/curation/curation-submit-many.ts – submit_contents.
 *
 * Many records to the editorial queue under ONE approval, on the plan runner
 * and with the answer shape of the other planned tools. The rules of the plan
 * and the step live in `services/write/submit-plan.ts`.
 *
 * The receiver is the repository's workflow configuration (`REVIEW_RECEIVER`),
 * exactly as for `submit_content`: without one, or with one the repository does
 * not know, a submission is answered 200 and lands in nobody's queue, so both
 * are refused before a preview, and the receiver is named in the previewed
 * action — the token binds to the sentence the person read.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import { REVIEW_STATUS, checkReviewReceiver } from '../../services/write/nodes-lifecycle.js';
import {
  SUBMIT_MAX, resolveSubmissions, submitLine, submitStep, type SubmitItem,
} from '../../services/write/submit-plan.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import { REVIEW_RECEIVER } from '../../repo/repo-config.js';
import { flattenText, sanitizeText } from '../../text/text-sanitize.js';
import type { ToolResult } from '../../apps/register.js';
import { errorText, previewReply, rejectionReply, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { toolText } from '../tool-text.js';

const KIND = 'submit-contents';

const STATUS_LABEL: Record<string, string> = {
  submitted: 'eingereicht', already: 'lag schon zur Prüfung vor', unverified: 'offen — nicht bestätigt',
  not_stored: 'NICHT eingereicht — der Datensatz zeigt keinen Workflow-Status', failed: 'nicht eingereicht', pending: 'offen',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL, {}, { where: 'am Datensatz' });

function answer(plan: StoredPlan<SubmitItem>, report: PlanReport): ToolResult {
  return planReply('Einreichen zur Prüfung:', report, plan.expiresAt, plan.items.map(i => ({
    id: { nodeId: i.nodeId },
    text: `„${i.title}“ (${i.nodeId})`,
    state: plan.state.get(i.key)!,
  })), label, 'items');
}

export function registerCurationSubmitManyTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'submit_contents',
    title: toolText('submit_contents.title'),
    description: toolText('submit_contents.description', { max: String(SUBMIT_MAX) }),
    inputSchema: {
      items: z.array(z.object({
        nodeId: z.string().trim().min(1).max(200).describe(toolText('submit_contents.param.nodeId')),
      })).min(1).max(SUBMIT_MAX).describe(toolText('submit_contents.param.items', { max: String(SUBMIT_MAX) })),
      // Travels to the queue under the submitter's name with EVERY record — bounded, and shown in the preview.
      comment: z.string().max(1000).optional().describe(toolText('submit_contents.param.comment')),
      confirmToken: z.string().max(200).optional().describe(toolText('submit_contents.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('submit_contents.param.continuationToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      const ids = (params['items'] as Array<{ nodeId: string }>).map(i => i.nodeId.trim());
      // What is SHOWN is what is sent: the note is flattened once, for the
      // preview and for the queue — invisible characters must not travel unseen.
      const comment = typeof params['comment'] === 'string' ? flattenText(params['comment']) : '';
      return runPlannedCall<SubmitItem>({
        kind: KIND, params,
        // The note is part of what was approved: a key presented with another one is not this plan.
        args: canonicalArgs([ids, comment]),
        step: () => submitStep(comment),
        answer,
        prepare: async () => {
          const receiverState = await checkReviewReceiver();
          if (receiverState === 'unset') {
            return { reply: errorText('rejected',
              'Für dieses Repository ist keine redaktionelle Prüfung eingerichtet: der Betreiber hat keinen '
                + 'Empfänger hinterlegt (REVIEW_RECEIVER). Es wurde nichts eingereicht.') };
          }
          if (receiverState === 'missing') {
            return { reply: errorText('rejected',
              `Der eingerichtete Empfänger „${sanitizeText(REVIEW_RECEIVER)}“ existiert in diesem Repository nicht. `
                + 'Eine Einreichung würde dort niemand sehen, deshalb wurde nichts eingereicht.') };
          }
          const resolved = await resolveSubmissions(ids);
          if (!resolved.ok && 'unread' in resolved) {
            return { reply: errorText('upstream_error', `${resolved.unread.length} der Datensätze ließen sich gerade nicht lesen `
              + `(${resolved.unread.slice(0, 5).map(id => sanitizeText(id)).join(', ')}${resolved.unread.length > 5 ? ', …' : ''}). `
              + 'Das heißt nicht, dass es sie nicht gibt. Es wurde nichts eingereicht; bitte später erneut versuchen.',
              { reason: 'not_checked', unread: resolved.unread }) };
          }
          if (!resolved.ok) return { reply: rejectionReply(resolved.reasons, { refused: resolved.refused }) };
          const { items, already } = resolved;
          const open = items.filter(i => !already.has(i.key));
          if (!open.length) {
            // Nothing to approve: every record is in the queue. An answer, not an error —
            // for a batch "already there" is done (the single tool refuses, having one record).
            const entries = items.map(i => ({ nodeId: i.nodeId, status: 'already' as const }));
            return { reply: {
              content: [{ type: 'text' as const, text: [
                `Alle ${items.length} Datensätze liegen bereits zur redaktionellen Prüfung vor (Status ${REVIEW_STATUS}). Es wurde nichts geändert.`,
                ...items.map(i => `- ${submitLine(i, false)}`),
              ].join('\n') }],
              structuredContent: { complete: true, progress: { done: items.length, total: items.length }, items: entries },
            } };
          }
          // The receiver and the note are IN the action: in the preview and in the
          // token's fingerprint — the note is attributed to the person who approves.
          const cs = buildChangeSet('submit-contents', 'content', {}, {}, {
            action: `Reicht ${open.length} Datensätze zur redaktionellen Prüfung ein (Empfänger: ${REVIEW_RECEIVER})`
              + (already.size ? ` (${already.size} weitere liegen schon vor und werden nicht erneut eingereicht)` : '')
              + (comment ? `. Notiz an die Redaktion, an jedem Datensatz: „${comment}“` : '') + ':',
            items: items.map(i => submitLine(i, already.has(i.key))),
          });
          const initial = new Map<string, ItemState>([...already].map(key => [key, { status: 'already' }]));
          return { draft: { cs, items, initial, preview: () => previewReply(cs,
            'Danach liegen die Datensätze bei der Redaktion und können nicht mehr unbemerkt zurückgezogen werden.') } };
        },
        context: 'Fehler beim Einreichen zur Prüfung',
        whatIsOpen: 'Ob schon Datensätze eingereicht wurden',
      });
    },
  });
}
