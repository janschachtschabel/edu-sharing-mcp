/**
 * plan-item-label.test.ts – ONE function words a plan step.
 *
 * A step that ended `failed` while its outcome is OPEN is never worded
 * "nicht …": "not filed" over an outcome nobody knows sends a model to do it
 * again. The rule lives in `planItemLabel`, which every plan tool words its
 * steps with.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planItemLabel } from '../../../src/tools/curation/curation-plan-reply.js';

const WORDS = { created: 'angelegt', failed: 'nicht angelegt', pending: 'offen' };

test('a status is worded from the tool\'s table; an unknown one is shown as it is', () => {
  assert.equal(planItemLabel({ status: 'created' }, WORDS), 'angelegt');
  assert.equal(planItemLabel({ status: 'removed' }, WORDS), 'removed');
});

test('a failed step whose outcome is open is "offen — Ausgang unbekannt", never the table\'s "nicht …"', () => {
  const text = planItemLabel({ status: 'failed', code: 'timeout', outcomeOpen: true }, WORDS);
  assert.match(text, /^offen — Ausgang unbekannt/);
  assert.doesNotMatch(text, /nicht angelegt/);
});

test('a failed step that is NOT open keeps the table\'s word — nothing was written', () => {
  assert.equal(planItemLabel({ status: 'failed', code: 'forbidden', outcomeOpen: false }, WORDS), 'nicht angelegt (forbidden)');
  assert.equal(planItemLabel({ status: 'failed', code: 'exists' }, WORDS), 'nicht angelegt (exists)');
});

test('a code is explained where the tool has a note for it, else shown', () => {
  assert.equal(planItemLabel({ status: 'failed', code: 'exists' }, WORDS, { exists: 'gibt es schon' }), 'nicht angelegt (gibt es schon)');
  assert.equal(planItemLabel({ status: 'pending', code: 'timeout' }, WORDS, {}), 'offen (timeout)');
});

test('the open-outcome sentence says WHERE to look, where the tool names a place', () => {
  const open = { status: 'failed', code: 'timeout', outcomeOpen: true } as const;
  assert.equal(planItemLabel(open, WORDS, {}, { where: 'in der Sammlung' }), 'offen — Ausgang unbekannt, bitte in der Sammlung prüfen (timeout)');
  assert.equal(planItemLabel(open, WORDS), 'offen — Ausgang unbekannt, bitte prüfen (timeout)');
});

test('a tool may set the note off with a dash — the tree\'s line form `status — Hinweis`', () => {
  assert.equal(planItemLabel({ status: 'failed', code: 'exists' }, WORDS, { exists: 'gibt es schon' }, { noteAfterDash: true }), 'nicht angelegt — gibt es schon');
  assert.equal(planItemLabel({ status: 'created' }, WORDS, {}, { noteAfterDash: true }), 'angelegt');
});

test('any closed "not done" status carrying outcomeOpen reads as open — not only `failed`', () => {
  const labels = { not_stored: 'nicht gespeichert', failed: 'gescheitert', partly: 'teilweise', unverified: 'offen — nicht bestätigt', pending: 'offen' };
  assert.match(planItemLabel({ status: 'not_stored', code: 'upstream_error', outcomeOpen: true }, labels), /^offen — Ausgang unbekannt/);
  assert.match(planItemLabel({ status: 'failed', outcomeOpen: true }, labels), /^offen — Ausgang unbekannt/);
  // Proven not to have landed: the table's word stands.
  assert.equal(planItemLabel({ status: 'not_stored', outcomeOpen: false }, labels), 'nicht gespeichert');
  // These already say what is open, and more precisely.
  assert.equal(planItemLabel({ status: 'partly', outcomeOpen: true }, labels), 'teilweise');
  assert.equal(planItemLabel({ status: 'unverified', outcomeOpen: true }, labels), 'offen — nicht bestätigt');
  assert.equal(planItemLabel({ status: 'pending', outcomeOpen: true }, labels), 'offen');
});
