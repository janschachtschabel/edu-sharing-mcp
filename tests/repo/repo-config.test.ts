import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolvePositiveInt,
  resolveNonNegativeInt,
  parseRootCollectionId,
  resolveMetadataSetId,
  resolveDeriveResourceType,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_TEXT_TIMEOUT_MS,
} from '../../src/repo/repo-config.js';
import { wloTest } from '../profile-scope.js';

/**
 * The slowest legitimate upstream call measured (staging, 2026-08-02): creating
 * a `ccm:io` took 4.2–8.0 s over 18 samples. Reads stayed under 2.5 s on
 * staging and under 1.2 s on production. The old 10 s default left as little as
 * 1.26× headroom over that worst case — and tripped in real use, reporting a
 * create as failed while the record existed upstream.
 */
const SLOWEST_MEASURED_CALL_MS = 7_952;

test('parseRootCollectionId: an explicit value is used as given', () => {
  assert.equal(parseRootCollectionId('my-custom-root'), 'my-custom-root');
  assert.equal(parseRootCollectionId('  my-custom-root  '), 'my-custom-root');
});

test('parseRootCollectionId: unset, empty and whitespace-only mean no root', () => {
  // No per-host default: a repository that needs a root says so in its config.
  assert.equal(parseRootCollectionId(undefined), undefined);
  assert.equal(parseRootCollectionId(''), undefined);
  assert.equal(parseRootCollectionId('   '), undefined);
});

test('the fetch timeout clears the slowest measured call with real headroom', () => {
  // Not "is it 20000" — that would only restate the code. The property that
  // matters is the margin over what the repository actually needs, so a future
  // change that quietly narrows it fails here.
  assert.ok(
    DEFAULT_FETCH_TIMEOUT_MS >= 2 * SLOWEST_MEASURED_CALL_MS,
    `${DEFAULT_FETCH_TIMEOUT_MS} ms leaves too little room over ${SLOWEST_MEASURED_CALL_MS} ms`,
  );
});

test('full-text reads still get the longer timeout of the two', () => {
  // /textContent was measured at a 9.2 s maximum and is the deliberate outlier.
  // If the general timeout ever grew past it, that distinction would be gone.
  assert.ok(DEFAULT_TEXT_TIMEOUT_MS > DEFAULT_FETCH_TIMEOUT_MS);
});

/** Capture the structured log lines a call writes to stderr. */
function captureLog(fn: () => void): Record<string, unknown>[] {
  const real = process.stderr.write.bind(process.stderr);
  const lines: string[] = [];
  process.stderr.write = ((chunk: unknown) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { fn(); } finally { process.stderr.write = real; }
  return lines.map(l => JSON.parse(l) as Record<string, unknown>);
}

test('resolvePositiveInt: unset, empty and non-numeric values keep the default', () => {
  assert.equal(resolvePositiveInt(undefined, 10, 'X'), 10);
  assert.equal(resolvePositiveInt('', 10, 'X'), 10);
  assert.equal(resolvePositiveInt('abc', 10, 'X'), 10);
});

test('resolvePositiveInt: zero and negative values keep the default', () => {
  // A pool size of 0 would stall every fan-out — never accept it from env.
  assert.equal(resolvePositiveInt('0', 10, 'X'), 10);
  assert.equal(resolvePositiveInt('-5', 10, 'X'), 10);
});

test('resolvePositiveInt: a valid value wins', () => {
  assert.equal(resolvePositiveInt('20', 10, 'X'), 20);
  assert.equal(resolvePositiveInt(' 25 ', 10, 'X'), 25);
});

test('resolvePositiveInt: a unit suffix is refused, not half-accepted', () => {
  // `parseInt` stops at the first non-digit, which is how `MAX_BODY_BYTES=1MB`
  // becomes a one-byte cap that rejects every request with 413 — and nothing in
  // the log points at the cause.
  assert.equal(resolvePositiveInt('1MB', 1_048_576, 'MAX_BODY_BYTES'), 1_048_576);
  assert.equal(resolvePositiveInt('20s', 20_000, 'X'), 20_000);
  assert.equal(resolvePositiveInt('120/min', 120, 'X'), 120);
});

// The rate limits differ from every other integer here in one respect: `0` is a
// documented, meaningful value (disable the limiter when a WAF sits in front).
// They therefore need their own floor — reusing the positive parser would
// silently turn "off" back into the default.

test('resolveNonNegativeInt: zero is a real value, not a mistake', () => {
  assert.equal(resolveNonNegativeInt('0', 120, 'RATE_LIMIT_RPM'), 0);
});

test('resolveNonNegativeInt: negatives and unparseable values keep the default', () => {
  assert.equal(resolveNonNegativeInt('-1', 120, 'X'), 120);
  assert.equal(resolveNonNegativeInt('120/min', 120, 'X'), 120);
  assert.equal(resolveNonNegativeInt('abc', 120, 'X'), 120);
});

test('resolveNonNegativeInt: unset and empty keep the default', () => {
  assert.equal(resolveNonNegativeInt(undefined, 120, 'X'), 120);
  assert.equal(resolveNonNegativeInt('', 120, 'X'), 120);
  assert.equal(resolveNonNegativeInt('  30 ', 120, 'X'), 30);
});

/**
 * `parseInt` stops at the first non-digit, so a unit suffix used to become a
 * plausible-looking number: `FETCH_TIMEOUT_MS=20s` resolved to a 20 ms
 * timeout and made every upstream call fail, with nothing in the log to say
 * why. A value we do not fully understand must not be half-accepted.
 */
test('resolvePositiveInt: a unit suffix is rejected, not truncated to its digits', () => {
  assert.equal(resolvePositiveInt('20s', 10, 'FETCH_TIMEOUT_MS'), 10);
  assert.equal(resolvePositiveInt('30000ms', 10, 'FETCH_TIMEOUT_MS'), 10);
  assert.equal(resolvePositiveInt('1e3', 10, 'TOPIC_POOL'), 10);
  assert.equal(resolvePositiveInt('7.5', 10, 'TOPIC_POOL'), 10);
});

test('resolvePositiveInt: a rejected value warns and names the variable', () => {
  const lines = captureLog(() => resolvePositiveInt('20s', 10, 'FETCH_TIMEOUT_MS'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.['level'], 'warn');
  assert.equal(lines[0]?.['variable'], 'FETCH_TIMEOUT_MS');
  assert.equal(lines[0]?.['value'], '20s');
  assert.equal(lines[0]?.['fallback'], 10);
});

test('resolvePositiveInt: an unset variable is normal and stays silent', () => {
  assert.deepEqual(captureLog(() => resolvePositiveInt(undefined, 10, 'TOPIC_POOL')), []);
  assert.deepEqual(captureLog(() => resolvePositiveInt('  ', 10, 'TOPIC_POOL')), []);
  assert.deepEqual(captureLog(() => resolvePositiveInt('25', 10, 'TOPIC_POOL')), []);
});

wloTest('resolveMetadataSetId: unset or blank falls back to the profile\'s metadata set', () => {
  // The suite runs with the WLO profile, whose set is mds_oeh.
  assert.deepEqual(resolveMetadataSetId(undefined, '-default-'), { id: '-default-', valid: true });
  assert.deepEqual(resolveMetadataSetId(undefined), { id: 'mds_oeh', valid: true });
  assert.deepEqual(resolveMetadataSetId(''), { id: 'mds_oeh', valid: true });
  assert.deepEqual(resolveMetadataSetId('   '), { id: 'mds_oeh', valid: true });
});

test('resolveMetadataSetId: an explicit id is used, trimmed', () => {
  assert.deepEqual(resolveMetadataSetId('-default-'), { id: '-default-', valid: true });
  assert.deepEqual(resolveMetadataSetId('  mds  '), { id: 'mds', valid: true });
});

wloTest('resolveMetadataSetId: an id that could alter the request path is refused', () => {
  for (const bad of ['a/b', '../x', 'a?b=1', 'a#b', 'a b', 'mds%2Foeh']) {
    assert.deepEqual(resolveMetadataSetId(bad), { id: 'mds_oeh', valid: false }, bad);
  }
});

test('resolveDeriveResourceType: unset follows the metadata set', () => {
  assert.equal(resolveDeriveResourceType(undefined, 'mds_oeh'), true);
  assert.equal(resolveDeriveResourceType('', 'mds_oeh'), true);
  assert.equal(resolveDeriveResourceType(undefined, '-default-'), false);
  assert.equal(resolveDeriveResourceType('  ', 'mds'), false);
});

test('resolveDeriveResourceType: an explicit value wins over the metadata set', () => {
  assert.equal(resolveDeriveResourceType('true', '-default-'), true);
  assert.equal(resolveDeriveResourceType('ON', 'mds'), true);
  assert.equal(resolveDeriveResourceType('0', 'mds_oeh'), false);
  assert.equal(resolveDeriveResourceType('off', 'mds_oeh'), false);
});

test('resolveDeriveResourceType: an unrecognised value falls back to the metadata set', () => {
  assert.equal(resolveDeriveResourceType('maybe', 'mds_oeh'), true);
  assert.equal(resolveDeriveResourceType('maybe', '-default-'), false);
});

test('resolveCollectionType follows the metadata set unless overridden', async () => {
  const { resolveCollectionType } = await import('../../src/repo/repo-config.js');
  assert.equal(resolveCollectionType(undefined, 'mds_oeh'), 'EDITORIAL');
  assert.equal(resolveCollectionType(undefined, '-default-'), 'default');
  assert.equal(resolveCollectionType('EDITORIAL_GROUP', '-default-'), 'EDITORIAL_GROUP');
  assert.equal(resolveCollectionType('bad value!', '-default-'), 'default');
});

/**
 * Loads `repo/repo-config.ts` in a fresh process with the given `REPOSITORY_URL`
 * (`undefined` removes it), because the value is resolved once at module load
 * and this suite's own process has the test preset applied.
 */
async function loadRepositoryUrlWith(value: string | undefined): Promise<{ url: string; required: string }> {
  const { spawnSync } = await import('node:child_process');
  const env = { ...process.env };
  delete env['REPOSITORY_URL'];
  if (value !== undefined) env['REPOSITORY_URL'] = value;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e',
    "import('./src/repo/repo-config.ts').then(m => { let required;"
    + " try { required = m.requireRepositoryUrl(); } catch (e) { required = 'THROW: ' + e.message; }"
    + " console.log(JSON.stringify({ url: m.REPOSITORY_URL, required })); })"], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').pop()!);
}

test('REPOSITORY_URL has no built-in default, and requireRepositoryUrl refuses to go on', async () => {
  // A default means a forgotten variable lands SOMEWHERE — once it was the
  // production catalogue. Unset and blank must both stop the entry points.
  for (const value of [undefined, '', '   ']) {
    const { url, required } = await loadRepositoryUrlWith(value);
    assert.equal(url, '', `value ${JSON.stringify(value)}`);
    assert.match(required, /^THROW: REPOSITORY_URL is not set/);
  }
});

test('requireRepositoryUrl returns the sanitized configured URL', async () => {
  const { url, required } = await loadRepositoryUrlWith('localhost:8080/rest/');
  assert.equal(url, 'https://localhost:8080/edu-sharing');
  assert.equal(required, url);
});
