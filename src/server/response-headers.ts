/**
 * response-headers.ts – the two headers EVERY response of this server carries.
 *
 * Set with `setHeader` when a request is accepted, so a later `writeHead`
 * merges them in: an answer written by a route added later carries them
 * without anyone remembering to.
 *
 * - `X-Content-Type-Options: nosniff` — the declared Content-Type is
 *   authoritative; a browser must not reinterpret a JSON or text answer as
 *   something it can execute.
 * - `Referrer-Policy: no-referrer` — the pages here hold an access block or an
 *   OAuth request in view, and the consent page ends in a redirect to a
 *   client's address; nothing this server serves needs its URL sent along.
 */

import type { ServerResponse } from 'node:http';

export function applyBaselineHeaders(res: Pick<ServerResponse, 'setHeader'>): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
