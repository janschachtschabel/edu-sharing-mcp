/**
 * openapi.ts – `GET /openapi.yaml`: the HTTP surface of THIS instance.
 *
 * `docs/openapi.yaml` describes every public path the code can serve. Which of
 * them one instance serves depends on its profile (a REST route the profile
 * cannot back, a page its page directory lacks) and on its configuration (the
 * access-block and OAuth endpoints). A path that answers 404 here is not
 * described: the document is cut to the instance at delivery, the same rule
 * the tool list follows.
 *
 * Whether a path is served is asked of the routers themselves — the REST
 * router, the static map, the access-block and OAuth tables — so there is no
 * second list here that could disagree with them.
 *
 * No YAML parser: the document keeps every path as a key at exactly two spaces
 * under `paths:`, and `tests/rest/openapi.test.ts` relies on the same layout.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { currentAccessSupport } from '../auth/credential.js';
import { capabilitiesOf, type Capabilities } from '../server/capabilities.js';
import { log } from '../server/logger.js';
import { REPOSITORY_NAME } from '../server/server-identity.js';
import { isAuthEndpointPath } from './auth-pages.js';
import { isOAuthPath } from './oauth-pages.js';
import { routeRestRequest } from './routes.js';
import { REPOSITORY_NAME_PLACEHOLDER, resolveStaticRoute } from './static.js';

export const OPENAPI_PATH = '/openapi.yaml';

/** What decides the cut, beyond the profile. */
export interface InstanceSurface {
  caps?: Capabilities;
  /** Access blocks are issued (key material and a readable registry). Default: as configured. */
  access?: boolean;
  /** The public origin is known, so OAuth can name its issuer. */
  oauth: boolean;
}

/** Paths every instance serves, which no router table below names. */
const ALWAYS = new Set(['/mcp', '/', OPENAPI_PATH]);

/**
 * Whether THIS instance answers `path` (a documented path; `{param}` stands for
 * any segment). The REST and static routers are asked with a method they
 * refuse: they answer 405 for a path they own and `null` for one they do not,
 * without running a handler.
 */
export async function isServedHere(path: string, surface: InstanceSurface): Promise<boolean> {
  if (ALWAYS.has(path)) return true;
  const concrete = path.replace(/\{[^}]+\}/g, 'x');
  if (concrete.startsWith('/api/')) {
    return (await routeRestRequest('HEAD', concrete, surface.caps ?? capabilitiesOf())) !== null;
  }
  const access = surface.access ?? currentAccessSupport() !== null;
  if (isAuthEndpointPath(path)) {
    // `/auth/revoke` is also the revocation PAGE, served whether or not blocks are issued.
    return access || resolveStaticRoute('HEAD', path) !== null;
  }
  if (isOAuthPath(path)) return access && surface.oauth;
  return resolveStaticRoute('HEAD', path) !== null;
}

/** Drops each `paths` entry `keep` refuses; every other line stays as it is. */
export function filterPaths(doc: string, keep: (path: string) => boolean): string {
  const lines = doc.split('\n');
  const out: string[] = [];
  let inPaths = false;
  let dropping = false;
  for (const line of lines) {
    if (/^\S/.test(line)) {
      inPaths = line.startsWith('paths:');
      dropping = false;
    } else if (inPaths) {
      const key = line.match(/^ {2}(\/\S*):\s*$/);
      if (key) dropping = !keep(key[1]!);
    }
    if (!dropping) out.push(line);
  }
  return out.join('\n');
}

// `docs/` sits at the repo root, two levels up whether this runs compiled
// (`dist/rest/openapi.js`) or via tsx (`src/rest/openapi.ts`).
const DOC_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'openapi.yaml');

let cached: Promise<string> | null = null;
const fullDocument = (): Promise<string> => (cached ??= readFile(DOC_FILE, 'utf8').catch((err: unknown) => {
  cached = null;
  throw err;
}));

/** The document for this instance: cut to its paths, the repository named. */
export async function openApiForInstance(surface: InstanceSurface): Promise<string> {
  const doc = await fullDocument();
  const served = new Set<string>();
  for (const m of doc.matchAll(/^ {2}(\/\S*):\s*$/gm)) {
    if (await isServedHere(m[1]!, surface)) served.add(m[1]!);
  }
  // The name sits inside a block scalar; a line break in it would end the scalar.
  const name = REPOSITORY_NAME.replace(/[\r\n]+/g, ' ');
  return filterPaths(doc, p => served.has(p)).replaceAll(REPOSITORY_NAME_PLACEHOLDER, name);
}

interface OpenApiRes {
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body?: string) => void;
}

/** Answer `/openapi.yaml`: GET only, the reason for a failure in the log. */
export async function handleOpenApi(method: string | undefined, res: OpenApiRes, surface: InstanceSurface): Promise<void> {
  if (method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'GET' });
    res.end(JSON.stringify({ error: 'Method not allowed. Use GET.' }));
    return;
  }
  try {
    const body = await openApiForInstance(surface);
    res.writeHead(200, {
      'Content-Type': 'application/yaml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch (err) {
    log.error('openapi document could not be served', { error: err instanceof Error ? err.message : String(err) });
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
}
