/**
 * tool-names.test.ts – tool names are neutral, and every tool a text names is
 * one the same surface lists.
 *
 * The tools are edu-sharing tools; an instance's own wording comes from its
 * profile, never from a name prefix. And a description that points at a tool
 * the surface does not list is a step the model is told to take and cannot —
 * which is what a rename leaves behind wherever one mention is missed, and what
 * a capability-dependent tool leaves behind on an instance without it.
 *
 * Both checks read the `tools/list` fixtures, which
 * `tests/tools/tools-list-snapshot.test.ts` pins against the running server
 * for each built-in profile.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = ['tools-list.json', 'tools-list.edu-sharing-default.json'];

/** A word shaped like a tool name: a verb this server's tools start with, then snake_case. */
const TOOL_NAME = /(?<![\w.:/-])((?:get|search|list|lookup|update|create|delete|add|remove|rename|set|submit|suggest|decide|browse|fetch|health|auth)_[a-z_]+)\b/g;

function surface(file: string): Array<{ name: string }> {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url)), 'utf8'));
}

test('no tool carries an instance prefix in its name', () => {
  for (const file of FIXTURES) {
    const prefixed = surface(file).map(t => t.name).filter(n => n.startsWith('wlo_'));
    assert.deepEqual(prefixed, [], file);
  }
});

test('every tool a description or parameter names is listed on the same surface', () => {
  for (const file of FIXTURES) {
    const tools = surface(file);
    const listed = new Set(tools.map(t => t.name));
    const unlisted = tools.flatMap(tool => {
      const { name: _name, ...rest } = tool;
      const cited = [...JSON.stringify(rest).matchAll(TOOL_NAME)].map(m => m[1]!);
      return [...new Set(cited)].filter(c => !listed.has(c)).map(c => `${tool.name} → ${c}`);
    });
    assert.deepEqual(unlisted, [], `${file}: a text names a tool this surface does not list`);
  }
});

test('no source or page names a tool by its former wlo_ name', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? files(full) : /\.(ts|html|js|json)$/.test(entry) ? [full] : [];
  });
  // Lower case only: an upper-case `WLO_` is an environment variable, which
  // `shared-rule-discipline.test.ts` checks.
  const former = /(?<![A-Za-z0-9_])wlo_[a-z]/;
  const offending = ['src', 'public', 'profiles'].flatMap(dir => files(join(root, dir)))
    .flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => former.test(line))
      .map(({ line, i }) => `${file.slice(root.length)}:${i + 1}  ${line.trim()}`));
  assert.deepEqual(offending, []);
});
