import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildSearchUrl,
  codedErrorResult,
  isPlaceholderTitle,
  pickThemePageTitle,
  toolError,
} from '../../src/tools/shared.js';
import { wloTest } from '../profile-scope.js';


wloTest('buildSearchUrl: only whitelisted filter props end up in the URL', () => {
  const url = buildSearchUrl('https://repo.example/edu-sharing', 'algebra', [
    { property: 'ccm:taxonid', values: ['uri-1'] },
    { property: 'nodeId', values: ['should-not-appear'] },
  ]);
  assert.ok(url.startsWith('https://repo.example/edu-sharing/components/search?'));
  assert.match(url, /q=algebra/);
  assert.match(url, /ccm%3Ataxonid/);
  assert.doesNotMatch(url, /should-not-appear/);
});

test('isPlaceholderTitle: PAGE_VARIANT names and UUIDs are placeholders', () => {
  assert.equal(isPlaceholderTitle('PAGE_VARIANT_123'), true);
  assert.equal(isPlaceholderTitle('d41d8cd9-8f00-b204-e980-0998ecf8427e'), true);
  assert.equal(isPlaceholderTitle(''), true);
  assert.equal(isPlaceholderTitle('Mathematik'), false);
});

test('pickThemePageTitle: collection name > variant title > generic fallback', () => {
  const base = {
    variantId: 'v1', variantName: 'PAGE_VARIANT_abc', targetGroup: '',
    educationalContexts: [], topicPageUrl: '',
  };
  assert.equal(pickThemePageTitle({ ...base, collectionName: 'Physik', variantTitle: 'Variante 1' }), 'Physik');
  assert.equal(pickThemePageTitle({ ...base, variantTitle: 'Seiten-Variante 1' }), 'Seiten-Variante 1');
  assert.equal(pickThemePageTitle({ ...base }), 'Themenseite');
});

test('toolError: returns an isError result and logs the failure to stderr', () => {
  const real = process.stderr.write.bind(process.stderr);
  const captured: string[] = [];
  process.stderr.write = ((chunk: any) => { captured.push(String(chunk)); return true; }) as any;
  let result: ReturnType<typeof toolError>;
  try {
    result = toolError('Fehler bei der Inhaltssuche', new Error('ngsearch failed: 500'));
  } finally {
    process.stderr.write = real;
  }
  assert.equal(result.isError, true);
  assert.equal(result.content[0].type, 'text');
  assert.equal(result.content[0].text, 'Fehler bei der Inhaltssuche: ngsearch failed: 500');
  // The failure is logged server-side (structured), not silently returned.
  assert.equal(captured.length, 1);
  const logged = JSON.parse(captured[0]);
  assert.equal(logged.level, 'error');
  assert.equal(logged.context, 'Fehler bei der Inhaltssuche');
  assert.equal(logged.error, 'ngsearch failed: 500');
});

test('toolError: stringifies non-Error throwables', () => {
  const real = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as any;
  let result: ReturnType<typeof toolError>;
  try {
    result = toolError('Kontext', 'plain string failure');
  } finally {
    process.stderr.write = real;
  }
  assert.equal(result.content[0].text, 'Kontext: plain string failure');
});

/** Runs `fn` with stderr silenced; the error log line is not what these tests check. */
function quiet<T>(fn: () => T): T {
  const real = process.stderr.write.bind(process.stderr);
  process.stderr.write = (() => true) as any;
  try { return fn(); } finally { process.stderr.write = real; }
}

test('toolError: the code is in structuredContent, and message is the text', () => {
  const r = quiet(() => toolError('Kontext', new Error('ngsearch failed: 500 X')));
  assert.deepEqual(r.structuredContent, { error: { code: 'upstream_error', message: 'Kontext: ngsearch failed: 500 X' } });
});

test('toolError: a busy repository says how long to wait, in the text and as retryAfter', () => {
  const r = quiet(() => toolError('Kontext', new Error('ngsearch failed: 503 Service Unavailable retry-after=12')));
  assert.equal(r.structuredContent.error.code, 'upstream_busy');
  assert.equal(r.structuredContent.error['retryAfter'], 12);
  assert.match(r.content[0]!.text, /ausgelastet\. Bitte in 12 s erneut versuchen\. \(ngsearch failed: 503/);
  const estimated = quiet(() => toolError('Kontext', new Error('ngsearch failed: 503 X')));
  assert.equal(estimated.structuredContent.error['retryAfter'], 10);
});

test('toolError: a timeout is named as one', () => {
  const r = quiet(() => toolError('Kontext', Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })));
  assert.equal(r.structuredContent.error.code, 'timeout');
  assert.match(r.content[0]!.text, /nicht rechtzeitig geantwortet/);
});

test('toolError: an accident of ours keeps its detail out of the answer', () => {
  const r = quiet(() => toolError('Kontext', new TypeError("Cannot read properties of undefined (reading 'x')")));
  assert.equal(r.structuredContent.error.code, 'internal_error');
  assert.doesNotMatch(r.content[0]!.text, /Cannot read/);
  assert.match(r.content[0]!.text, /Server-Protokoll/);
  const network = quiet(() => toolError('Kontext', new TypeError('fetch failed')));
  assert.equal(network.structuredContent.error.code, 'upstream_error', 'the network is not our mistake');
});

test('toolError and codedErrorResult in JSON mode: block 0 is the JSON of structuredContent', () => {
  const r = quiet(() => toolError('Kontext', new Error('HTTP 404'), { json: true }));
  assert.deepEqual(JSON.parse(r.content[0]!.text), r.structuredContent);
  const c = codedErrorResult('invalid_input', 'Bitte x angeben.', { field: 'x' }, { json: true });
  assert.deepEqual(JSON.parse(c.content[0]!.text), { error: { code: 'invalid_input', message: 'Bitte x angeben.', field: 'x' } });
});
