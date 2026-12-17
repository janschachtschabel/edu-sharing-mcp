/**
 * tools/curation/curation-fulltext.ts – attach_fulltext.
 *
 * A full text into the record's own `textContent`. The rules — the safeguard
 * for records with a file, the refusal of linked records and containers, the
 * raw body, the read-back — live in `services/write/fulltext.ts`; this module
 * validates, previews and reports. Measured 2026-11-13 against staging: a
 * record without a file takes the text; on a record with one the write
 * REPLACES the file, which is why such a record is refused.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import {
  FULLTEXT_MAX_BYTES, FULLTEXT_SOURCES, fulltextLine, planFulltext, writeFulltext,
} from '../../services/write/fulltext.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import {
  confirmOrExplain, errorText, plainText, previewReply, registerCurationTool, timeoutOrError,
  type WriteAuthChallenge,
} from './curation-shared.js';
import { toolText } from '../tool-text.js';
import { parseFulltextInput } from './curation-fulltext-input.js';

export function registerCurationFulltextTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'attach_fulltext',
    title: toolText('attach_fulltext.title'),
    description: toolText('attach_fulltext.description', { maxBytes: FULLTEXT_MAX_BYTES }),
    inputSchema: {
      nodeId: z.string().min(1).max(200).describe(toolText('attach_fulltext.param.nodeId')),
      markdown: z.string().min(1).describe(toolText('attach_fulltext.param.markdown')),
      source: z.enum(FULLTEXT_SOURCES).describe(toolText('attach_fulltext.param.source')),
      sourceUrl: z.string().max(2000).optional().describe(toolText('attach_fulltext.param.sourceUrl')),
      language: z.string().max(10).optional().describe(toolText('attach_fulltext.param.language')),
      replace: z.boolean().optional().default(false).describe(toolText('attach_fulltext.param.replace')),
      confirmToken: z.string().max(200).optional().describe(toolText('attach_fulltext.param.confirmToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      try {
        requireWrite();
        const parsed = parseFulltextInput(params, params['replace'] === true);
        if (!parsed.ok) return errorText('invalid_input', parsed.reason);
        const input = parsed.input;
        const planned = await planFulltext(input);
        if (!planned.ok) {
          return errorText(planned.code, `${sanitizeText(input.nodeId)}: ${planned.message}`,
            planned.reason ? { reason: planned.reason } : {});
        }
        const { plan } = planned;
        const cs = buildChangeSet(plan.targetId, 'content', {}, {}, {
          action: fulltextLine(plan),
          ...(plan.requestedId !== plan.targetId ? { redirectedFrom: plan.requestedId } : {}),
        });
        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) return previewReply(cs, 'Zum Ablegen bitte bestätigen.');
        const notConfirmed = confirmOrExplain(token, cs);
        if (notConfirmed) return notConfirmed;

        const out = await writeFulltext(plan, input.markdown);
        if (out.status === 'stored') {
          return {
            ...plainText(`Volltext abgelegt und zurückgelesen: „${plan.title}“ (${plan.targetId}), ${plan.bytes} Bytes.`),
            structuredContent: {
              status: 'stored', nodeId: plan.requestedId,
              ...(plan.requestedId !== plan.targetId ? { targetId: plan.targetId } : {}),
              bytes: plan.bytes, sha256: plan.sha256,
            },
          };
        }
        return errorText(out.code, `Volltext für „${plan.title}“ (${plan.targetId}): ${out.detail}`, {
          outcomeOpen: out.outcomeOpen, status: out.status, ...(out.reason ? { reason: out.reason } : {}),
        });
      } catch (err) {
        return timeoutOrError('Der Volltext konnte nicht abgelegt werden', err,
          `Ob der Volltext an „${sanitizeText(String(params['nodeId'] ?? ''))}“ angekommen ist, ist offen`);
      }
    },
  });
}
