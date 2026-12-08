/**
 * generate-profile.mjs — draft a metadata profile for an edu-sharing instance
 * and capture its vocabularies (`npm run generate:profile`).
 *
 *   npm run generate:profile -- --id <profile id> [--label "<name>"] [--url <repository>] [--mds <set>] [--write]
 *
 * What it MEASURES, per subject dimension (see DIMENSIONS in src/profile/profile.ts):
 *   - which candidate property the metadata set declares (its widgets);
 *   - whether the search accepts it as a criterion — one search for a single
 *     hit, 200 = filterable, 400 = not. This cannot be read from the metadata
 *     set: the REST definition does not include its queries, and a declared,
 *     labelled property may still be refused as a filter (stock edu-sharing:
 *     `ccm:taxonid` and `ccm:educationalcontext`, measured 2026-12-03);
 *   - the vocabulary the widget declares, captured as the snapshot.
 *
 * What it does NOT decide: `write`. The repository answers 200 to writes it
 * discards, so every dimension comes out `write: false`; a person turns one on
 * after a live test with read-back. The draft is also only a draft — read it
 * before using it.
 *
 * Without --write it prints and changes nothing. With --write it writes the
 * snapshot `profiles/vocabularies/<id>.json`, and the profile
 * `profiles/<id>.json` only if that does not exist yet: an existing profile is
 * curated, and the generator refreshes its snapshot (for the properties THAT
 * profile takes from the snapshot) without touching it.
 */

import './_target.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { BASE_URL, MDS_ID } from '../src/repo/repo-config.ts';
import { repoFetch } from '../src/repo/repo-fetch.ts';
import { fetchMetadataSet, widgetVocabularies } from '../src/profile/profile-snapshot.ts';

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

const id = argValue('--id');
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error('--id <profile id> is required (lowercase letters, digits, -)');
  process.exit(1);
}
const label = argValue('--label') ?? id;
const write = process.argv.includes('--write');

/**
 * Candidate properties per dimension, most specific first. The first one the
 * instance declares or accepts wins. Extend this list when an instance names a
 * dimension differently; the draft says which candidate was taken.
 */
const CANDIDATES = {
  discipline: ['ccm:taxonid'],
  educationalContext: ['ccm:educationalcontext'],
  userRole: ['ccm:educationalintendedenduserrole'],
  learningResourceType: ['ccm:oeh_lrt_aggregated', 'ccm:educationallearningresourcetype'],
  publisher: ['ccm:oeh_publisher_combined'],
  license: ['ccm:commonlicense_key'],
};

/** Licence keys every edu-sharing knows (`LICENSE.NAMES`) that permit reuse and remixing. */
const OER_KEYS = ['CC_0', 'PDM', 'CC_BY', 'CC_BY_SA'];

/** Widget types that hold structured values a plain criterion cannot match. */
const UNFILTERABLE_TYPES = new Set(['vcard']);

const profilesDir = fileURLToPath(new URL('../profiles/', import.meta.url));
const profilePath = join(profilesDir, `${id}.json`);
const snapshotRel = `vocabularies/${id}.json`;
const snapshotPath = join(profilesDir, snapshotRel);

console.error(`Repository: ${BASE_URL}  metadata set: ${MDS_ID}`);
const definition = await fetchMetadataSet(MDS_ID, 120_000);
const widgets = new Map();
for (const w of definition.widgets ?? []) if (w.id && !widgets.has(w.id)) widgets.set(w.id, w);
const allProperties = Object.values(CANDIDATES).flat();
const vocabularies = widgetVocabularies(definition, allProperties);

/** One search for one hit with `property` as a criterion: 200 means filterable. */
async function acceptsFilter(property, value) {
  const res = await repoFetch(
    `${BASE_URL}/search/v1/queries/-home-/${encodeURIComponent(MDS_ID)}/ngsearch?maxItems=1&skipCount=0&contentType=FILES`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        criteria: [
          { property: 'ngsearchword', values: ['*'] },
          { property, values: [value] },
        ],
      }),
    },
  );
  return res.status;
}

const dimensions = {};
const report = [];
for (const [dimension, candidates] of Object.entries(CANDIDATES)) {
  let chosen = null;
  for (const property of candidates) {
    const widget = widgets.get(property);
    const probe = vocabularies[property]?.[0]?.id ?? (dimension === 'license' ? 'CC_BY' : 'x');
    const status = await acceptsFilter(property, probe);
    report.push(`  ${dimension.padEnd(21)} ${property.padEnd(38)} widget: ${widget ? widget.type : '—'}`.padEnd(90)
      + ` values: ${String(vocabularies[property]?.length ?? 0).padStart(5)}  filter probe: ${status}`);
    if (!widget && status !== 200) continue;
    if (widget && UNFILTERABLE_TYPES.has(widget.type)) continue;
    chosen = { property, filter: status === 200, values: vocabularies[property]?.length ?? 0 };
    break;
  }
  if (!chosen) continue;
  const vocabulary = dimension === 'license'
    ? { source: 'builtin', table: 'license' }
    : chosen.values ? { source: 'snapshot' } : undefined;
  // Free text that cannot even be filtered says nothing a caller can use.
  if (!vocabulary && !chosen.filter) continue;
  dimensions[dimension] = {
    property: chosen.property,
    ...(vocabulary ? { vocabulary } : {}),
    filter: chosen.filter,
    // A facet without a filter offers a narrowing nobody can apply.
    facet: chosen.filter && dimension !== 'license' && !!vocabulary,
    write: false,
  };
}

const draft = {
  id,
  label,
  metadataSet: MDS_ID,
  dimensions,
  ...(dimensions.license ? { licenseGroups: { OER: OER_KEYS } } : {}),
  ...(Object.values(dimensions).some(d => d.vocabulary?.source === 'snapshot')
    ? { vocabularySnapshot: snapshotRel }
    : {}),
};

console.log('Measured candidates:');
console.log(report.join('\n'));
console.log('\nDraft profile:');
console.log(JSON.stringify(draft, null, 2));

// An existing profile is curated: its snapshot follows ITS dimensions.
const existing = existsSync(profilePath) ? JSON.parse(readFileSync(profilePath, 'utf8')) : null;
const profile = existing ?? draft;
if (existing && existing.metadataSet !== MDS_ID) {
  console.error(`\nprofiles/${id}.json uses metadata set "${existing.metadataSet}", this run read "${MDS_ID}" — pass --mds ${existing.metadataSet}`);
  process.exit(1);
}
const snapshotProps = Object.values(profile.dimensions ?? {})
  .filter(d => d.vocabulary?.source === 'snapshot')
  .map(d => d.property);
const snapshot = {
  metadataSet: MDS_ID,
  generated: new Date().toISOString().slice(0, 10),
  vocabularies: Object.fromEntries(snapshotProps.map(p => [p, vocabularies[p] ?? []])),
};
const empty = snapshotProps.filter(p => !snapshot.vocabularies[p].length);
if (empty.length) console.error(`\nWARNING: the instance declares no values for ${empty.join(', ')}`);

/**
 * One concept per line, so a regenerated snapshot diffs as the values that
 * changed rather than as reflowed blocks.
 */
function formatSnapshot(snap) {
  const props = Object.entries(snap.vocabularies).map(([prop, entries]) =>
    `    ${JSON.stringify(prop)}: [\n${entries.map(e => `      ${JSON.stringify(e)}`).join(',\n')}\n    ]`);
  return `{\n  "metadataSet": ${JSON.stringify(snap.metadataSet)},\n  "generated": ${JSON.stringify(snap.generated)},\n`
    + `  "vocabularies": {\n${props.join(',\n')}\n  }\n}\n`;
}

if (!write) {
  console.log(`\nDry run. --write saves profiles/${snapshotRel}`
    + (existing ? ` (profiles/${id}.json exists and is left alone)` : ` and profiles/${id}.json`));
  process.exit(0);
}
if (snapshotProps.length) {
  mkdirSync(join(profilesDir, 'vocabularies'), { recursive: true });
  writeFileSync(snapshotPath, formatSnapshot(snapshot));
  console.log(`\nwrote profiles/${snapshotRel} (${snapshotProps.map(p => `${p}: ${snapshot.vocabularies[p].length}`).join(', ')})`);
}
if (!existing) {
  writeFileSync(profilePath, JSON.stringify(draft, null, 2) + '\n');
  console.log(`wrote profiles/${id}.json — a DRAFT: review it; every dimension is write: false`);
} else {
  console.log(`profiles/${id}.json exists and was left alone; compare it with the draft above`);
}
