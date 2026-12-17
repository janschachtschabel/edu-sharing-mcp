/**
 * apps/sdk-tool-errors.ts – a coded error for the calls the MCP SDK refuses
 * itself.
 *
 * The SDK checks a call's arguments against the input schema, and looks the
 * tool up, BEFORE any handler of ours runs. When that fails it answers with
 * `isError` and the bare message, through its own `createToolError(message)` —
 * so exactly the most common caller mistake was the one answer without
 * `structuredContent.error` (docs/ERROR-CODES.md promises one on every error).
 *
 * The builder is private in the SDK's type declarations but an ordinary method
 * at runtime, called as `this.createToolError(...)`; an own property on the
 * instance therefore takes its place. `tests/apps/sdk-tool-errors.test.ts`
 * notices when an SDK update renames it.
 *
 * Only the message reaches the builder — not the arguments — so a JSON caller
 * gets the coded object in `structuredContent` and the SDK's sentence in the
 * text block, as before.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { log } from '../server/logger.js';
import { codedErrorResult, type CodedErrorResult } from '../tools/shared.js';
import { toolText } from '../tools/tool-text.js';

/** The caller's mistakes the SDK refuses: arguments outside the schema, a tool that is not there. */
const CALLER_MISTAKE = /Input validation error|Tool \S+ not found|Tool \S+ disabled/;

/** The coded answer for a call the SDK itself refused, by its message. */
export function sdkToolError(message: string): CodedErrorResult {
  if (CALLER_MISTAKE.test(message)) return codedErrorResult('invalid_input', message);
  // Everything else is ours (an output that fails its own schema, a handler
  // that threw past its catch): logged in full, answered without the detail,
  // as `toolError` answers an accident.
  log.error('tool call refused by the SDK', { error: message });
  return codedErrorResult('internal_error', toolText('error.internal'));
}

/** Make the SDK's own refusals carry a code. Called once per server instance. */
export function codeSdkToolErrors(server: McpServer): void {
  (server as unknown as { createToolError: (message: string) => CodedErrorResult }).createToolError = sdkToolError;
}
