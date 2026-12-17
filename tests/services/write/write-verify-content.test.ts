/**
 * write-verify-content.test.ts – the read-back of a CONTENT-routed field: the
 * text is not in the record's properties, so it is read through the content
 * endpoint and compared there.
 *
 * Runs under the WLO profile only (`wloTest`): the content property is WLO profile data
 */

import { wloTest } from '../../profile-scope.js';
import assert from 'node:assert/strict';

import { buildChangeSet } from '../../../src/services/write/change-set.js';
import { verifyWrite } from '../../../src/services/write/verify.js';
import { installFetchMock, makeNode, type MockResult } from '../../fetchMock.js';

const FIELD = 'ccm:ai_compendium';

const changeSet = (before: string | null, after: string) =>
  buildChangeSet('n1', 'compendium', before === null ? {} : { [FIELD]: [before] }, { [FIELD]: [after] });

/** The record answers its metadata; the content endpoint answers `content`. */
function repo(content: MockResult) {
  return installFetchMock((url): MockResult => (url.includes('/property/content')
    ? content
    : { json: { node: makeNode('n1', 'Sammlung') } }));
}

wloTest('content read-back: the stored text equals the written one, a final line break aside', async () => {
  const mock = repo({ text: '# Neu\n' });
  try {
    assert.deepEqual((await verifyWrite(changeSet(null, '# Neu'))).outcomes, { [FIELD]: 'stored' });
  } finally { mock.restore(); }
});

wloTest('content read-back: an empty answer after a write is "dropped", the old text still there is "dropped", another text is "changed"', async () => {
  for (const [content, want] of [['', 'dropped'], ['Alt', 'dropped'], ['Ein dritter Text', 'changed']] as const) {
    const mock = repo({ text: content });
    try {
      assert.equal((await verifyWrite(changeSet('Alt', 'Neu'))).outcomes[FIELD], want, content);
    } finally { mock.restore(); }
  }
});

wloTest('content read-back: a text that cannot be read throws — a read-back that did not happen is no outcome', async () => {
  for (const status of [403, 503]) {
    const mock = repo({ status, json: {} });
    try {
      await assert.rejects(verifyWrite(changeSet(null, 'Neu')), /nicht überprüft werden/, String(status));
    } finally { mock.restore(); }
  }
});
