/**
 * rest/result.ts – The REST layer's result shape + the shared 400 helper.
 *
 * Extracted so the router (`routes.ts`) and the endpoint handlers (`handlers.ts`)
 * can share them without a circular import.
 */

import { isAccident } from '../server/accident.js';
import { failureFields } from '../services/failure-code.js';

export interface RestResult {
  status: number;
  /** JSON body (default). Mutually exclusive with `raw`. */
  json?: unknown;
  /** Raw text body (e.g. a skill's Markdown) written as-is with `contentType`. */
  raw?: string;
  contentType?: string;
}

export const badRequest = (error: string): RestResult => ({ status: 400, json: { error, code: 'invalid_input' } });

/**
 * The 500 answer for a handler that threw: the same codes the MCP tools carry
 * (`failureFields`), so a REST client can tell a busy repository (and its wait)
 * from a broken one. The status stays 500 — the code says what kind. An
 * accident of ours (`isAccident`) is `internal_error`, never its own message.
 */
export function failureResult(err: unknown): RestResult {
  if (isAccident(err)) return { status: 500, json: { error: 'Internal server error', code: 'internal_error' } };
  return { status: 500, json: { error: 'Internal server error', ...failureFields(err) } };
}
