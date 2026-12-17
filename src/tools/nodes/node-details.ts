/**
 * tools/nodes/node-details.ts – Detail retrieval for single/multiple nodes:
 * get_node_details (metadata + full text + parents) and
 * get_nodes_details (bulk variant).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import {
  buildRenderUrl,
  getNodeTextContent,
  readNodeMetadata,
  readNodeTextContent,
  storedTextAnswered,
  type EduNode,
} from '../../repo/repo-api.js';
import { formatNode, nodeIdLine, NOT_PUBLIC_LINE, oneLine, registrySummaryLines } from '../../nodes/formatter.js';
import { accessInfo, accessInfoLines } from '../../nodes/node-access.js';
import { qualityInfo, qualityLines } from '../../nodes/node-quality.js';
import { getParentCollections } from '../../services/node-collections.js';
import { ensureRegistries } from '../../services/skill-registry-cache.js';
import { registerMcpTool } from '../../apps/register.js';
import { capText } from '../../text/text-cap.js';
import { nodeListSchema } from '../../apps/outputSchemas.js';
import { nodeLookupMiss, subjectRegistryText, toolError } from '../shared.js';
import { failureFields, statusFailureCode, type MissingPart } from '../../services/failure-code.js';
import { mapPool } from '../../server/concurrency.js';
import { readCollectionText } from '../../services/compendium.js';
import { toolText } from '../tool-text.js';
import { profileParams } from '../profile-params.js';
import { PROFILE, dimension, type Dimension, type Profile } from '../../profile/profile.js';

/** The stored values of a dimension, from the property the profile names. */
function rawValues(props: Record<string, string[]>, name: Dimension): string[] {
  const property = dimension(name)?.property;
  return property ? props[property] ?? [] : [];
}

/** The dimensions `includeRaw` reports — the publisher is free text and has no unresolved form. */
const RAW_DIMENSIONS: readonly Dimension[] = ['discipline', 'educationalContext', 'userRole', 'learningResourceType', 'license'];

/**
 * The properties `includeRaw` reads on this profile, as the description names
 * them. Derived from the same dimensions as the payload, so the description
 * cannot list a field another instance does not have.
 */
export function rawProperties(profile: Profile = PROFILE): string[] {
  return RAW_DIMENSIONS.flatMap(name => {
    const property = dimension(name, profile)?.property;
    return property ? [property] : [];
  });
}

// Full-text length caps. JSON/bulk output carries the fuller text for machine
// consumers; the human-readable markdown detail view uses a shorter preview
// (deep text is available via get_collection_text). Named so the two are an
// explicit choice, not stray literals.
const TEXT_CONTENT_CAP = 4000;
const TEXT_CONTENT_MARKDOWN_CAP = 2000;

/**
 * Preview length of the compendium text in the markdown record — the same cap
 * `formatter.renderToText` applies to the same field. Without it a detail call
 * asking for title and licence returned an entire editorial essay inline; the
 * untruncated text is what `get_collection_text` is for.
 */
const COMPENDIUM_PREVIEW_CAP = 500;

/** Same idea for the description, and the same value `renderToText` uses. */
const DESCRIPTION_PREVIEW_CAP = 400;

/**
 * How many nodes of a bulk call may have their full text fetched.
 *
 * `/textContent` is the slow endpoint (median 4.6 s, max 9.2 s measured — see
 * `repo-node-text.ts`), so 50 ids at pool width 10 is five waves: ~23 s at the
 * median and ~46 s at the maximum, spent before a single line reaches the
 * caller. The remaining ids are NAMED in the response rather than silently left
 * textless.
 *
 * The cap is about that WAIT, not about a server-side limit. This comment used
 * to say the batch "can outlast the server's own 30 s request timeout"; measured
 * 2026-08-17, `httpServer.requestTimeout` bounds RECEIVING a request and not the
 * work on it — a handler answering after 35 s delivers its response — which is
 * also why this server's SSE streams survive. What gives up is the client, on a
 * budget we cannot see.
 */
const TEXT_ENRICH_MAX = 20;

/**
 * @param searchResultsWidgetUri – the W1 (results) `ui://` resource, when
 *   built. One node is a list of one: the widget shows its tile, and "Details"
 *   opens the Einzelansicht that already existed for exactly this shape — the
 *   tool answering "tell me about THIS material" rendered nothing until then
 *   (audit 2026-07-30). Only `get_node_details` is wired; `get_nodes_details`
 *   is a model-internal batch resolver with no display job.
 */
export function registerNodeDetailTools(server: McpServer, searchResultsWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'get_node_details',
    title: toolText('get_node_details.title'),
    widgetUri: searchResultsWidgetUri,
    description: toolText('get_node_details.description', { rawProperties: rawProperties().join(', ') }),
    ...profileParams({
      skillContext: z.string().max(120).optional().describe(
        toolText('get_node_details.param.skillContext')
      ),
      nodeId: z.string().describe(toolText('get_node_details.param.nodeId')),
      includeTextContent: z.boolean().optional().default(false).describe(
        toolText('get_node_details.param.includeTextContent')
      ),
      includeParents: z.boolean().optional().default(false).describe(
        toolText('get_node_details.param.includeParents')
      ),
      includeRaw: z.boolean().optional().default(false).describe(
        toolText('get_node_details.param.includeRaw')
      ),
      includeQualityInfo: z.boolean().optional().default(false).describe(
        toolText('get_node_details.param.includeQualityInfo')),
      includeAccessInfo: z.boolean().optional().default(false).describe(
        toolText('get_node_details.param.includeAccessInfo')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown').describe(
        toolText('get_node_details.param.outputFormat')
      ),
    }),
    outputSchema: nodeListSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      try {
        const { node, status } = await readNodeMetadata(params.nodeId);
        if (!node) {
          // A miss still satisfies the schema, so the widget shows its empty
          // state instead of the host failing on a missing structuredContent.
          // WHY the status matters here: 401/403/5xx all produced "not found",
          // which tells a teacher a non-public material does not exist.
          // In JSON mode the first text block must parse, so it carries the same
          // object the structured part does; the prose sentence is markdown only.
          const structuredMiss = { total: 0, count: 0, results: [], missing: [{ part: 'node', code: statusFailureCode(status) }] };
          return {
            content: [{
              type: 'text' as const,
              text: params.outputFormat === 'json' ? JSON.stringify(structuredMiss) : nodeLookupMiss(params.nodeId, status),
            }],
            structuredContent: structuredMiss,
          };
        }

        const props = node.properties ?? {};
        const formatted = formatNode(node);
        // A collection's approved skills belong to the record being detailed, so
        // they are attached to it rather than added beside it: both output
        // formats and the widget then carry them without a second rule. A no-op
        // for a material — `ensureRegistries` skips anything that is not a
        // collection.
        await ensureRegistries([formatted]);

        // Extras that don't fit into FormattedNode. The text read reports its
        // status: "nothing stored" and "we could not read it" are different
        // answers, and only the first is a statement about the material.
        const renderUrl = buildRenderUrl(params.nodeId);
        const textRead = params.includeTextContent
          ? await readNodeTextContent(params.nodeId)
          : { text: null, status: 200, none: true as const };
        const fullText = textRead.text;
        // Not `/parents`: that endpoint carries ancestors for a collection and
        // an empty list for a material, so it answered "in no collection" for
        // records that were in several. See `getParentCollections`.
        const parentOutcome = params.includeParents
          ? await getParentCollections(node, params.nodeId)
          : ({ status: 'ok', collections: [] } as const);
        const parents = parentOutcome.status === 'ok' ? parentOutcome.collections : [];
        // Free: `readNodeMetadata` already read `-all-`, so this is a projection
        // of properties in hand, not a second request. Behind a flag anyway —
        // the point of opt-in here is that no existing answer grows.
        const access = params.includeAccessInfo ? accessInfo(props) : {};
        const quality = params.includeQualityInfo ? qualityInfo(props) : {};

        // The enrichments that were asked for and did not come back, coded —
        // the prose sentences below say the same for a reader.
        const missing: MissingPart[] = [
          ...(params.includeParents && parentOutcome.status === 'unknown'
            ? [{ part: 'parents', ...failureFields(new Error(parentOutcome.detail)) }] : []),
          ...(params.includeTextContent && !fullText && !storedTextAnswered(textRead)
            ? [{ part: 'textContent', code: statusFailureCode(textRead.status === 200 ? 0 : textRead.status) }] : []),
        ];
        // One node is a list of one — the shape the results widget renders.
        const structuredContent = { total: 1, count: 1, results: [formatted], ...(missing.length ? { missing } : {}) };

        // ── JSON output ───────────────────────────────────────────────────
        if (params.outputFormat === 'json') {
          const payload: Record<string, unknown> = {
            ...formatted,
            renderUrl,
          };
          if (params.includeParents) {
            payload['parents'] = parents;
            // An empty list and a failed lookup must not read the same.
            if (parentOutcome.status === 'unknown') payload['parentsError'] = parentOutcome.detail;
          }
          if (params.includeTextContent) {
            payload['textContent'] = fullText ? capText(fullText, TEXT_CONTENT_CAP).text : '';
            // An empty string and a failed read must not read the same, for the
            // same reason `parentsError` exists.
            if (!fullText && !storedTextAnswered(textRead)) {
              payload['textContentError'] = textRead.status === 200
                ? 'Der Volltext konnte nicht gelesen werden (keine verwertbare Antwort des Repositorys).'
                : `Der Volltext konnte nicht gelesen werden (HTTP ${textRead.status}).`;
            }
          }
          if (missing.length) payload['missing'] = missing;
          if (params.includeAccessInfo) payload['accessInfo'] = access;
          if (params.includeQualityInfo) payload['qualityInfo'] = quality;
          if (params.includeRaw) {
            payload['raw'] = {
              disciplines: rawValues(props, 'discipline'),
              educationalContexts: rawValues(props, 'educationalContext'),
              userRoles: rawValues(props, 'userRole'),
              learningResourceTypes: rawValues(props, 'learningResourceType'),
              license: rawValues(props, 'license')[0] ?? '',
            };
          }
          return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], structuredContent };
        }

        // ── Markdown output (default, backward-compat with consumers that parse text) ──
        // This is the same line-oriented format `formatter.renderToText` emits —
        // `## title` opens a record, `Key: value` carries a field — and it is
        // built by hand here. Every value in it is repository-supplied, so it
        // needs renderToText's protection too: the `lines` array is flattened
        // with `oneLine` before joining (see below), or a newline in a title
        // would open a second record with its own nodeId and `Lizenz:` line.
        const lines: string[] = [];
        lines.push(`## ${formatted.title || params.nodeId}`);
        // Through the shared rule, not by hand: this is the tool a reference id
        // from a collection listing is most likely handed to, and the sentence
        // that says so must read the same here as in a search result.
        lines.push(nodeIdLine(params.nodeId, formatted.originalId));
        if (formatted.description) {
          const d = formatted.description;
          lines.push(`Beschreibung: ${d.slice(0, DESCRIPTION_PREVIEW_CAP)}${d.length > DESCRIPTION_PREVIEW_CAP ? '…' : ''}`);
        }
        // Through the one reader, not from FormattedNode (which carries only
        // the `hasCompendium` signal): a collection's text may sit in a store
        // the property bag does not hold. Only a collection is asked — a
        // material has no such text and must not pay a request for it.
        if (formatted.nodeType === 'collection') {
          const read = await readCollectionText(formatted.originalId ?? params.nodeId, props);
          if (!read.ok) lines.push('Kompendium: konnte nicht gelesen werden — get_collection_text versucht es erneut.');
          else if (read.text) {
            const comp = read.text;
            lines.push(`Kompendium: ${comp.slice(0, COMPENDIUM_PREVIEW_CAP)}${comp.length > COMPENDIUM_PREVIEW_CAP ? '…' : ''}`);
          }
        }
        if (formatted.keywords.length) lines.push(`Schlagworte: ${formatted.keywords.join(', ')}`);
        if (formatted.disciplines.length) lines.push(`Fach: ${formatted.disciplines.join(', ')}`);
        if (formatted.educationalContexts.length) lines.push(`Bildungsstufe: ${formatted.educationalContexts.join(', ')}`);
        if (formatted.userRoles.length) lines.push(`Zielgruppe: ${formatted.userRoles.join(', ')}`);
        if (formatted.learningResourceTypes.length) lines.push(`Ressourcentyp: ${formatted.learningResourceTypes.join(', ')}`);
        if (formatted.license) lines.push(`Lizenz: ${formatted.license}`);
        // Beside the licence, not appended at the end: "may I use this, and can
        // my pupils open it" is one question, and OER status is a statement
        // about the licence itself.
        lines.push(...accessInfoLines(access));
        lines.push(...qualityLines(quality));
        if (formatted.publisher) lines.push(`Anbieter: ${formatted.publisher}`);
        if (formatted.url) lines.push(`URL: ${formatted.url}`);
        if (formatted.previewUrl) lines.push(`Vorschaubild: ${formatted.previewUrl}`);
        // The inspection tool is where an editor decides whether to SHARE a
        // record — same sentence as the search lists, one exported constant.
        if (formatted.isPublic === false) lines.push(NOT_PUBLIC_LINE);
        lines.push(`Ansicht im Repository: ${renderUrl}`);
        if (formatted.topicPageUrl) lines.push(`Themenseite: ${formatted.topicPageUrl}`);
        // Hand-built format, so `renderToText`'s registry lines do not arrive on
        // their own — same lines, same caps, from the one function that owns
        // them.
        //
        // `skillContext` cannot be served from here: the node carries the cached
        // SUMMARY, and a named context needs the editors' prose, which only a
        // live read has. It therefore goes through `subjectRegistryText` like
        // every other single-collection answer, and replaces these lines rather
        // than joining them — two catalogues for one collection, one narrowed
        // and one not, is a contradiction a reader has to resolve.
        const skillContext = String(params.skillContext ?? '').trim();
        const contextual = skillContext && formatted.nodeType === 'collection'
          ? await subjectRegistryText(params.nodeId, skillContext)
          : '';
        if (contextual) lines.push(...contextual.split('\n'));
        else if (formatted.skillRegistry) lines.push(...registrySummaryLines(formatted.skillRegistry));
        lines.push(`Typ: ${formatted.nodeType === 'collection' ? 'Sammlung' : 'Inhalt'}`);

        if (params.includeRaw) {
          // The same five fields the JSON branch carries. They used to differ,
          // so switching output format silently dropped two of them.
          // Blank lines are their own entries, never a `\n` inside a value:
          // `oneLine` below would fold an embedded break into a space and the
          // heading would stop being a heading.
          lines.push('', `### Raw URIs`);
          const rawLine = (label: string, values: string[]) => {
            if (values.length) lines.push(`${label}: ${values.join(', ')}`);
          };
          rawLine('Fach-URI', rawValues(props, 'discipline'));
          rawLine('Bildungsstufe-URI', rawValues(props, 'educationalContext'));
          rawLine('Zielgruppe-URI', rawValues(props, 'userRole'));
          rawLine('Ressourcentyp-URI', rawValues(props, 'learningResourceType'));
          const rawLicense = rawValues(props, 'license')[0];
          if (rawLicense) lines.push(`Lizenz-Key: ${rawLicense}`);
        }

        if (params.includeParents) {
          if (parentOutcome.status === 'unknown') {
            lines.push('', `Die Sammlungen zu diesem Knoten konnten nicht ermittelt werden (${parentOutcome.detail}).`);
          } else if (parents.length > 0) {
            lines.push('', `### Eltern-Sammlungen (${parents.length})`);
            for (const p of parents) {
              lines.push(`- ${p.title || p.nodeId || '?'} (nodeId: ${p.nodeId || '?'})`);
            }
          } else {
            lines.push('', 'Keine Eltern-Sammlungen gefunden.');
          }
        }

        if (params.includeTextContent && !fullText) {
          lines.push('', storedTextAnswered(textRead)
            ? 'Kein gespeicherter Volltext verfügbar.'
            : `Der gespeicherte Volltext konnte nicht gelesen werden (${textRead.status === 200 ? 'keine verwertbare Antwort' : `HTTP ${textRead.status}`}); ob einer hinterlegt ist, sagt das nicht.`);
        }

        // Flatten every record line — see the note above. The stored full text is
        // appended AFTERWARDS and deliberately keeps its line breaks: it is a
        // document, not a field, and it is the last thing in the output.
        const out = lines.map(oneLine);
        if (params.includeTextContent && fullText) {
          const trimmed = capText(fullText, TEXT_CONTENT_MARKDOWN_CAP).text;
          out.push('', '### Gespeicherter Volltext', trimmed);
        }

        return { content: [{ type: 'text' as const, text: out.join('\n') }], structuredContent };
      } catch (err) {
        return toolError('Fehler beim Abruf der Node-Details', err, { json: params.outputFormat === 'json' });
      }
    },
  });

  server.tool(
    'get_nodes_details',
    toolText('get_nodes_details.description', { textEnrichMax: TEXT_ENRICH_MAX }),
    {
      nodeIds: z.array(z.string()).min(1).max(50).describe(
        toolText('get_nodes_details.param.nodeIds')
      ),
      includeTextContent: z.boolean().optional().default(false).describe(
        toolText('get_nodes_details.param.includeTextContent')
      ),
      includeParents: z.boolean().optional().default(false).describe(
        toolText('get_nodes_details.param.includeParents')
      ),
      includeQualityInfo: z.boolean().optional().default(false).describe(
        toolText('get_nodes_details.param.includeQualityInfo')),
      includeAccessInfo: z.boolean().optional().default(false).describe(
        toolText('get_nodes_details.param.includeAccessInfo')
      ),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const ids = Array.from(new Set(params.nodeIds.filter(Boolean)));
        // Bounded concurrency (not raw Promise.allSettled) so a 50-id batch does
        // not open 50 simultaneous upstream sockets. mapPool nulls a failed slot.
        const metas = await mapPool(ids, 10, (id) => readNodeMetadata(id));
        const results: Record<string, Record<string, unknown>> = {};
        const failed: string[] = [];
        // `failed` names the ids; `missing` says why for each, so "not there"
        // and "not readable right now" stay apart.
        const missing: MissingPart[] = [];
        const resolvedIds: string[] = [];
        // Kept so the parent lookup can pick the right endpoint per node kind
        // without loading each node a second time.
        const loaded = new Map<string, EduNode>();
        ids.forEach((id, i) => {
          const node = metas[i]?.node;
          if (node) {
            results[id] = { ...formatNode(node) };
            // Here rather than in the enrichment block below: those cost an
            // upstream call each, this is a projection of properties already in
            // hand (`getNodeMetadata` reads `-all-`).
            if (params.includeAccessInfo) results[id]['accessInfo'] = accessInfo(node.properties ?? {});
            if (params.includeQualityInfo) results[id]['qualityInfo'] = qualityInfo(node.properties ?? {});
            resolvedIds.push(id);
            loaded.set(id, node);
          } else {
            failed.push(id);
            missing.push({ part: id, code: statusFailureCode(metas[i]?.status) });
          }
        });

        // Optional per-node enrichment — opt-in, so callers that only want
        // metadata pay zero extra round-trips. Bounded concurrency (matches
        // topic-pages) keeps a 50-node batch from hammering the repository.
        // The full text additionally has a COUNT bound, because concurrency
        // alone does not bound wall-clock: 50 slow reads at width 10 outlast
        // the server's own request timeout. Skipped ids are named, not dropped.
        const textIds = params.includeTextContent ? resolvedIds.slice(0, TEXT_ENRICH_MAX) : [];
        const textSkipped = params.includeTextContent ? resolvedIds.slice(TEXT_ENRICH_MAX) : [];
        if (params.includeTextContent || params.includeParents) {
          const withText = new Set(textIds);
          await mapPool(resolvedIds, 10, async (id) => {
            if (withText.has(id)) {
              const fullText = await getNodeTextContent(id);
              results[id]['textContent'] = fullText ? capText(fullText, TEXT_CONTENT_CAP).text : '';
            }
            if (params.includeParents) {
              const node = loaded.get(id);
              const outcome = node
                ? await getParentCollections(node, id)
                : ({ status: 'unknown', detail: 'Knoten nicht geladen' } as const);
              results[id]['parents'] = outcome.status === 'ok' ? outcome.collections : [];
              if (outcome.status === 'unknown') results[id]['parentsError'] = outcome.detail;
            }
            return null;
          });
        }

        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              requested: ids.length,
              resolved: Object.keys(results).length,
              failed,
              ...(missing.length ? { missing } : {}),
              ...(textSkipped.length ? { textContentSkipped: textSkipped } : {}),
              results,
            }),
          }],
        };
      } catch (err) {
        return toolError('Fehler beim Bulk-Abruf der Node-Details', err);
      }
    },
  );
}
