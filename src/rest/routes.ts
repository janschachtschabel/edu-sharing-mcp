/**
 * rest/routes.ts – Public read-only REST router.
 *
 * Dispatches `/api/*` GET requests to the endpoint handlers in `handlers.ts`;
 * returns `null` for a path this layer does not own so the caller can fall
 * through to the MCP branch / 404. Split in two:
 *  - `routeRestRequest(method, url)` — the pure, fully-testable core (no
 *    `req`/`res`), unit-tested offline like `rate-limit.ts`/`read-body.ts`.
 *  - `handleRestRequest(req, res)` — the thin node:http adapter mounted by `http.ts`.
 */

import { log } from '../server/logger.js';
import { parseRequestUrl } from '../server/request-url.js';
import { failureResult, type RestResult } from './result.js';
import { capabilitiesOf, type Capabilities } from '../server/capabilities.js';
import { hasSkillCatalogue } from './skills.js';
import {
  SKILL_PREFIX,
  handleSearch,
  handleCollection,
  handleCompendium,
  handleTopicPage,
  handleWikipedia,
  handleSkillsList,
  handleSkillRaw,
} from './handlers.js';

/** Prefix of the path-form search route (`/api/search/<term>`). */
const SEARCH_PREFIX = '/api/search/';

/**
 * CSP for `?format=html`. The rendered page is entirely self-contained — inline
 * style, no script, no image — so everything but inline CSS can be denied.
 */
const HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

type Handler = (p: URLSearchParams) => Promise<RestResult>;

/**
 * The exact-match routes this instance serves. A route whose capability the
 * instance lacks (`server/capabilities.ts`) is absent and answers 404, like
 * the matching MCP tool, which is not listed: an endpoint that can only ever say
 * "not available here" is one a client keeps calling.
 */
export function restRoutes(caps: Capabilities): Record<string, Handler> {
  return {
    '/api/search': handleSearch,
    '/api/collection': handleCollection,
    ...(caps.collectionText ? { '/api/compendium': handleCompendium } : {}),
    '/api/topic-page': handleTopicPage,
    ...(caps.wikipedia ? { '/api/wikipedia': handleWikipedia } : {}),
    // The REST skills are pages the instance writes about itself, not the
    // repository's skill records: they follow the profile's page catalogue.
    ...(hasSkillCatalogue() ? { '/api/skills': handleSkillsList } : {}),
  };
}

/**
 * Route a public REST request. Returns `null` when the path is not an `/api/*`
 * route this layer owns (the caller then falls through to the MCP branch / 404);
 * otherwise a `{status, json}` result. GET-only; other methods on a known path
 * yield 405. A thrown service error is logged and reported as a generic 500 (no
 * internal detail leaks to the client).
 */
export async function routeRestRequest(
  method: string | undefined,
  url: string | undefined,
  caps: Capabilities = capabilitiesOf(),
): Promise<RestResult | null> {
  // Decide on the PARSED path, never on the raw request target. `http-app.ts`
  // dispatches to this layer on the same parse; matching the raw string here
  // made the two disagree for a request-target in absolute form
  // (`GET http://host/api/search`, which HTTP/1.1 permits) — this layer declined
  // a path the caller above had already accepted as ours. A target that will not
  // parse owns no route either, and saying so beats throwing: the rejection
  // escaped into the http handler, where nothing awaits it (see `request-url.ts`).
  const parsed = parseRequestUrl(url);
  if (!parsed) return null;
  const path = parsed.pathname;
  if (!path.startsWith('/api/')) return null;

  // Variable path: `/api/search/<term>` — the STRIPPING-PROOF search form.
  // AI fetch layers strip the query string from model-built URLs
  // (live-diagnosed 2026-07-17: every chat test hit our API as a bare
  // /api/search → 400), but the path survives. The term becomes `q`; optional
  // filters still ride the query string and degrade gracefully when stripped.
  // An explicit `q` query param wins (it is the older, documented contract).
  if (path.startsWith(SEARCH_PREFIX) && path.length > SEARCH_PREFIX.length) {
    if (method !== 'GET') return { status: 405, json: { error: 'Method not allowed. Use GET.' } };
    let term: string;
    try {
      term = decodeURIComponent(path.slice(SEARCH_PREFIX.length));
    } catch {
      return { status: 400, json: { error: 'Malformed search term (invalid percent-encoding)' } };
    }
    if (!parsed.searchParams.get('q')?.trim() && term.trim()) parsed.searchParams.set('q', term.trim());
    try {
      return await handleSearch(parsed.searchParams);
    } catch (err) {
      // The route, not the path: the path ends in the search term.
      log.error('rest handler error', { path: `${SEARCH_PREFIX}…`, error: err instanceof Error ? err.message : String(err) });
      return failureResult(err);
    }
  }

  // Variable path: raw skill Markdown by id (`/api/skills/<id>`). Checked before
  // the exact-match table (which owns the `/api/skills` list route).
  if (hasSkillCatalogue() && path.startsWith(SKILL_PREFIX)) {
    if (method !== 'GET') return { status: 405, json: { error: 'Method not allowed. Use GET.' } };
    // Malformed percent-escapes (e.g. %ZZ) make decodeURIComponent throw a
    // URIError; decoding must happen inside a guard or the rejection escapes to
    // the http.ts call site and the socket hangs until requestTimeout.
    let id: string;
    try {
      id = decodeURIComponent(path.slice(SKILL_PREFIX.length));
    } catch {
      return { status: 400, json: { error: 'Malformed skill id (invalid percent-encoding)' } };
    }
    try {
      return await handleSkillRaw(id);
    } catch (err) {
      log.error('rest handler error', { path: `${SKILL_PREFIX}…`, error: err instanceof Error ? err.message : String(err) });
      return failureResult(err);
    }
  }

  const handler = restRoutes(caps)[path];
  if (!handler) return null;
  if (method !== 'GET') return { status: 405, json: { error: 'Method not allowed. Use GET.' } };
  try {
    return await handler(parsed.searchParams);
  } catch (err) {
    log.error('rest handler error', {
      path,
      error: err instanceof Error ? err.message : String(err),
    });
    return failureResult(err);
  }
}

/** Minimal request/response surface the adapter needs (satisfied by node:http). */
interface RestReq { method?: string; url?: string }
interface RestRes {
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body?: string) => void;
}

/**
 * HTTP adapter for `http.ts`: dispatch via `routeRestRequest`, write the JSON
 * response, and report whether the request was handled (so the caller can fall
 * through to the MCP branch / 404 when it wasn't).
 */
export async function handleRestRequest(req: RestReq, res: RestRes): Promise<boolean> {
  const result = await routeRestRequest(req.method, req.url);
  if (!result) return false;
  // nosniff on the whole public surface: the declared Content-Type is
  // authoritative (matches rest/static.ts) — a browser must never sniff e.g.
  // HTML out of a served markdown body. no-store keeps AI-fetch/proxy
  // intermediaries from replaying a stale search for a different term.
  if (result.raw != null) {
    const contentType = result.contentType ?? 'text/plain; charset=utf-8';
    res.writeHead(result.status, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      // Only on the one response a browser renders (`?format=html`). The page
      // embeds repository-supplied titles and descriptions, which `search-page.ts`
      // escapes; this is the second control. It can be this strict because the
      // page carries no script, no image and no external asset of its own.
      ...(contentType.startsWith('text/html') ? { 'Content-Security-Policy': HTML_CSP } : {}),
    });
    res.end(result.raw);
  } else {
    res.writeHead(result.status, {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(result.json));
  }
  return true;
}
