/**
 * tools/external/wikipedia.ts – get_wikipedia_summary:
 * External-knowledge lookup. Wraps the Wikipedia REST client so an agent can
 * fetch a short encyclopedic summary alongside WLO material without a separate
 * connector. Read-only, open-world.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { fetchWikipediaArticle, fetchWikipediaSummary } from '../../external/wikipedia-api.js';
import { oneLine } from '../../nodes/formatter.js';
import { capText } from '../../text/text-cap.js';
import { toolError, wikiResolutionNotice } from '../shared.js';
import { toolText } from '../tool-text.js';
import { toolAvailable } from '../../server/capabilities.js';

/**
 * Default bound on a full article. Measured 2026-08-06: Apolda 123.682
 * characters, Photosynthese 105.632 — handing that on unbounded floods the
 * context of every caller. Same figure `get_content_text` uses, so a text
 * reads the same length whichever tool produced it.
 */
const DEFAULT_MAX_CHARS = 200000;

export function registerWikipediaTool(server: McpServer): void {
  server.tool(
    'get_wikipedia_summary',
    toolText('get_wikipedia_summary.description', {
      defaultMaxChars: DEFAULT_MAX_CHARS,
      // Names the URL-text tool only where it is listed; elsewhere the sentence
      // would point at a tool the model cannot call.
      noWebSearch: toolAvailable('get_url_text')
        ? toolText('get_wikipedia_summary.noWebSearch')
        : toolText('get_wikipedia_summary.noWebSearchWithoutUrlText'),
    }),
    {
      query: z.string().min(1).max(200).describe(toolText('get_wikipedia_summary.param.query')),
      language: z.string().regex(/^[a-z]{2,3}$/, 'ISO-639 language code, e.g. "de" or "en"').optional().default('de')
        .describe(toolText('get_wikipedia_summary.param.language')),
      sections: z.number().int().min(1).max(3).optional().default(1)
        .describe(toolText('get_wikipedia_summary.param.sections')),
      fullText: z.boolean().optional().default(false)
        .describe(toolText('get_wikipedia_summary.param.fullText')),
      maxChars: z.number().int().min(500).max(200000).optional().default(DEFAULT_MAX_CHARS)
        .describe(toolText('get_wikipedia_summary.param.maxChars', { defaultMaxChars: DEFAULT_MAX_CHARS })),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown')
        .describe(toolText('get_wikipedia_summary.param.outputFormat')),
    },
    { readOnlyHint: true, openWorldHint: true },
    async (params) => {
      try {
        // Always the summary first, even when the full article is wanted: this
        // call is what RESOLVES the title and checks that the article is about
        // the question (`wikipedia-relevance.ts`). Fetching the article straight
        // from the raw query would skip that, and a caller writes "Quelle:
        // Wikipedia-Artikel „X"" underneath — a wrong article is a false
        // attribution, not just an odd answer.
        const summary = await fetchWikipediaSummary(
          params.query,
          params.language ?? 'de',
          (params.sections ?? 1) as 1 | 2 | 3,
        );

        // Only now, and only for a title this server stands behind.
        const article = summary && params.fullText
          ? await fetchWikipediaArticle(summary.title, params.language ?? 'de')
          : null;
        const body = article
          ? capText(article, params.maxChars ?? DEFAULT_MAX_CHARS).text
          : summary?.extract ?? '';

        if (params.outputFormat === 'json') {
          return { content: [{ type: 'text' as const, text: JSON.stringify({
            query: params.query,
            found: summary !== null,
            summary: summary ? { ...summary, extract: body } : null,
          }) }] };
        }

        if (!summary) {
          return { content: [{ type: 'text' as const, text: `Kein Wikipedia-Artikel gefunden für "${params.query}".` }] };
        }
        // oneLine on the heading for the same reason as every other record
        // renderer: this text is line-oriented and the value is foreign.
        const lines = [oneLine(`# ${summary.title}`), ''];
        const notice = wikiResolutionNotice(params.query, summary.title, summary.match);
        if (notice) lines.push(notice, '');
        // Said plainly rather than left to be noticed: a caller that asked for
        // the article and silently got the lead extract would summarise a
        // fraction of the page and present it as the whole.
        if (params.fullText && !article) {
          lines.push('Hinweis: Der Volltext war nicht abrufbar — unten steht nur der Anriss.', '');
        }
        lines.push(body, '', `[Wikipedia](${summary.url})`);
        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (err) {
        return toolError('Fehler beim Abruf der Wikipedia-Zusammenfassung', err, { json: params.outputFormat === 'json' });
      }
    },
  );
}
