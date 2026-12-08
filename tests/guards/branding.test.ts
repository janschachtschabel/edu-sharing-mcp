/**
 * branding.test.ts – the server speaks of "the repository", and an instance
 * names itself through its profile and its deployment settings.
 *
 * The base text catalog is what every instance without its own `texts` layer
 * serves, so a WirLernenOnline term there tells a stock edu-sharing user about a
 * portal they are not on. WLO's own wording lives in `profiles/wlo.json`; the
 * repository's name comes from `REPOSITORY_NAME`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TOOL_TEXTS } from '../../src/texts/tool-texts.js';

/** WirLernenOnline's name and the names of its features that are not core concepts. */
const WLO_TERMS = /\bWLO\b|WirLernenOnline|Fachportal|Kompendi/;

test('the base tool texts name no WirLernenOnline term', () => {
  const offending = Object.entries(TOOL_TEXTS).filter(([, text]) => WLO_TERMS.test(text)).map(([key]) => key);
  assert.deepEqual(offending, [], 'move the wording into profiles/wlo.json and keep the base neutral');
});

test('no code line names WirLernenOnline; comments may', () => {
  const srcDir = fileURLToPath(new URL('../../src/', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? files(full) : entry.endsWith('.ts') ? [full] : [];
  });
  const offending = files(srcDir)
    .filter(file => !file.endsWith('.texts.ts'))
    .flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\bWLO\b|WirLernenOnline/.test(line))
      .map(({ line, i }) => `${file.slice(srcDir.length)}:${i + 1}  ${line.trim()}`));
  assert.deepEqual(offending, []);
});

test('the neutral pages under public/ name no WirLernenOnline term; an instance brings its own', () => {
  // WLO's launcher, llms.txt, bookmarklet and REST skills live in its profile's
  // page directory (`profiles/pages/wlo/`); what is left here every instance serves.
  const publicDir = fileURLToPath(new URL('../../public/', import.meta.url));
  const files = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
  const offending = files(publicDir)
    .flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => /\bWLO\b|WirLernenOnline|Boerdi/.test(line))
      .map(({ line, i }) => `${file.slice(publicDir.length)}:${i + 1}  ${line.trim()}`));
  assert.deepEqual(offending, []);
});
