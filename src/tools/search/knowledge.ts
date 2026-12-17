/**
 * tools/search/knowledge.ts – The ChatGPT knowledge convention: read-only `search`
 * and `fetch` tools with FIXED result shapes, so WLO can serve as a first-class
 * knowledge source for retrieval-augmented answers. Both duplicate their JSON
 * into content[0].text (what ChatGPT reads) AND structuredContent. They reuse
 * the existing services — no new retrieval logic.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readCollectionText } from '../../services/compendium.js';

import { buildRenderUrl, getNodeTextContent, readNodeMetadata } from '../../repo/repo-api.js';
import { formatNode } from '../../nodes/formatter.js';
import { searchAll } from '../../services/search.js';
import { inlineRestrictedPreviews } from '../../services/preview-inline.js';
import { registerMcpTool } from '../../apps/register.js';
import { capText } from '../../text/text-cap.js';
import {
  searchKnowledgeSchema, searchKnowledgeRichSchema,
  fetchDocumentSchema, fetchDocumentRichSchema,
} from '../../apps/outputSchemas.js';
import { codedErrorResult, nodeLookupMiss, toolError } from '../shared.js';
import { statusFailureCode } from '../../services/failure-code.js';
import { toolText } from '../tool-text.js';

/**
 * Cap on the fetched document text. 100 000 (user decision 2026-08-20 — 10 000
 * "klingt zu wenig") rather than unbounded, because this answer has no dial:
 * the convention allows only `id`, ChatGPT calls fetch on its own after
 * `search`, and the document travels TWICE (content[0].text and
 * structuredContent), so the cap is the only bound the chat's context has.
 */
const FETCH_TEXT_CAP = 100000;

/**
 * How many content hits `search` asks for. Higher than `search_all`'s
 * default of 8 on purpose: this tool cannot narrow anything (one `query`
 * parameter, no filters, no paging), so the only way it reaches a usable hit is
 * a slightly wider first page.
 */
const SEARCH_MAX_CONTENT = 10;
const SEARCH_MAX_COLLECTIONS = 5;

/**
 * Drop the inline compendium text from a rich `search` answer.
 *
 * On `search_all` the compendium is opt-in (`includeCompendium`, default
 * off), but the search projection carries it inline anyway, so it arrives
 * unasked. `search` has a single `query` parameter and can never opt in — and
 * the convention makes us send the payload TWICE (`content[0].text` and
 * `structuredContent`), which doubles it. Measured on staging 2026-08-09 for
 * "Klimawandel": 61 742 of 93 583 characters, 66 % of the answer. No widget
 * reads the field. Whoever wants the text has `get_collection_text`.
 */
function stripCompendium<T extends { compendiumText?: string }>(nodes: T[]): T[] {
  return nodes.map(({ compendiumText: _dropped, ...rest }) => rest as T);
}

export interface KnowledgeToolOptions {
  /** `lean` = the convention's minimum (default), `rich` = plus buckets + widget. */
  mode?: 'lean' | 'rich';
  /** `ui://…` results widget; attached in rich mode only (lean has nothing to render). */
  widgetUri?: string;
}

export function registerKnowledgeTools(server: McpServer, opts: KnowledgeToolOptions = {}): void {
  const rich = opts.mode === 'rich';
  registerMcpTool(server, {
    name: 'search',
    title: toolText('search.title'),
    description: rich
      ? toolText('search.description.rich', { delimitation: toolText('search.delimitation') })
      : toolText('search.description.lean', { delimitation: toolText('search.delimitation') }),
    inputSchema: {
      query: z.string().min(1).max(200).describe(toolText('search.param.query')),
    },
    outputSchema: rich ? searchKnowledgeRichSchema : searchKnowledgeSchema,
    annotations: { readOnlyHint: true },
    // Lean mode declares no widget: there is nothing in {id,title,url} to render.
    widgetUri: rich ? opts.widgetUri : undefined,
    handler: async (params: { query: string }) => {
      try {
        const envelope = await searchAll({
          query: params.query,
          maxContent: SEARCH_MAX_CONTENT,
          maxCollections: SEARCH_MAX_COLLECTIONS,
        });
        const all = [
          ...envelope.content.results,
          ...envelope.collections.results,
          ...envelope.topicPages.results,
        ];
        // The ChatGPT knowledge convention requires an absolute, openable `url`;
        // fall back to the in-repo render URL when the node has no external link.
        // A topic page's own URL wins: formatNode fills `url` from content.url
        // for a collection node, so trying `url` first cited every topic page by
        // its /components/render/ link instead (measured on staging 2026-08-09).
        // Only topic pages carry topicPageUrl, so content nodes are unaffected.
        const results = all.map(n => ({ id: n.nodeId, title: n.title, url: n.topicPageUrl || n.url || buildRenderUrl(n.nodeId) }));
        // `results` FIRST and untouched in both modes — rich only adds siblings.
        // A connector that rejects the extra keys is the risk this mode carries;
        // one that ignores them reads exactly what lean mode would have sent.
        const payload = rich
          ? {
              results,
              ...envelope,
              content:     { ...envelope.content,     results: stripCompendium(envelope.content.results) },
              collections: { ...envelope.collections, results: stripCompendium(envelope.collections.results) },
              topicPages:  { ...envelope.topicPages,  results: stripCompendium(envelope.topicPages.results) },
            }
          : { results };
        // Rich renders the results widget, so restricted previews travel the
        // same widget-only channel as on search_all; lean has no widget to
        // read them, so the fetches are not paid there.
        const inlined = rich ? await inlineRestrictedPreviews(envelope.content.results) : {};
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
          structuredContent: payload,
          ...(Object.keys(inlined).length ? { _meta: { 'wlo/previewData': inlined } } : {}),
        };
      } catch (err) {
        return toolError('Fehler bei der Wissenssuche', err);
      }
    },
  });

  registerMcpTool(server, {
    name: 'fetch',
    title: toolText('fetch.title'),
    description: rich ? toolText('fetch.description.rich') : toolText('fetch.description.lean'),
    inputSchema: {
      id: z.string().min(1).describe(toolText('fetch.param.id')),
    },
    outputSchema: rich ? fetchDocumentRichSchema : fetchDocumentSchema,
    annotations: { readOnlyHint: true },
    // Same reasoning as `search`: the lean document has no renderable node in it.
    widgetUri: rich ? opts.widgetUri : undefined,
    handler: async (params: { id: string }) => {
      try {
        // Same distinction as get_node_details: a citation tool that reports a
        // refused record as absent teaches the model the source does not exist.
        const { node, status } = await readNodeMetadata(params.id);
        if (!node) {
          return codedErrorResult(statusFailureCode(status), nodeLookupMiss(params.id, status), { nodeId: params.id });
        }
        const f = formatNode(node);
        // Prefer the curated compendium text, then the stored full text, then
        // the description — whichever is the richest available document body.
        // Through the one reader: `formatNode` carries only the
        // `hasCompendium` signal, and reading the field from it silently
        // demoted every collection fetch to its description. A collection whose
        // text could not be read falls through to the description like one
        // without a text; the document is a citation, not a verdict on the text.
        let text = '';
        if (f.nodeType === 'collection') {
          const read = await readCollectionText(f.originalId ?? params.id, node.properties);
          text = (read.ok ? read.text : null) ?? '';
        }
        if (!text) text = (await getNodeTextContent(params.id)) ?? '';
        if (!text) text = f.description ?? '';
        text = capText(text, FETCH_TEXT_CAP).text;

        const doc = {
          id: f.nodeId,
          title: f.title,
          text,
          url: f.topicPageUrl || f.url || buildRenderUrl(f.nodeId),   // see `search`
          metadata: {
            disciplines: f.disciplines,
            educationalContexts: f.educationalContexts,
            learningResourceTypes: f.learningResourceTypes,
            license: f.license,
            publisher: f.publisher,
            nodeType: f.nodeType,
          },
        };
        // The convention document FIRST and untouched; rich adds the same node
        // in the shape the results widget renders, so the detail answer is no
        // longer poorer than get_node_details on the very fields a reader needs
        // (preview image, download link, description).
        const payload = rich ? { ...doc, total: 1, count: 1, results: [f] } : doc;
        // Same rule as `search`: only rich renders a widget that could show it.
        const inlined = rich ? await inlineRestrictedPreviews([f]) : {};
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
          structuredContent: payload,
          ...(Object.keys(inlined).length ? { _meta: { 'wlo/previewData': inlined } } : {}),
        };
      } catch (err) {
        return toolError('Fehler beim Dokumentabruf', err);
      }
    },
  });
}
