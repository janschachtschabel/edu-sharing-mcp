/**
 * openapi.test.ts – `docs/openapi.yaml` must name the public paths the server
 * CAN serve: all of them, and no others — and every `$ref` in it must resolve.
 * The infrastructure paths (`NOT_PUBLIC`: /health, /ready, /metrics) are the
 * exception: named in the dispatch code, absent from the document.
 *
 * The SOURCE is the fact, and the code side is DERIVED from it, not listed
 * here: `scanRoutes` reads `src/server/http-app.ts` and the `rest/` modules it
 * dispatches to (found through their import lines) for
 *
 *   - comparisons of the path with a literal or a constant (`path === '/x'`,
 *     `pathname === X_PATH`),
 *   - prefix checks (`.startsWith('/x/')`, `.startsWith(X_PREFIX)`),
 *   - the keys of route tables (`'/x': …`, also inside a conditional spread,
 *     and `[X_PATH]: …`).
 *
 * The document describes the FULL surface; what one instance serves of it is
 * cut at delivery (`rest/openapi.ts`, tested in `openapi-serve.test.ts`).
 *
 * What this does NOT pin: methods, parameters, status codes, schemas. Those
 * were read from the code by hand.
 *
 * No YAML parser (the project has none and this is no reason to add one): the
 * document keeps every path as a key at exactly two spaces under `paths:`, and
 * every component as a key at four spaces under its section.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveStaticRoute } from '../../src/rest/static.js';

const root = new URL('../../', import.meta.url);
// Line endings normalised: a Windows checkout with `core.autocrlf` hands out CRLF.
const read = (name: string): string => readFileSync(fileURLToPath(new URL(name, root)), 'utf8').replace(/\r\n/g, '\n');

const spec = read('docs/openapi.yaml');

/** The path keys of a document: `  /something:` between `paths:` and the next top-level key. */
function specPaths(document = spec): string[] {
  const start = document.indexOf('\npaths:\n');
  assert.notEqual(start, -1, 'docs/openapi.yaml has no top-level `paths:`');
  const rest = document.slice(start + '\npaths:\n'.length);
  const end = rest.search(/^\S/m);
  const block = end === -1 ? rest : rest.slice(0, end);
  return [...block.matchAll(/^ {2}(\/\S*):\s*$/gm)].map(m => m[1]!);
}

// ── the code side ────────────────────────────────────────────────────────────

const ENTRY = 'src/server/http-app.ts';

/** `ENTRY` plus every `src/rest/` module reachable from it through relative import lines. */
function dispatchSources(): Map<string, string> {
  const sources = new Map<string, string>([[ENTRY, read(ENTRY)]]);
  const queue = [ENTRY];
  while (queue.length > 0) {
    const file = queue.pop()!;
    for (const m of sources.get(file)!.matchAll(/from '(\.\.?\/[\w/-]+)\.js'/g)) {
      const target = `${posix.join(posix.dirname(file), m[1]!)}.ts`;
      if (!target.startsWith('src/rest/') || sources.has(target)) continue;
      sources.set(target, read(target));
      queue.push(target);
    }
  }
  return sources;
}

interface Routes { exact: Set<string>; prefixes: Set<string> }

/**
 * Every path one or more source texts dispatch on. A constant is resolved from
 * its declaration (`const X = '/…';`, exported or not) anywhere in `sources`;
 * one compared against the path that does not resolve is a failure of this
 * reader — it must not turn into a check that passes over nothing.
 */
function scanRoutes(sources: Iterable<string>): Routes {
  const texts = [...sources];
  const constants = new Map<string, string>();
  for (const text of texts) {
    for (const m of text.matchAll(/\bconst ([A-Z][A-Z0-9_]*) = '(\/[^']*)';/g)) constants.set(m[1]!, m[2]!);
  }
  const resolve = (name: string): string => {
    const value = constants.get(name);
    assert.ok(value, `the path is compared against ${name}, which is no '/…' string constant — update tests/rest/openapi.test.ts`);
    return value;
  };
  const exact = new Set<string>();
  const prefixes = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(/\b(?:path|pathname)\s*[!=]==\s*'(\/[^']*)'/g)) exact.add(m[1]!);
    for (const m of text.matchAll(/\b(?:path|pathname)\s*[!=]==\s*([A-Z][A-Z0-9_]*)\b/g)) exact.add(resolve(m[1]!));
    // A table key at the start of a line, or the first key of an object literal
    // (`...(cond ? { '/x': h } : {})`) — never the branch of a ternary.
    for (const m of text.matchAll(/(?:^\s*|\{\s*)'(\/[^']*)'\s*:/gm)) exact.add(m[1]!);
    for (const m of text.matchAll(/^\s*\[([A-Z][A-Z0-9_]*)\]\s*:/gm)) {
      const value = constants.get(m[1]!);
      if (value) exact.add(value);
    }
    for (const m of text.matchAll(/\.startsWith\('(\/[^']*)'\)/g)) prefixes.add(m[1]!);
    for (const m of text.matchAll(/\.startsWith\(([A-Z][A-Z0-9_]*)\)/g)) prefixes.add(resolve(m[1]!));
  }
  return { exact, prefixes };
}

/**
 * The two directions, as lists of what is wrong.
 *
 * A documented path with a `{parameter}` is served when the text before the
 * brace is a prefix the code checks; a prefix of the code is documented when at
 * least one documented path lies under it (several prefixes are CORS and
 * metric classes — `/auth`, `/api/` — not routes of their own).
 */
function comparePaths(code: Routes, documented: readonly string[]): { missing: string[]; invented: string[] } {
  const missing = [
    ...[...code.exact].filter(p => !documented.includes(p)),
    ...[...code.prefixes].filter(prefix => !documented.some(p => p.startsWith(prefix))).map(p => `${p}…`),
  ];
  const invented = documented.filter((p) => {
    const brace = p.indexOf('{');
    return brace === -1 ? !code.exact.has(p) : !code.prefixes.has(p.slice(0, brace));
  });
  return { missing, invented };
}

/**
 * Served, and deliberately NOT in the document: the infrastructure paths, for
 * the platform's probes and scraper (`docs/DEPLOYMENT.md`).
 */
const NOT_PUBLIC = new Set(['/health', '/ready', '/metrics']);

const publicRoutes = (all: Routes): Routes =>
  ({ exact: new Set([...all.exact].filter(p => !NOT_PUBLIC.has(p))), prefixes: all.prefixes });

const codeRoutes = (): Routes => publicRoutes(scanRoutes(dispatchSources().values()));

// ── the tests ────────────────────────────────────────────────────────────────

test('openapi: info.version is the package version', () => {
  const version = spec.match(/^info:\n(?: {2}.*\n)*? {2}version: (\S+)$/m)?.[1];
  assert.ok(version, 'docs/openapi.yaml has no info.version');
  assert.equal(version, (JSON.parse(read('package.json')) as { version: string }).version);
});

test('openapi: the infrastructure paths are named in the dispatch code but not documented', () => {
  const all = scanRoutes(dispatchSources().values());
  for (const path of NOT_PUBLIC) {
    assert.ok(all.exact.has(path), `${path} is no longer dispatched — drop it from NOT_PUBLIC`);
    assert.ok(!specPaths().includes(path), `${path} is infrastructure and does not belong in docs/openapi.yaml`);
  }
});

test('openapi: the path list is read from the document, and each path once', () => {
  const paths = specPaths();
  assert.ok(paths.length >= 20, `only ${paths.length} paths read — the reader is broken`);
  assert.equal(new Set(paths).size, paths.length, 'a path is listed twice');
});

test('openapi: the scanner reads the dispatcher and the modules behind it', () => {
  const sources = dispatchSources();
  for (const file of ['src/rest/routes.ts', 'src/rest/static.ts', 'src/rest/auth-pages.ts', 'src/rest/oauth-pages.ts', 'src/rest/openapi.ts']) {
    assert.ok(sources.has(file), `${file} is not reached from ${ENTRY}`);
  }
});

test('openapi: the scanner finds each form of path check in a synthetic source', () => {
  const found = scanRoutes([[
    "const X_PATH = '/x';",
    "const P_PREFIX = '/p/';",
    "if (path === '/a') {}",
    'if (pathname === X_PATH) {}',
    "if (path.startsWith('/b/')) {}",
    'if (path.startsWith(P_PREFIX)) {}',
    "  '/c': handler,",
    "  ...(caps.on ? { '/d': handler } : {}),",
    "const pick = flag ? '/not-a-route' : '/neither';",
  ].join('\n')]);
  assert.deepEqual([...found.exact].sort(), ['/a', '/c', '/d', '/x']);
  assert.deepEqual([...found.prefixes].sort(), ['/b/', '/p/']);
});

test('openapi: every route the code dispatches is in the document', () => {
  const { missing } = comparePaths(codeRoutes(), specPaths());
  assert.deepEqual(missing, [], `served by the code but absent from docs/openapi.yaml: ${missing.join(', ')}`);
});

test('openapi: the document names no path the code does not serve', () => {
  const { invented } = comparePaths(codeRoutes(), specPaths());
  assert.deepEqual(invented, [], `in docs/openapi.yaml but not dispatched by the code: ${invented.join(', ')}`);
});

test('openapi: a new inline route in http-app.ts that the document lacks is caught', () => {
  const sources = dispatchSources();
  sources.set(ENTRY, `${sources.get(ENTRY)!}\nif (path === '/brand-new') {}\n`);
  const { missing } = comparePaths(publicRoutes(scanRoutes(sources.values())), specPaths());
  assert.deepEqual(missing, ['/brand-new']);
});

test('openapi: the static paths read from the source are the ones the router serves', () => {
  const { exact } = scanRoutes([read('src/rest/static.ts')]);
  for (const path of exact) {
    const routed = resolveStaticRoute('GET', path);
    // A page only an instance's page directory carries is absent here — still a route.
    if (routed) assert.equal(routed.status, 200, path);
  }
  assert.ok(exact.has('/launcher.html') && exact.has('/auth.js'), 'the static table was not read');
});

// ── $ref ─────────────────────────────────────────────────────────────────────

/** `#/components/<section>/<name>` for every component the document defines. */
function definedComponents(document = spec): Set<string> {
  const start = document.indexOf('\ncomponents:\n');
  assert.notEqual(start, -1, 'docs/openapi.yaml has no top-level `components:`');
  const out = new Set<string>();
  let section = '';
  for (const line of document.slice(start + '\ncomponents:\n'.length).split('\n')) {
    if (/^\S/.test(line)) break;
    const sec = line.match(/^ {2}(\w+):\s*$/);
    if (sec) { section = sec[1]!; continue; }
    const name = line.match(/^ {4}([\w.-]+):/);
    if (name && section) out.add(`#/components/${section}/${name[1]}`);
  }
  return out;
}

const unresolvedRefs = (document = spec): string[] => {
  const defined = definedComponents(document);
  return [...new Set([...document.matchAll(/\$ref: '([^']+)'/g)].map(m => m[1]!))].filter(r => !defined.has(r));
};

test('openapi: every $ref resolves to a component the document defines', () => {
  assert.deepEqual(unresolvedRefs(), []);
});

test('openapi: a $ref to an undefined component is reported', () => {
  assert.deepEqual(unresolvedRefs(`${spec}\n# x\n        x: { $ref: '#/components/schemas/Nowhere' }\n`), ['#/components/schemas/Nowhere']);
});

test('openapi: the document names no WLO feature — it describes the neutral core', () => {
  // Two tokens are fixed formats the server really sends, not features: the
  // OAuth scope `wlo` and the access-block prefix `wlo2.`.
  const lines = spec.split('\n').filter(l => /wlo|wirlernenonline/i.test(l) && !/\bconst: wlo\b|`wlo`|`wlo2\./.test(l));
  assert.deepEqual(lines, []);
});
