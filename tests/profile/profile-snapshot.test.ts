import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { loadProfile } from '../../src/profile/profile.js';
import { compareVocabularies, describeDrift, widgetVocabularies } from '../../src/profile/profile-snapshot.js';

/** A profile whose subject dimension takes its vocabulary from a snapshot. */
function snapshotProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'snap',
    label: 'Snap',
    metadataSet: '-default-',
    dimensions: {
      discipline: { property: 'ccm:taxonid', vocabulary: { source: 'snapshot' }, filter: false, facet: false, write: false },
    },
    vocabularySnapshot: 'vocabularies/snap.json',
    ...overrides,
  };
}

function snapshotFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    metadataSet: '-default-',
    generated: '2026-12-03',
    vocabularies: { 'ccm:taxonid': [{ id: '020', label: 'Arbeitslehre' }, { id: '380', label: 'Mathematik' }] },
    ...overrides,
  };
}

/** Writes `profile` and (when given) its snapshot into a fresh directory; returns the profile path. */
function writeProfile(profile: Record<string, unknown>, snapshot?: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'profile-snapshot-'));
  mkdirSync(join(dir, 'vocabularies'));
  writeFileSync(join(dir, 'snap.json'), JSON.stringify(profile));
  if (snapshot) writeFileSync(join(dir, 'vocabularies', 'snap.json'), JSON.stringify(snapshot));
  return join(dir, 'snap.json');
}

// ── loading ─────────────────────────────────────────────────────────────────

test('a snapshot profile loads its vocabularies', () => {
  const p = loadProfile(writeProfile(snapshotProfile(), snapshotFile()));
  assert.deepEqual(p.vocabularies['ccm:taxonid']?.map(e => e.id), ['020', '380']);
});

test('a profile without snapshot dimensions loads with no vocabularies', () => {
  assert.deepEqual(loadProfile('wlo').vocabularies, {});
});

test('a snapshot dimension without vocabularySnapshot is refused', () => {
  const profile = snapshotProfile();
  delete profile['vocabularySnapshot'];
  assert.throws(() => loadProfile(writeProfile(profile)), /vocabularySnapshot fehlt/);
});

test('a missing or broken snapshot file is refused with its path', () => {
  assert.throws(() => loadProfile(writeProfile(snapshotProfile())), /vocabularies\/snap\.json zu Profil .* ist nicht lesbar/);
  assert.throws(
    () => loadProfile(writeProfile(snapshotProfile(), snapshotFile({ vocabularies: { 'ccm:taxonid': [{ id: '' }] } }))),
    /ist ungültig/,
  );
});

test('a snapshot of another metadata set is refused', () => {
  // It would label one instance's values with another's.
  assert.throws(
    () => loadProfile(writeProfile(snapshotProfile(), snapshotFile({ metadataSet: 'mds_oeh' }))),
    /stammt aus Metadatensatz "mds_oeh", Profil .* nutzt "-default-"/,
  );
});

test('a snapshot without a vocabulary for a snapshot dimension is refused', () => {
  assert.throws(
    () => loadProfile(writeProfile(snapshotProfile(), snapshotFile({ vocabularies: {} }))),
    /enthält kein Vokabular für ccm:taxonid/,
  );
});

// ── capture and comparison ──────────────────────────────────────────────────

test('widgetVocabularies reads declared values, first widget per property, captions as labels', () => {
  const definition = {
    widgets: [
      { id: 'ccm:taxonid', values: [{ id: '020', caption: 'Arbeitslehre' }, { id: '', caption: 'leer' }] },
      { id: 'ccm:taxonid', values: [{ id: '999', caption: 'zweite Deklaration' }] },
      { id: 'cclom:title' },
      { id: 'ccm:educationalcontext', values: [] },
    ],
  };
  assert.deepEqual(widgetVocabularies(definition, ['ccm:taxonid', 'ccm:educationalcontext', 'ccm:other']), {
    'ccm:taxonid': [{ id: '020', label: 'Arbeitslehre' }],
  });
});

test('compareVocabularies reports new, gone, relabelled and vanished vocabularies', () => {
  const snapshot = {
    'ccm:taxonid': [{ id: '020', label: 'Arbeitslehre' }, { id: '380', label: 'Mathematik' }],
    'ccm:educationalcontext': [{ id: 'primary school', label: 'Grundschule' }],
    'ccm:educationallearningresourcetype': [{ id: 'figure', label: 'Abbildung' }],
  };
  const live = {
    'ccm:taxonid': [{ id: '020', label: 'Arbeitslehre (neu)' }, { id: '400', label: 'Neues Fach' }],
    'ccm:educationallearningresourcetype': [{ id: 'figure', label: 'Abbildung' }],
  };
  const drift = compareVocabularies(snapshot, live);
  assert.deepEqual(drift, [
    {
      property: 'ccm:taxonid',
      added: ['400'],
      removed: ['380'],
      relabelled: [{ id: '020', snapshot: 'Arbeitslehre', live: 'Arbeitslehre (neu)' }],
      missing: false,
    },
    { property: 'ccm:educationalcontext', added: [], removed: [], relabelled: [], missing: true },
  ]);
  assert.deepEqual(describeDrift(drift), [
    'ccm:taxonid: 1 new ("400"), 1 gone ("380"), 1 relabelled (e.g. "020": "Arbeitslehre" → "Arbeitslehre (neu)")',
    'ccm:educationalcontext: the instance declares no vocabulary for it any more',
  ]);
});

test('an unchanged vocabulary reports no drift', () => {
  const v = { 'ccm:taxonid': [{ id: '020', label: 'Arbeitslehre' }] };
  assert.deepEqual(compareVocabularies(v, v), []);
});

// ── the stock edu-sharing profile, as the server would run it ───────────────

/** Runs `code` in a fresh process with PROFILE unset, so the default applies. */
function withDefaultProfile(code: string): unknown {
  const env = { ...process.env };
  delete env['PROFILE'];
  for (const name of ['REPOSITORY_NAME', 'REPOSITORY_ALIASES', 'REVIEW_RECEIVER']) delete env[name];
  const run = spawnSync(process.execPath, ['--import', 'tsx', '-e', code], { encoding: 'utf8', env });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').pop()!);
}

test('the default profile is stock edu-sharing, with its snapshot vocabularies', () => {
  const out = withDefaultProfile(
    "Promise.all([import('./src/profile/profile.ts'), import('./src/repo/repo-config.ts'), import('./src/vocabs/vocabs.ts')]).then(([p, c, v]) => console.log(JSON.stringify({"
    + " id: p.requireProfile().id, mds: c.MDS_ID,"
    + " subject: v.resolveVocab('Arbeitslehre', 'snapshot:ccm:taxonid'),"
    + " level: v.labelFromUri('primary school', 'snapshot:ccm:educationalcontext'),"
    + " type: v.resolveVocab('Abbildung', 'snapshot:ccm:educationallearningresourcetype') })))",
  );
  assert.deepEqual(out, {
    id: 'edu-sharing-default',
    mds: '-default-',
    subject: '020',
    level: 'Grundschule',
    type: 'figure',
  });
});

test('stock edu-sharing: subject and level are shown but not filtered; content type and licence are', () => {
  // Measured on a stock 12.0 (2026-12-03): `ngsearch` of `-default-` answers 400
  // for ccm:taxonid and ccm:educationalcontext, 200 for the other two.
  const out = withDefaultProfile(
    "import('./src/vocabs/filter-criteria.ts').then(f => console.log(JSON.stringify(f.buildFilterCriteria({"
    + " discipline: 'Mathematik', educationalContext: 'Grundschule', learningResourceType: 'Abbildung',"
    + " license: 'CC BY', publisher: 'Klexikon' }))))",
  ) as { criteria: unknown; unresolved: Array<{ field: string; reason?: string }> };
  assert.deepEqual(out.criteria, [
    { property: 'ccm:commonlicense_key', values: ['CC_BY'] },
    { property: 'ccm:educationallearningresourcetype', values: ['figure'] },
  ]);
  assert.deepEqual(out.unresolved.map(u => [u.field, u.reason]), [
    ['educationalContext', 'unsupported'],
    ['discipline', 'unsupported'],
    ['publisher', 'unsupported'],
  ]);
});

test('stock edu-sharing: a write to a dimension the profile does not release is refused, not dropped', () => {
  // A dropped field would come back as a successful write that left it out.
  // Released on `-default-` after a read-back on a stock 12.0 (2026-12-03):
  // subject, level, content type and licence. Not released: the user role (no
  // dimension in this profile) and the publisher (the repository answers 400).
  const out = withDefaultProfile(
    "Promise.all([import('./src/tools/curation/curation-shared.ts'), import('./src/tools/curation/curation-fields.ts')])"
    + ".then(([s, f]) => console.log(JSON.stringify({"
    + " mapped: Object.keys(f.CONTENT_FIELDS).filter(k => ['discipline', 'educationalContext', 'licenseKey', 'contentType', 'publisher', 'userRole'].includes(k)),"
    + " result: s.collectDesired({ title: 'Neu', userRole: 'Lehrkraft' }, f.CONTENT_FIELDS) })))",
  ) as { mapped: string[]; result: { ok: boolean; reasons?: string[] } };
  assert.deepEqual(out.mapped.sort(), ['contentType', 'discipline', 'educationalContext', 'licenseKey']);
  assert.equal(out.result.ok, false);
  assert.match(out.result.reasons?.[0] ?? '', /„userRole“ kann auf diesem Repository nicht geschrieben werden/);
});

test('stock edu-sharing: a released dimension is written as the snapshot id its label names', () => {
  // The repository labels the stored id itself (`_DISPLAYNAME`), so the value
  // must be the id the metadata set declares, never the label typed.
  const out = withDefaultProfile(
    "import('./src/services/write/fields.ts').then(f => console.log(JSON.stringify(["
    + " f.validateField('ccm:taxonid', 'Arbeitslehre'),"
    + " f.validateField('ccm:educationalcontext', 'Grundschule'),"
    + " f.validateField('ccm:educationallearningresourcetype', 'Übung'),"
    + " f.validateField('ccm:educationallearningresourcetype', 'Arbeitsblatt'),"
    + " f.validateField('ccm:commonlicense_key', 'CC_BY') ])))",
  ) as Array<{ ok: boolean; values?: string[] }>;
  assert.deepEqual(out.slice(0, 3).map(r => r.values), [['020'], ['primary school'], ['exercise']]);
  assert.equal(out[3]!.ok, false, 'a label the stock vocabulary does not have is refused');
  assert.deepEqual(out[4]!.values, ['CC_BY']);
});
