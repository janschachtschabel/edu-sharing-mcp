import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  BUILTIN_PROFILE_DIR,
  DEFAULT_PROFILE_ID,
  DIMENSIONS,
  PROFILE,
  builtinProfileIds,
  dimension,
  loadProfile,
  parseProfile,
  resolveProfileSource,
} from '../../src/profile/profile.js';
import { buildFilterCriteria, formatUnresolvedHint, resolveLicenseSelection } from '../../src/vocabs/filter-criteria.js';
import { WRITABLE_FIELDS } from '../../src/services/write/fields.js';
import { DISPLAY_PROPS, MDS_ID } from '../../src/repo/repo-config.js';
import { wloTest } from '../profile-scope.js';

/** A minimal valid profile; each test changes the part it is about. */
function minimal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'test',
    label: 'Test',
    metadataSet: '-default-',
    dimensions: {
      discipline: { property: 'ccm:taxonid', filter: true, facet: true, write: false },
    },
    ...overrides,
  };
}

function tempDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'profile-test-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

// ── selecting a profile ─────────────────────────────────────────────────────

test('resolveProfileSource: blank selects the default, a bare word a built-in, anything else a file', () => {
  for (const blank of [undefined, '', '   ']) {
    assert.deepEqual(resolveProfileSource(blank), { kind: 'builtin', id: DEFAULT_PROFILE_ID });
  }
  assert.deepEqual(resolveProfileSource(' wlo '), { kind: 'builtin', id: 'wlo' });
  assert.deepEqual(resolveProfileSource('edu-sharing-default'), { kind: 'builtin', id: 'edu-sharing-default' });
  assert.deepEqual(resolveProfileSource('./mein-profil.json'), { kind: 'file', path: './mein-profil.json' });
  assert.deepEqual(resolveProfileSource('/etc/mcp/profil.json'), { kind: 'file', path: '/etc/mcp/profil.json' });
  // Uppercase is not a built-in id, so it is read as a (relative) file name
  // rather than silently lower-cased onto a profile the operator did not name.
  assert.deepEqual(resolveProfileSource('WLO'), { kind: 'file', path: 'WLO' });
});

test('every shipped profile loads, and its file name is its id', () => {
  const ids = builtinProfileIds();
  assert.ok(ids.includes('wlo'), `vorhanden: ${ids.join(', ')}`);
  assert.ok(ids.includes(DEFAULT_PROFILE_ID), 'the default profile must ship');
  for (const id of ids) assert.equal(loadProfile(id).id, id);
});

test('an unknown built-in id is refused and the message lists what exists', () => {
  assert.throws(() => loadProfile('gibtsnicht'), (err: Error) => {
    assert.match(err.message, /PROFILE=gibtsnicht ist kein eingebautes Profil/);
    assert.match(err.message, /wlo/);
    return true;
  });
});

test('a profile file is read by absolute and by relative path', () => {
  const dir = tempDir({ 'eigen.json': JSON.stringify(minimal()) });
  assert.equal(loadProfile(join(dir, 'eigen.json')).id, 'test');
  assert.equal(loadProfile('./eigen.json', BUILTIN_PROFILE_DIR, dir).id, 'test');
});

test('a missing file and broken JSON each name the file', () => {
  const dir = tempDir({ 'kaputt.json': '{ "id": ' });
  assert.throws(() => loadProfile(join(dir, 'fehlt.json')), /fehlt\.json ist nicht lesbar/);
  assert.throws(() => loadProfile(join(dir, 'kaputt.json')), /kaputt\.json ist kein gültiges JSON/);
});

test('a built-in whose id differs from its file name is refused', () => {
  // Otherwise PROFILE=a could serve a profile that calls itself b in every log line.
  const dir = tempDir({ 'a.json': JSON.stringify(minimal({ id: 'b' })) });
  assert.throws(() => loadProfile('a', dir), /trägt die id "b"/);
});

// ── validation ──────────────────────────────────────────────────────────────

test('parseProfile accepts a minimal profile and defaults the licence groups', () => {
  const p = parseProfile(minimal(), 'test');
  assert.deepEqual(p.licenseGroups, {});
  assert.equal(p.dimensions.discipline?.property, 'ccm:taxonid');
  assert.equal(p.dimensions.userRole, undefined);
});

test('parseProfile names every problem by its path', () => {
  const broken = minimal({
    metadataSet: 'a/b',
    dimensions: { discipline: { property: 'taxonid', filter: true, facet: true, write: false } },
  });
  assert.throws(() => parseProfile(broken, 'x.json'), (err: Error) => {
    assert.match(err.message, /^Profil x\.json ist ungültig: /);
    assert.match(err.message, /metadataSet: /);
    assert.match(err.message, /dimensions\.discipline\.property: /);
    return true;
  });
});

test('parseProfile refuses keys it does not know, at every level', () => {
  // A typo ("filtr") must not read as "this dimension cannot be filtered".
  assert.throws(() => parseProfile(minimal({ extra: 1 }), 'x'), /ungültig/);
  assert.throws(() => parseProfile(minimal({
    dimensions: { discipline: { property: 'ccm:taxonid', filtr: true, filter: true, facet: true, write: false } },
  }), 'x'), /ungültig/);
  assert.throws(() => parseProfile(minimal({
    dimensions: { fach: { property: 'ccm:taxonid', filter: true, facet: true, write: false } },
  }), 'x'), /ungültig/);
});

test('parseProfile refuses a writeProperty on a dimension that may not be written', () => {
  const p = minimal({
    dimensions: {
      learningResourceType: {
        property: 'ccm:oeh_lrt_aggregated', writeProperty: 'ccm:oeh_lrt', filter: true, facet: true, write: false,
      },
    },
  });
  assert.throws(() => parseProfile(p, 'x'), /writeProperty ist gesetzt, write aber false/);
});

test('parseProfile refuses a vocabulary table the server does not ship', () => {
  const p = minimal({
    dimensions: {
      discipline: {
        property: 'ccm:taxonid', vocabulary: { source: 'builtin', table: 'hochschule' },
        filter: true, facet: true, write: false,
      },
    },
  });
  assert.throws(() => parseProfile(p, 'x'), /dimensions\.discipline\.vocabulary\.table/);
});

test('the server ships only neutral tables; a curated table is the profile\'s and must be named', () => {
  const builtinDiscipline = minimal({
    dimensions: {
      discipline: {
        property: 'ccm:taxonid', vocabulary: { source: 'builtin', table: 'discipline' },
        filter: true, facet: true, write: false,
      },
    },
  });
  assert.throws(() => parseProfile(builtinDiscipline, 'x'), /dimensions\.discipline\.vocabulary\.table/);

  const unnamedTable = minimal({
    dimensions: {
      discipline: {
        property: 'ccm:taxonid', vocabulary: { source: 'table', table: 'discipline' },
        filter: true, facet: true, write: false,
      },
    },
  });
  assert.throws(() => parseProfile(unnamedTable, 'x'), /vocabularyTables\.discipline fehlt/);
});

// ── the WLO profile describes what the code does today ─────────────────────
//
// Until the code reads its field names from the profile, these pin the two to
// each other: a profile that disagrees with the code would be switched on later
// and silently change behaviour.

wloTest('the suite runs with the WLO profile, and the metadata set follows it', () => {
  assert.equal(PROFILE.id, 'wlo');
  assert.equal(MDS_ID, PROFILE.metadataSet);
  assert.equal(PROFILE.metadataSet, 'mds_oeh');
});

wloTest('WLO profile: filter properties are the ones buildFilterCriteria sends', () => {
  const { criteria, labeled } = buildFilterCriteria({
    discipline: 'Mathematik',
    educationalContext: 'Sekundarstufe I',
    userRole: 'Lehrer/in',
    learningResourceType: 'Video',
    publisher: 'Klexikon',
    license: 'CC BY',
  });
  const sent = new Set([...criteria, ...labeled].map(c => c.property));
  for (const name of DIMENSIONS) {
    const spec = dimension(name);
    if (!spec?.filter) continue;
    assert.ok(sent.has(spec.property), `${name}: ${spec.property} nicht unter ${[...sent].join(', ')}`);
  }
  assert.equal(sent.size, DIMENSIONS.filter(d => dimension(d)?.filter).length);
});

test('WLO profile: every writable dimension names a field the write surface accepts', () => {
  for (const name of DIMENSIONS) {
    const spec = dimension(name);
    if (!spec) continue;
    const written = spec.writeProperty ?? spec.property;
    assert.equal(written in WRITABLE_FIELDS, spec.write, `${name}: ${written}`);
  }
});

test('WLO profile: every dimension is in the display projection', () => {
  for (const name of DIMENSIONS) {
    const spec = dimension(name);
    if (spec) assert.ok(DISPLAY_PROPS.includes(spec.property), `${name}: ${spec.property}`);
  }
});

test('WLO profile: the OER group is the bundle the licence filter expands', () => {
  assert.deepEqual(PROFILE.licenseGroups['OER'], resolveLicenseSelection('OER'));
});

// ── startup ─────────────────────────────────────────────────────────────────

function startWith(value: string | undefined): { id: string; required: string } {
  const env = { ...process.env };
  delete env['PROFILE'];
  for (const name of ['REPOSITORY_NAME', 'REPOSITORY_ALIASES', 'REVIEW_RECEIVER']) delete env[name];
  if (value !== undefined) env['PROFILE'] = value;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e',
    "import('./src/profile/profile.ts').then(m => { let required;"
    + " try { required = m.requireProfile().id; } catch (e) { required = 'THROW: ' + e.message; }"
    + " console.log(JSON.stringify({ id: m.PROFILE.id, required })); })"], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').pop()!);
}

test('unset PROFILE starts with the default profile', () => {
  assert.deepEqual(startWith(undefined), { id: DEFAULT_PROFILE_ID, required: DEFAULT_PROFILE_ID });
});

test('a profile that does not load stops the entry points instead of falling back', () => {
  const { required } = startWith('gibtsnicht');
  assert.match(required, /^THROW: PROFILE=gibtsnicht ist kein eingebautes Profil/);
});

test('the image ships the built-in profiles', () => {
  // profile.ts reads profiles/ one level above dist/; an image without the
  // folder cannot load even the default and refuses to start.
  const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /^COPY profiles\/ \.\/profiles\/$/m);
});

// ── a profile that lacks a dimension ────────────────────────────────────────

/** A stock-edu-sharing-like profile: subject and licence only, no groups. */
const SPARSE = parseProfile({
  id: 'sparse',
  label: 'Sparse',
  metadataSet: '-default-',
  // Named only; `parseProfile` does not read the file, and the labels come
  // from the suite's WLO profile.
  vocabularyTables: { discipline: 'vocabularies/wlo/discipline.json' },
  dimensions: {
    discipline: {
      property: 'ccm:taxonid', vocabulary: { source: 'table', table: 'discipline' },
      filter: true, facet: true, write: false,
    },
    userRole: {
      property: 'ccm:educationalintendedenduserrole', filter: false, facet: false, write: false,
    },
    license: {
      property: 'ccm:commonlicense_key', vocabulary: { source: 'builtin', table: 'license' },
      filter: true, facet: false, write: false,
    },
  },
}, 'test');

wloTest('a filter on a dimension the profile lacks is dropped and reported as unsupported', () => {
  const { criteria, unresolved } = buildFilterCriteria({
    discipline: 'Mathematik',
    educationalContext: 'Sekundarstufe I',
    publisher: 'Klexikon',
  }, SPARSE);
  assert.deepEqual(criteria.map(c => c.property), ['ccm:taxonid']);
  assert.deepEqual(unresolved, [
    { field: 'educationalContext', value: 'Sekundarstufe I', reason: 'unsupported' },
    { field: 'publisher', value: 'Klexikon', reason: 'unsupported' },
  ]);
});

test('a dimension the profile does not let callers filter is unsupported too', () => {
  const { criteria, unresolved } = buildFilterCriteria({ userRole: 'Lehrer/in' }, SPARSE);
  assert.deepEqual(criteria, []);
  assert.deepEqual(unresolved, [{ field: 'userRole', value: 'Lehrer/in', reason: 'unsupported' }]);
});

test('the hint says unsupported, not "did you mean"', () => {
  // "nicht erkannt" with suggestions would send the model hunting for a
  // spelling when no spelling can work on this repository.
  const hint = formatUnresolvedHint([{ field: 'publisher', value: 'Klexikon', reason: 'unsupported' }]);
  assert.match(hint, /publisher wird auf diesem Repository nicht unterstützt/);
  assert.doesNotMatch(hint, /Meintest du/);
});

test('licence groups come from the profile', () => {
  assert.equal(resolveLicenseSelection('OER', SPARSE), null);
  assert.deepEqual(resolveLicenseSelection('CC BY', SPARSE), ['CC_BY']);
  const { criteria, unresolved } = buildFilterCriteria({ license: 'OER' }, SPARSE);
  assert.deepEqual(criteria, []);
  assert.equal(unresolved[0]?.field, 'license');
  assert.equal(unresolved[0]?.reason, undefined);
});
