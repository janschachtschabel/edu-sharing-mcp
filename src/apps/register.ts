/**
 * apps/register.ts – The single Apps-SDK registration seam.
 *
 * `registerMcpTool` is the ONE place that attaches Apps-SDK metadata to a tool:
 * `outputSchema` (→ structuredContent contract), `annotations`, and the widget
 * `_meta` keys. It isolates all `_meta.ui.*` wiring (design Approach B, risk R2)
 * so the exact key names live in exactly one file. The handler returns BOTH
 * `content` (text, back-compat for non-Apps clients) AND `structuredContent`
 * (read by the model and by the widget).
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withErrorBranch } from './output-schema.js';

import { log } from '../server/logger.js';
import { isUnsafeToolDisabled } from '../tools/unsafe-tools.js';
import { toolAvailable } from '../server/capabilities.js';
import { unsupportedParamNotice, unsupportedParamNotices, withoutUnavailableParams } from '../tools/profile-params.js';

/** Result shape a WLO tool handler returns (a CallToolResult subset). */
export interface ToolResult {
  content: { type: 'text'; text: string }[];
  /** Required on a NON-error result when the tool defines an outputSchema. */
  structuredContent?: unknown;
  /** Widget-only metadata (never shown to the model). */
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

/** MCP tool annotations (subset used here; mirrors the SDK `ToolAnnotations`). */
export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  title?: string;
}

export interface ToolDef {
  name: string;
  /** Human-readable title (Apps-SDK). */
  title: string;
  /** "Use this when… Do not use for…" — drives correct model selection. */
  description: string;
  inputSchema: z.ZodRawShape;
  /** zod schema → advertised `outputSchema` + structuredContent validation. */
  outputSchema?: z.ZodTypeAny;
  annotations?: McpToolAnnotations;
  /**
   * Apps-SDK security declaration. Omitted ⇒ `tool-defaults.ts` stamps the
   * server's read-only default (`noauth`). A tool that refuses anonymous
   * callers must set its own — declaring `noauth` for it would tell the host
   * something untrue about when it can be called.
   */
  securitySchemes?: ReadonlyArray<{ type: string }>;
  /** `ui://…` widget resource this tool renders (when widgets are built). */
  widgetUri?: string;
  /**
   * Declare that the RENDERED widget may call this tool from inside the iframe
   * (e.g. the browse widget's drill-down). Emits the current MCP-Apps standard
   * `_meta.ui.visibility: ["model","app"]` (app-visible → callable from the
   * widget via `tools/call`, still model-visible) plus the legacy
   * `ui.widgetAccessible` / `openai/widgetAccessible` compatibility aliases, so
   * any MCP-Apps host — current or older ChatGPT — permits the widget→host call.
   */
  widgetAccessible?: boolean;
  /**
   * Declares the tool UNSAFE: it is registered by default, but the operator can
   * switch it off with `DISABLE_UNSAFE_TOOLS` (see `unsafe-tools.ts`).
   *
   * "Unsafe" means the tool has a risk this server cannot close from here — not
   * that it is broken. The reason is logged at every startup, because a
   * default-on risk that only appears in a changelog is one nobody inheriting
   * the deployment will ever read. It belongs in the tool description too, so a
   * host that surfaces descriptions shows it.
   */
  unsafe?: { reason: string };
  /**
   * Parameters the metadata profile removed from `inputSchema` (see
   * `tools/profile-params.ts`). When any are named, the input object accepts
   * keys it does not declare, so a value sent for one still reaches the
   * handler — which reports it as unsupported or refuses it — instead of being
   * dropped by schema validation without a word.
   */
  hiddenParams?: readonly string[];
  /**
   * Keep the input object open although nothing is hidden, so a key the tool
   * does not declare reaches the handler, which names it instead of the schema
   * validation stripping it unseen.
   */
  openInput?: boolean;
  // The SDK validates args against the tool's zod schema before this seam;
  // typing it `unknown` would force a cast into all ~40 tool handlers for no
  // added check.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (args: any, extra: unknown) => Promise<ToolResult>;
}

/**
 * Map a widget resource URI to the tool-descriptor `_meta` keys MCP-Apps hosts
 * read: the standard `ui.resourceUri` plus the ChatGPT `openai/outputTemplate`
 * compatibility alias (see the design doc's Apps-SDK References). When the tool
 * is widget-callable, the standard `ui.widgetAccessible` + its `openai/*` alias
 * are added on both paths.
 */
function widgetMeta(def: ToolDef): Record<string, unknown> {
  const ui: Record<string, unknown> = { resourceUri: def.widgetUri };
  const meta: Record<string, unknown> = { ui, 'openai/outputTemplate': def.widgetUri };
  if (def.widgetAccessible) {
    // Current standard: app-visibility is what lets the widget `tools/call` this
    // tool; keep model-visibility so the model can still invoke it directly.
    ui.visibility = ['model', 'app'];
    // Legacy ChatGPT compatibility aliases (older runtimes).
    ui.widgetAccessible = true;
    meta['openai/widgetAccessible'] = true;
  }
  return meta;
}

/**
 * Notices already written in this process.
 *
 * The unsafe-tool notices describe the DEPLOYMENT, not the call, and their own
 * wording says "at startup". But registration runs once per `createMcpServer()`,
 * and the Streamable HTTP transport builds one per REQUEST — measured against a
 * live server on 2026-08-11: one start, six identical warnings for six requests.
 * At the configured 120 rpm that is 120 lines a minute, which is how a warning
 * stops being read. Keyed by tool so a SECOND unsafe tool still gets named:
 * the notice exists to say which ones are switched on.
 */
const noticed = new Set<string>();

function logOnce(key: string, emit: () => void): void {
  if (noticed.has(key)) return;
  noticed.add(key);
  emit();
}

/**
 * @param isDisabled injectable for tests — `unsafe-tools.ts` resolves the env
 *   once at module load, so a test cannot express "disabled" by mutating
 *   `process.env` after the fact.
 */
export function registerMcpTool(
  server: McpServer,
  def: ToolDef,
  isDisabled: (name: string) => boolean = isUnsafeToolDisabled,
): void {
  if (def.unsafe) {
    if (isDisabled(def.name)) {
      logOnce(`disabled:${def.name}`, () => log.info('unsafe tool disabled by configuration', {
        tool: def.name,
        variable: 'DISABLE_UNSAFE_TOOLS',
      }));
      return;
    }
    // Registered by default — so whoever inherits this deployment has to be able
    // to see it at startup rather than by reading the changelog. A tool the
    // instance cannot serve is removed again in the registration seam, and a
    // warning about a risk that is not switched on would be a false alarm.
    if (toolAvailable(def.name)) logOnce(`unsafe:${def.name}`, () => log.warn('registering a tool declared UNSAFE', {
      tool: def.name, reason: def.unsafe!.reason,
    }));
  }

  const config: Record<string, unknown> = {
    title: def.title,
    description: def.description,
    inputSchema: def.hiddenParams?.length || def.openInput ? z.object(def.inputSchema).loose() : def.inputSchema,
  };
  if (def.outputSchema) config.outputSchema = withErrorBranch(def.outputSchema);
  if (def.annotations) config.annotations = def.annotations;
  if (def.widgetUri) config._meta = widgetMeta(def);
  if (def.securitySchemes) {
    config._meta = { ...(config._meta as Record<string, unknown> ?? {}), securitySchemes: def.securitySchemes };
  }

  // The SDK's registerTool is heavily generic; the ToolDef contract keeps
  // handler args untyped (design decision), so the boundary is cast once here.
  const hidden = def.hiddenParams ?? [];
  server.registerTool(
    def.name,
    config as never,
    (async (args: unknown, extra: unknown) => withUnsupportedParamNotice(
      await def.handler(withoutUnavailableParams(args, hidden), extra), args, hidden)) as never,
  );
}

/**
 * Says so when a call asked for an enrichment the instance cannot serve
 * (`unsupportedParamNotice`). Without a word the answer reads as if the
 * enrichment had run and found nothing — a claim about the content when the
 * reason is the instance. The notice is its own text block right after the
 * first, so a JSON first block stays parseable; an error result is left as is.
 *
 * The same notice goes into `structuredContent.notices` as
 * `{code: 'capability_missing', param, capability}`, because a client that
 * reads the structured result alone never sees a text block. Every advertised
 * success shape declares the field (`withErrorBranch`).
 */
export function withUnsupportedParamNotice(
  result: ToolResult,
  args: unknown,
  hiddenParams: readonly string[],
): ToolResult {
  if (result.isError) return result;
  const text = unsupportedParamNotice(args, hiddenParams);
  if (!text) return result;
  const notice = { type: 'text' as const, text };
  const structured = result.structuredContent;
  const withNotices = structured && typeof structured === 'object' && !Array.isArray(structured)
    ? { structuredContent: { ...structured, notices: unsupportedParamNotices(args, hiddenParams) } }
    : {};
  return { ...result, ...withNotices, content: [...result.content.slice(0, 1), notice, ...result.content.slice(1)] };
}
