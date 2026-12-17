/**
 * write-confirm.test.ts – the token is what makes consent mean something.
 *
 * The mismatch case is the security-relevant one. Without binding the token to
 * the change it was minted for, a preview of a harmless edit would authorise
 * any subsequent write — which is exactly the shape a prompt injection needs:
 * get an innocuous change confirmed, then send a different one with the token
 * the user already approved.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runWithCredential } from '../../../src/auth/credential.js';
import { buildChangeSet } from '../../../src/services/write/change-set.js';
import { mintToken, consumeToken, TOKEN_TTL_MS } from '../../../src/services/write/confirm.js';

const BEFORE = { 'cclom:title': ['Alt'] };

function changeTitle(to: string) {
  return buildChangeSet('node-1', 'content', BEFORE, { 'cclom:title': [to] });
}

test('a token authorises its own change exactly once', () => {
  const cs = changeTitle('Neu');
  const token = mintToken(cs);
  assert.equal(consumeToken(token, cs), 'ok');
  assert.equal(consumeToken(token, cs), 'unknown', 'single use — a replay is not a second write');
});

test('a token minted for one change does not authorise another', () => {
  const a = changeTitle('Harmlose Korrektur');
  const b = changeTitle('Etwas ganz anderes');
  const token = mintToken(a);
  assert.equal(consumeToken(token, b), 'mismatch');
});

test('a mismatched attempt burns the token', () => {
  // Otherwise a caller could grind against one approved token until a change
  // set happens to hash the same.
  const a = changeTitle('A');
  const b = changeTitle('B');
  const token = mintToken(a);
  assert.equal(consumeToken(token, b), 'mismatch');
  assert.equal(consumeToken(token, a), 'unknown');
});

test('a change to a different node is a mismatch, not a match', () => {
  const a = buildChangeSet('node-1', 'content', BEFORE, { 'cclom:title': ['Neu'] });
  const b = buildChangeSet('node-2', 'content', BEFORE, { 'cclom:title': ['Neu'] });
  assert.equal(consumeToken(mintToken(a), b), 'mismatch');
});

test('a deletion token does not authorise the same node as an edit', () => {
  const del = buildChangeSet('node-1', 'content', BEFORE, {}, { destructive: true });
  const edit = changeTitle('Neu');
  assert.equal(consumeToken(mintToken(del), edit), 'mismatch');
});

test('an unknown token is refused', () => {
  assert.equal(consumeToken('nicht-von-uns', changeTitle('Neu')), 'unknown');
  assert.equal(consumeToken('', changeTitle('Neu')), 'unknown');
});

test('a token expires after ten minutes', () => {
  const cs = changeTitle('Neu');
  const t0 = 1_000_000;
  const token = mintToken(cs, t0);
  assert.equal(TOKEN_TTL_MS, 10 * 60 * 1000);
  assert.equal(consumeToken(token, cs, t0 + TOKEN_TTL_MS + 1), 'expired');
});

test('a token is still valid just inside the window', () => {
  const cs = changeTitle('Neu');
  const t0 = 2_000_000;
  const token = mintToken(cs, t0);
  assert.equal(consumeToken(token, cs, t0 + TOKEN_TTL_MS - 1), 'ok');
});

test('the order fields were requested in does not change the identity', () => {
  const a = buildChangeSet('node-1', 'content', {}, {
    'cclom:title': ['T'], 'cclom:general_language': ['de'],
  });
  const b = buildChangeSet('node-1', 'content', {}, {
    'cclom:general_language': ['de'], 'cclom:title': ['T'],
  });
  assert.equal(consumeToken(mintToken(a), b), 'ok');
});

test('tokens are unguessable and unique per mint', () => {
  const cs = changeTitle('Neu');
  const tokens = new Set(Array.from({ length: 50 }, () => mintToken(cs)));
  assert.equal(tokens.size, 50, 'two mints never collide');
  for (const t of tokens) assert.ok(t.length >= 24, 'enough entropy to be unguessable');
});

test('a token from a preview that named no redirection does not authorise one', () => {
  // The redirection changes WHICH record is edited. A preview that did not
  // mention it approved an edit to the node the user named, so carrying that
  // approval over to the original is a write to a record nobody saw — the same
  // shape as approving a title change and sending a description change.
  const plain = buildChangeSet('original-1', 'content', BEFORE, { 'cclom:title': ['Neu'] });
  const redirected = buildChangeSet('original-1', 'content', BEFORE, { 'cclom:title': ['Neu'] }, {
    redirectedFrom: 'reference-1',
  });

  assert.equal(consumeToken(mintToken(plain), redirected), 'mismatch');
  assert.equal(consumeToken(mintToken(redirected), plain), 'mismatch', 'und in beide Richtungen');
});

test('a redirection from a different reference is a mismatch', () => {
  // Two collections can reference the same record. Which one the user was
  // looking at is part of what they confirmed.
  const from = (reference: string) =>
    buildChangeSet('original-1', 'content', BEFORE, { 'cclom:title': ['Neu'] }, {
      redirectedFrom: reference,
    });
  assert.equal(consumeToken(mintToken(from('reference-1')), from('reference-2')), 'mismatch');
});

// ── a token is bound to the identity that previewed ─────────────────────────

const as = <T>(label: string, fn: () => T): T =>
  runWithCredential({ header: `Basic ${label}`, label, source: 'user' }, fn);

test('a token minted under one identity does not authorise the identical change for another', () => {
  // Otherwise a caller who saw somebody's key could write under their OWN
  // rights on an approval given to someone else.
  const cs = changeTitle('Neu');
  const token = as('anna', () => mintToken(cs));
  assert.equal(as('berta', () => consumeToken(token, cs)), 'mismatch');
  assert.equal(as('anna', () => consumeToken(token, cs)), 'ok', 'the owner still holds an unused key: a stranger cannot burn it');
  assert.equal(as('anna', () => consumeToken(token, cs)), 'unknown');
});

test('an anonymous caller cannot redeem a key minted for a person', () => {
  const cs = changeTitle('Neu');
  const token = as('carla', () => mintToken(cs));
  assert.equal(consumeToken(token, cs), 'mismatch');
});

test('an expired key answers expired every time, also when it was never pruned', () => {
  const cs = changeTitle('Abgelaufen');
  const t0 = 50_000_000;
  const token = as('dora', () => mintToken(cs, t0));
  assert.equal(as('dora', () => consumeToken(token, cs, t0 + TOKEN_TTL_MS + 1)), 'expired');
  assert.equal(as('dora', () => consumeToken(token, cs, t0 + TOKEN_TTL_MS + 2)), 'expired', 'the second answer is the first one');
});

test('an approval to ADD does not authorise a REPLACE that ends in the same list', () => {
  // Both end in [A, B], but the previews read differently ("+ B" against
  // "A → A, B"); the key belongs to the one that was shown.
  const before = { 'ccm:taxonid': ['A'] };
  const adding = buildChangeSet('node-1', 'content', before, { 'ccm:taxonid': ['B'] }, { added: ['ccm:taxonid'] });
  const replacing = buildChangeSet('node-1', 'content', before, { 'ccm:taxonid': ['A', 'B'] });
  assert.deepEqual(adding.changes[0]?.after, replacing.changes[0]?.after, 'premise: the same list is sent');
  assert.equal(consumeToken(mintToken(adding), replacing), 'mismatch');
  assert.equal(consumeToken(mintToken(replacing), adding), 'mismatch', 'and the other way round');
});

test('a preview that files the record in a collection does not share a key with one that does not', () => {
  const plain = buildChangeSet('node-1', 'content', BEFORE, { 'cclom:title': ['Neu'] });
  const filed = buildChangeSet('node-1', 'content', BEFORE, { 'cclom:title': ['Neu'] }, {
    addTo: { nodeId: 'coll-1', title: 'Optik' },
  });
  assert.equal(consumeToken(mintToken(plain), filed), 'mismatch');
  assert.equal(consumeToken(mintToken(filed), plain), 'mismatch');
  const other = buildChangeSet('node-1', 'content', BEFORE, { 'cclom:title': ['Neu'] }, {
    addTo: { nodeId: 'coll-2', title: 'Optik' },
  });
  assert.equal(consumeToken(mintToken(filed), other), 'mismatch', 'the collection is part of what was approved');
});
