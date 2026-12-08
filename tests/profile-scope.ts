/**
 * profile-scope.ts – which tests need the WLO profile.
 *
 * `npm test` runs the suite under the WLO profile and again under the stock
 * `edu-sharing-default` profile (`scripts/run-tests.mjs`). A test whose fixtures
 * or expectations are WirLernenOnline data — its curated vocabularies, skills,
 * collection texts, its `mds_oeh` metadata set — cannot pass on stock, and is
 * not meant to: there the feature is absent or configured differently.
 *
 * The opposite case, a test that checks what a STOCK instance offers or leaves
 * out, uses `stockTest(...)`; the WLO pass reports it as skipped.
 *
 * Two ways to mark a WLO test:
 *   - a whole file: the line `@profile wlo` in its header comment; the stock pass
 *     does not load it (`WLO_ONLY_MARKER`).
 *   - one test in an otherwise neutral file: `wloTest(...)` instead of `test(...)`;
 *     the stock pass reports it as skipped.
 *
 * Everything else must pass under both profiles, which is what keeps the core
 * from quietly assuming WLO.
 */

import { test, type TestFn, type TestOptions } from 'node:test';

/** The profile this test process runs under, as `tests/test-env.mjs` set it. */
export const TEST_PROFILE = process.env['PROFILE'] ?? '';

/** The header line that keeps a whole file out of the stock pass. */
export const WLO_ONLY_MARKER = /^\s*(\*|\/\/)\s*@profile wlo\b/m;

const SKIP_REASON = 'needs the WLO profile';

/** `test`, skipped outside the WLO profile. */
export function wloTest(name: string, fn: TestFn): Promise<void>;
export function wloTest(name: string, options: TestOptions, fn: TestFn): Promise<void>;
export function wloTest(name: string, a: TestOptions | TestFn, b?: TestFn): Promise<void> {
  const [options, fn] = typeof a === 'function' ? [{}, a] : [a, b];
  const skip = TEST_PROFILE === 'wlo' ? options.skip : SKIP_REASON;
  return test(name, { ...options, skip }, fn);
}

const STOCK_SKIP_REASON = 'checks the stock profile';

/** `test`, run only outside the WLO profile — for what a stock instance must (not) offer. */
export function stockTest(name: string, fn: TestFn): Promise<void>;
export function stockTest(name: string, options: TestOptions, fn: TestFn): Promise<void>;
export function stockTest(name: string, a: TestOptions | TestFn, b?: TestFn): Promise<void> {
  const [options, fn] = typeof a === 'function' ? [{}, a] : [a, b];
  const skip = TEST_PROFILE === 'wlo' ? STOCK_SKIP_REASON : options.skip;
  return test(name, { ...options, skip }, fn);
}
