/**
 * tools-list-snapshot.test.ts - the advertised tool surface is frozen.
 *
 * `tools/list` is what a model and a host actually see: names, descriptions,
 * input and output schemas, annotations and `_meta`. Moving tool definitions
 * between modules must not change a byte of it, and this is the test that can
 * say so - the description tests pin individual sentences, not the structure.
 *
 * The surface depends on the metadata profile — a dimension the repository
 * cannot filter on has no parameter — so there is one fixture per built-in
 * profile: `tools-list.json` for the WLO profile the suite runs with, and
 * `tools-list.edu-sharing-default.json` for stock edu-sharing, captured in a
 * fresh process with `PROFILE` unset. Each capture applies its profile's
 * `texts` first, as the entry points do, so a fixture is what that deployment
 * actually serves. The WLO capture runs with a text-extraction service
 * configured, as that deployment does; the stock capture without one, so it
 * also pins that a tool needing a missing service is not listed.
 *
 * A deliberate change to the surface regenerates the fixtures:
 *   UPDATE_SNAPSHOT=1 node --import tsx --import ./tests/test-env.mjs --test tests/tools/tools-list-snapshot.test.ts
 * and the diff of `tests/fixtures/tools-list*.json` is then the review.
 */

// First import: the extraction URL is read once at module load.
import '../enable-extraction-env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { connectedClient } from '../fetchMock.js';
import { applyProfileTexts } from '../../src/profile/profile-texts.js';
import { wloTest } from '../profile-scope.js';

const fixture = fileURLToPath(new URL('../fixtures/tools-list.json', import.meta.url));
const defaultFixture = fileURLToPath(new URL('../fixtures/tools-list.edu-sharing-default.json', import.meta.url));

/** Compares `current` with `file`, or rewrites `file` under UPDATE_SNAPSHOT=1. */
function matchSnapshot(current: string, file: string): void {
  if (process.env['UPDATE_SNAPSHOT'] === '1') {
    writeFileSync(file, current, 'utf8');
    return;
  }
  assert.equal(current, readFileSync(file, 'utf8'),
    'tools/list changed; if intended, regenerate with UPDATE_SNAPSHOT=1 and review the diff');
}

wloTest('tools/list matches the checked-in snapshot', async () => {
  applyProfileTexts();
  const client = await connectedClient();
  let tools;
  try {
    tools = (await client.listTools()).tools;
  } finally {
    await client.close();
  }
  matchSnapshot(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n', fixture);
});

test('tools/list under the stock edu-sharing profile matches its snapshot', () => {
  const env = { ...process.env };
  delete env['PROFILE'];
  delete env['TEXT_EXTRACTION_URL'];
  for (const name of ['REPOSITORY_NAME', 'REPOSITORY_ALIASES', 'REVIEW_RECEIVER']) delete env[name];
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e',
    "Promise.all([import('./tests/fetchMock.ts'), import('./src/profile/profile-texts.ts')])"
    + ".then(async ([{ connectedClient }, { applyProfileTexts }]) => { applyProfileTexts();"
    + " const client = await connectedClient(); const { tools } = await client.listTools(); await client.close();"
    + " process.stdout.write(JSON.stringify([...tools].sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\\n'); })"],
  { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  matchSnapshot(run.stdout, defaultFixture);
});
