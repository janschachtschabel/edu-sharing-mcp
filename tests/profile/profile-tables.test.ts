/**
 * profile-tables.test.ts – the curated vocabularies a profile brings as data
 * files (`vocabularyTables`): label tables, the content-type hierarchy and the
 * quality-scale captions. The server ships only the neutral tables (licences,
 * topic-page target groups); everything an instance curates is its profile's.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { LABEL_TABLES, humanVerdicts, loadProfile } from '../../src/profile/profile.js';

test('the WLO profile brings every label table, the hierarchy and the scales', () => {
  const wlo = loadProfile('wlo');
  assert.deepEqual(Object.keys(wlo.tables).sort(), [...LABEL_TABLES].sort());
  assert.equal(wlo.tables.discipline?.length, 70);
  assert.equal(wlo.tables.educationalContext?.length, 12);
  assert.equal(wlo.tables.userRole?.length, 7);
  assert.equal(wlo.tables.lrt?.length, 48);
  assert.equal(wlo.tables.qualityFinding?.length, 5);
  assert.equal(wlo.tables.universitySubject?.length, 344);
  assert.equal(wlo.contentTypeHierarchy.length, 220);
  assert.equal(Object.keys(wlo.qualityScales).length, 10);
});

test('the two verdicts that claim a person checked are marked in the data, not in code', () => {
  assert.deepEqual(humanVerdicts(loadProfile('wlo')).map(u => u.split('/').pop()).sort(),
    ['human_findings', 'no_human_findings']);
  assert.deepEqual(humanVerdicts(loadProfile('edu-sharing-default')), []);
});

test('a table that is named and does not load stops the profile, with the file named', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-tables-'));
  const profile = (tables: Record<string, string>) => {
    const path = join(dir, 'p.json');
    writeFileSync(path, JSON.stringify({ id: 'p', label: 'P', metadataSet: '-default-', dimensions: {}, vocabularyTables: tables }));
    return path;
  };
  assert.throws(() => loadProfile(profile({ discipline: 'missing.json' })), /missing\.json.*nicht lesbar/);

  writeFileSync(join(dir, 'bad.json'), JSON.stringify({ source: 's', entries: [{ id: 'x', labels: [] }] }));
  assert.throws(() => loadProfile(profile({ discipline: 'bad.json' })), /bad\.json.*ungültig.*entries\.0\.labels/);

  writeFileSync(join(dir, 'ok.json'), JSON.stringify({ source: 's', entries: [{ id: 'x', labels: ['Ix'] }] }));
  assert.deepEqual(loadProfile(profile({ discipline: 'ok.json' })).tables.discipline, [{ id: 'x', labels: ['Ix'] }]);
});

test('stock profile: no curated table answers, the neutral ones still do', () => {
  const env = { ...process.env };
  delete env['PROFILE'];
  const script = `
    const [vocabs, lrt, uni, scale] = await Promise.all([
      import('./src/vocabs/vocabs.ts'),
      import('./src/vocabs/vocabs-lrt.ts'),
      import('./src/vocabs/vocabs-hochschule.ts'),
      import('./src/vocabs/vocabs-quality-scale.ts'),
    ]);
    const uri = 'http://w3id.org/openeduhub/vocabs/discipline/380';
    process.stdout.write(JSON.stringify({
      discipline: vocabs.listVocab('discipline').length,
      resolved: vocabs.resolveVocab('Mathematik', 'discipline'),
      label: vocabs.labelFromUri(uri, 'discipline'),
      license: vocabs.labelFromUri('CC_BY_SA', 'license'),
      targetGroup: vocabs.labelFromUri('teacher', 'targetGroup'),
      hierarchy: lrt.LRT_CONCEPTS.length,
      university: uni.suggestUniversitySubjects('Physik').length,
      scales: Object.keys(scale.QUALITY_SCALES).length,
    }));
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script],
    { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    discipline: 0,
    resolved: null,
    label: 'http://w3id.org/openeduhub/vocabs/discipline/380',
    license: 'CC BY-SA',
    targetGroup: 'Lehrkräfte',
    hierarchy: 0,
    university: 0,
    scales: 0,
  });
});
