/**
 * tools/topic-pages/topic-page-content.ts – get_topic_page_content:
 * Resolve the swimlane structure of a Themenseite; in JSON mode the widget
 * configs (saved queries / node lists) are executed into real content cards
 * per swimlane.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { TargetGroup } from '../../topic-page/topic-page-variant.js';
import { getTopicPageContent } from '../../topic-page/topic-page-structure.js';
import type { SwimlanePayload } from '../../services/topic-page.js';
import { findTopicPagesByQuery, resolveTopicPageSwimlanes } from '../../services/topic-page.js';
import { oneLine } from '../../nodes/formatter.js';
import { log } from '../../server/logger.js';
import { codedErrorResult, missingNotice, subjectRegistryText, toolError } from '../shared.js';
import { registerMcpTool } from '../../apps/register.js';
import { swimlanePayloadSchema } from '../../apps/outputSchemas.js';
import { toolText } from '../tool-text.js';
import { profileParams } from '../profile-params.js';

/**
 * @param topicPageWidgetUri – the W4 (topic-page/swimlane) `ui://` resource,
 *   when built; attached so an Apps-SDK host renders the swimlanes.
 */
export function registerTopicPageContentTool(server: McpServer, topicPageWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'get_topic_page_content',
    widgetUri: topicPageWidgetUri,
    title: toolText('get_topic_page_content.title'),
    description: toolText('get_topic_page_content.description'),
    ...profileParams({
      skillContext: z.string().max(120).optional().describe(
        toolText('get_topic_page_content.param.skillContext')
      ),
      query: z.string().optional().describe(
        toolText('get_topic_page_content.param.query')
      ),
      collectionId: z.string().optional().describe(
        toolText('get_topic_page_content.param.collectionId')
      ),
      variantId: z.string().optional().describe(
        toolText('get_topic_page_content.param.variantId')
      ),
      targetGroup: z.enum(['teacher', 'learner', 'general']).optional().describe(
        toolText('get_topic_page_content.param.targetGroup')
      ),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown').describe(
        toolText('get_topic_page_content.param.outputFormat')
      ),
      maxPerSwimlane: z.number().int().min(1).max(10).optional().default(3).describe(
        toolText('get_topic_page_content.param.maxPerSwimlane')
      ),
    }),
    outputSchema: swimlanePayloadSchema,
    annotations: { readOnlyHint: true },
    handler: async (params) => {
      try {
        const tg = params.targetGroup as TargetGroup | undefined;
        let collectionId = params.collectionId;
        let variantId = params.variantId;
        let searchMissing: SwimlanePayload['missing'];

        if (!collectionId && !variantId) {
          if (!params.query?.trim()) {
            log.warn('get_topic_page_content called without query, collectionId or variantId');
            return codedErrorResult('invalid_input', 'Bitte query, collectionId oder variantId angeben.', {}, { json: params.outputFormat === 'json' });
          }
          // One-step topic path: resolve the best Themenseite for the topic so
          // the swimlane widget triggers without a prior search_topic_pages
          // call. Pass BOTH ids on: the collection carries the page header, the
          // variant lets getTopicPageContent skip the page-config walk and read
          // the two nodes in parallel instead.
          // No match falls through to the empty-payload path below.
          const found = await findTopicPagesByQuery(params.query, { targetGroup: tg });
          searchMissing = found.missing;
          if (found.pages.length) {
            collectionId = found.pages[0].collectionId ?? undefined;
            variantId = found.pages[0].variantId || undefined;
          }
        }

        const { structure: struct, reason } = (collectionId || variantId)
          ? await getTopicPageContent({ collectionId, variantId, targetGroup: tg })
          : { structure: null, reason: 'no_match' as const };
        if (!struct || struct.swimlanes.length === 0) {
          // A valid-but-empty payload keeps the structuredContent contract even
          // when no variant / an empty config is found (this is not an error).
          // `reason` names WHICH cause it was, so a caller can act
          // instead of blind-probing further candidates.
          const empty: SwimlanePayload = {
            variantId: struct?.variantId ?? variantId ?? '',
            collectionId: struct?.collectionId ?? collectionId ?? null,
            variantTitle: struct?.variantTitle ?? '',
            // Header fields survive the empty case so the widget can still say
            // WHAT is empty (schema-optional; undefined is valid and dropped).
            collectionTitle: struct?.collectionTitle,
            description: struct?.description,
            topicPageUrl: null,
            swimlaneCount: 0,
            swimlanesTotal: struct?.swimlanes.length ?? 0,
            swimlanes: [],
            ...(reason ? { reason } : {}),
            ...(searchMissing ? { missing: searchMissing } : {}),
          };
          // Still worth answering: the caller named a collection, and whether it
          // has approved skills does not depend on its page having swimlanes.
          const emptyRegistry = await subjectRegistryText(empty.collectionId ?? '', params.skillContext);
          // Honour outputFormat here too: the success path emits JSON in this
          // text block, so emitting prose only on the empty path broke every
          // client that parses it (client report 2026-07-27). JSON keeps the
          // catalogue as its own block; markdown carries it INLINE — same rule
          // and same reason as the success path below.
          if (params.outputFormat === 'json') {
            const emptyContent = [{ type: 'text' as const, text: JSON.stringify(empty) }];
            if (emptyRegistry) emptyContent.push({ type: 'text' as const, text: emptyRegistry });
            return { content: emptyContent, structuredContent: empty };
          }
          // A refusal and an outage get their own sentence: "keine Themenseite"
          // is a statement about the collection, and neither read learned
          // anything about it.
          const prose = reason === 'node_not_readable'
            ? 'Die Themenseite ist mit dieser Anmeldung nicht lesbar (node_not_readable) — ob sie Inhalte hat, sagt das nicht.'
            : reason === 'source_unreachable'
              ? 'Die Themenseite ist gerade nicht erreichbar (source_unreachable) — das sagt nichts über ihre Inhalte. Später erneut versuchen.'
              : searchMissing && reason === 'no_match'
                ? `Zu "${oneLine(params.query ?? '')}" kam keine Themenseite zurück — die Suche ist aber unvollständig, das ist kein Befund. ${missingNotice(searchMissing)}`
                : `Keine Themenseite mit Inhalten gefunden (${reason ?? 'unbekannt'}).`;
          return {
            content: [{ type: 'text' as const, text: emptyRegistry ? `${prose}\n\n${emptyRegistry}` : prose }],
            structuredContent: empty,
          };
        }

        // RENDER-READY Themenseiten content: the swimlane resolver executes each
        // swimlane's widget config (saved query / node list / single node) into
        // real content cards, bounded (≤ maxPerSwimlane cards, ≤ MAX_LANES
        // swimlanes). It IS the structuredContent contract (widget + model) and
        // is therefore resolved in BOTH formats; markdown keeps its lightweight
        // structure text below. topicPageUrl provides the jump-off point.
        const resolved = await resolveTopicPageSwimlanes(struct, params.maxPerSwimlane ?? 3);
        const payload: SwimlanePayload = searchMissing ? { ...resolved, missing: searchMissing } : resolved;
        // A Themenseite IS a collection, so its approved skills hang off the
        // COLLECTION id — never the variant, which is one rendering of it. In
        // json mode it stays its OWN content block: block 1 is pure JSON there,
        // and prose inside it would break every parser (the swimlane schema has
        // nowhere to put a catalogue). Markdown carries it INLINE instead,
        // since 2026-08-19: it travelled as a second block, and at least one
        // real client hands the model only the first — the server had answered
        // "which skills are approved here?" and the model never saw it.
        const registryText = await subjectRegistryText(struct.collectionId ?? '', params.skillContext);
        if (params.outputFormat === 'json') {
          const registryBlock = registryText ? [{ type: 'text' as const, text: registryText }] : [];
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(payload) }, ...registryBlock],
            structuredContent: payload,
          };
        }

        const lines: string[] = [];
        // Collection title first, variant title only as the fallback — the same
        // order the widget uses. The variant title is a technical page name
        // ("Fachportalstartseite"); heading the answer with it made a model
        // summarizing the page call it that instead of "Mathematik".
        //
        // oneLine on every rendered value: headings and widget names come from
        // the page configuration, so a newline in one of them would add an
        // outline section with nodeIds this page does not contain (same rule as
        // renderToText).
        const heading = struct.collectionTitle || struct.variantTitle;
        if (heading) lines.push(oneLine(`# ${heading}`));
        lines.push(`Abschnitte (Swimlanes): ${struct.swimlanes.length}`);
        lines.push('');
        struct.swimlanes.forEach((sl, i) => {
          lines.push(oneLine(`## ${i + 1}. ${sl.heading || '(ohne Überschrift)'}${sl.type ? ` [${sl.type}]` : ''}`));
          for (const it of sl.items) {
            lines.push(oneLine(`  - ${it.widget || 'widget'}${it.nodeId ? ` → nodeId: ${it.nodeId}` : ''}`));
          }
        });
        if (struct.referencedNodeIds.length) {
          lines.push('');
          lines.push(`Eingebettete nodeIds (${struct.referencedNodeIds.length}): ${struct.referencedNodeIds.join(', ')}`);
        }
        if (registryText) {
          lines.push('');
          // Line-oriented like everything above it; each line was built through
          // the shared registry renderer, so it is NOT oneLine'd again here.
          lines.push(...registryText.split('\n'));
        }
        if (searchMissing) {
          lines.push('');
          lines.push(missingNotice(searchMissing));
        }
        return {
          content: [{ type: 'text' as const, text: lines.join('\n') }],
          structuredContent: payload,
        };
      } catch (err) {
        return toolError('Fehler beim Abruf des Themenseiten-Inhalts', err, { json: params.outputFormat === 'json' });
      }
    },
  });
}
