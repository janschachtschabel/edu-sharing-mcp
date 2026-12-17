/**
 * profile-capabilities.test.ts – the optional profile blocks beyond the subject
 * dimensions: a collection's running text, the skill markers and the quality
 * aspects. Each says which property holds a capability on an instance; an
 * instance whose profile leaves a block out has no such capability, and the
 * code reading it must then answer "none" rather than ask for a WLO property.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import {
  QUALITY_ASPECTS, collectionTextContent, collectionTextContentWriteProperty, collectionTextOf, collectionTextProperty, collectionTextWriteProperty, loadProfile, parseProfile,
  qualityAspects, skillMarker,
} from '../../src/profile/profile.js';
import { QUALITY_FINDING_FIELDS, QUALITY_SCALE_FIELDS, WRITABLE_FIELDS } from '../../src/services/write/fields.js';
import { CONTENT_FIELDS, UNWRITABLE_PARAMS } from '../../src/tools/curation/curation-fields.js';
import { SKILL_PROPS, isRegistryNode, isSkillNode, markerCriterion } from '../../src/services/skill-catalogue.js';
import { DISPLAY_PROPS } from '../../src/repo/repo-config.js';
import { wloTest } from '../profile-scope.js';

const minimal = { id: 'test', label: 'Test', metadataSet: '-default-', dimensions: {} };

// ── schema ──────────────────────────────────────────────────────────────────

test('a profile without the optional blocks has none of the capabilities', () => {
  const profile = parseProfile(minimal, '"test"');
  assert.equal(collectionTextOf({ 'ccm:oeh_collection_compendium_text': ['x'] }, profile), undefined);
  assert.equal(collectionTextWriteProperty(profile), undefined);
  assert.equal(skillMarker(profile), undefined);
  assert.deepEqual(qualityAspects(profile), []);
});

test('the blocks parse, and a quality aspect the server does not know is refused', () => {
  const profile = parseProfile({
    ...minimal,
    collections: { text: { property: 'ccm:collection_text', write: false } },
    skills: { property: 'ccm:kind', skillValue: 'skill', registryValue: 'registry' },
    quality: { didactics: { property: 'ccm:q_did', kind: 'scale', write: true } },
  }, '"test"');
  assert.equal(collectionTextOf({ 'ccm:collection_text': ['Text'] }, profile), 'Text');
  assert.equal(collectionTextWriteProperty(profile), undefined, 'write: false keeps it read-only');
  assert.deepEqual(qualityAspects(profile), [{ name: 'didactics', property: 'ccm:q_did', kind: 'scale', write: true }]);

  assert.throws(() => parseProfile({ ...minimal, quality: { beauty: { property: 'ccm:x', kind: 'scale', write: false } } }, '"test"'),
    /quality/);
  assert.throws(() => parseProfile({ ...minimal, quality: { didactics: { property: 'ccm:x', kind: 'stars', write: false } } }, '"test"'),
    /quality\.didactics\.kind/);
  assert.throws(() => parseProfile({ ...minimal, skills: { property: 'ccm:kind', skillValue: 'skill' } }, '"test"'),
    /skills\.registryValue/);
});

test('collections.text names a content property, a legacy property, or both — never neither', () => {
  const text = (t: object) => parseProfile({ ...minimal, collections: { text: t } }, '"test"');
  assert.throws(() => text({ write: true }), /content|property/);
  const contentOnly = text({ content: 'ccm:ai_compendium', write: true });
  assert.equal(collectionTextContent(contentOnly), 'ccm:ai_compendium');
  assert.equal(collectionTextProperty(contentOnly), undefined);
  assert.equal(collectionTextContentWriteProperty(contentOnly), 'ccm:ai_compendium');
  assert.equal(collectionTextWriteProperty(contentOnly), undefined);
  assert.equal(collectionTextOf({ 'ccm:ai_compendium': ['x'] }, contentOnly), undefined, 'a content property is not in the bag');
  const readOnly = text({ content: 'ccm:ai_compendium', property: 'ccm:collection_text', write: false });
  assert.equal(collectionTextContentWriteProperty(readOnly), undefined);
  assert.equal(collectionTextWriteProperty(readOnly), undefined);
  assert.throws(() => text({ content: 'nicht gültig', write: true }), /content/);
});

test('the stock profile declares none of the blocks, the WLO profile all of them', () => {
  const stock = loadProfile('edu-sharing-default');
  assert.equal(stock.collections.text, undefined);
  assert.equal(stock.skills, undefined);
  assert.deepEqual(stock.quality, {});

  const wlo = loadProfile('wlo');
  assert.deepEqual(wlo.collections.text, {
    content: 'ccm:ai_compendium', property: 'ccm:oeh_collection_compendium_text', write: true,
  });
  assert.equal(wlo.skills?.property, 'ccm:oeh_extendedType');
  assert.notEqual(wlo.skills?.skillValue, wlo.skills?.registryValue, 'a registry is not a skill');
  assert.deepEqual(Object.keys(wlo.quality), [...QUALITY_ASPECTS]);
});

// ── the WLO suite profile reaches the code ───────────────────────────────────

wloTest('WLO: every writable quality aspect is on the write surface and has its parameter', () => {
  const writable = qualityAspects().filter(a => a.write);
  assert.equal(writable.length, 14);
  const byProperty = new Map(Object.entries(CONTENT_FIELDS).map(([param, property]) => [property, param]));
  for (const aspect of writable) {
    assert.ok(WRITABLE_FIELDS[aspect.property], `${aspect.name} is writable`);
    assert.ok(byProperty.has(aspect.property), `${aspect.name} has a tool parameter`);
  }
  assert.equal(QUALITY_FINDING_FIELDS.length, 5);
  assert.equal(QUALITY_SCALE_FIELDS.length, 9);
  assert.ok(![...UNWRITABLE_PARAMS].some(p => p.startsWith('quality')));
});

wloTest('WLO: skills and registries are told apart by the profile marker', () => {
  const marker = skillMarker()!;
  const node = (value: string) => ({ ref: { id: 'n' }, properties: { [marker.property]: [value] } }) as never;
  assert.equal(isSkillNode(node(marker.skillValue)), true);
  assert.equal(isRegistryNode(node(marker.skillValue)), false);
  assert.equal(isRegistryNode(node(marker.registryValue)), true);
  assert.deepEqual(markerCriterion('registry'), [{ property: marker.property, values: [marker.registryValue] }]);
  assert.ok(SKILL_PROPS.includes(marker.property), 'the marker is in the skill projection');
});

wloTest('WLO: the collection text is in the display projection, for the hasCompendium signal', () => {
  assert.ok(DISPLAY_PROPS.includes(collectionTextWriteProperty()!));
});

// ── stock profile, in a fresh process (the profile is read at module load) ───

test('stock profile: no skill, collection-text or quality lookup reaches the repository', () => {
  const env = { ...process.env };
  delete env['PROFILE'];
  const script = `
    const [{ installFetchMock }, skills, compendium, quality, fields, catalogue, config, formatter] = await Promise.all([
      import('./tests/fetchMock.ts'),
      import('./src/services/skills.ts'),
      import('./src/services/compendium.ts'),
      import('./src/nodes/node-quality.ts'),
      import('./src/services/write/fields.ts'),
      import('./src/services/skill-catalogue.ts'),
      import('./src/repo/repo-config.ts'),
      import('./src/nodes/formatter.ts'),
    ]);
    const calls = [];
    installFetchMock(url => {
      calls.push(url);
      return { json: { node: { ref: { id: 'c1' }, properties: { 'ccm:oeh_collection_compendium_text': ['WLO text'] } } } };
    });
    const found = await skills.searchSkillsDetailed({ query: 'Optik' });
    const skillCalls = calls.length;
    const [entry] = await compendium.getCompendiumTexts(['c1']);
    const props = { 'ccm:oeh_quality_didactics': ['4'], 'ccm:oeh_collection_compendium_text': ['x'] };
    process.stdout.write(JSON.stringify({
      skills: found.skills.length,
      skillCalls,
      registryCriterion: catalogue.markerCriterion('registry'),
      compendiumText: entry.compendiumText,
      quality: quality.qualityInfo(props),
      qualityWrite: fields.validateField('ccm:oeh_quality_didactics', '4').ok,
      compendiumWrite: fields.validateField('ccm:oeh_collection_compendium_text', 'x').ok,
      inProjection: config.DISPLAY_PROPS.includes('ccm:oeh_collection_compendium_text'),
      hasCompendium: formatter.formatNode({ ref: { id: 'c1' }, properties: props }).hasCompendium ?? false,
    }));
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script],
    { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    skills: 0,
    skillCalls: 0,
    registryCriterion: null,
    compendiumText: null,
    quality: {},
    qualityWrite: false,
    compendiumWrite: false,
    inProjection: false,
    hasCompendium: false,
  });
});
