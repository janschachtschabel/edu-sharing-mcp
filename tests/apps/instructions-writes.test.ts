/**
 * instructions-writes.test.ts – the server instructions promise write tools only
 * where the deployment registers one. Instructions apply to every tool, so a
 * sentence about create/edit/delete over an instance whose operator switched
 * every write tool off (`DISABLED_TOOLS`) is a step the model is told it can
 * take and cannot.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { abilitySentence, serverInstructions, writeToolsOffered } from '../../src/apps/instructions.js';
import { MUTATING_TOOLS } from '../../src/tools/curation/curation-tools.js';
import { DEFAULT_REPOSITORY_NAME } from '../../src/server/server-identity.js';
import { loadProfile } from '../../src/profile/profile.js';

const stock = () => loadProfile('edu-sharing-default');
const noSkills = { registry: false, finder: null } as const;

test('write tools count as offered while any one of them is left', () => {
  assert.equal(writeToolsOffered(() => false), true);
  const allButOne = (name: string) => name !== 'delete_content';
  assert.equal(writeToolsOffered(allButOne), true);
  assert.equal(writeToolsOffered(() => true), false);
});

test('list_suggestions alone does not count: it reads', () => {
  assert.ok(!MUTATING_TOOLS.includes('list_suggestions'));
  const onlyListing = (name: string) => name !== 'list_suggestions';
  assert.equal(writeToolsOffered(onlyListing), false);
});

test('with write tools the instructions name the write path and its confirmation', () => {
  const text = serverInstructions(stock(), DEFAULT_REPOSITORY_NAME, [], noSkills, undefined, true);
  assert.match(text, /CHANGE records/);
  assert.match(text, /create\/edit\/file\/delete/);
  assert.match(text, /confirmed call/);
});

test('without write tools the instructions promise no change, and still say what it reads', () => {
  const text = serverInstructions(stock(), DEFAULT_REPOSITORY_NAME, [], noSkills, undefined, false);
  assert.doesNotMatch(text, /CHANGE|create\/edit|delete|write tools|confirmed call|login/i);
  assert.match(text, /^This server gives access to an edu-sharing repository of teaching material\. It READS records/);
  assert.match(text, /read a material's own text/);
});

test('both sentences end the opening paragraph cleanly', () => {
  for (const writes of [true, false]) assert.match(abilitySentence(writes), /^It [^\n]+\.$/);
});
