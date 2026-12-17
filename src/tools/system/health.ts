/**
 * tools/system/health.ts – health_check:
 * Reachability/latency probe against the configured repository.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import {
  BASE_URL,
  REPOSITORY_URL,
  ROOT_COLLECTION_ID,
  getNodeMetadata,
} from '../../repo/repo-api.js';
import { repoFetch, HEADERS } from '../../repo/repo-fetch.js';
import { toolText } from '../tool-text.js';
import { failureCode } from '../../services/failure-code.js';

export function registerHealthTool(server: McpServer): void {
  server.tool(
    'health_check',
    toolText('health_check.description'),
    {},
    { readOnlyHint: true },
    async () => {
      const t0 = Date.now();
      try {
        const root = ROOT_COLLECTION_ID;
        const about = await repoFetch(`${BASE_URL}/_about`, { headers: HEADERS });
        const latencyMs = Date.now() - t0;
        const ok = about.ok;
        // The root collection is a property of the configured profile, not of
        // repository reachability, so a miss is reported but never fails the probe.
        // Unset, there is no id to check: the top level comes from the
        // repository's level-0 listing (`getTopLevelCollections`).
        const node = ok && root ? await getNodeMetadata(root).catch(() => null) : null;
        const payload = {
          ok,
          repositoryUrl: REPOSITORY_URL,
          baseUrl: BASE_URL,
          rootNodeId: root ?? null,
          rootSource: root ? 'configured' : 'level0',
          rootResolved: node ? (node.properties?.['cclom:title']?.[0] ?? node.properties?.['cm:name']?.[0] ?? null) : null,
          latencyMs,
          checkedAt: new Date().toISOString(),
        };
        return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // The health answer keeps its own JSON shape; `code` is the same
        // classification every other error answer carries.
        const payload = {
          ok: false,
          repositoryUrl: REPOSITORY_URL,
          baseUrl: BASE_URL,
          error: msg,
          code: failureCode(err),
          latencyMs: Date.now() - t0,
          checkedAt: new Date().toISOString(),
        };
        return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], isError: true };
      }
    },
  );
}
