/**
 * instructions-skills.test.ts – the server instructions name only the skill
 * tools this deployment registers. Instructions apply to every tool, so a tool
 * named there and switched off is a step the model is told to take and cannot.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { serverInstructions, skillParagraph, skillTools } from '../../src/apps/instructions.js';
import { DEFAULT_REPOSITORY_NAME } from '../../src/server/server-identity.js';
import { loadProfile } from '../../src/profile/profile.js';

const none = () => false;

test('the skill tools follow the skill mode and DISABLED_TOOLS', () => {
  assert.deepEqual(skillTools('two-tool', false, none), { registry: true, finder: 'search_skill' });
  assert.deepEqual(skillTools('one-tool', false, none), { registry: true, finder: 'get_skill_for_task' });
  assert.deepEqual(skillTools('two-tool', true, none), { registry: true, finder: null });
  const off = (name: string) => name === 'get_skill_registry' || name === 'search_skill';
  assert.deepEqual(skillTools('two-tool', false, off), { registry: false, finder: null });
});

test('with both tools the paragraph is the one WLO deployments carry', () => {
  assert.equal(
    skillParagraph({ registry: true, finder: 'search_skill' }),
    "\nWorking with a COLLECTION? Its editors may declare which skills (prepared work instructions) apply to it. get_skill_registry with the collection's nodeId answers that; search_skill finds skills independently of any collection. Neither is looked up automatically — ask when the task is about how to work with a collection, not merely what is in it.",
  );
});

test('each tool alone is named alone, and neither leaves no paragraph', () => {
  const registry = skillParagraph({ registry: true, finder: null });
  assert.match(registry, /get_skill_registry/);
  assert.doesNotMatch(registry, /search_skill|get_skill_for_task|Neither/);
  const finder = skillParagraph({ registry: false, finder: 'get_skill_for_task' });
  assert.match(finder, /get_skill_for_task/);
  assert.doesNotMatch(finder, /registry/);
  assert.equal(skillParagraph({ registry: false, finder: null }), '');
});

test('instructions without skill tools name no skill tool and leave no blank line', () => {
  const text = serverInstructions(loadProfile('edu-sharing-default'), DEFAULT_REPOSITORY_NAME, [], { registry: false, finder: null });
  assert.doesNotMatch(text, /skill/i);
  assert.doesNotMatch(text, /COLLECTION\?/);
  assert.match(text, /enough\.\n\nALWAYS carry/);
});
