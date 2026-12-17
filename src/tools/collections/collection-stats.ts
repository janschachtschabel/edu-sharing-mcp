/**
 * tools/collections/collection-stats.ts – get_collection_stats:
 * a quick composition profile of a collection (file/sub-collection counts plus a
 * facet breakdown of its files by type/subject/level).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { getCollectionStats } from '../../services/stats.js';
import { oneLine } from '../../nodes/formatter.js';
import { toolError } from '../shared.js';
import { toolText } from '../tool-text.js';

const BREAKDOWN_LABELS: Record<string, string> = {
  learningResourceType: 'Ressourcentyp',
  discipline: 'Fach',
  educationalContext: 'Bildungsstufe',
};

export function registerCollectionStatsTool(server: McpServer): void {
  server.tool(
    'get_collection_stats',
    toolText('get_collection_stats.description'),
    {
      nodeId: z.string().describe(toolText('get_collection_stats.param.nodeId')),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown'),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const stats = await getCollectionStats(params.nodeId);

        if ((params.outputFormat ?? 'markdown') === 'json') {
          return { content: [{ type: 'text' as const, text: JSON.stringify(stats) }] };
        }

        // This whole output is counts on their own lines, and both the title and
        // the bucket labels are repository-supplied (`_DISPLAYNAME` values). A
        // newline in either fabricates a count — and a count is exactly what
        // this tool is believed for.
        const lines: string[] = [
          oneLine(`# Sammlungs-Statistik: ${stats.title || stats.nodeId}`),
          `- Inhalte (Dateien): ${stats.fileCount}`,
          `- Unter-Sammlungen: ${stats.subCollectionCount}`,
        ];
        // The breakdown is tallied over a sample of the files; say so when the
        // sample is smaller than the total so the counts aren't over-read.
        const sampled = stats.fileCount > stats.sampledFiles
          ? ` (Aufschlüsselung aus ${stats.sampledFiles} von ${stats.fileCount} Inhalten)`
          : '';
        if (sampled) lines.push(`- Hinweis:${sampled}`);
        for (const [key, buckets] of Object.entries(stats.breakdown)) {
          if (!buckets.length) continue;
          lines.push('', `## ${BREAKDOWN_LABELS[key] ?? key}`);
          for (const b of buckets) lines.push(oneLine(`- ${b.label}: ${b.count}`));
        }
        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (err) {
        return toolError('Fehler beim Abruf der Sammlungs-Statistik', err, { json: params.outputFormat === 'json' });
      }
    },
  );
}
