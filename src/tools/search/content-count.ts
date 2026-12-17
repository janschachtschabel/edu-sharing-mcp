/**
 * tools/search/content-count.ts – count_content_matches. Schema and rendering;
 * the counting rules live in `services/content-count.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FILTER_REFUSAL_CODES, PART_CODES } from '../../services/failure-code.js';

import { registerMcpTool } from '../../apps/register.js';
import { oneLine } from '../../nodes/formatter.js';
import { countMatches, type CountFilters } from '../../services/content-count.js';
import { dimensionLabel, filterableAmong } from '../profile-params.js';
import { toolError } from '../shared.js';
import { toolText } from '../tool-text.js';

const MAX_QUERIES = 30;
const MAX_TOP = 3;

/** The filters a count may name, in description order. */
const COUNT_FILTERS = ['educationalContext', 'discipline', 'userRole', 'learningResourceType'] as const;

export const countMatchesSchema = z.object({
  results: z.array(z.object({
    id: z.string(),
    total: z.number(),
    top: z.array(z.object({ nodeId: z.string(), title: z.string(), url: z.string() })),
  })),
  missing: z.array(z.object({
    part: z.string(),
    code: z.enum([...FILTER_REFUSAL_CODES, ...PART_CODES]),
    retryAfter: z.number().optional(),
    message: z.string().optional(),
  })),
});

/**
 * The per-query filter object: the filters the profile offers, and OPEN for the
 * rest — a dimension this repository cannot filter on is not in the schema, but
 * a value sent for it must reach `buildFilterCriteria`, which reports it, rather
 * than vanish in validation and leave a count that looks filtered.
 */
function filterSchema() {
  const offered = filterableAmong([...COUNT_FILTERS]);
  return z.object(Object.fromEntries(offered.map(name => [name, z.string().max(200).optional()]))).loose().optional();
}

function filterSentence(): string {
  const offered = filterableAmong([...COUNT_FILTERS]).map(dimensionLabel);
  return offered.length ? toolText('count_content_matches.filterSentence', { filters: offered.join(', ') }) : '';
}

export function registerContentCountTool(server: McpServer): void {
  registerMcpTool(server, {
    name: 'count_content_matches',
    title: toolText('count_content_matches.title'),
    description: toolText('count_content_matches.description', {
      maxQueries: String(MAX_QUERIES), maxTop: String(MAX_TOP), filterSentence: filterSentence(),
    }),
    inputSchema: {
      queries: z.array(z.object({
        id: z.string().min(1).max(100).describe(toolText('count_content_matches.param.id')),
        query: z.string().min(1).max(500),
        filters: filterSchema(),
      })).min(1).max(MAX_QUERIES),
      top: z.number().int().min(0).max(MAX_TOP).optional().default(2)
        .describe(toolText('count_content_matches.param.top', { maxTop: String(MAX_TOP) })),
    },
    outputSchema: countMatchesSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      try {
        const queries = (params.queries as Array<{ id: string; query: string; filters?: unknown }>)
          .map(q => ({ id: q.id, query: q.query, filters: q.filters as CountFilters | undefined }));
        const answer = await countMatches(queries, params.top ?? 2);
        const lines = [
          ...answer.results.map(r => `${r.id}: ${r.total}${r.top.length ? ` — z. B. ${r.top.map(t => t.title).join(' · ')}` : ''}`),
          ...answer.missing.map(m => `${m.part}: nicht gezählt (${m.code}${m.message ? `: ${m.message}` : ''})`),
        ];
        return { content: [{ type: 'text' as const, text: lines.map(oneLine).join('\n') }], structuredContent: answer };
      } catch (err) {
        return toolError('Fehler beim Zählen', err);
      }
    },
  });
}
