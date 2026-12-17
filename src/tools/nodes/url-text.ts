/**
 * tools/nodes/url-text.ts – get_url_text: the text behind an arbitrary web URL.
 *
 * Declared UNSAFE (see `unsafe-tools.ts`). Not because it is broken, but because
 * the risk it carries cannot be closed here: we never fetch the target — the
 * extraction service does, with Playwright, in its own process — so a redirect
 * from an approved URL into a private address is invisible at this layer.
 * `services/url-text.ts` refuses everything it CAN see beforehand.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { oneLine } from '../../nodes/formatter.js';
import { getUrlText } from '../../services/url-text.js';
import { registerMcpTool } from '../../apps/register.js';
import { toolText } from '../tool-text.js';
import { urlTextSchema } from '../../apps/outputSchemas.js';
import { toolError } from '../shared.js';

const DEFAULT_MAX_CHARS = 200000;

/** What each refusal means, in the words a model should pass on. */
const REASON_TEXT: Record<string, string> = {
  not_http: 'Keine gültige http(s)-Adresse.',
  private_host: 'Adresse zeigt in ein privates Netz — aus Sicherheitsgründen abgelehnt.',
  dns_failed: 'Adresse liess sich nicht auflösen und damit nicht prüfen.',
  service_disabled: 'Kein Extraktionsdienst konfiguriert (TEXT_EXTRACTION_URL) — das ist eine Server-Einstellung, kein Problem der Seite.',
  extraction_failed: 'Der Extraktionsdienst konnte keinen Text gewinnen (geschützte Seite, reines Medium, oder Crawling-Sperre).',
};

export function registerUrlTextTool(server: McpServer): void {
  registerMcpTool(server, {
    name: 'get_url_text',
    title: toolText('get_url_text.title'),
    description: toolText('get_url_text.description'),
    inputSchema: {
      url: z.string().url().max(2000).describe(toolText('get_url_text.param.url')),
      method: z.enum(['browser', 'simple']).optional().default('browser').describe(toolText('get_url_text.param.method')),
      maxChars: z.number().int().min(500).max(200000).optional().default(DEFAULT_MAX_CHARS).describe(toolText('get_url_text.param.maxChars', { maxChars: DEFAULT_MAX_CHARS })),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    },
    outputSchema: urlTextSchema,
    annotations: { readOnlyHint: true, openWorldHint: true },
    unsafe: {
      reason: 'fetches an arbitrary caller-supplied URL through the extraction service; ' +
        'a redirect or a DNS change after our check happens inside that service, where we cannot see it',
    },
    handler: async (params) => {
      try {
        const maxChars = params.maxChars ?? DEFAULT_MAX_CHARS;
        const result = await getUrlText(params.url, params.method ?? 'browser', maxChars);

        if ((params.outputFormat ?? 'markdown') === 'json') {
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
            structuredContent: result,
          };
        }

        // The header is flattened, the body is not. `result.url` is normalised by
        // the service, so a newline cannot reach here today — but this line names
        // the source a reader will attribute the text to, and dropping `.url()`
        // from the schema (to accept, say, a relative URL) would reopen it
        // silently. The body keeps its own line breaks.
        const lines = [`Quelle: ${result.url}`].map(oneLine);
        if (result.truncated) {
          lines.push(oneLine(`Hinweis: gekürzt auf ${maxChars} von ${result.charCount} Zeichen.`));
        }
        lines.push('');
        lines.push(result.reason
          ? `_Kein Text: ${REASON_TEXT[result.reason] ?? result.reason} (reason: ${result.reason})_`
          : result.text);

        return {
          content: [{ type: 'text' as const, text: lines.join('\n') }],
          // The FULL result, text included, in the markdown branch too:
          // structuredContent is the machine contract (urlTextSchema) whatever
          // the outputFormat — stripping the text there would hand JSON-first
          // clients an empty answer (review 2026-08-20).
          structuredContent: result,
        };
      } catch (err) {
        return toolError('Fehler beim Abruf des Webseiten-Textes', err, { json: params.outputFormat === 'json' });
      }
    },
  });
}
