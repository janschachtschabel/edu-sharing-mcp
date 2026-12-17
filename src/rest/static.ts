/**
 * rest/static.ts – Static asset serving for the public prompt launcher.
 *
 * Serves a FIXED allow-list of files. Each is looked up first in the profile's
 * page directory (`pages`, the instance's own launcher and texts) and then in
 * `public/` (the neutral pages every instance has); a file in neither is not a
 * route here, so the request falls through to 404 like any unknown path.
 * Text assets may carry `{{REPOSITORY_NAME}}`, filled from the deployment's
 * `REPOSITORY_NAME` when served. Split like `rest/routes.ts`:
 *  - `resolveStaticRoute(method, url)` — pure path→asset mapping, offline-testable,
 *    returns `null` for a path we don't own so the caller falls through (to the
 *    MCP branch / 404).
 *  - `handleStaticRequest(req, res)` — thin HTTP adapter mounted by `http.ts`
 *    that reads the mapped file and writes it.
 *
 * Security: the request pathname is only ever looked up in a closed map; a served
 * file path is NEVER derived from the URL, so there is no directory-traversal
 * surface. GET-only — a non-GET on a static-only path yields 405.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { escapeHtml } from '../apps/widgets/shared/escape.js';
import { PROFILE } from '../profile/profile.js';
import { log } from '../server/logger.js';
import { parseRequestUrl } from '../server/request-url.js';
import { REPOSITORY_NAME } from '../server/server-identity.js';

export interface StaticAsset {
  /** Path under `public/` — a constant from the map, never from the request. */
  relPath: string;
  contentType: string;
  /**
   * Content-Security-Policy for this asset. HTML without one falls back to
   * `LAUNCHER_CSP`; the access-block pages set a stricter policy of their own.
   */
  csp?: string;
}

export interface StaticResult {
  status: number;
  asset?: StaticAsset;
}

const HTML = 'text/html; charset=utf-8';

/**
 * CSP for the launcher page. Looser than the REST layer's HTML policy in exactly
 * one respect — the launcher runs an inline script (it builds example URLs and
 * offers a live API test), so `script-src` must permit inline code. Everything
 * else is denied: the page references no external asset at all, and its one
 * fetch goes to `location.origin`, which `connect-src 'self'` covers. Framing is
 * refused so the page cannot be dressed up as somebody else's.
 */
const LAUNCHER_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MARKDOWN = 'text/markdown; charset=utf-8';
const TEXT = 'text/plain; charset=utf-8';
const CSS = 'text/css; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';

/**
 * Policy for the two access-block pages — stricter than the launcher's in the
 * one way that matters here: **no inline script or style at all**. Their code
 * lives in files, so nothing needs it, and a page where someone types their WLO
 * password is exactly where an injected inline script would undo the point of
 * encrypting in the browser. `form-action 'none'` closes the other door: if the
 * page's JS ever failed, a native submit would post the password in clear.
 */
export const AUTH_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Closed allow-list: request pathname → the file under public/ it serves.
// `/` is shared with the MCP endpoint (POST /), so this GET mapping is only
// reached after the MCP branch declines it (see http.ts ordering).
// robots.txt is served explicitly (permissive): AI fetch tools check it before
// touching the public GET /api/* surface, and a missing file leaves the
// decision to each fetcher's default policy.
const STATIC_ROUTES: Record<string, StaticAsset> = {
  '/': { relPath: 'launcher.html', contentType: HTML },
  '/launcher.html': { relPath: 'launcher.html', contentType: HTML },
  '/bookmarklet.md': { relPath: 'bookmarklet.md', contentType: MARKDOWN },
  '/robots.txt': { relPath: 'robots.txt', contentType: TEXT },
  // llms.txt: the emerging convention for a self-describing API surface — AI
  // fetchers read it to learn the endpoints without any prompt at all.
  '/llms.txt': { relPath: 'llms.txt', contentType: TEXT },
  // Access-block pages. `/auth` mirrors `/` → launcher.html: the short path is
  // what people are told, the .html one is what the pages link to each other by.
  '/auth': { relPath: 'auth.html', contentType: HTML, csp: AUTH_CSP },
  '/auth.html': { relPath: 'auth.html', contentType: HTML, csp: AUTH_CSP },
  '/auth-revoke.html': { relPath: 'auth-revoke.html', contentType: HTML, csp: AUTH_CSP },
  // Also reachable at the path the design names and people guess, mirroring
  // `/auth`. That path is the POST endpoint too; `rest/auth-pages.ts` owns the
  // POST and hands a GET here. Every asset the page pulls is absolute, so it
  // renders identically under both URLs.
  '/auth/revoke': { relPath: 'auth-revoke.html', contentType: HTML, csp: AUTH_CSP },
  '/auth.css': { relPath: 'auth.css', contentType: CSS },
  '/auth.js': { relPath: 'auth.js', contentType: JS },
  '/auth-revoke.js': { relPath: 'auth-revoke.js', contentType: JS },
  // The script only; `authorize.html` is served by `GET /oauth/authorize` after
  // its parameters check out (see AUTHORIZE_ASSET).
  '/authorize.js': { relPath: 'authorize.js', contentType: JS },
  '/access-block.js': { relPath: 'access-block.js', contentType: JS },
};

/**
 * Route a static request. Returns `null` when the path is not one we own (the
 * caller falls through), a 200 result carrying the asset descriptor for a GET on
 * a known path, or a 405 for any other method on a known path.
 */
export function resolveStaticRoute(
  method: string | undefined,
  url: string | undefined,
): StaticResult | null {
  // A target that will not parse owns no route — and a throw here would escape
  // the http handler entirely (see `request-url.ts`).
  const parsed = parseRequestUrl(url);
  if (!parsed) return null;
  const asset = STATIC_ROUTES[parsed.pathname];
  if (!asset || !assetFile(asset)) return null;
  if (method !== 'GET') return { status: 405 };
  return { status: 200, asset };
}

// `public/` sits at the repo root, two levels up whether this runs compiled
// (`dist/rest/static.js`) or via tsx (`src/rest/static.ts`).
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');

/**
 * The file an asset is served from: the profile's page directory wins over
 * `public/`, so an instance replaces a neutral page by shipping one of the same
 * name. `null` when neither has it.
 */
export function assetFile(asset: StaticAsset, pagesDir: string | null = PROFILE.pagesDir ?? null): string | null {
  for (const dir of pagesDir ? [pagesDir, publicDir] : [publicDir]) {
    const file = join(dir, asset.relPath);
    if (existsSync(file)) return file;
  }
  return null;
}

/** The placeholder a served text asset may carry for the repository's name. */
export const REPOSITORY_NAME_PLACEHOLDER = '{{REPOSITORY_NAME}}';

/**
 * Fills the repository name into a text asset. HTML gets it escaped: the name
 * is the operator's setting, and a page must not become markup because of it.
 * Scripts and stylesheets are left untouched — they carry no user copy.
 */
export function fillPlaceholders(body: string, contentType: string, name: string = REPOSITORY_NAME): string {
  if (!/^text\/(html|markdown|plain)/.test(contentType)) return body;
  const value = contentType.startsWith('text/html') ? escapeHtml(name) : name;
  return body.replaceAll(REPOSITORY_NAME_PLACEHOLDER, value);
}

/** Minimal request/response surface the adapter needs (satisfied by node:http). */
interface StaticReq { method?: string; url?: string }
export interface StaticRes {
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body?: string) => void;
}

/**
 * The authorization page. Deliberately NOT in `STATIC_ROUTES`: it is served only
 * by `GET /oauth/authorize`, and only after the request's parameters have been
 * checked. Showing a password field first and validating afterwards would mean
 * someone could be asked for their WLO password on behalf of a client we never
 * recognised.
 */
export const AUTHORIZE_ASSET: StaticAsset = {
  relPath: 'authorize.html',
  contentType: HTML,
  csp: AUTH_CSP,
};

/**
 * Write one asset from `public/`. Shared by `handleStaticRequest` and by
 * `rest/oauth-pages.ts`, which serves the authorization page itself — one copy,
 * so the CSP and the `nosniff` header cannot drift apart between them.
 *
 * A missing or unreadable asset is a server-side misconfiguration → logged and
 * reported as a generic 500 (no detail leaks).
 */
export async function sendAsset(res: StaticRes, asset: StaticAsset): Promise<void> {
  try {
    // relPath is a constant from this module, never from the URL → no traversal.
    const file = assetFile(asset);
    if (!file) throw new Error(`no file for ${asset.relPath}`);
    const body = fillPlaceholders(await readFile(file, 'utf8'), asset.contentType);
    // nosniff: the declared Content-Type is authoritative; browsers must not
    // second-guess it (defense-in-depth for the public static surface).
    res.writeHead(200, {
      'Content-Type': asset.contentType,
      'X-Content-Type-Options': 'nosniff',
      ...(asset.csp
        ? { 'Content-Security-Policy': asset.csp }
        : asset.contentType.startsWith('text/html')
          ? { 'Content-Security-Policy': LAUNCHER_CSP }
          : {}),
    });
    res.end(body);
  } catch (err) {
    log.error('static asset read failed', {
      relPath: asset.relPath,
      error: err instanceof Error ? err.message : String(err),
    });
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error', code: 'internal_error' }));
  }
}

/**
 * HTTP adapter for `http.ts`: dispatch via `resolveStaticRoute`, write the
 * mapped file through `sendAsset`, and report whether the request was handled
 * (so the caller can fall through when it wasn't).
 */
export async function handleStaticRequest(req: StaticReq, res: StaticRes): Promise<boolean> {
  const result = resolveStaticRoute(req.method, req.url);
  if (!result) return false;
  if (result.status !== 200 || !result.asset) {
    res.writeHead(405, { 'Content-Type': 'application/json', 'Allow': 'GET' });
    res.end(JSON.stringify({ error: 'Method not allowed. Use GET.' }));
    return true;
  }
  await sendAsset(res, result.asset);
  return true;
}
