/**
 * log-privacy.test.ts – what the log says about a person: by default no
 * address, account name or search term in the clear, only a per-process
 * pseudonym; `LOG_PERSONAL_DATA=plain` writes the values.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { logAccount, logAddress, logTerm } from '../../src/server/log-privacy.js';
import { fetchWikipediaSummary } from '../../src/external/wikipedia-api.js';
import { routeRestRequest } from '../../src/rest/routes.js';
import { installFetchMock } from '../fetchMock.js';

function withMode<T>(mode: string | undefined, fn: () => T): T {
  const before = process.env['LOG_PERSONAL_DATA'];
  if (mode === undefined) delete process.env['LOG_PERSONAL_DATA']; else process.env['LOG_PERSONAL_DATA'] = mode;
  try { return fn(); } finally {
    if (before === undefined) delete process.env['LOG_PERSONAL_DATA']; else process.env['LOG_PERSONAL_DATA'] = before;
  }
}

async function stderrOf(fn: () => Promise<unknown>): Promise<string> {
  const real = process.stderr.write.bind(process.stderr);
  const lines: string[] = [];
  process.stderr.write = ((c: unknown) => { lines.push(String(c)); return true; }) as typeof process.stderr.write;
  try { await fn(); } finally { process.stderr.write = real; }
  return lines.join('');
}

test('by default an address, an account and a search term are pseudonyms — never the value', () => {
  withMode(undefined, () => {
    for (const [fn, value] of [[logAddress, '203.0.113.7'], [logAccount, 'maria.muster'], [logTerm, 'Depression Hilfe']] as const) {
      const out = fn(value);
      assert.match(out, /^~[0-9a-f]{12}$/);
      assert.ok(!out.includes(value));
    }
  });
});

test('a pseudonym is stable within the process, so "the same again" stays visible', () => {
  withMode(undefined, () => {
    assert.equal(logAddress('203.0.113.7'), logAddress('203.0.113.7'));
    assert.notEqual(logAddress('203.0.113.7'), logAddress('203.0.113.8'));
    assert.equal(logTerm('Optik'), logTerm('  optik '));
    assert.equal(logAccount('Maria.Muster'), logAccount('maria.muster '));
  });
});

test('the three kinds do not share pseudonyms — a name that equals a search term is not linked to it', () => {
  withMode(undefined, () => {
    assert.notEqual(logAccount('optik'), logTerm('optik'));
    assert.notEqual(logAddress('optik'), logTerm('optik'));
  });
});

test('LOG_PERSONAL_DATA=plain writes the values — sanitized where they are foreign text', () => {
  withMode('plain', () => {
    assert.equal(logAddress('203.0.113.7'), '203.0.113.7');
    assert.equal(logAccount('maria.muster'), 'maria.muster');
    assert.equal(logTerm('Optik'), 'Optik');
    assert.ok(!logAccount('a\nb').includes('\n'), 'a newline in a name must not start a second log line');
  });
  // Anything that is not exactly "plain" keeps the default: a typo must not unmask the log.
  withMode('plian', () => assert.match(logAddress('203.0.113.7'), /^~/));
  withMode('1', () => assert.match(logAddress('203.0.113.7'), /^~/));
});

test('a real log line: the Wikipedia miss names no search term', async () => {
  // The summary misses, the candidate search fails outright: the one path that logs the query.
  const mock = installFetchMock((url) => {
    if (url.includes('/w/api.php')) throw new Error('network down');
    return { status: 404, json: {} };
  });
  try {
    const out = await withMode(undefined, () => stderrOf(() => fetchWikipediaSummary('Schwangerschaftsabbruch', 'de')));
    assert.ok(out.includes('wikipedia opensearch failed'), out);
    assert.ok(!out.includes('Schwangerschaftsabbruch'), out);
  } finally { mock.restore(); }
});

test('a failing /api/search/<term> logs the route, not the path that ends in the term', async () => {
  const mock = installFetchMock(() => ({ status: 500, json: {} }));
  try {
    const out = await stderrOf(() => routeRestRequest('GET', '/api/search/Schwangerschaftsabbruch'));
    assert.ok(out.includes('rest handler error'), out);
    assert.ok(!out.includes('Schwangerschaftsabbruch'), out);
  } finally { mock.restore(); }
});
