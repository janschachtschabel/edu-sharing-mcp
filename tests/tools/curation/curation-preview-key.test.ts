/**
 * curation-preview-key.test.ts – how a preview exposes the key it minted.
 *
 * `previewReply` is text-only: a structured part would hide the text in clients
 * that show one instead of the other. `previewWithKey` hands the minted key and
 * its expiry to the few callers that build structured content themselves.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { previewReply, previewWithKey } from '../../../src/tools/curation/curation-shared.js';
import { buildChangeSet } from '../../../src/services/write/change-set.js';
import { TOKEN_TTL_MS } from '../../../src/services/write/confirm.js';
import { setServiceCredentialForTest } from '../../../src/auth/credential.js';

const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map(c => c.text ?? '').join('\n');
const change = () => buildChangeSet('n1', 'content', { 'cclom:title': ['Alt'] }, { 'cclom:title': ['Neu'] });

test('previewReply stays text-only: no structuredContent on a preview with a key', () => {
  setServiceCredentialForTest({ header: 'Basic x', label: 'maria', source: 'user' });
  try {
    assert.equal('structuredContent' in previewReply(change(), 'Weiter.'), false);
  } finally { setServiceCredentialForTest(null); }
});

test('previewWithKey returns the key the text prints, and when it expires', () => {
  setServiceCredentialForTest({ header: 'Basic x', label: 'maria', source: 'user' });
  try {
    const before = Date.now();
    const { reply, key } = previewWithKey(change(), 'Weiter.');
    assert.ok(key);
    assert.ok(text(reply).includes(`confirmToken: ${key.confirmToken} `), text(reply));
    const expires = Date.parse(key.expiresAt);
    assert.ok(expires >= before + TOKEN_TTL_MS && expires <= Date.now() + TOKEN_TTL_MS, key.expiresAt);
    assert.equal('structuredContent' in reply, false);
  } finally { setServiceCredentialForTest(null); }
});

test('previewWithKey has no key when there is nothing to confirm', () => {
  const none = buildChangeSet('n1', 'content', { 'cclom:title': ['Gleich'] }, { 'cclom:title': ['Gleich'] });
  assert.equal(previewWithKey(none, 'Weiter.').key, null);
});
