/**
 * tools/collections/collection-overview.ts – get_collection_overview. Schema
 * and rendering only; the parallel reads and the "a failed part is named, not
 * fatal" rule live in `services/collection-overview.ts`.
 *
 * The parts follow the instance: the collection-text outline and the approved
 * skills are offered — in `include`, in the description and in the output
 * schema — only where the capability exists (`overviewParts`).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PART_CODES } from '../../services/failure-code.js';

import { registerMcpTool } from '../../apps/register.js';
import { DESCRIPTIONS_ONLY_NOTE, nodeIdLine, oneLine } from '../../nodes/formatter.js';
import { capabilitiesOf } from '../../server/capabilities.js';
import { COLLECTION_ORDERS } from '../../services/collection-position.js';
import {
  getCollectionOverview, overviewParts, type CollectionOverview, type OverviewPart,
} from '../../services/collection-overview.js';
import { withResolvedCollection } from '../../apps/outputSchemas.js';
import { codedErrorResult, toolError } from '../shared.js';
import { collectionArgSchema, withCollectionByName } from './collection-arg.js';
import { toolText } from '../tool-text.js';

const MAX_CONTENTS = 50;
const MAX_SUBCOLLECTIONS = 100;

const labelled = z.array(z.object({ label: z.string(), count: z.number() }));

const OVERVIEW_PART_CODES = [...PART_CODES, 'not_checked'] as const;

/** The output schema for the parts this instance offers: a part it cannot serve has no field. */
export function collectionOverviewSchema(parts: readonly OverviewPart[]) {
  const offered = new Set(parts);
  return z.object({
    collection: z.object({
      nodeId: z.string(), title: z.string(), description: z.string(), url: z.string(),
      isTopicPage: z.boolean(), topicPageUrl: z.string().nullable(),
    }),
    breadcrumb: z.array(z.object({ nodeId: z.string(), title: z.string() })).optional(),
    ...(offered.has('collectionText') ? {
      collectionText: z.object({
        hasText: z.boolean(), chars: z.number(), toc: z.array(z.object({ title: z.string(), depth: z.number() })),
        headings: z.number(), tocDepthLimited: z.literal(true).optional(),
      }).optional(),
    } : {}),
    stats: z.object({
      contents: z.number(), subcollections: z.number(), sampled: z.number(),
      byType: labelled, bySubject: labelled, byLevel: labelled,
    }).optional(),
    ...(offered.has('skills') ? {
      skills: z.array(z.object({
        nodeId: z.string(), title: z.string(), context: z.string().optional(), description: z.string().optional(),
      })).optional(),
    } : {}),
    subcollections: z.array(z.object({
      nodeId: z.string(), title: z.string(), contentCount: z.number().optional(),
      contentsRefused: z.literal(true).optional().describe('Its contents are not readable for this login — no count, and no retry changes that.'),
      contentsUnread: z.literal(true).optional().describe('Its count did not answer this time — unknown, and asking again may tell.'),
    })).optional(),
    subcollectionsTruncated: z.literal(true).optional(),
    subcollectionsPositioned: z.boolean().optional().describe(
      'With order "position" or "stored": true = set positions order the sub-collections (two different ones were seen); '
      + 'false only over a list that was not cut; absent over a cut one, and for fewer than two.'),
    contents: z.object({
      total: z.number(), truncated: z.boolean(),
      items: z.array(z.object({
        nodeId: z.string(), title: z.string(), url: z.string(), learningResourceTypes: z.array(z.string()), license: z.string(),
        originalId: z.string().optional(),
      })),
    }).optional(),
    missing: z.array(z.object({
      part: z.enum(parts as [OverviewPart, ...OverviewPart[]]), code: z.enum(OVERVIEW_PART_CODES), retryAfter: z.number().optional(),
    })),
  });
}

/** What each part is called in the description — read at registration, like every tool text. */
const PART_LABEL: Record<OverviewPart | 'head', () => string> = {
  head: () => toolText('get_collection_overview.part.head'),
  breadcrumb: () => toolText('get_collection_overview.part.breadcrumb'),
  collectionText: () => toolText('get_collection_overview.part.collectionText'),
  stats: () => toolText('get_collection_overview.part.stats'),
  skills: () => toolText('get_collection_overview.part.skills'),
  subcollections: () => toolText('get_collection_overview.part.subcollections'),
  contents: () => toolText('get_collection_overview.part.contents'),
};

function partLabel(part: OverviewPart | 'head'): string {
  return PART_LABEL[part]();
}

export function registerCollectionOverviewTool(server: McpServer): void {
  const parts = overviewParts(capabilitiesOf());
  registerMcpTool(server, {
    name: 'get_collection_overview',
    title: toolText('get_collection_overview.title'),
    description: toolText('get_collection_overview.description', {
      partsSentence: [partLabel('head'), ...parts.map(partLabel)].join(', '),
    }),
    ...collectionArgSchema({
      collectionId: z.string().max(200).optional().describe(toolText('get_collection_overview.param.collectionId')),
      include: z.array(z.enum(parts as [OverviewPart, ...OverviewPart[]])).min(1).optional()
        .describe(toolText('get_collection_overview.param.include', { parts: parts.join(', ') })),
      maxContents: z.number().int().min(0).max(MAX_CONTENTS).optional().default(10)
        .describe(toolText('get_collection_overview.param.maxContents', { max: MAX_CONTENTS })),
      maxSubcollections: z.number().int().min(0).max(MAX_SUBCOLLECTIONS).optional().default(30)
        .describe(toolText('get_collection_overview.param.maxSubcollections', { max: MAX_SUBCOLLECTIONS })),
      order: z.enum(COLLECTION_ORDERS).optional().default('title').describe(toolText('get_collection_overview.param.order')),
    }, 'discipline'),
    outputSchema: withResolvedCollection(collectionOverviewSchema(parts)),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({ idParam: 'collectionId', disciplineParam: 'discipline', requireCollection: true }, async (params) => {
      const order = params.order ?? 'title';
      try {
        const result = await getCollectionOverview(String(params.collectionId).trim(), {
          include: (params.include as OverviewPart[] | undefined) ?? parts,
          maxContents: params.maxContents ?? 10,
          maxSubcollections: params.maxSubcollections ?? 30,
          order,
        });
        if (!result.ok) {
          // A code, never the repository's text.
          return codedErrorResult(result.error.code, result.error.message);
        }
        return { content: [{ type: 'text' as const, text: render(result.overview, order) }], structuredContent: result.overview };
      } catch (err) {
        return toolError('Fehler bei der Sammlungsübersicht', err);
      }
    }),
  });
}

/** The short text form of the same data. Every repository value through `oneLine`. */
function render(o: CollectionOverview, order: string): string {
  const quoted = (t: string) => `„${t}“`;
  const lines: string[] = [`## ${o.collection.title || o.collection.nodeId}`, nodeIdLine(o.collection.nodeId)];
  if (o.collection.topicPageUrl) lines.push(`Themenseite: ${o.collection.topicPageUrl}`);
  if (o.breadcrumb?.length) lines.push(`Pfad: ${o.breadcrumb.map(b => b.title).join(' › ')}`);
  if (o.collectionText) {
    lines.push(o.collectionText.hasText
      ? `Sammlungstext (${o.collectionText.chars} Zeichen): ${o.collectionText.toc.filter(t => t.depth === 0).map(t => t.title).join(' · ')}`
      : 'Kein Sammlungstext.');
  }
  if (o.stats) lines.push(`Statistik: ${o.stats.contents} Inhalte, ${o.stats.subcollections} Untersammlungen`);
  if (o.skills) {
    if (o.skills.length) {
      lines.push(`Freigegebene Skills: ${o.skills.map(s => `${s.nodeId} ${quoted(s.title)}`).join(', ')}`);
      // Every surface that prints skill nodeIds says it is not the instruction —
      // indented with the entries it closes.
      lines.push(`  ${DESCRIPTIONS_ONLY_NOTE}`);
    } else {
      lines.push('Keine freigegebenen Skills.');
    }
  }
  if (o.subcollections?.length) {
    lines.push(`Untersammlungen: ${o.subcollections
      .map(s => `${s.nodeId} (${s.contentsRefused ? 'mit dieser Anmeldung nicht lesbar' : s.contentsUnread ? 'Anzahl gerade nicht lesbar' : s.contentCount ?? '?'}) ${quoted(s.title)}`)
      .join('; ')}${o.subcollectionsTruncated ? ' …' : ''}`);
    // The order on a line of its own, AFTER the list. Which case held is said
    // only where the flag exists — over a cut list it does not.
    const held = o.subcollectionsPositioned;
    if (order === 'position') {
      lines.push(`Reihenfolge: gesetzte Position, sonst Titel.${held === undefined ? ''
        : held ? ' Hier: in gesetzter Reihenfolge.' : ' Hier: nach Titel (keine unterscheidenden Positionen gesetzt).'}`);
    } else if (order === 'stored' && held !== undefined) {
      // `stored` sorted nothing, so it never says "nach Titel".
      lines.push(held ? 'Reihenfolge: in gesetzter Reihenfolge.' : 'Reihenfolge: keine unterscheidenden Positionen gesetzt.');
    }
  }
  if (o.contents) {
    lines.push(`Inhalte (${o.contents.items.length} von ${o.contents.total}):`);
    // Collection children are often REFERENCES: the shared line names the original.
    for (const i of o.contents.items) lines.push(`- ${i.title}`, `  ${nodeIdLine(i.nodeId, i.originalId)}`);
  }
  if (o.missing.length) {
    lines.push(`Nicht geladen: ${o.missing.map(m => `${m.part} (${m.code})`).join(', ')} — der Rest ist vollständig.`);
  }
  // `oneLine` per line: the indented note and the `nodeIdLine` under a content keep their leading spaces.
  return lines.map(l => l.startsWith('  ') ? `  ${oneLine(l.slice(2))}` : oneLine(l)).join('\n');
}
