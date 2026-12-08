/**
 * profile-scope.test.ts – the WLO-only marker means the same thing to the runner
 * that skips a file and to the helper that documents it, and the stock pass is
 * not allowed to shrink unnoticed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WLO_ONLY_MARKER } from '../profile-scope.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('the runner and the helper use the same WLO-only marker', () => {
  const runner = readFileSync(join(root, 'scripts/run-tests.mjs'), 'utf8');
  assert.ok(runner.includes(`const WLO_ONLY_MARKER = ${WLO_ONLY_MARKER.toString()};`),
    'scripts/run-tests.mjs must test files with the pattern tests/profile-scope.ts exports');
});

test('the marker is recognised in both comment forms, and only at the start of a line', () => {
  assert.match('/**\n * x\n *\n * @profile wlo — reason\n */', WLO_ONLY_MARKER);
  assert.match('// @profile wlo — reason\n', WLO_ONLY_MARKER);
  assert.doesNotMatch("const s = 'see @profile wlo';", WLO_ONLY_MARKER);
  assert.doesNotMatch(' * @profile wlox', WLO_ONLY_MARKER);
});

test('most test files run under the stock profile too', () => {
  // Marking a whole file is the cheap way out of a stock failure; this bound
  // makes it a visible decision. Raise it only for a file that is about a
  // WLO-only feature, never for one that merely fails on stock.
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? (['live', 'fixtures'].includes(e.name) ? [] : files(join(dir, e.name)))
      : e.name.endsWith('.test.ts') ? [join(dir, e.name)] : []);
  const all = files(join(root, 'tests'));
  const wloOnly = all.filter(f => WLO_ONLY_MARKER.test(readFileSync(f, 'utf8')));
  // 16: find-by-url.test.ts — `find_content_by_url` exists only where the
  // profile declares `search.sourceUrl`, which today is WLO alone.
  assert.ok(wloOnly.length <= 16, `${wloOnly.length} of ${all.length} files are WLO-only:\n${wloOnly.join('\n')}`);
});
