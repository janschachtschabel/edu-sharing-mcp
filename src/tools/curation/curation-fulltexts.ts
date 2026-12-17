/**
 * tools/curation/curation-fulltexts.ts – attach_fulltexts.
 *
 * Up to 200 full texts under ONE approval, on the plan runner (same answer
 * shape and continuation as `update_contents`), with the single tool's rules
 * per record (`services/write/fulltext.ts`) and the bounds of
 * `fulltext-plan.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import { FULLTEXT_MAX_BYTES, FULLTEXT_SOURCES, fulltextLine, type FulltextInput } from '../../services/write/fulltext.js';
import {
  FULLTEXTS_KIND, FULLTEXTS_MAX_BYTES, FULLTEXTS_MAX_ITEMS, FULLTEXT_BUSY_RETRY_S, fulltextStep, hasFulltextRoom,
  prepareFulltexts, totalBytes, type FulltextItem,
} from '../../services/write/fulltext-plan.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import type { ToolResult } from '../../apps/register.js';
import { errorText, previewWithKey, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { parseFulltextInput } from './curation-fulltext-input.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { toolText } from '../tool-text.js';

const STATUS_LABEL: Record<string, string> = {
  stored: 'abgelegt', not_stored: 'nicht angekommen', unverified: 'offen — nicht bestätigt', failed: 'gescheitert', pending: 'offen',
};
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL);

function answer(plan: StoredPlan<FulltextItem>, report: PlanReport): ToolResult {
  return planReply('Volltexte:', report, plan.expiresAt, plan.items.map(i => ({
    id: { nodeId: i.plan.requestedId, ...(i.plan.requestedId !== i.plan.targetId ? { targetId: i.plan.targetId } : {}) },
    text: `„${i.plan.title}“`,
    state: plan.state.get(i.key)!,
  })), label, 'items');
}

function memoryFull(): ToolResult {
  return errorText('upstream_busy', 'Der Server hält gerade zu viele Volltexte anderer Vorgänge. Es wurde nichts '
    + 'geschrieben, und der Bestätigungsschlüssel gilt weiter — bitte nach retryAfter Sekunden erneut senden.',
  { retryAfter: FULLTEXT_BUSY_RETRY_S, outcomeOpen: false });
}

const itemSchema = () => z.object({
  nodeId: z.string().min(1).max(200).describe(toolText('attach_fulltexts.param.nodeId')),
  markdown: z.string().min(1).describe(toolText('attach_fulltexts.param.markdown')),
  source: z.enum(FULLTEXT_SOURCES).describe(toolText('attach_fulltexts.param.source')),
  sourceUrl: z.string().max(2000).optional().describe(toolText('attach_fulltexts.param.sourceUrl')),
  language: z.string().max(10).optional().describe(toolText('attach_fulltexts.param.language')),
});

export function registerCurationFulltextsTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'attach_fulltexts',
    title: toolText('attach_fulltexts.title'),
    description: toolText('attach_fulltexts.description', {
      maxItems: String(FULLTEXTS_MAX_ITEMS), maxBytes: String(FULLTEXTS_MAX_BYTES), maxTextBytes: String(FULLTEXT_MAX_BYTES),
    }),
    inputSchema: {
      items: z.array(itemSchema()).min(1).max(FULLTEXTS_MAX_ITEMS)
        .describe(toolText('attach_fulltexts.param.items', { maxItems: String(FULLTEXTS_MAX_ITEMS) })),
      replace: z.boolean().optional().default(false).describe(toolText('attach_fulltexts.param.replace')),
      confirmToken: z.string().max(200).optional().describe(toolText('attach_fulltexts.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('attach_fulltexts.param.continuationToken')),
    },
    // The same texts again are all `unchanged`, answered without a key (as `attach_fulltext`).
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      const raw = params['items'] as Array<Record<string, unknown>>;
      const replace = params['replace'] === true;
      return runPlannedCall<FulltextItem>({
        kind: FULLTEXTS_KIND, params,
        args: canonicalArgs({ items: raw, replace }),
        step: () => fulltextStep,
        answer,
        prepare: async (token) => {
          const inputs: FulltextInput[] = [];
          const reasons: string[] = [];
          raw.forEach((item, index) => {
            const parsed = parseFulltextInput(item, replace);
            if (parsed.ok) inputs.push(parsed.input);
            else reasons.push(`Eintrag ${index + 1} (${sanitizeText(String(item['nodeId']))}): ${parsed.reason}`);
          });
          if (reasons.length) return { reply: errorText('invalid_input', reasons.join('\n'), { reasons }) };
          // Before anything is read: the bound of one call.
          const bytes = totalBytes(inputs);
          if (bytes > FULLTEXTS_MAX_BYTES) {
            return { reply: errorText('invalid_input', `Zusammen ${bytes} Bytes — erlaubt sind ${FULLTEXTS_MAX_BYTES} je Aufruf. `
              + 'Bitte auf mehrere Aufrufe verteilen.') };
          }
          // A full memory is known before the records are read: refusing it after
          // 200 reads would spend the call's budget on an answer that was ready.
          // The sum of all texts is an upper bound of what the plan will hold.
          if (token && !hasFulltextRoom(bytes)) return { reply: memoryFull() };

          const prepared = await prepareFulltexts(inputs);
          const { counts } = prepared;
          const extra = { counts, unchangedItems: prepared.unchangedItems, refused: prepared.refused };
          const notes = prepared.refused.map(r =>
            `Nicht im Plan — ${sanitizeText(r.nodeId)}: ${sanitizeText(r.message)} (${r.reason ?? r.code}).`);
          if (!prepared.items.length) {
            return { reply: {
              content: [{ type: 'text' as const, text: ['Kein Volltext bleibt im Plan — es gibt nichts zu bestätigen.', ...notes].join('\n') }],
              structuredContent: { confirm: null, unchanged: true, ...extra },
            } };
          }
          const cs = buildChangeSet(FULLTEXTS_KIND, 'content', {}, {}, {
            action: `Legt ${counts.new + counts.replaced} Volltexte ab (${counts.new} neu, ${counts.replaced} ersetzt; `
              + `${counts.unchanged} unverändert, ${counts.refused} abgelehnt). Jeder wird zurückgelesen:`,
            items: prepared.items.map(i => fulltextLine(i.plan)),
          });
          return { draft: { cs, items: prepared.items, preview: () => {
            const { reply, key } = previewWithKey(cs, 'Zum Ablegen bitte bestätigen.', notes);
            return { ...reply, structuredContent: { ...key, ...extra } };
          } } };
        },
        // Again with what the plan really holds: other plans ran while this one was read.
        beforeRedeem: (draft) => (hasFulltextRoom(draft.items.reduce((n, i) => n + i.plan.bytes, 0)) ? null : memoryFull()),
        context: 'Fehler beim Ablegen der Volltexte',
        whatIsOpen: 'Ob schon Volltexte abgelegt wurden',
      });
    },
  });
}
