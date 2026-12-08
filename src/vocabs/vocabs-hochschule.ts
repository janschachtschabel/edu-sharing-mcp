/**
 * vocabs-hochschule.ts – university subject labels (WLO: the
 * Hochschulfächersystematik), DISPLAY and SUGGESTION only.
 *
 * The labels are profile data (`vocabularyTables.universitySubject`); a profile
 * without the table labels and suggests nothing. Why they are kept out of
 * `resolveVocab`: many labels are shared with the SCHOOL subject vocabulary
 * ("Mathematik", "Physik", "Informatik", ...), so using them for INPUT
 * (label → URI) would make a filter like discipline="Mathematik" ambiguous.
 * This table only ever turns a university subject URI that appears in a facet
 * or result back INTO a readable label, and offers candidates for a model to
 * pick from (`suggestUniversitySubjects`).
 */

import { levenshtein } from '../text/text-distance.js';
import { PROFILE } from '../profile/profile.js';

/** Concept URI → German label, in table order. */
const SUBJECT_LABELS: ReadonlyMap<string, string> = new Map(
  (PROFILE.tables.universitySubject ?? []).map(e => [e.id, e.labels[0]!]),
);

/**
 * German label for a university subject URI, or null when the URI is not in
 * the table. Matched on the whole URI, so a school-subject URI never matches.
 */
export function universitySubjectLabel(uri: string): string | null {
  if (!uri) return null;
  return SUBJECT_LABELS.get(uri.split(/[#?]/)[0]!) ?? null;
}

const MAX_UNI_SUGGESTIONS = 8;
const MAX_UNI_EDIT_DISTANCE = 2;
const MIN_UNI_TOKEN_LEN = 3;

export interface UniversitySubjectMatch {
  /** Full concept URI — usable as a `discipline` filter. */
  uri: string;
  /** German prefLabel of the concept. */
  label: string;
}

interface RankedMatch extends UniversitySubjectMatch { tier: number; dist: number }

/**
 * Model-free fuzzy lookup over the Hochschulfächersystematik labels: turn a
 * free-text term into a SHORT, deduplicated candidate list of `{uri, label}` for
 * a chatbot to pick from — never an automatic single match (the reason this vocab
 * is deliberately kept out of `resolveVocab`; the model, not the server, makes
 * the final pick). Ranking: exact label, then substring, then a per-word
 * Levenshtein hit (≤ 2). The returned URI is the real `ccm:taxonid` form, so the
 * chosen candidate works directly as a `discipline` filter value (URI pass-through).
 *
 * Purely local and O(vocab) — no ML, no I/O, no runtime dependency.
 *
 * @param input free-text subject term (e.g. "Maschinenbau")
 * @param limit maximum candidates to return (default 8)
 * @returns ranked `{uri, label}` candidates; `[]` for empty input
 */
export function suggestUniversitySubjects(input: string, limit = MAX_UNI_SUGGESTIONS): UniversitySubjectMatch[] {
  const needle = input?.trim().toLowerCase();
  if (!needle) return [];

  const ranked: RankedMatch[] = [];
  for (const [uri, label] of SUBJECT_LABELS) {
    const hay = label.toLowerCase();
    let tier: number | null = null;
    let dist = 0;

    if (hay === needle) {
      tier = 0;
    } else if (
      needle.length >= MIN_UNI_TOKEN_LEN && hay.length >= MIN_UNI_TOKEN_LEN &&
      (hay.includes(needle) || needle.includes(hay))
    ) {
      tier = 1;
      dist = Math.abs(hay.length - needle.length); // tighter (label ≈ query) ranks first
    } else {
      let best = Infinity;
      // Unicode letter classes, not a Latin-1 range: "ß" (U+00DF) sits below
      // "à" (U+00E0), so a range-based splitter cut "Gießereiwesen" into
      // "Gie"/"ereiwesen" and no typo of it could ever reach the distance tier.
      for (const word of hay.split(/[^\p{L}\p{N}]+/gu)) {
        if (word.length < MIN_UNI_TOKEN_LEN) continue;
        const d = levenshtein(needle, word);
        if (d < best) best = d;
      }
      if (best <= MAX_UNI_EDIT_DISTANCE) { tier = 2; dist = best; }
    }

    if (tier !== null) ranked.push({ uri, label, tier, dist });
  }

  ranked.sort((a, b) =>
    a.tier - b.tier || a.dist - b.dist || a.label.length - b.label.length || a.label.localeCompare(b.label),
  );

  // One entry per label keeps the choice list clean — the vocab has genuine
  // duplicate prefLabels (e.g. "Physik") on different concept URIs; showing the
  // same label twice would defeat the point of a disambiguation pick.
  const out: UniversitySubjectMatch[] = [];
  const seen = new Set<string>();
  for (const r of ranked) {
    if (seen.has(r.label)) continue;
    seen.add(r.label);
    out.push({ uri: r.uri, label: r.label });
    if (out.length >= limit) break;
  }
  return out;
}
