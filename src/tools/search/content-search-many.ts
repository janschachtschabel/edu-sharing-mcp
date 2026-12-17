/**
 * tools/search/content-search-many.ts – search_content_many. Schema and
 * rendering; how the searches are run, bounded and made distinct lives in
 * `services/content-search-many.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FILTER_REFUSAL_CODES, PART_CODES } from '../../services/failure-code.js';

import { registerMcpTool } from '../../apps/register.js';
import { nodeIdLine, oneLine } from '../../nodes/formatter.js';
import {
  inputProblem, MANY_FILTER_NAMES, searchContentMany, type ManyAnswer, type ManyFilters, type ManyQuery, type ManyQueryResult,
} from '../../services/content-search-many.js';
import { dimensionLabel, filterableAmong, profileParams } from '../profile-params.js';
import { codedErrorResult, toolError } from '../shared.js';
import { toolText } from '../tool-text.js';

const MAX_QUERIES = 8;
const MAX_RESULTS = 5;
const DEFAULT_RESULTS = 3;

/** The filters of `search_content`, by the same names and in description order. */
const MANY_FILTERS = MANY_FILTER_NAMES;

/** One filter's schema: free text, and for the licence the one-licence rule. */
function filterField(name: (typeof MANY_FILTERS)[number]) {
  const field = z.string().max(200).optional();
  return name === 'license' ? field.describe(toolText('search_content_many.param.license')) : field.describe(dimensionLabel(name));
}

/**
 * The per-query filter object: the filters the profile offers, and OPEN for the
 * rest — a dimension this repository cannot filter on is not in the schema, but
 * a value sent for it must reach `buildFilterCriteria`, which reports it, rather
 * than vanish in validation and leave a result that looks filtered.
 */
function filterSchema() {
  const offered = filterableAmong([...MANY_FILTERS]);
  return z.object(Object.fromEntries(offered.map(name => [name, filterField(name)]))).loose().optional()
    .describe(toolText('search_content_many.param.filters'));
}

function filterSentence(): string {
  const offered = filterableAmong([...MANY_FILTERS]).map(dimensionLabel);
  return offered.length ? toolText('search_content_many.filterSentence', { filters: offered.join(', ') }) : '';
}

const hitSchema = z.object({
  nodeId: z.string(),
  originalId: z.string().optional(),
  title: z.string(),
  url: z.string(),
  description: z.string(),
  learningResourceTypes: z.array(z.string()),
  educationalContexts: z.array(z.string()),
  license: z.string(),
  previewUrl: z.string().optional(),
});

export const searchManySchema = z.object({
  results: z.record(z.string(), z.object({
    count: z.number(),
    results: z.array(hitSchema),
    more: z.literal(true).optional(),
    incomplete: z.literal(true).optional(),
    licenseFilter: z.object({ checked: z.number(), kept: z.number() }).optional(),
    movedToOtherQueries: z.number().optional(),
  })),
  missing: z.array(z.object({
    part: z.string(),
    code: z.enum([...FILTER_REFUSAL_CODES, ...PART_CODES]),
    retryAfter: z.number().optional(),
    message: z.string().optional(),
  })),
  distinctApplied: z.literal(true).optional(),
});

/** What a query's block says under its hits — each sentence only where its field is set. */
function notes(r: ManyQueryResult): string[] {
  const lines: string[] = [];
  if (r.licenseFilter && r.licenseFilter.kept < r.licenseFilter.checked) {
    lines.push(`Lizenz exakt geprüft: ${r.licenseFilter.kept} von ${r.licenseFilter.checked} Kandidaten passen.`);
  }
  if (r.movedToOtherQueries) lines.push(`${r.movedToOtherQueries} Treffer stehen bei einer anderen Anfrage, zu der sie besser passen.`);
  if (r.incomplete) {
    lines.push(r.count === 0
      ? 'Ein Teil der Suche hat nicht geantwortet — „keine Treffer“ ist hier KEIN Befund.'
      : 'Ein Teil der Suche hat nicht geantwortet — es können Treffer fehlen.');
  }
  // `more` says the window was not known to be the last — over an empty list that is a possibility, not a promise.
  if (r.more) lines.push(r.count === 0
    ? 'Weitere Treffer möglich — search_content liefert mehr und blättert.'
    : 'Es gibt weitere Treffer — search_content liefert mehr und blättert.');
  return lines;
}

function renderMarkdown(answer: ManyAnswer, queryOf: Map<string, string>): string {
  const blocks = Object.entries(answer.results).map(([id, r]) => {
    const head = `## ${id} — „${queryOf.get(id) ?? ''}“ (${r.count})`;
    const hits = r.results.map((h, i) => [
      `${i + 1}. **${h.title}**`,
      [...h.learningResourceTypes, ...h.educationalContexts, h.license].filter(Boolean).join(' · '),
      h.url,
      nodeIdLine(h.nodeId, h.originalId),
      h.description,
    ].filter(Boolean).map((line, j) => (j === 0 ? line : `   ${line}`)));
    // "keine Treffer" is a statement about the catalogue — over a window that
    // was not the last one it is only a statement about what was looked at.
    const empty = r.count > 0 ? [] : [r.more || r.incomplete ? 'keine Treffer im geprüften Ausschnitt' : 'keine Treffer'];
    // Every line carries repository values: one line each, or a title forges a record.
    return [head, ...hits.flat(), ...empty, ...notes(r)].map(line => line.startsWith('   ') ? `   ${oneLine(line.slice(3))}` : oneLine(line)).join('\n');
  });
  const missing = answer.missing.map(m => oneLine(`${m.part}: nicht beantwortet (${m.code}${m.message ? `: ${m.message}` : ''})`));
  if (missing.length) blocks.push(['## Nicht beantwortet — KEIN Befund „keine Treffer“', ...missing].join('\n'));
  return blocks.join('\n\n');
}

export function registerContentSearchManyTool(server: McpServer): void {
  registerMcpTool(server, {
    name: 'search_content_many',
    title: toolText('search_content_many.title'),
    description: toolText('search_content_many.description', {
      maxQueries: MAX_QUERIES, maxResults: MAX_RESULTS, filterSentence: filterSentence(),
    }),
    ...profileParams({
      queries: z.array(z.object({
        id: z.string().min(1).max(40).describe(toolText('search_content_many.param.id')),
        query: z.string().trim().min(1).max(200).describe(toolText('search_content_many.param.query')),
        filters: filterSchema(),
      })).min(1).max(MAX_QUERIES),
      ...Object.fromEntries(MANY_FILTERS.map(name => [name, filterField(name)])),
      maxResults: z.number().int().min(1).max(MAX_RESULTS).optional().default(DEFAULT_RESULTS)
        .describe(toolText('search_content_many.param.maxResults', { max: MAX_RESULTS, default: DEFAULT_RESULTS })),
      distinct: z.boolean().optional().default(false).describe(toolText('search_content_many.param.distinct')),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    }),
    outputSchema: searchManySchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      const shared: ManyFilters = Object.fromEntries(MANY_FILTERS.map(name => [name, params[name]]));
      const queries = (params.queries as Array<{ id: string; query: string; filters?: unknown }>)
        .map((q): ManyQuery => ({ id: q.id, query: q.query, filters: q.filters as ManyFilters | undefined }));
      const problem = inputProblem({ queries, shared });
      if (problem) return codedErrorResult('invalid_input', problem, {}, { json: params.outputFormat === 'json' });
      try {
        const answer = await searchContentMany({
          queries, shared, maxResults: params.maxResults ?? DEFAULT_RESULTS, distinct: params.distinct ?? false,
        });
        const text = (params.outputFormat ?? 'markdown') === 'json'
          ? JSON.stringify(answer)
          : renderMarkdown(answer, new Map(queries.map(q => [q.id, q.query])));
        return { content: [{ type: 'text' as const, text }], structuredContent: answer };
      } catch (err) {
        return toolError('Fehler bei der Mehrfachsuche', err, { json: params.outputFormat === 'json' });
      }
    },
  });
}
