/**
 * run-tests.mjs – Portable entry point for `npm test`.
 *
 * The npm script used to pass a glob (`--test "tests/*.test.ts"`). Not every Node
 * version expands it: older runtimes take the pattern as a literal path (and
 * auto-discover only .js/.cjs/.mjs, never .ts), so they run nothing and exit
 * non-zero. Expanding the list here keeps the result independent of that.
 *
 * Expanding the file list here makes `npm test` behave identically on every
 * supported Node and in both shells (cmd.exe does not expand globs either).
 *
 * The suite runs twice: under the WLO profile (every file), then under the stock
 * `edu-sharing-default` profile (every file without the `@profile wlo` header
 * line, see `tests/profile-scope.ts`). The second pass is what catches core code
 * that quietly assumes WirLernenOnline. `--profile=wlo` or
 * `--profile=edu-sharing-default` runs one pass only.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const testsDir = fileURLToPath(new URL('../tests/', import.meta.url));

/**
 * `tests/live` holds write-contract tests against a real repository and runs
 * only through `npm run test:live`; `tests/fixtures` holds data, not tests.
 * Every other folder is walked, so tool tests can mirror `src/tools/<category>/`.
 */
const EXCLUDED_DIRS = new Set(['live', 'fixtures']);

function collect(dir, top) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.isDirectory()) return top && EXCLUDED_DIRS.has(e.name) ? [] : collect(join(dir, e.name), false);
    return e.name.endsWith('.test.ts') ? [join(dir, e.name)] : [];
  });
}

const files = collect(testsDir, true).sort();

// Never report success on an empty run: a discovery that silently matches
// nothing is exactly the failure mode this script exists to prevent.
if (files.length === 0) {
  console.error('run-tests: no tests/**/*.test.ts found');
  process.exit(1);
}

// netguard makes the documented "no network required" an enforced property
// instead of a convention: it fails any fetch to a non-loopback host that no
// installFetchMock intercepted. `--import` propagates to the per-file child
// processes the test runner spawns, the same way `--import tsx` does.
const netguard = new URL('../tests/netguard.mjs', import.meta.url).href;

// The server has no built-in repository URL; this names the fixed test one.
const testEnv = new URL('../tests/test-env.mjs', import.meta.url).href;

// `npm run test:coverage` adds the runner's own coverage report. Opt-in rather
// than always-on: the report is long, and `npm test` is the thing run dozens of
// times a day. Some runtimes need --experimental-test-coverage; it is accepted
// (and unnecessary) on newer ones, so one spelling serves all supported Node versions.
const coverage = process.argv.includes('--coverage')
  ? ['--experimental-test-coverage']
  : [];

/** Same pattern as `WLO_ONLY_MARKER` in `tests/profile-scope.ts`. */
const WLO_ONLY_MARKER = /^\s*(\*|\/\/)\s*@profile wlo\b/m;
const stockFiles = files.filter(f => !WLO_ONLY_MARKER.test(readFileSync(f, 'utf8')));

const PASSES = [
  { profile: 'wlo', files },
  { profile: 'edu-sharing-default', files: stockFiles },
];
const only = process.argv.find(a => a.startsWith('--profile='))?.slice('--profile='.length);
const passes = only ? PASSES.filter(p => p.profile === only) : PASSES;
if (passes.length === 0) {
  console.error(`run-tests: unknown profile "${only}"; known: ${PASSES.map(p => p.profile).join(', ')}`);
  process.exit(1);
}

let failed = false;
for (const pass of passes) {
  console.log(`\nrun-tests: profile ${pass.profile}, ${pass.files.length} files`);
  const { status } = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--import', testEnv, '--import', netguard, ...coverage, '--test', ...pass.files],
    { stdio: 'inherit', env: { ...process.env, TEST_PROFILE: pass.profile } },
  );
  if (status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
