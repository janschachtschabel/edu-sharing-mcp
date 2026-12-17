/**
 * tools/topic-pages/topic-pages.ts – search_topic_pages:
 * Find Themenseiten (by collection, by topic, or as a full list), then hand the
 * raw variants to the presentation layer (merge + render). This file owns the
 * mode dispatch and upstream I/O; merge/sort/render live in topic-pages-present.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { REPOSITORY_URL } from '../../repo/repo-api.js';
import type { TargetGroup } from '../../topic-page/topic-page-variant.js';
import { getTopicPageContent } from '../../topic-page/topic-page-structure.js';
import { labelFromUri } from '../../vocabs/vocabs.js';
import { registerMcpTool } from '../../apps/register.js';
import { nodeListSchema } from '../../apps/outputSchemas.js';
import type { LabeledCriterion } from '../../vocabs/filter-criteria.js';
import { buildFilterCriteria, formatUnresolvedHint } from '../../vocabs/filter-criteria.js';
import { missingNotice, queryMetaContent, toolError } from '../shared.js';
import { cachedRegistriesFor } from '../../services/skill-registry-cache.js';
import { mapPool } from '../../server/concurrency.js';
import { resolveTopicPageSwimlanes } from '../../services/topic-page.js';
import { collectThemePages } from '../../services/topic-page-discovery.js';
import type { PresentedThemePage } from './topic-pages-present.js';
import { mergeThemePages, renderThemePages, themePagesAsNodeList } from './topic-pages-present.js';
import { oneLine } from '../../nodes/formatter.js';
import { toolText } from '../tool-text.js';

/**
 * Build the machine-readable `_queryMeta` block for the topic-page search,
 * translating the caller's filters into labeled criteria.
 */
function buildTopicPagesMeta(
  params: { query?: string; collectionId?: string; withinCollectionId?: string; targetGroup?: string; educationalContext?: string; maxResults?: number },
  queryType: string,
  total: number,
  eduUri: string | undefined,
): { type: 'text'; text: string } {
  const tpCriteria: LabeledCriterion[] = [];
  // Only what the DISPATCHED mode used. Three of the four modes ignore
  // parameters the caller may have passed alongside — the dispatch takes the
  // most specific one and drops the rest — and `criteria` is the machine-
  // readable statement of what was searched. Listing an `ngsearchword` that
  // never reached the repository makes a downstream consumer misreport the
  // query as a full-text search.
  const usedQuery = queryType === 'topic_pages_by_keyword' && !!params.query?.trim();
  if (usedQuery) tpCriteria.push({ property: 'ngsearchword', values: [params.query!] });
  if (queryType === 'topic_pages_by_collection' && params.collectionId) {
    tpCriteria.push({ property: 'collectionId', values: [params.collectionId] });
  }
  if (queryType === 'topic_pages_below_collection' && params.withinCollectionId) {
    tpCriteria.push({ property: 'virtual:parent_recursive', values: [params.withinCollectionId] });
  }
  if (params.targetGroup) {
    const tgLabel = labelFromUri(params.targetGroup, 'targetGroup');
    tpCriteria.push({ property: 'targetGroup', values: [params.targetGroup], label: tgLabel });
  }
  // The RESOLVED uri, handed in — not re-derived. A value the vocabulary could
  // not resolve is dropped from the search, so listing it here would state a
  // narrowing that never happened, which is the same defect the comment above
  // describes for `ngsearchword`.
  if (params.educationalContext && eduUri) {
    tpCriteria.push({ property: 'ccm:educationalcontext', values: [eduUri], label: params.educationalContext });
  }
  return queryMetaContent({
    toolName: 'search_topic_pages',
    queryType,
    searchTerm: usedQuery ? params.query! : '',
    criteria: tpCriteria,
    pagination: { maxItems: params.maxResults ?? 5, skipCount: 0, totalResults: total },
    repositoryUrl: REPOSITORY_URL,
  });
}

export function registerTopicPageSearchTool(server: McpServer, searchResultsWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'search_topic_pages',
    title: toolText('search_topic_pages.title'),
    widgetUri: searchResultsWidgetUri,
    description: toolText('search_topic_pages.description'),
    inputSchema: {
      query: z.string().optional().default('').describe(
        toolText('search_topic_pages.param.query')
      ),
      targetGroup: z.enum(['teacher', 'learner', 'general']).optional().describe(
        toolText('search_topic_pages.param.targetGroup')
      ),
      educationalContext: z.string().optional().describe(
        toolText('search_topic_pages.param.educationalContext')
      ),
      collectionId: z.string().optional().describe(
        toolText('search_topic_pages.param.collectionId')
      ),
      withinCollectionId: z.string().optional().describe(
        toolText('search_topic_pages.param.withinCollectionId')
      ),
      mergeVariants: z.boolean().optional().default(true).describe(
        toolText('search_topic_pages.param.mergeVariants')
      ),
      sort: z.enum(['relevance', 'alpha']).optional().describe(
        toolText('search_topic_pages.param.sort')
      ),
      maxResults: z.number().int().min(1).max(20).optional().default(5),
      includeContent: z.boolean().optional().default(false).describe(
        toolText('search_topic_pages.param.includeContent')
      ),
      maxPerSwimlane: z.number().int().min(1).max(10).optional().default(3).describe(
        toolText('search_topic_pages.param.maxPerSwimlane')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown').describe(
        toolText('search_topic_pages.param.outputFormat')
      ),
    },
    outputSchema: nodeListSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      // The label→URI mapping belongs here; everything below compares URIs. A
      // value that does not resolve is DROPPED, not passed on raw: raw text
      // never equals a URI, so it used to hide every variant that declares a
      // context and keep only those that declare none — a typo turned into a
      // silent, wrong narrowing. `buildFilterCriteria` is the one place that
      // rule lives (same property, same "did you mean" suggestions), so the
      // resolution is borrowed from it rather than repeated.
      const { criteria: eduCriteria, unresolved } = buildFilterCriteria({
        educationalContext: params.educationalContext,
      });
      const filters = {
        targetGroup: params.targetGroup as TargetGroup | undefined,
        educationalContext: eduCriteria[0]?.values[0],
      };
      const unresolvedHint = formatUnresolvedHint(unresolved);
      const unresolvedBlock = unresolvedHint
        ? [{ type: 'text' as const, text: unresolvedHint }]
        : [];
      // For a topic query, default = relevance (uses the collection reranking);
      // for pure listing (Mode C, no query) it stays alphabetical.
      const sort = params.sort ?? (params.query?.trim() ? 'relevance' : 'alpha');
      const merge = params.mergeVariants !== false;

      try {
        const { results, queryType, missing } = await collectThemePages(params, filters);
        // A part of the search that did not answer: named in its own block and
        // in `structuredContent`, so an empty or short list beside it is not
        // read as "there is no Themenseite".
        const missingBlock = missing ? [{ type: 'text' as const, text: missingNotice(missing) }] : [];
        const missingField = missing ? { missing } : {};

        if (results.length === 0 && params.outputFormat === 'json') {
          // Same shape as a hit, so a caller parsing the first block does not
          // fail exactly when nothing matched.
          const tpMeta = buildTopicPagesMeta(params, queryType, 0, filters.educationalContext);
          return {
            content: [...renderThemePages([], tpMeta, 'json').content, ...unresolvedBlock, ...missingBlock],
            structuredContent: { total: 0, count: 0, results: [], ...missingField },
          };
        }

        if (results.length === 0) {
          const hint = missing
            ? `Für "${oneLine(params.query ?? '')}" kam keine Themenseite zurück — die Suche ist aber unvollständig, das ist kein Befund.`
            : params.query
              ? `Keine Themenseiten für "${params.query}" gefunden. Die Sammlung hat möglicherweise keine konfigurierte Themenseite (ccm:page_config_ref fehlt).`
              : 'Keine Themenseiten gefunden.';
          // A miss still satisfies the schema, so the widget shows its empty
          // state instead of the host failing on a missing structuredContent.
          return {
            // An ignored filter matters MOST here: "keine Themenseiten" plus a
            // typo the caller cannot see is the pair that sends someone looking
            // for pages that exist.
            content: [{ type: 'text' as const, text: hint }, ...unresolvedBlock, ...missingBlock],
            structuredContent: { total: 0, count: 0, results: [], ...missingField },
          };
        }

        const out = mergeThemePages(results, { merge, sort, maxResults: params.maxResults ?? 5 });

        // Optional swimlane content per page (JSON mode only): resolve each
        // Themenseite's structure via the shared resolver, bounded to ≤5 in
        // flight so a wide result set can't fan out into an upstream avalanche.
        if (params.includeContent && params.outputFormat === 'json') {
          await mapPool(out, 5, async (p: PresentedThemePage) => {
            // The variant id is already in hand from the merge — passing it lets
            // getTopicPageContent read variant and collection in parallel
            // instead of walking the page-config folder (measured 1238 → 774 ms).
            //
            // Only when we KNOW it is the one the page renders. A collection can
            // own several page-config folders and the listing may have resolved
            // none of the active one's variants (measured live 2026-08-07), and
            // then `variants[0]` is an arbitrary superseded copy. Handing over no
            // variant costs one round-trip and takes the authoritative chain:
            // collection → ccm:page_config_ref → ccm:page_config.default.
            const rendered = p.variants.find(v => v.isDefault)?.variantId;
            const { structure } = await getTopicPageContent({
              collectionId: p.collectionId,
              variantId: rendered || undefined,
            });
            if (structure) p.content = await resolveTopicPageSwimlanes(structure, params.maxPerSwimlane ?? 3);
            return null;
          });
        }

        const tpMeta = buildTopicPagesMeta(params, queryType, out.length, filters.educationalContext);
        // Cache only, like the browse tools: this listing carries up to 20 pages
        // and paying a children listing for each on first contact is the crawl
        // the cache exists to prevent. What it does not know is queued.
        //
        // Attached to the page, not handed to the renderer, so the Markdown
        // listing, the JSON payload and `structuredContent` read one field.
        const registries = cachedRegistriesFor(out.map(p => p.collectionId));
        for (const page of out) {
          const registry = registries.get(page.collectionId);
          if (registry) page.skillRegistry = registry;
        }
        const rendered = renderThemePages(out, tpMeta, params.outputFormat);
        return {
          content: [...rendered.content, ...unresolvedBlock, ...missingBlock],
          structuredContent: { ...themePagesAsNodeList(out), ...missingField },
        };
      } catch (err) {
        return toolError('Fehler bei der Themenseiten-Suche', err, { json: params.outputFormat === 'json' });
      }
    },
  });
}
