/**
 * node-quality.ts – what a record says about its own QUALITY, opt-in and
 * read-only.
 *
 * Fourteen fields in two families, and the split is the metadata set's own:
 *
 *  - **Nine ordinal scales** — seven that run 0–5 (didactics, language, medial,
 *    neutralness, transparentness, data privacy, currentness) and two that run
 *    0–1 (relevance, login). Their values are a fixed position with a caption the
 *    repository declares: `quality_didactics/3` is "✰✰✰ gute Methodik", and
 *    `login` `1` is "Ohne Login zugänglich". The range is read off the scale, not
 *    assumed, which is why the same resolver serves both lengths.
 *  - **Five verdicts** (correctness, copyright, criminal law, personal rights,
 *    protection of minors). Their values say WHO checked and whether anything
 *    was found; this server writes the machine ones (`services/write/fields.ts`).
 *
 * **Why this is readable at all, when the 2026-08-17 survey said it was not.**
 * That survey found the corpus storing values outside the declared vocabulary
 * and stopped there. Re-measured on 2026-08-18, the corpus stores TWO FORMS side
 * by side in the same field — `.../quality_didactics/1` and a bare `"4"` — and
 * only the URI form comes back with a `_DISPLAYNAME`. The bare digit is not a
 * broken value; it is the same position on the same scale, so the caption exists
 * and only the lookup was missing. `vocabs-quality-scale.ts` supplies it,
 * generated from the metadata set rather than invented here.
 *
 * `ccm:oeh_quality_login` was deliberately absent until 2026-08-19, because
 * `ccm:conditionsOfAccess` states the same fact three-valued instead of
 * two-valued and on 198 699 records instead of 72 787 (`node-access.ts`), and
 * printing one fact twice invites a contradiction. Making it WRITABLE changed
 * the balance: a field a caller can set and cannot read back cannot be checked,
 * and if the two ever do disagree, showing only one of them is the worse
 * outcome rather than the tidier one. It appears under `Login:` while the access
 * surface says `Zugang:`, so a reader can see that these are two fields.
 */

import { scaleLabel } from '../vocabs/vocabs-quality-scale.js';
import { labelFromUri } from '../vocabs/vocabs.js';
import { qualityAspect, type QualityAspect } from '../profile/profile.js';

/**
 * Aspect → the German word the rendered line opens with, in output order
 * (verdicts and scales interleaved as the WLO metadata set declares them). The
 * property each aspect lives in comes from the profile; an aspect it does not
 * record is skipped.
 */
const FIELDS: ReadonlyArray<readonly [key: QualityAspect, line: string]> = [
  ['correctness', 'Sachrichtigkeit'],
  ['didactics', 'Didaktik'],
  ['language', 'Sprache'],
  ['medial', 'Medien'],
  ['neutralness', 'Neutralität'],
  ['transparentness', 'Transparenz'],
  ['currentness', 'Aktualität'],
  ['dataPrivacy', 'Datenschutz'],
  ['relevance', 'Bildungsrelevanz'],
  ['login', 'Login'],
  ['copyrightLaw', 'Urheberrecht'],
  ['criminalLaw', 'Strafrecht'],
  ['personalLaw', 'Persönlichkeitsrecht'],
  ['protectionOfMinors', 'Jugendschutz'],
];

/** One caption per quality aspect the record carries; absent keys for the rest. */
export type QualityInfo = Partial<Record<QualityAspect, string>>;

/**
 * One value, named the way the repository names it.
 *
 * Order: the record's own `_DISPLAYNAME` (it knows its instance), then the
 * declared scale, then the profile's findings table. A value none of the three names
 * is DROPPED rather than printed raw — a bare "4" beside "✰✰✰ gute Methodik"
 * reads as a rating on some other scale, and the direction is unrecoverable.
 */
function label(props: Record<string, string[]>, property: string): string {
  const value = (props[property] ?? [])[0]?.trim();
  if (!value) return '';
  const own = (props[`${property}_DISPLAYNAME`] ?? [])[0]?.trim();
  if (own) return own;
  const scale = scaleLabel(property, value);
  if (scale) return scale;
  // The findings table of the profile, matched on the value or its trailing
  // segment; `labelFromUri` hands back the input when nothing matches.
  const verdict = labelFromUri(value, 'qualityFinding');
  return verdict !== value ? verdict : '';
}

/** The quality fields this record carries, absent keys for the ones it does not. */
export function qualityInfo(props: Record<string, string[]>): QualityInfo {
  const out: QualityInfo = {};
  for (const [key] of FIELDS) {
    const property = qualityAspect(key)?.property;
    if (!property) continue;
    const text = label(props, property);
    if (text) out[key] = text;
  }
  return out;
}

/** The rendered lines, in the order of {@link FIELDS} — verdicts and scales interleaved as declared. */
export function qualityLines(info: QualityInfo): string[] {
  return FIELDS
    .filter(([key]) => info[key])
    .map(([key, line]) => `${line}: ${info[key]!}`);
}
