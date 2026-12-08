#!/usr/bin/env node
/**
 * generate-quality-scales.mjs — regenerate the quality-scale captions of the
 * active profile (`vocabularyTables.qualityScales`, WLO:
 * `profiles/vocabularies/wlo/quality-scales.json`) from the metadata set of a
 * live repository.
 *
 *   node --import tsx --env-file-if-exists=.env scripts/generate-quality-scales.mjs
 *   add  --url <repository> and/or --mds <metadata set>  to ask another instance
 *
 * **Why a table at all, when this project's rule is that the repository labels
 * its own values.** It does — for the values it DECLARES. Measured 2026-08-18,
 * the ten quality scales are declared with full captions, and the corpus stores
 * two forms side by side in the same field:
 *
 *   ccm:oeh_quality_didactics: ".../quality_didactics/1"=13  "4"=12  "3"=5  ".../0"=1
 *
 * A record holding the URI comes back with a `<property>_DISPLAYNAME`; a record
 * holding the bare digit comes back with an empty one, because the widget knows
 * the URI and not the digit. The digit is not a broken value — it is the same
 * position on the same fixed scale — so the label exists and only the lookup is
 * missing. That is what this table supplies, for the digit form only; wherever
 * the repository answers, it still wins.
 *
 * The one value that shows why it matters: `ccm:containsAdvertisement = 5` means
 * "✰✰✰✰✰ ohne Werbung". Rendered as a bare "5" beside "Kosten: nein", a reader
 * takes it for *much* advertising — the exact opposite.
 *
 * The counts this prints are pinned in `tests/vocabs/vocabs-quality-scale.test.ts`. If
 * they move, the metadata set changed — read the diff before updating the test.
 */

import './_target.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { BASE_URL, MDS_ID } from '../src/repo/repo-config.ts';
import { BUILTIN_PROFILE_DIR, PROFILE } from '../src/profile/profile.ts';

// The output belongs to the active built-in profile; without a scales file
// there is nothing to regenerate.
if (!PROFILE.vocabularyTables.qualityScales) {
  console.error(`Profil "${PROFILE.id}" nennt keine vocabularyTables.qualityScales — nichts zu schreiben.`);
  process.exit(1);
}
const OUT = join(BUILTIN_PROFILE_DIR, PROFILE.vocabularyTables.qualityScales);
import { repoFetch } from '../src/repo/repo-fetch.ts';

/**
 * The properties whose values are a fixed ordinal scale.
 *
 * Named explicitly rather than matched by prefix: `ccm:containsAdvertisement`
 * does not carry the `oeh_quality` prefix and belongs, while the five FINDINGS
 * fields do carry it and do not — their values are a verdict, not a position.
 */
const SCALE_PROPERTIES = [
  'ccm:oeh_quality_didactics',
  'ccm:oeh_quality_language',
  'ccm:oeh_quality_medial',
  'ccm:oeh_quality_neutralness',
  'ccm:oeh_quality_transparentness',
  'ccm:oeh_quality_data_privacy',
  'ccm:oeh_quality_currentness',
  'ccm:oeh_quality_login',
  'ccm:oeh_quality_relevancy_for_education',
  'ccm:containsAdvertisement',
];

const res = await repoFetch(`${BASE_URL}/mds/v1/metadatasets/-home-/${MDS_ID}`, {}, { timeoutMs: 120_000 });
if (!res.ok) {
  console.error(`Metadatensatz nicht lesbar: HTTP ${res.status}`);
  process.exit(1);
}
const mds = await res.json();

/**
 * Union the value lists across widget copies: a field appears once per view, and
 * first-wins reports "no vocabulary" for a field that has one (the same trap
 * `scripts/survey-metadata.mjs` documents).
 */
const byProperty = new Map();
for (const w of mds.widgets ?? []) {
  if (!w?.id || !SCALE_PROPERTIES.includes(w.id)) continue;
  const seen = byProperty.get(w.id) ?? new Map();
  for (const v of w.values ?? []) if (v?.id) seen.set(String(v.id), String(v.caption ?? ''));
  byProperty.set(w.id, seen);
}

const scales = [];
let total = 0;
const missing = [];
for (const property of SCALE_PROPERTIES) {
  const values = byProperty.get(property);
  if (!values?.size) { missing.push(property); continue; }

  // Key by the trailing segment: that is the digit a record may store bare, and
  // it is identical for the URI form. One entry serves both.
  // `id` is kept beside the caption because WRITING has to produce the form the
  // widget declares, and the two families differ: six scales declare the full
  // URI, `currentness`/`login`/`relevancy_for_education` declare the bare digit.
  // Deriving it from the key would guess.
  const entries = [...values]
    .map(([id, caption]) => [id.split('/').filter(Boolean).pop() ?? id, id, caption])
    .filter(([, , caption]) => caption.trim());
  if (!entries.length) { missing.push(property); continue; }

  total += entries.length;
  const positions = {};
  for (const [key, id, caption] of entries.sort((a, b) => a[0].localeCompare(b[0], 'en'))) {
    // Trimmed: the repository's caption for `quality_currentness/0` carries a
    // leading space, which leaked into every rendered line and — because
    // `validateField` trims its input — made that one caption unwritable,
    // although both the parameter description and the refusal offer it.
    positions[key] = { id, caption: caption.trim() };
  }
  scales.push({ property, positions });
}

if (missing.length) {
  console.error(`Ohne deklarierte Werte und deshalb NICHT in der Tabelle: ${missing.join(', ')}`);
}

// The output file is checked in and the server depends on it. A metadata set
// that declares few or none of these scales (a plain edu-sharing core) would
// replace a complete table with an empty one, so the run stops before writing.
if (byProperty.size * 2 < SCALE_PROPERTIES.length) {
  console.error(
    `Abbruch: ${MDS_ID} deklariert nur ${byProperty.size} von ${SCALE_PROPERTIES.length} Skalen — ` +
    `${OUT} bleibt unverändert.`,
  );
  process.exit(1);
}

// One scale per line, so a regenerated file diffs as the scales that changed.
const file = `{
  "source": ${JSON.stringify(`${MDS_ID} widget declarations`)},
  "notes": ${JSON.stringify([
    'Generated by scripts/generate-quality-scales.mjs; do not edit by hand. Keyed by the value\'s trailing segment, which is what a record stores when it stores the bare digit instead of the URI.',
  ])},
  "scales": [
${scales.map(sc => '    ' + JSON.stringify(sc)).join(',\n')}
  ]
}
`;

writeFileSync(OUT, file, 'utf8');
console.log(`geschrieben: ${OUT} — ${scales.length} Skalen, ${total} beschriftete Werte`);
