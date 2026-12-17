/**
 * apps/tool-defaults.ts – Uniform descriptor defaults for this server's tools.
 *
 * The reading tools — all but the curation ones — are public OER data with no
 * authentication, so they share two descriptor traits that the Apps-SDK wants
 * declared explicitly:
 *
 *   1. `_meta.securitySchemes: [{ type: 'noauth' }, { type: 'oauth2', … }]` —
 *      the "callable anonymously, and better with a login" declaration (F6),
 *      applied as a DEFAULT: a tool that sets its own scheme at the
 *      registration site keeps it, which is how the curation tools avoid
 *      claiming they are callable without an identity.
 *      The Apps-SDK auth doc shows a top-level
 *      `securitySchemes` descriptor field, but the SDK does not know or
 *      serialise that field (re-verified against @modelcontextprotocol/sdk
 *      1.30.0 on 2026-07-27 — still zero occurrences in the package), so
 *      `_meta.securitySchemes` is the maximum this SDK can emit. Re-check and
 *      emit the top-level field on the next SDK bump.
 *   2. The required tool annotations `destructiveHint` and `openWorldHint` — the
 *      Apps-SDK reference marks `readOnlyHint`/`destructiveHint`/`openWorldHint`
 *      as required (omitting them is a validation error). Every tool already
 *      sets `readOnlyHint: true`; here we fill the two remaining ones with the
 *      read-only defaults (`false`) WITHOUT overriding any explicit per-tool
 *      value (e.g. `get_wikipedia_summary`'s `openWorldHint: true`).
 *   3. The ChatGPT `openai/toolInvocation/invoking|invoked` status strings, by
 *      tool name (the copy table lives in `tool-status.ts`).
 *   4. A human-readable `title` for the plain `server.tool` registrations
 *      (that signature has no title parameter; the Apps SDK expects a title
 *      next to the machine name — TOOL_TITLES below).
 *   5. The call counters (`server/metrics.ts`): calls by outcome, errors by
 *      code, and the handler's duration — here and not in `registerMcpTool`,
 *      because plain `server.tool` registrations never pass that seam.
 *
 * Applied in ONE place by wrapping the server's two tool-registration methods,
 * so the defaults land on ALL tools — both the `registerMcpTool` seam (which
 * calls `registerTool`) and the plain `server.tool` registrations — without
 * churning the ~14 call sites. The wrap only augments the public
 * `RegisteredTool` fields, which `tools/list` reads back at list time.
 */

import { isToolDisabled } from '../server/disabled-tools.js';
import { toolAvailable } from '../server/capabilities.js';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';

import { SCOPES } from '../auth/oauth-metadata.js';
import { toolStatusMeta } from './tool-status.js';
import { toolText } from '../tools/tool-text.js';
import { count, METRIC_PREFIX, observe, toolErrorCode } from '../server/metrics.js';
import { countedToolCall } from '../server/work-in-flight.js';

/**
 * The declaration for a tool that works BOTH ways.
 *
 * Every read tool is callable anonymously — and a logged-in caller gets more out
 * of it, because the search runs with the rights of a person who also sees
 * material that is not public. `noauth` alone would state only half of that.
 *
 * The mixed form is what OpenAI's own mixed-auth example declares for exactly
 * this case (`authenticated_server_python`, read 2026-08-05): the array lists
 * the schemes a tool ACCEPTS, so naming both says "works without a login, works
 * better with one" rather than "needs a login".
 */
const MIXED_SECURITY_SCHEMES: ReadonlyArray<{ type: 'noauth' } | { type: 'oauth2'; scopes: string[] }> =
  [{ type: 'noauth' }, { type: 'oauth2', scopes: [...SCOPES] }];

/**
 * The declaration for a tool that needs an identity.
 *
 * Exactly two scheme types exist — `noauth` and `oauth2` (measured 2026-08-05
 * against developers.openai.com/apps-sdk/build/auth). The curation tools used
 * to declare `{ type: 'http' }`, borrowed from OpenAPI, and it cost a live
 * afternoon: ChatGPT connected anonymously and then refused every connection
 * that carried a login, because ONE unknown scheme type takes the whole tool
 * list down with it. Nothing appeared in our log — the request was answered
 * correctly; the client simply would not accept the answer.
 *
 * One constant rather than fourteen literals, and the scope comes from the
 * authorization server's own metadata so the two cannot drift apart.
 */
export const OAUTH_SECURITY_SCHEMES: ReadonlyArray<{ type: 'oauth2'; scopes: string[] }> =
  [{ type: 'oauth2', scopes: [...SCOPES] }];

/**
 * Human-readable titles for the tools registered via plain `server.tool`,
 * which has no title parameter (the Apps SDK expects a title next to the
 * machine name, and the submission scan reads it). The `registerMcpTool` seam
 * sets its titles at the registration site — those win via the `??=` below, so
 * this table only needs the plain-registered tools. The words are in the tool
 * text catalog; a lookup runs per registration so text layers apply.
 */
const TOOL_TITLES: Readonly<Record<string, () => string>> = {
  get_collection_stats: () => toolText('get_collection_stats.title'),
  get_node_breadcrumb: () => toolText('get_node_breadcrumb.title'),
  get_nodes_details: () => toolText('get_nodes_details.title'),
  get_wikipedia_summary: () => toolText('get_wikipedia_summary.title'),
  health_check: () => toolText('health_check.title'),
  get_skill: () => toolText('get_skill.title'),
  get_skill_for_task: () => toolText('get_skill_for_task.title'),
  get_skill_registry: () => toolText('get_skill_registry.title'),
  lookup_publishers: () => toolText('lookup_publishers.title'),
  lookup_vocabulary: () => toolText('lookup_vocabulary.title'),
  search_skill: () => toolText('search_skill.title'),
};

/**
 * Wrap the handler so every call is counted: by outcome (`ok`, `error` =
 * answered with `isError`, `thrown`), an error also by its code, and timed.
 * The SDK reads `tool.handler` at call time, so replacing it here covers every
 * registration path. A task handler (an object, not a function) is left alone —
 * this server registers none.
 */
function countCalls(tool: RegisteredTool, name: string): void {
  const inner = tool.handler as unknown;
  if (typeof inner !== 'function') return;
  tool.handler = (async (...args: unknown[]) => {
    const startedAt = Date.now();
    let outcome = 'thrown';
    try {
      // Counted while it runs, so a stop signal waits for it (`server/shutdown.ts`).
      const result: unknown = await countedToolCall(async () => (inner as (...a: unknown[]) => unknown)(...args));
      const code = toolErrorCode(result);
      outcome = code === null ? 'ok' : 'error';
      if (code !== null) count(`${METRIC_PREFIX}tool_errors_total`, { tool: name, code });
      return result;
    } finally {
      count(`${METRIC_PREFIX}tool_calls_total`, { tool: name, outcome });
      observe(`${METRIC_PREFIX}tool_duration_seconds`, { tool: name }, (Date.now() - startedAt) / 1000);
    }
  }) as RegisteredTool['handler'];
}

function applyDefaults(tool: RegisteredTool, name: unknown): RegisteredTool {
  const statusMeta = typeof name === 'string' ? toolStatusMeta(name) : {};
  // The mixed form is the default, not a rule: a curation tool declares its own
  // scheme at the registration site and must not be overwritten with a claim
  // that it is callable without an identity.
  const existing = (tool._meta as { securitySchemes?: unknown } | undefined)?.securitySchemes;
  tool._meta = {
    ...(tool._meta ?? {}),
    securitySchemes: existing ?? MIXED_SECURITY_SCHEMES,
    ...statusMeta,
  };
  if (typeof name === 'string' && Object.hasOwn(TOOL_TITLES, name)) tool.title ??= TOOL_TITLES[name]!();
  if (typeof name === 'string') countCalls(tool, name);
  // Defaults first, explicit per-tool annotations last so they win (readOnlyHint
  // on every tool, openWorldHint:true on get_wikipedia_summary).
  tool.annotations = {
    destructiveHint: false,
    openWorldHint: false,
    ...(tool.annotations ?? {}),
  };
  return tool;
}

/**
 * Patch `server.tool` and `server.registerTool` so every tool registered after
 * this call carries the uniform read-only defaults. Call once, right after the
 * server is constructed and before any tool is registered.
 */
export function applyReadOnlyToolDefaults(
  server: McpServer,
  isRemoved: (name: string) => boolean = name => isToolDisabled(name) || !toolAvailable(name),
): void {
  // `tool`/`registerTool` are heavily overloaded generics; type the bound
  // originals as plain variadic functions so the wrappers forward `...args`
  // verbatim (runtime behaviour is unchanged — only descriptor defaults added).
  const origTool = server.tool.bind(server) as (...args: unknown[]) => RegisteredTool;
  const origRegisterTool = server.registerTool.bind(server) as (...args: unknown[]) => RegisteredTool;

  // args[0] is the tool name for both signatures — used to look up its status copy.
  // A tool the operator removed (`DISABLED_TOOLS`), or one that needs a
  // capability this instance lacks (`server/capabilities.ts`), is
  // registered and removed again at once: this is the one seam every tool
  // passes through — the `registerMcpTool` seam and the plain `server.tool`
  // calls alike — and the SDK's own `remove()` keeps it out of `tools/list` and uncallable.
  const gate = (tool: RegisteredTool, name: unknown): RegisteredTool => {
    if (typeof name === 'string' && isRemoved(name)) {
      tool.remove();
      return tool;
    }
    return applyDefaults(tool, name);
  };

  server.tool = ((...args: unknown[]): RegisteredTool =>
    gate(origTool(...args), args[0])) as unknown as McpServer['tool'];

  server.registerTool = ((...args: unknown[]): RegisteredTool =>
    gate(origRegisterTool(...args), args[0])) as unknown as McpServer['registerTool'];
}
