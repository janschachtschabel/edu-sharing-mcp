/**
 * tools/collections/collections.ts – Collection tools:
 * search_collections (keyword + tree-traversal fallback) and
 * get_collection_contents (contents/sub-collections of a collection).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { EduNode } from '../../repo/repo-api.js';
import {
  REPOSITORY_URL,
  getChildCollectionsResult,
  getTopLevelCollections,
  getCollectionContents,
} from '../../repo/repo-api.js';
import { searchCollections } from '../../services/collection-search.js';
import { rerankNodes } from '../../ranking/reranker.js';
import type { FormattedNode } from '../../nodes/formatter.js';
import { formatNodes, oneLine, registryHintFor, renderToJson, renderToText } from '../../nodes/formatter.js';
import { ensureRegistries } from '../../services/skill-registry-cache.js';
import type { LabeledCriterion } from '../../vocabs/filter-criteria.js';
import { buildFilterCriteria, formatUnresolvedHint, licenseFilterNotice } from '../../vocabs/filter-criteria.js';
import { queryMetaContent, subjectRegistryText, toolError } from '../shared.js';
import { searchWithinCollection } from '../../services/search.js';
import {
  RECURSIVE_SKIP_MAX,
  collectRecursiveContents,
  findCollectionsByTreeTraversal,
} from '../../services/collection-traversal.js';
import { registerMcpTool } from '../../apps/register.js';
import { nodeListSchema, withResolvedCollection } from '../../apps/outputSchemas.js';
import { collectionArgSchema, withCollectionByName } from './collection-arg.js';
import { nodeMatchesCriteria } from '../../nodes/node-match.js';
import { toolText } from '../tool-text.js';
import { contentTypeExamples, dimensionLabel, filterableAmong, profileParams } from '../profile-params.js';


/** `search_collections`' filter sentence, naming the filter parameters the profile offers. */
function searchCollectionsFilterSentence(): string {
  const filters = filterableAmong(['discipline', 'educationalContext']);
  return filters.length ? toolText('search_collections.filterSentence', { filters: filters.join(', ') }) : '';
}

/** `search_within_collection`'s filter clause: the subject, level and type filters the profile offers. */
function withinCollectionFilterClause(): string {
  const filters = filterableAmong(['discipline', 'educationalContext', 'learningResourceType']).map(dimensionLabel);
  return filters.length ? toolText('search_within_collection.filterClause', { filters: filters.join('/') }) : '';
}

export function registerCollectionTools(server: McpServer, searchResultsWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'search_collections',
    widgetUri: searchResultsWidgetUri,
    title: toolText('search_collections.title'),
    description: toolText('search_collections.description', { filterSentence: searchCollectionsFilterSentence() }),
    ...profileParams({
      query: z.string().optional().default('').describe(toolText('search_collections.param.query')),
      parentNodeId: z.string().optional().describe(
        toolText('search_collections.param.parentNodeId')
      ),
      educationalContext: z.string().optional().describe(
        toolText('search_collections.param.educationalContext')
      ),
      discipline: z.string().optional().describe(
        toolText('search_collections.param.discipline')
      ),
      maxResults: z.number().int().min(1).max(50).optional().default(5).describe(
        toolText('search_collections.param.maxResults')
      ),
      excludeNodeIds: z.array(z.string()).max(200).optional().describe(
        toolText('search_collections.param.excludeNodeIds')
      ),
      includeSkillRegistry: z.boolean().optional().default(false).describe(
        toolText('search_collections.param.includeSkillRegistry')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown').describe(
        toolText('search_collections.param.outputFormat')
      ),
    }),
    outputSchema: nodeListSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      const maxResults = params.maxResults ?? 5;
      const excluded = new Set(params.excludeNodeIds ?? []);

      // The backend collections query rejects extra vocab criteria (400,
      // live-verified 2026-07-17), so the resolved filters are applied LOCALLY:
      // both the keyword projection and the children listing carry
      // ccm:taxonid / ccm:educationalcontext. (userRole is not offered — that
      // property is absent from the keyword projection, so it could never match.)
      const { criteria: collCriteria, labeled: collLabeledCriteria, unresolved } = buildFilterCriteria(params);
      const unresolvedHint = formatUnresolvedHint(unresolved);

      const keepNode = (n: EduNode) =>
        !(excluded.size && excluded.has(n.ref?.id ?? '')) && nodeMatchesCriteria(n, collCriteria);

      const renderOut = async (nodes: EduNode[], qType: string, emptyMsg = 'Keine Sammlungen gefunden.') => {
        const kept = nodes.filter(keepNode);
        // Shown-set semantics: after local exclusion + criteria filtering the
        // pre-filter backend count would overstate the result.
        const total = kept.length;
        // Uniform reranking (as for content): by relevance when a query is
        // present; rerankNodes is a no-op for an empty query (browse) and
        // otherwise only removes deleted nodes — it cannot lose anything relevant.
        const ranked = rerankNodes(kept, params.query ?? '');
        const formatted = formatNodes(ranked.slice(0, maxResults));
        // After the cap, so the cost is bounded by what is shown. Ordinary: free
        // for a remembered collection, and a cold one is queued so the next call
        // for it costs nothing. Forced (`includeSkillRegistry`, 2 upstream calls
        // per collection, ~1.0–1.4 s, measured 2026-08-10): every collection is
        // looked up fresh, and nothing remembered stands in for a lookup that
        // failed or answered "none".
        const answered = await ensureRegistries(formatted, { force: Boolean(params.includeSkillRegistry) });
        // The pointer covers exactly the collections whose lookup did NOT
        // answer. A collection WITHOUT a registry carries no field, so the
        // nodes alone cannot tell "not looked up" from "looked up, none there";
        // suppressing the pointer whenever the lookup was REQUESTED reported a
        // failed lookup as "checked, none there".
        const unchecked = formatted.filter(n => n.nodeType === 'collection' && !n.skillRegistry
          && !answered.has(n.nodeId));
        const listed = renderToText(formatted, total, { registryHint: false });
        const text = (params.outputFormat ?? 'markdown') === 'json'
          ? renderToJson(formatted, total)
          : (formatted.length ? [listed, ...registryHintFor(unchecked).map(oneLine)].join('\n\n') : emptyMsg);
        const baseCriteria: LabeledCriterion[] = params.query?.trim()
          ? [{ property: 'ngsearchword', values: [params.query] }]
          : [];
        const meta = queryMetaContent({
          toolName: 'search_collections',
          queryType: qType,
          searchTerm: params.query ?? '',
          criteria: [...baseCriteria, ...collLabeledCriteria],
          pagination: { maxItems: maxResults, skipCount: 0, totalResults: total },
          repositoryUrl: REPOSITORY_URL,
          unresolvedFilters: unresolved.length ? unresolved : undefined,
        });
        const content = [{ type: 'text' as const, text }];
        if (unresolvedHint) content.push({ type: 'text' as const, text: unresolvedHint });
        content.push(meta);
        return { content, structuredContent: { total, count: formatted.length, results: formatted } };
      };

      try {
        const query: string = params.query.trim();
        if (query && !params.parentNodeId) {
          // Over-fetch by the exclusion count so excluded ids cannot shrink the
          // page below maxResults (audit Q-3; mirrors the content-search H1 fix).
          // The `+200` clamp is redundant while the schema caps excludeNodeIds
          // at 200, and kept as a second bound if that cap ever moves.
          const upstreamMax = Math.min(maxResults + excluded.size, maxResults + 200);
          const directHits = await searchCollections(query, upstreamMax);
          const keptDirect = directHits.filter(keepNode);
          // When every direct hit was excluded or filtered out, fall through to
          // the tree traversal instead of returning an empty page (audit Q-3).
          if (keptDirect.length > 0) {
            return await renderOut(keptDirect, 'keyword_collections');
          }
        }

        const level1 = params.parentNodeId
          ? await getChildCollectionsResult(params.parentNodeId, 100)
          : await getTopLevelCollections(100);
        // An unread listing must not become "nothing found": both answers below
        // are statements about the catalogue ("no collections", "try a broader
        // term") that the caller will act on, and neither is true when the
        // repository simply did not answer.
        if (!level1.reachable) {
          throw new Error(params.parentNodeId
            ? `Die Sammlungsliste zu ${params.parentNodeId} ist derzeit nicht erreichbar.`
            : 'Die Liste der obersten Sammlungen ist derzeit nicht erreichbar.');
        }

        if (!query) {
          return await renderOut(level1.nodes, 'collection_children');
        }

        const matches = await findCollectionsByTreeTraversal(level1.nodes, query);

        // An empty match goes through renderOut too, so a JSON caller gets the
        // same JSON shape as for a hit and markdown gets the advice sentence.
        return await renderOut(matches, 'collection_tree_traversal',
          `Keine Sammlungen gefunden für "${query}". Versuche einen übergeordneten Begriff (z.B. "Mathematik" statt "Bruchrechnung") oder frag nach verfügbaren Sammlungen ohne Suchbegriff.`);
      } catch (err) {
        return toolError('Fehler bei der Sammlungssuche', err, { json: params.outputFormat === 'json' });
      }
    },
  });

  registerMcpTool(server, {
    name: 'get_collection_contents',
    title: toolText('get_collection_contents.title'),
    widgetUri: searchResultsWidgetUri,
    description: toolText('get_collection_contents.description'),
    ...collectionArgSchema({
      skillContext: z.string().max(120).optional().describe(
        toolText('get_collection_contents.param.skillContext')
      ),
      nodeId: z.string().optional().describe(toolText('get_collection_contents.param.nodeId')),
      query: z.string().optional().describe(
        toolText('get_collection_contents.param.query')
      ),
      contentFilter: z.enum(['files', 'folders', 'both']).optional().default('files').describe(
        toolText('get_collection_contents.param.contentFilter')
      ),
      includeSubcollections: z.boolean().optional().default(false).describe(
        toolText('get_collection_contents.param.includeSubcollections')
      ),
      maxResults: z.number().int().min(1).max(100).optional().default(20).describe(
        toolText('get_collection_contents.param.maxResults')
      ),
      skipCount: z.number().int().min(0).optional().default(0).describe(
        toolText('get_collection_contents.param.skipCount')
      ),
      excludeNodeIds: z.array(z.string()).max(200).optional().describe(
        toolText('get_collection_contents.param.excludeNodeIds')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    }, 'discipline'),
    outputSchema: withResolvedCollection(nodeListSchema),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({ idParam: 'nodeId', disciplineParam: 'discipline', requireCollection: true }, async (params) => {
      const filter = (params.contentFilter ?? 'files') as 'files' | 'folders' | 'both';
      const maxResults = params.maxResults ?? 20;
      const skipCount = params.skipCount ?? 0;
      // Explicit element type: the seam hands the handler untyped args, so an
      // inferred Set<unknown> would not satisfy collectRecursiveContents.
      const excluded = new Set<string>(params.excludeNodeIds ?? []);

      try {
        let allNodes: FormattedNode[] = [];
        let totalHits = 0;
        let effectiveSkip = skipCount;

        if (params.includeSubcollections && filter === 'files') {
          // The BFS has no upstream offset, so paginate locally: collect
          // skip+max rows and slice. The skip window is capped so a huge
          // skipCount cannot force a crawl of the entire subtree.
          effectiveSkip = Math.min(skipCount, RECURSIVE_SKIP_MAX);
          const recursive = await collectRecursiveContents(params.nodeId, maxResults + effectiveSkip, excluded, params.query);
          allNodes = recursive.nodes.slice(effectiveSkip);
          totalHits = recursive.totalHits;
        } else {
          // Cap the upstream page size: excluded.size is bounded (schema max 200)
          // but we still don't want a caller to force an oversized upstream query.
          const upstreamMax = Math.min(maxResults + excluded.size, maxResults + 200);
          const response = await getCollectionContents(params.nodeId, filter, upstreamMax, skipCount);
          totalHits = response.pagination.total;
          let nodes = response.nodes;
          if (excluded.size) nodes = nodes.filter(n => !excluded.has(n.ref?.id ?? ''));
          if (params.query?.trim() && filter !== 'folders') {
            nodes = rerankNodes(nodes, params.query);
          }
          allNodes = formatNodes(nodes.slice(0, maxResults));
        }
        await ensureRegistries(allNodes);
        // The listing above answers for the CHILDREN; this answers for the
        // collection the caller named, which never appears among them — and
        // with `contentFilter="files"` the children are materials, so the
        // enrichment had nothing to attach to at all.
        const subjectRegistry = await subjectRegistryText(params.nodeId, params.skillContext);

        const text = (params.outputFormat ?? 'markdown') === 'json'
          ? renderToJson(allNodes, totalHits)
          : (renderToText(allNodes, totalHits) || 'Sammlung ist leer oder nodeId nicht gefunden.');
        const meta = queryMetaContent({
          toolName: 'get_collection_contents',
          queryType: params.includeSubcollections ? 'collection_children_recursive' : 'collection_children',
          searchTerm: params.query ?? '',
          criteria: [{ property: 'nodeId', values: [params.nodeId] },
                     { property: 'contentFilter', values: [filter] }],
          pagination: { maxItems: maxResults, skipCount: effectiveSkip, totalResults: totalHits },
          repositoryUrl: REPOSITORY_URL,
        });
        // Its own content block, never appended to `text`: in json mode `text`
        // IS the payload, and German prose glued to it makes JSON.parse throw
        // (the same rule the sibling tools follow for their hints).
        const content = [{ type: 'text' as const, text }];
        if (subjectRegistry) content.push({ type: 'text' as const, text: subjectRegistry });
        content.push(meta);
        return {
          content,
          structuredContent: { total: totalHits, count: allNodes.length, results: allNodes },
        };
      } catch (err) {
        return toolError('Fehler beim Abruf der Sammlungsinhalte', err, { json: params.outputFormat === 'json' });
      }
    }),
  });

  registerMcpTool(server, {
    name: 'search_within_collection',
    title: toolText('search_within_collection.title'),
    widgetUri: searchResultsWidgetUri,
    description: toolText('search_within_collection.description', { filterClause: withinCollectionFilterClause() }),
    ...collectionArgSchema({
      skillContext: z.string().max(120).optional().describe(
        toolText('search_within_collection.param.skillContext')
      ),
      nodeId: z.string().optional().describe(toolText('search_within_collection.param.nodeId')),
      query: z.string().optional().default('').describe(toolText('search_within_collection.param.query')),
      educationalContext: z.string().optional().describe(toolText('search_within_collection.param.educationalContext')),
      discipline: z.string().optional().describe(toolText('search_within_collection.param.discipline')),
      userRole: z.string().optional().describe(toolText('search_within_collection.param.userRole')),
      learningResourceType: z.string().optional().describe(toolText('search_within_collection.param.learningResourceType', { examples: contentTypeExamples(', ') })),
      publisher: z.string().optional().describe(toolText('search_within_collection.param.publisher')),
      license: z.string().optional().describe(toolText('search_within_collection.param.license')),
      maxResults: z.number().int().min(1).max(50).optional().default(10).describe(toolText('search_within_collection.param.maxResults')),
      skipCount: z.number().int().min(0).optional().default(0).describe(toolText('search_within_collection.param.skipCount')),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    }, 'collectionDiscipline'),
    outputSchema: withResolvedCollection(nodeListSchema),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({ idParam: 'nodeId', disciplineParam: 'collectionDiscipline', requireCollection: true }, async (params) => {
      try {
        const res = await searchWithinCollection({
          nodeId: params.nodeId,
          query: params.query,
          educationalContext: params.educationalContext,
          discipline: params.discipline,
          userRole: params.userRole,
          publisher: params.publisher,
          learningResourceType: params.learningResourceType,
          license: params.license,
          maxResults: params.maxResults,
          skipCount: params.skipCount,
        });

        const text = (params.outputFormat ?? 'markdown') === 'json'
          ? renderToJson(res.results, res.pagination.total)
          : (renderToText(res.results, res.pagination.total) || 'Keine Inhalte in dieser Sammlung gefunden.');
        // Never let a sampled answer look exhaustive.
        const sampleHint = res.truncated
          ? `\n_Hinweis: Durchsucht wurden die ersten 100 von ${res.collectionTotal} Inhalten dieser Sammlung._`
          : '';

        // The licence pass can empty this result on its own, and then the sub-
        // collection hint below would send the caller one level down while the
        // material sits right here under a licence they did not ask for.
        const licenceNotice = licenseFilterNotice(res.licenseChecked, res.pagination.total, params.license);

        // A bare "0 Treffer" is indistinguishable from "this collection does
        // not exist" and from "there is nothing on the topic" (audit
        // 2026-07-30). The usual cause on a portal-level collection is that the
        // material sits one level DOWN: matching runs over the direct contents,
        // and those are sub-collections. Measured on the Mathematik portal: 15
        // direct entries, none matching "Bruch", 11 sub-collections below — so
        // the trigger is "no MATCHES", not "no contents at all".
        let emptyHint = '';
        if (res.results.length === 0) {
          const folders = await getCollectionContents(params.nodeId, 'folders', 1, 0)
            .catch(() => null);
          const subs = folders?.pagination.total ?? 0;
          if (subs > 0) {
            emptyHint = res.collectionTotal > 0
              ? `\n\n_Keiner der ${res.collectionTotal} direkten Inhalte dieser Sammlung passt zur Suche. Sie hat ${subs} Unter-Sammlung(en) — liste sie mit get_collection_contents (contentFilter="folders") auf und suche dann gezielt in einer davon._`
              : `\n\n_Diese Sammlung enthält keine eigenen Materialien, sondern ${subs} Unter-Sammlung(en). Liste sie mit get_collection_contents (contentFilter="folders") auf und suche dann in einer davon._`;
          }
        }

        const meta = queryMetaContent({
          toolName: 'search_within_collection',
          // The scope is the collection's own contents listing, matched locally
          // — the backend has no collection-scoped search (400 on primaryparent).
          queryType: 'collection_children_filtered',
          searchTerm: res.query,
          criteria: [
            { property: 'nodeId', values: [params.nodeId] },
            ...(res.query ? [{ property: 'ngsearchword', values: [res.query] }] : []),
            ...res.labeled,
          ],
          pagination: { maxItems: params.maxResults ?? 10, skipCount: params.skipCount ?? 0, totalResults: res.pagination.total },
          repositoryUrl: REPOSITORY_URL,
          unresolvedFilters: res.unresolved.length ? res.unresolved : undefined,
        });

        // Each hint rides as its OWN content block rather than being appended to
        // `text`: in json mode `text` is the payload, and a German sentence glued
        // to it makes JSON.parse throw for every client that reads it (the same
        // rule search_content follows for the unresolved-filter hint).
        const hint = formatUnresolvedHint(res.unresolved);
        // Which skills this collection has approved — the collection is the
        // subject of the call and never appears in its own result list.
        const subjectRegistry = await subjectRegistryText(params.nodeId, params.skillContext);
        const content = [{ type: 'text' as const, text }];
        // The registry goes LAST. `licenceNotice` and `emptyHint` say why this
        // result may be empty or short — the reader has to see those next to the
        // result, not below a catalogue that can run to a hundred lines.
        for (const extra of [sampleHint, licenceNotice, emptyHint, hint, subjectRegistry]) {
          if (extra.trim()) content.push({ type: 'text' as const, text: extra.trim() });
        }
        content.push(meta);
        return {
          content,
          structuredContent: { total: res.pagination.total, count: res.results.length, results: res.results },
        };
      } catch (err) {
        return toolError('Fehler bei der Suche in der Sammlung', err, { json: params.outputFormat === 'json' });
      }
    }),
  });
}
