/**
 * openapi-serve.test.ts – `GET /openapi.yaml` describes THIS instance: the
 * document lists the full surface, and delivery drops every path the instance
 * does not serve — a route its profile cannot back, a page its page directory
 * lacks, the access-block and OAuth endpoints when they are not set up. The
 * decision comes from the routers themselves, never from a second list.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { capabilitiesOf, type Capabilities } from '../../src/server/capabilities.js';
import { filterPaths, isServedHere, OPENAPI_PATH, openApiForInstance } from '../../src/rest/openapi.js';
import { resolveStaticRoute } from '../../src/rest/static.js';
import { createHttpRequestHandler } from '../../src/server/http-app.js';
import { createDistinctValueLimiter, createRateLimiter } from '../../src/server/rate-limit.js';
import { streamableHttpOptions } from '../../src/server/mcp-transport.js';
import { REPOSITORY_NAME } from '../../src/server/server-identity.js';
import { stockTest, wloTest } from '../profile-scope.js';

const spec = readFileSync(new URL('../../docs/openapi.yaml', import.meta.url), 'utf8');
const pathsOf = (doc: string): string[] => [...doc.matchAll(/^ {2}(\/\S*):\s*$/gm)].map(m => m[1]!);

const ALL_ON: Capabilities = {
  skills: true, collectionText: true, collectionTextWrite: true, publisher: true,
  textExtraction: true, wikipedia: true, sourceUrlSearch: true, bapiFlows: true,
};
const ALL_OFF: Capabilities = {
  skills: false, collectionText: false, collectionTextWrite: false, publisher: false,
  textExtraction: false, wikipedia: false, sourceUrlSearch: false, bapiFlows: false,
};

test('filterPaths drops whole path blocks and leaves everything else byte-identical', () => {
  const doc = [
    'openapi: 3.1.0', 'paths:',
    '  /a:', '    get:', '      summary: A',
    '  /b:', '    get:', '      summary: B',
    '  /c:', '    post:', '      summary: C',
    'components:', '  schemas:', '    X: {}', '',
  ].join('\n');
  const out = filterPaths(doc, p => p !== '/b');
  assert.equal(out, doc.replace('  /b:\n    get:\n      summary: B\n', ''));
  assert.equal(filterPaths(doc, () => true), doc);
});

test('a profile capability decides its route', async () => {
  for (const [path, cap] of [['/api/compendium', 'collectionText'], ['/api/wikipedia', 'wikipedia']] as const) {
    assert.equal(await isServedHere(path, { caps: { ...ALL_OFF, [cap]: true }, access: false, oauth: false }), true, path);
    assert.equal(await isServedHere(path, { caps: ALL_OFF, access: false, oauth: false }), false, path);
  }
});

test('the paths every instance serves stay, whatever is switched off', async () => {
  for (const path of ['/mcp', '/', OPENAPI_PATH, '/api/search', '/api/search/{term}', '/api/collection', '/api/topic-page', '/auth/revoke']) {
    assert.equal(await isServedHere(path, { caps: ALL_OFF, access: false, oauth: false }), true, path);
  }
});

test('the access-block endpoints exist only with access blocks, OAuth only with its issuer too', async () => {
  const off = { caps: ALL_ON, access: false, oauth: false };
  for (const path of ['/auth/public-key', '/auth/issue', '/auth/revoke-all', '/auth/ticket']) {
    assert.equal(await isServedHere(path, off), false, path);
    assert.equal(await isServedHere(path, { ...off, access: true }), true, path);
  }
  for (const path of ['/oauth/register', '/oauth/authorize', '/oauth/token', '/.well-known/oauth-protected-resource']) {
    assert.equal(await isServedHere(path, { ...off, access: true }), false, `${path} without an issuer`);
    assert.equal(await isServedHere(path, { ...off, oauth: true }), false, `${path} without access blocks`);
    assert.equal(await isServedHere(path, { ...off, access: true, oauth: true }), true, path);
  }
});

test('a page is listed exactly when the static router serves it', async () => {
  for (const path of ['/bookmarklet.md', '/llms.txt', '/launcher.html', '/auth.js']) {
    assert.equal(await isServedHere(path, { caps: ALL_OFF, access: false, oauth: false }),
      resolveStaticRoute('GET', path) !== null, path);
  }
});

wloTest('the WLO profile serves its skill catalogue and its bookmarklet page', async () => {
  const opts = { caps: capabilitiesOf(), access: false, oauth: false };
  for (const path of ['/api/skills', '/api/skills/{id}', '/bookmarklet.md']) {
    assert.equal(await isServedHere(path, opts), true, path);
  }
});

stockTest('a stock instance lists neither the skill catalogue nor a page it does not carry', async () => {
  const doc = await openApiForInstance({ caps: capabilitiesOf(), access: false, oauth: false });
  for (const path of ['/api/skills', '/api/skills/{id}', '/bookmarklet.md', '/api/compendium']) {
    assert.ok(!pathsOf(doc).includes(path), path);
  }
});

test('with everything on, only pages this profile lacks are dropped', async () => {
  const kept = pathsOf(await openApiForInstance({ caps: ALL_ON, access: true, oauth: true }));
  const dropped = pathsOf(spec).filter(p => !kept.includes(p));
  for (const path of dropped) {
    assert.equal(resolveStaticRoute('GET', path), null, `${path} dropped although it is no missing page`);
  }
});

test('the delivered document names the repository', async () => {
  const doc = await openApiForInstance({ caps: ALL_ON, access: false, oauth: false });
  assert.ok(!doc.includes('{{REPOSITORY_NAME}}'));
  assert.ok(doc.includes(REPOSITORY_NAME));
});

// ── over HTTP ────────────────────────────────────────────────────────────────

const localFetch = globalThis.fetch;

async function serving() {
  const server = http.createServer(createHttpRequestHandler({
    rateLimiter: createRateLimiter(0), apiRateLimiter: createRateLimiter(0),
    authAbuseLimiter: createDistinctValueLimiter(0), maxBodyBytes: 1_048_576,
    trustProxy: false, streamOptions: streamableHttpOptions({}),
  }) as http.RequestListener);
  const base: string = await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
  return { base, close: () => new Promise<void>((r) => { server.close(() => r()); }) };
}

test('GET /openapi.yaml answers the document for this instance; another method 405', async () => {
  const s = await serving();
  try {
    const r = await localFetch(`${s.base}${OPENAPI_PATH}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /^application\/yaml/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const body = await r.text();
    assert.match(body, /^openapi: 3/);
    // No key material in the test environment: the access-block endpoints are off.
    assert.ok(!pathsOf(body).includes('/auth/issue'), 'an endpoint that answers 404 here is not described');
    assert.ok(pathsOf(body).includes('/mcp'));

    const post = await localFetch(`${s.base}${OPENAPI_PATH}`, { method: 'POST', body: '{}' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET');
  } finally { await s.close(); }
});
