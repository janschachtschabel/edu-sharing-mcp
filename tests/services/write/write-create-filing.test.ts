/**
 * write-create-filing.test.ts – filing a record in a collection as part of the
 * confirmation that creates it: the target check before the preview and the
 * outcome a caller can act on afterwards.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fileRecord, isAlreadyFiled, isDuplicateFiling, readFilingTarget } from '../../../src/services/write/create-filing.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

const node = (id: string, type: string, aspects: string[], extra: Record<string, unknown> = {}) =>
  ({ ref: { id, repo: '-home-' }, type, aspects, properties: { 'cm:title': [`T-${id}`], 'cclom:title': ['Stray'] }, ...extra });

test('readFilingTarget: a collection is named by its collection title, a read-only one is marked', async () => {
  const m = installFetchMock((): MockResult => ({ json: { node: node('c1', 'ccm:map', ['ccm:collection'], { access: ['Read'] }) } }));
  try {
    assert.deepEqual(await readFilingTarget('c1'), { ok: true, target: { nodeId: 'c1', title: 'T-c1', readOnly: true } });
  } finally { m.restore(); }
  const w = installFetchMock((): MockResult => ({ json: { node: node('c1', 'ccm:map', ['ccm:collection'], { access: ['Read', 'Write'] }) } }));
  try {
    const out = await readFilingTarget('c1');
    assert.equal(out.ok && 'readOnly' in out.target, false);
  } finally { w.restore(); }
});

test('readFilingTarget: a material, a plain folder and an unknown id are no collection', async () => {
  const rec = installFetchMock((): MockResult => ({ json: { node: node('r', 'ccm:io', []) } }));
  try { assert.deepEqual(await readFilingTarget('r'), { ok: false, reason: 'not_a_collection' }); } finally { rec.restore(); }
  const folder = installFetchMock((): MockResult => ({ json: { node: node('f', 'ccm:map', []) } }));
  try { assert.deepEqual(await readFilingTarget('f'), { ok: false, reason: 'not_a_collection' }); } finally { folder.restore(); }
  const missing = installFetchMock((): MockResult => ({ status: 404, json: {} }));
  try { assert.deepEqual(await readFilingTarget('x'), { ok: false, reason: 'not_found' }); } finally { missing.restore(); }
});

test('isDuplicateFiling: only a 409 on a failed filing', () => {
  assert.equal(isDuplicateFiling({ status: 'failed', detail: 'x', httpStatus: 409 }), true);
  assert.equal(isDuplicateFiling({ status: 'failed', detail: 'x', httpStatus: 403 }), false);
  assert.equal(isDuplicateFiling({ status: 'ok' }), false);
});

/** A repository whose filing answers `putStatus` and whose usage list shows the collection once filed. */
function repo(putStatus: number, shown = true, prefiled = false) {
  let filed = prefiled;
  return installFetchMock((url, init): MockResult => {
    if (init?.method === 'PUT') { filed = putStatus === 200; return { status: putStatus, json: {} }; }
    if (url.includes('/usage/')) {
      return { json: filed && shown ? [{ collectionUsageType: 'ACTIVE', collection: { ref: { id: 'c1', repo: 'local' }, type: 'ccm:map', properties: { 'cm:title': ['C'] } } }] : [] };
    }
    return { json: { node: { ref: { id: 'm1', repo: '-home-' }, type: 'ccm:io', properties: {} } } };
  });
}

test('fileRecord: added when the filing is read back', async () => {
  const m = repo(200);
  try { assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'added' }); } finally { m.restore(); }
});

test('fileRecord: not visible afterwards is unverified, never added', async () => {
  const m = repo(200, false);
  try { assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'unverified', code: 'not_visible' }); } finally { m.restore(); }
});

test('fileRecord: 409 is "already", a refusal carries its code and status', async () => {
  const dup = repo(409);
  try { assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'already' }); } finally { dup.restore(); }
  for (const [status, code] of [[403, 'forbidden'], [404, 'not_found'], [503, 'upstream_busy'], [500, 'upstream_error']] as const) {
    const m = repo(status);
    try {
      assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'failed', code, httpStatus: status });
    } finally { m.restore(); }
  }
});

test('fileRecord: an abort is an open outcome, a request that never left is failed and neverSent', async () => {
  const abort = installFetchMock((): MockResult => { throw Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' }); });
  try { assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'unverified', code: 'timeout' }); } finally { abort.restore(); }
  const refused = installFetchMock((): MockResult => {
    throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });
  });
  try {
    assert.deepEqual(await fileRecord('m1', { nodeId: 'c1', title: 'C' }), { nodeId: 'c1', status: 'failed', code: 'upstream_error', neverSent: true });
  } finally { refused.restore(); }
});

test('isAlreadyFiled: true, false, and null when it could not be found out', async () => {
  const yes = repo(200, true, true);
  try {
    assert.equal(await isAlreadyFiled('m1', 'c1'), true);
    assert.equal(await isAlreadyFiled('m1', 'other'), false);
  } finally { yes.restore(); }
  const down = installFetchMock((): MockResult => { throw new Error('down'); });
  try { assert.equal(await isAlreadyFiled('m1', 'c1'), null); } finally { down.restore(); }
});
