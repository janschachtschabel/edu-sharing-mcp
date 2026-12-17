/**
 * tools/curation/curation-update-many.ts – update_contents.
 *
 * Metadata for up to 200 records under ONE approval, on the plan runner (same
 * answer shape and continuation as every planned tool). The rules — which field
 * is written and which proposed, the original as target, the read-back — live
 * in `services/write/update-many.ts`; this module validates the fields (the
 * same surface as `update_content`) and renders.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import { DIRECT_PROPERTIES } from '../../services/write/field-routing.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import {
  UPDATE_MANY_MAX, planView, prepareUpdates, updateLine, updateStep, type UpdateInput, type UpdateItem,
} from '../../services/write/update-many.js';
import { WRITABLE_FIELDS } from '../../services/write/fields.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import type { ToolResult } from '../../apps/register.js';
import {
  candidatesField, collectDesired, previewWithKey, rejectionReply, registerCurationTool, type FieldCandidates,
  type WriteAuthChallenge,
} from './curation-shared.js';
import { ADD_FIELDS, CONTENT_FIELDS, UNWRITABLE_PARAMS, addSchema, fieldSchema, unknownKeysReason } from './curation-fields.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { hideParams } from '../profile-params.js';
import { toolText } from '../tool-text.js';

const KIND = 'update-contents';

const STATUS_LABEL: Record<string, string> = {
  stored: 'geschrieben', suggested: 'vorgeschlagen', partly: 'teilweise', not_stored: 'nicht gespeichert',
  unverified: 'offen — nicht bestätigt', failed: 'gescheitert', pending: 'offen',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL)
  + `${s.written || s.suggested ? ` — ${s.written ?? 0} geschrieben, ${s.suggested ?? 0} vorgeschlagen` : ''}`;

/** The labels of the fields that are written directly, for the description. */
const directLabels = () => [...DIRECT_PROPERTIES].map(p => WRITABLE_FIELDS[p]?.label ?? p).join(', ');

/** Nothing left to plan: say why, record by record — never "the values are already there" over refusals. */
function nothingToDo(notes: string[], extra: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text' as const, text: ['Kein Datensatz bleibt im Plan — es gibt nichts zu bestätigen.', ...notes].join('\n') }],
    structuredContent: { confirm: null, unchanged: true, ...extra },
  };
}

function answer(plan: StoredPlan<UpdateItem>, report: PlanReport): ToolResult {
  return planReply('Metadaten:', report, plan.expiresAt, plan.items.map(i => ({
    id: { nodeId: i.requestedId, ...(i.requestedId !== i.targetId ? { targetId: i.targetId } : {}) },
    text: `„${i.title}“`,
    state: plan.state.get(i.key)!,
  })), label, 'items');
}

/**
 * One entry's schema. A field the profile cannot write is left out; the object
 * is open, so a value sent for it anyway reaches `collectDesired` and is
 * refused by name instead of being stripped by validation.
 */
function itemSchema() {
  const { inputSchema } = hideParams({
    nodeId: z.string().min(1).max(200).describe(toolText('update_contents.param.nodeId')),
    reason: z.string().max(500).optional().describe(toolText('update_contents.param.reason')),
    ...fieldSchema(),
    ...addSchema(),
  }, UNWRITABLE_PARAMS);
  // Always open: a key the entry does not declare must reach `prepare`, which
  // names it, rather than being stripped and read as "no field to change".
  return z.object(inputSchema).passthrough();
}

/** Every key an entry accepts, hidden ones included. */
const ENTRY_KEYS = () => ['nodeId', 'reason', ...Object.keys(CONTENT_FIELDS), ...Object.keys(ADD_FIELDS), ...UNWRITABLE_PARAMS];

export function registerCurationUpdateManyTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'update_contents',
    title: toolText('update_contents.title'),
    description: toolText('update_contents.description', { max: String(UPDATE_MANY_MAX), direct: directLabels() }),
    inputSchema: {
      items: z.array(itemSchema()).min(1).max(UPDATE_MANY_MAX)
        .describe(toolText('update_contents.param.items', { max: String(UPDATE_MANY_MAX) })),
      confirmToken: z.string().max(200).optional().describe(toolText('update_contents.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('update_contents.param.continuationToken')),
    },
    // Not idempotent: a NEW preview and approval of the same items proposes the same values again.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler: async (params) => {
      requireWrite();
      const raw = params['items'] as Array<Record<string, unknown>>;
      return runPlannedCall<UpdateItem>({
        kind: KIND, params,
        // The plan is bound to the items as NAMED — in one spelling, whatever
        // order the client wrote their keys in.
        args: canonicalArgs(raw),
        step: () => updateStep,
        answer,
        prepare: async () => {
          // Validated like update_content, every record, before anything is read.
          const inputs: UpdateInput[] = [];
          const reasons: string[] = [];
          const candidates: FieldCandidates[] = [];
          const validationNotes: string[] = [];
          raw.forEach((item, index) => {
            const collected = collectDesired(item, CONTENT_FIELDS, ADD_FIELDS);
            const who = `Eintrag ${index + 1} (${sanitizeText(String(item['nodeId']))})`;
            const unknown = unknownKeysReason(item, ENTRY_KEYS());
            if (unknown) { reasons.push(`${who}: ${unknown}`); return; }
            if (!collected.ok) {
              reasons.push(...collected.reasons.map(r => `${who}: ${r}`));
              // The same value refused for fifty records is one thing to choose, not fifty.
              for (const c of collected.candidates) {
                if (!candidates.some(k => k.field === c.field && k.value === c.value)) candidates.push(c);
              }
              return;
            }
            validationNotes.push(...collected.notes.map(n => `${who}: ${n}`));
            if (Object.keys(collected.desired).length === 0) { reasons.push(`${who}: kein zu änderndes Feld.`); return; }
            inputs.push({ nodeId: String(item['nodeId']).trim(), desired: collected.desired, added: collected.added,
              ...(typeof item['reason'] === 'string' ? { reason: item['reason'] } : {}) });
          });
          if (reasons.length) return { reply: rejectionReply(reasons, candidatesField(candidates)) };

          const prepared = await prepareUpdates(inputs);
          const writes = prepared.items.reduce((n, i) => n + i.write.changes.length, 0);
          const proposals = prepared.items.reduce((n, i) => n + i.suggest.length, 0);
          const cs = buildChangeSet('update-contents', 'content', {}, {}, prepared.items.length ? {
            action: `Ändert ${prepared.items.length} Datensätze: ${writes} Felder werden geschrieben und zurückgelesen, `
              + `${proposals} Werte als Vorschlag zur redaktionellen Entscheidung hinterlegt:`,
            items: prepared.items.map(updateLine),
          } : {});
          const notes = [
            ...validationNotes,
            ...(prepared.unchanged.length
              ? [`Unverändert, nicht im Plan (die Werte stehen schon so da): ${prepared.unchanged.map(u => `„${sanitizeText(u.title)}“`).join(', ')}.`]
              : []),
            ...prepared.refused.map(r => `Nicht im Plan — ${sanitizeText(r.nodeId)}: ${sanitizeText(r.reason)} (${r.code}).`),
          ];
          const extra = { unchangedItems: prepared.unchanged, refused: prepared.refused };
          if (!prepared.items.length) return { reply: nothingToDo(notes, extra) };
          return { draft: { cs, items: prepared.items, preview: () => {
            const { reply, key } = previewWithKey(cs, 'Zum Ausführen bitte bestätigen.', notes);
            // `plan`: per record what is written (with its old value) and what is proposed.
            return { ...reply, structuredContent: { ...key, ...extra, plan: prepared.items.map(planView) } };
          } } };
        },
        context: 'Fehler beim Ändern der Metadaten',
        whatIsOpen: 'Ob schon Datensätze geändert wurden',
      });
    },
  });
}
