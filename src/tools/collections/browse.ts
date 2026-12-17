/**
 * tools/collections/browse.ts – Guided exploration of the collection tree:
 * list_top_collections (Fachportale under the WLO root) and
 * browse_collection_tree (sub-collections with optional content counts).
 */

import { logTerm } from '../../server/log-privacy.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { EduNode } from '../../repo/repo-api.js';
import {
  getChildCollectionsResult,
  getTopLevelCollections,
} from '../../repo/repo-api.js';
import { sortByTitle } from '../../ranking/reranker.js';
import { formatNode, nodeIdLine, oneLine, registrySummaryLines } from '../../nodes/formatter.js';
import { cachedRegistriesFor } from '../../services/skill-registry-cache.js';
import type { CollectionTreeNode } from '../../services/collection-traversal.js';
import { buildCollectionTree } from '../../services/collection-traversal.js';
import { resolveVocab } from '../../vocabs/vocabs.js';
import { log } from '../../server/logger.js';
import { mapPool } from '../../server/concurrency.js';
import { codedErrorResult, toolError } from '../shared.js';
import { registerMcpTool } from '../../apps/register.js';
import { browseTreeSchema, subjectPortalListSchema, withResolvedCollection } from '../../apps/outputSchemas.js';
import { collectionArgSchema, withCollectionByName } from './collection-arg.js';
import { toolText } from '../tool-text.js';

/**
 * Resolve a subject/Fachportal NAME (e.g. "Mathematik" or the abbreviation
 * "Mathe") to its portal node, so callers can drill down by name without a
 * separate list_top_collections round-trip. Tiered match — exact → prefix →
 * substring, shortest title wins on ties — tolerates paraphrased input.
 * Returns null when nothing matches. Pure (no I/O): the caller supplies the
 * portal list.
 */
export function matchSubjectPortal(portals: EduNode[], name: string): EduNode | null {
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  const title = (n: EduNode) => (formatNode(n).title || '').toLowerCase();
  const byShortestTitle = (a: EduNode, b: EduNode) => title(a).length - title(b).length;

  for (const tier of [
    (t: string) => t === needle,
    (t: string) => t.startsWith(needle),
    (t: string) => t.includes(needle),
  ]) {
    const hits = portals.filter(p => tier(title(p)));
    if (hits.length) return hits.sort(byShortestTitle)[0];
  }
  return null;
}

/**
 * @param browseWidgetUri – the W2 (interactive browse) `ui://` resource, when
 *   built; attached to both browse tools so an Apps-SDK host renders the
 *   drill-down explorer.
 */
export function registerBrowseTools(server: McpServer, browseWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'list_top_collections',
    title: toolText('list_top_collections.title'),
    widgetUri: browseWidgetUri,
    description: toolText('list_top_collections.description'),
    inputSchema: {
      educationalContext: z.string().optional().describe(
        toolText('list_top_collections.param.educationalContext')
      ),
      includeContentCounts: z.boolean().optional().default(false).describe(
        toolText('list_top_collections.param.includeContentCounts')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    },
    outputSchema: subjectPortalListSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      try {
        const listing = await getTopLevelCollections(100);
        // "No portals" is a statement about WLO; an unread listing is a
        // statement about the server. Fail loudly rather than answering
        // "…: 0" under the heading — that reads as a fact and is acted on as one.
        if (!listing.reachable) throw new Error('Die Fachportal-Liste ist derzeit nicht abrufbar.');
        const portals = listing.nodes;

        // Optional educational-context filter
        let filtered = portals;
        if (params.educationalContext) {
          const wantedUri = resolveVocab(params.educationalContext, 'educationalContext');
          if (wantedUri) {
            filtered = portals.filter(p => {
              const ec = p.properties?.['ccm:educationalcontext'] ?? [];
              // Keep portals that don't specify a context (apply to all) OR match.
              return ec.length === 0 || ec.includes(wantedUri);
            });
          }
        }

        // Deterministic alphabetical sort
        const sorted = sortByTitle(filtered);

        // Optional content-count enrichment — bounded concurrency (not raw
        // Promise.allSettled) so up to ~100 portals don't fan out at once.
        const counts: Record<string, number> = {};
        if (params.includeContentCounts) {
          await mapPool(sorted, 5, async (p) => {
            const id = p.ref?.id;
            if (!id) return null;
            const subs = await getChildCollectionsResult(id, 100);
            // Only record a count we actually learned: a 0 that came from a
            // failed listing would read as "this portal is empty".
            if (subs.reachable) counts[id] = subs.nodes.length;
            return null;
          });
        }

        const formatted = sorted.map(p => {
          const f = formatNode(p);
          return {
            ...f,
            subCollectionCount: params.includeContentCounts ? counts[f.nodeId] : undefined,
          };
        });

        // ATTACHED to the node, and before the format branches — a catalogue
        // that only a Markdown caller sees is the "switching output format
        // silently dropped it" defect `get_node_details` already carries a
        // comment about. `formattedNodeSchema` declares the field, so it
        // survives zod on the way into structuredContent.
        //
        // Cache only: this listing covers every portal, and a children call per
        // portal on first contact is the crawl the cache design exists to avoid.
        // What it does not know is queued and appears on the next call.
        const registries = cachedRegistriesFor(formatted.map(p => p.nodeId));
        for (const p of formatted) {
          const registry = registries.get(p.nodeId);
          if (registry) p.skillRegistry = registry;
        }

        if (params.outputFormat === 'json') {
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({ total: formatted.length, results: formatted }),
            }],
            structuredContent: { total: formatted.length, results: formatted },
          };
        }

        const lines: string[] = [`${toolText('list_top_collections.heading', { count: formatted.length })}\n`];
        for (const p of formatted) {
          const parts: string[] = [];
          parts.push(`## ${p.title}`);
          parts.push(nodeIdLine(p.nodeId, p.originalId));
          if (p.description) parts.push(`Beschreibung: ${p.description.slice(0, 300)}${p.description.length > 300 ? '…' : ''}`);
          if (p.disciplines.length) parts.push(`Fach: ${p.disciplines.join(', ')}`);
          if (p.educationalContexts.length) parts.push(`Bildungsstufe: ${p.educationalContexts.join(', ')}`);
          if (p.topicPageUrl) parts.push(`Themenseite: ${p.topicPageUrl}`);
          if (p.subCollectionCount !== undefined) parts.push(`Sub-Sammlungen: ${p.subCollectionCount}`);
          // Head line only — a portal listing is a chooser, and the catalogue of
          // thirty portals would bury it. The line names the count and the
          // nodeId, so nothing is asserted that is not shown.
          if (p.skillRegistry) parts.push(...registrySummaryLines(p.skillRegistry, { entries: false }));
          // Same record format and same reason as renderToText: every part is
          // one logical line, and a repository title carrying a newline would
          // otherwise open a second portal entry with a nodeId of its choosing.
          lines.push(parts.map(oneLine).join('\n'));
          lines.push('');
        }
        return {
          content: [{ type: 'text' as const, text: lines.join('\n').trim() }],
          structuredContent: { total: formatted.length, results: formatted },
        };
      } catch (err) {
        return toolError('Fehler beim Abruf der Fachportale', err, { json: params.outputFormat === 'json' });
      }
    },
  });

  registerMcpTool(server, {
    name: 'browse_collection_tree',
    title: toolText('browse_collection_tree.title'),
    widgetUri: browseWidgetUri,
    // The browse widget calls this tool from inside the iframe for drill-down.
    widgetAccessible: true,
    description: toolText('browse_collection_tree.description'),
    ...collectionArgSchema({
      nodeId: z.string().optional().describe(toolText('browse_collection_tree.param.nodeId')),
      subject: z.string().optional().describe(toolText('browse_collection_tree.param.subject')),
      depth: z.number().int().min(1).max(2).optional().default(1).describe(
        toolText('browse_collection_tree.param.depth')
      ),
      includeContentCounts: z.boolean().optional().default(false).describe(
        toolText('browse_collection_tree.param.includeContentCounts')
      ),
      includeContentPreview: z.number().int().min(1).max(5).optional().describe(
        toolText('browse_collection_tree.param.includeContentPreview')
      ),
      maxResults: z.number().int().min(1).max(100).optional().default(50),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    }, 'discipline'),
    outputSchema: withResolvedCollection(browseTreeSchema),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({
      idParam: 'nodeId', disciplineParam: 'discipline', disciplineFallback: params => params.subject,
    }, async (params) => {
      const depth = params.depth ?? 1;

      try {
        // Resolve the parent node: an explicit nodeId wins; otherwise resolve a
        // subject NAME to its Fachportal (saves a list_top_collections round-trip).
        let parentId = params.nodeId;
        if (!parentId && params.subject) {
          const listing = await getTopLevelCollections(100);
          // Without the portal list there is no "not found" to report — only an
          // unanswered question. Saying "Verfügbar: ." would invent an answer.
          if (!listing.reachable) throw new Error('Die Fachportal-Liste ist derzeit nicht abrufbar.');
          const portals = listing.nodes;
          const hit = matchSubjectPortal(portals, params.subject);
          if (!hit?.ref?.id) {
            const available = sortByTitle(portals)
              .map(p => oneLine(formatNode(p).title))
              .filter(Boolean)
              .join(', ');
            log.warn('no subject portal matched', { subject: logTerm(params.subject) });
            return codedErrorResult('not_found',
              `Kein Fachportal für "${oneLine(params.subject)}" gefunden. Verfügbar: ${available}.`,
              { field: 'subject' }, { json: params.outputFormat === 'json' });
          }
          parentId = hit.ref.id;
        }
        // Neither given: the tree starts at the repository's top level, the
        // same entry points `search_collections` lists without a query.

        // The bounded, cycle-guarded walk itself lives in services/ — a tool
        // module holds its schema and its rendering, never an algorithm.
        // `truncated` is disclosed below so the caller can offer a targeted
        // drill-down rather than presenting a slice as the whole tree.
        const { nodes: tree, truncated } = await buildCollectionTree({
          parentId,
          depth,
          maxResults: params.maxResults ?? 50,
          includeContentCounts: params.includeContentCounts ?? false,
          contentPreview: params.includeContentPreview,
        });
        // Before the format branches, and attached to the nodes — see
        // `list_top_collections` above for both reasons. `CollectionTreeNode` is
        // a `FormattedNode`, so the field and its schema entry already exist.
        const flat: CollectionTreeNode[] = [];
        const collect = (nodes: CollectionTreeNode[]) => {
          for (const n of nodes) {
            flat.push(n);
            if (n.children?.length) collect(n.children);
          }
        };
        collect(tree);
        const registries = cachedRegistriesFor(flat.map(n => n.nodeId));
        for (const n of flat) {
          const registry = registries.get(n.nodeId);
          if (registry) n.skillRegistry = registry;
        }

        // `parent` is empty for the top level; the browse widget labels that
        // case as the list of entry points rather than as a collection.
        const payload = { parent: parentId ?? '', depth, total: tree.length, results: tree, truncated };

        if (params.outputFormat === 'json') {
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
            structuredContent: payload,
          };
        }

        const lines: string[] = [parentId
          ? `Sub-Sammlungen unter ${parentId}: ${tree.length} (Tiefe ${depth})\n`
          : `Oberste Sammlungsebene: ${tree.length} (Tiefe ${depth})\n`];
        const renderTree = (nodes: CollectionTreeNode[], indent: number) => {
          for (const n of nodes) {
            const pad = '  '.repeat(indent);
            const cnt = n.fileCount !== undefined ? ` [${n.fileCount} Inhalte]`
              : n.contentsRefused ? ' [Inhalte nicht lesbar]'
                : n.contentsUnread ? ' [Inhalte nicht abrufbar]' : '';
            // oneLine per rendered value: this listing is line-oriented, so a
            // title carrying a newline would add a branch with a nodeId that
            // exists nowhere in the tree (same rule as renderToText).
            lines.push(oneLine(`${pad}- **${n.title}** (${n.nodeId})${cnt}`));
            for (const line of n.skillRegistry
              ? registrySummaryLines(n.skillRegistry, { entries: false }) : []) {
              lines.push(oneLine(`${pad}    ${line}`));
            }
            for (const p of n.contentPreview ?? []) {
              lines.push(oneLine(`${pad}    · ${p.title}`));
            }
            // An unread branch is unknown, not empty: left unsaid, the tree
            // looks complete and "there is nothing below" is the reading.
            if (n.childrenRefused) {
              lines.push(`${pad}  ⚠ Unterthemen mit dieser Anmeldung nicht lesbar — ob dort etwas liegt, ist offen; ein erneuter Aufruf ändert daran nichts.`);
            } else if (n.childrenUnread) {
              lines.push(`${pad}  ⚠ Unterthemen-Abruf nicht beantwortet — später erneut versuchen: browse_collection_tree mit nodeId=${n.nodeId}`);
            }
            if (n.children?.length) renderTree(n.children, indent + 1);
            if (n.hasMoreChildren) {
              lines.push(`${pad}  … weitere Unterthemen vorhanden — zum Öffnen: browse_collection_tree mit nodeId=${n.nodeId}`);
            }
          }
        };
        renderTree(tree, 0);
        if (truncated) {
          lines.push('');
          lines.push('Hinweis: Diese Übersicht zeigt zwei Ebenen in begrenzter Breite. Zweige mit dem Hinweis oben lassen sich gezielt einzeln öffnen.');
        }
        return {
          content: [{ type: 'text' as const, text: lines.join('\n').trim() }],
          structuredContent: payload,
        };
      } catch (err) {
        return toolError('Fehler beim Sub-Sammlungs-Abruf', err, { json: params.outputFormat === 'json' });
      }
    }),
  });
}
