/**
 * tools/search/find-by-url.ts – find_content_by_url: is there already a record
 * for these addresses?
 *
 * The lookup lives in `services/url-matches.ts`, shared with the create path's
 * duplicate check; this module holds the schema, the per-entry failure codes and
 * the rendering. Every entry fails ON ITS OWN — one bad address does not take
 * the other nineteen with it. Registered only where the metadata set accepts a
 * source address as a search criterion (`sourceUrlSearch`).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { registerMcpTool } from '../../apps/register.js';
import { mapPool } from '../../server/concurrency.js';
import { nodeIdLine, oneLine } from '../../nodes/formatter.js';
import { log } from '../../server/logger.js';
import { getNodeCollections } from '../../services/node-collections.js';
import { findUrlMatches, normalizeSourceUrl, type UrlMatch } from '../../services/url-matches.js';
import { failureCode } from '../../services/failure-code.js';
import { toolText } from '../tool-text.js';

const MAX_URLS = 20;
/** Addresses checked at once; each asks up to three spellings. */
const URL_POOL = 4;
/** Collection counts per address at once — each is a metadata plus a usage read. */
const COUNT_POOL = 2;

const matchSchema = z.object({
  nodeId: z.string(),
  title: z.string(),
  wwwurl: z.string(),
  match: z.enum(['exact', 'normalized']),
  /** Only with `includeCollections`; null = could not be determined. */
  inCollections: z.number().int().nullable().optional(),
});

const ERROR_CODES = ['invalid_url', 'timeout', 'forbidden', 'not_found', 'upstream_busy', 'upstream_error'] as const;

export const urlLookupSchema = z.object({
  results: z.array(z.object({
    url: z.string(),
    normalized: z.string().optional(),
    matches: z.array(matchSchema),
    error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }).optional(),
  })),
});
type UrlLookup = z.infer<typeof urlLookupSchema>;
type Entry = UrlLookup['results'][number];

/** What each failure means for the question asked: in every case, it stays open. */
const FAILURE_MESSAGE: Record<Exclude<(typeof ERROR_CODES)[number], 'invalid_url'>, string> = {
  timeout: 'Die Suche hat zu lange gedauert; ob es einen Datensatz gibt, ist offen.',
  forbidden: 'Das Repository hat die Suche verweigert; ob es einen Datensatz gibt, ist offen.',
  not_found: 'Das Repository hat die Suche mit „nicht gefunden“ (HTTP 404) beantwortet — keine Störung, erneutes Versuchen ändert nichts; ob es einen Datensatz gibt, ist offen.',
  upstream_busy: 'Das Repository ist gerade überlastet; ob es einen Datensatz gibt, ist offen.',
  upstream_error: 'Die Suche im Repository ist fehlgeschlagen; ob es einen Datensatz gibt, ist offen.',
};

async function lookUp(url: string, includeCollections: boolean): Promise<Entry> {
  const normalized = normalizeSourceUrl(url);
  if (!normalized) {
    return { url, matches: [], error: { code: 'invalid_url', message: 'Keine http(s)-Adresse.' } };
  }
  let found: UrlMatch[];
  try {
    found = await findUrlMatches(url, normalized);
  } catch (err) {
    log.warn('url lookup failed', { error: err instanceof Error ? err.message : String(err) });
    const code = failureCode(err);
    return { url, normalized, matches: [], error: { code, message: FAILURE_MESSAGE[code] } };
  }
  // Bounded: twenty copies of one address are forty reads, and four addresses
  // run at once.
  const counts = includeCollections
    ? await mapPool(found, COUNT_POOL, m => collectionCount(m.nodeId))
    : [];
  const matches = found.map((m, i) => ({
    nodeId: m.nodeId, title: m.title, wwwurl: m.url, match: m.match,
    ...(includeCollections ? { inCollections: counts[i] ?? null } : {}),
  }));
  return { url, normalized, matches };
}

/** `null` — not 0 — when the count could not be read: 0 is a statement. */
async function collectionCount(nodeId: string): Promise<number | null> {
  try {
    return (await getNodeCollections(nodeId))?.collections.length ?? null;
  } catch {
    return null;
  }
}

export function registerFindByUrlTool(server: McpServer): void {
  registerMcpTool(server, {
    name: 'find_content_by_url',
    title: toolText('find_content_by_url.title'),
    description: toolText('find_content_by_url.description', { maxUrls: String(MAX_URLS) }),
    inputSchema: {
      urls: z.array(z.string().max(2000)).min(1).max(MAX_URLS).describe(toolText('find_content_by_url.param.urls')),
      includeCollections: z.boolean().optional().default(false).describe(toolText('find_content_by_url.param.includeCollections')),
    },
    outputSchema: urlLookupSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      const urls = params.urls as string[];
      const results = (await mapPool(urls, URL_POOL, url => lookUp(url, params.includeCollections === true)))
        .map((r, i) => r ?? {
          url: urls[i]!, matches: [],
          error: { code: 'upstream_error' as const, message: FAILURE_MESSAGE.upstream_error },
        });
      const lines = results.map(r => {
        if (r.error) return oneLine(`${r.url}: ${r.error.code} — ${r.error.message}`);
        if (!r.matches.length) return oneLine(`${r.url}: kein Datensatz`);
        return [oneLine(`${r.url}:`), ...r.matches.map(m => oneLine(
          `  - [${m.match}] ${nodeIdLine(m.nodeId)}`
          + (m.inCollections === undefined ? '' : ` — Sammlungen: ${m.inCollections ?? 'nicht ermittelbar'}`)
          // Title and address are the repository's: after everything the server says.
          + ` — „${m.title}“ — ${m.wwwurl}`,
        ))].join('\n');
      });
      return {
        content: [{ type: 'text' as const, text: lines.join('\n') }],
        structuredContent: { results } satisfies UrlLookup,
      };
    },
  });
}
