/**
 * server/accident.ts – is this an error nobody threw on purpose?
 *
 * The one rule both surfaces answer by (`toolError` for MCP, the REST
 * handlers): an accident of ours is answered with a generic sentence and
 * logged in full, because its message is internal detail; everything else
 * keeps its message and its classification.
 *
 * The smallest rule that separates the two: every error this server raises
 * deliberately, and every classified upstream failure, is a plain `Error` —
 * while a programming mistake surfaces as one of JavaScript's own four
 * classes.
 *
 * The exception is the network. `fetch` reports EVERY failure to connect as
 * `TypeError: fetch failed`, and a connection lost while the BODY is read as
 * `TypeError: terminated` (undici). Both are the repository not answering.
 */

const NETWORK_TYPE_ERRORS: ReadonlySet<string> = new Set(['fetch failed', 'terminated']);

/**
 * `fetch failed`, bare or with the network cause `repoFetch` appends
 * (`fetch failed (ECONNREFUSED)`). Only that exact form: any other text that
 * merely starts the same way is not the network.
 */
export function isFetchFailedMessage(message: unknown): boolean {
  return typeof message === 'string' && /^fetch failed(?: \([A-Z][A-Z0-9_]*\))?$/.test(message);
}

export function isAccident(err: unknown): boolean {
  if (err instanceof TypeError) return !NETWORK_TYPE_ERRORS.has(err.message) && !isFetchFailedMessage(err.message);
  return err instanceof RangeError || err instanceof ReferenceError || err instanceof SyntaxError;
}
