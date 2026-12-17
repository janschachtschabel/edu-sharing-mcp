/**
 * vocabs.ts – vocabulary label ↔ value resolution.
 *
 * Resolves human-readable labels (German) to the values a repository stores and
 * back. Two tables are neutral edu-sharing data and live here: licence keys
 * (`ccm:commonlicense_key`) and the topic-page target audiences. Every other
 * curated table — on WLO the OEH vocabularies for subject, level, user role,
 * aggregated content type and quality findings — is data the profile brings
 * (`vocabularyTables`, files beside the profile), and a snapshot vocabulary is
 * the instance's own declaration (`vocabularySnapshot`).
 *
 * A university-subject table (WLO: Hochschulfächersystematik) is DISPLAY-only:
 * many of its labels are shared with the school subjects, so resolving a filter
 * input against it would make `discipline="Mathematik"` ambiguous. It labels a
 * value that appears in a facet or result (`labelFromUri`) and nothing else.
 */

import { universitySubjectLabel } from './vocabs-hochschule.js';
import { PROFILE, snapshotVocabulary, type LabelTable, type VocabularyKey } from '../profile/profile.js';

/** The tables shipped in this module. */
type BuiltinVocabKey = 'license' | 'targetGroup';

/**
 * A vocabulary: a table shipped here, a label table of the active profile, or
 * `snapshot:<property>` — the vocabulary the profile's snapshot holds for that
 * property (`profile.ts`). A profile table the profile does not bring is empty.
 */
export type VocabKey = VocabularyKey | BuiltinVocabKey;

interface VocabEntry {
  id: string;
  /**
   * `labels[0]` is the DISPLAY form — the concept's official German prefLabel —
   * and every entry after it is a matching alias only.
   *
   * The two jobs share one array, which is why the display form used to be
   * wrong: the table was written all-lowercase for the matching half, and
   * `labelFromUri` only upper-cases the first character, so it rendered
   * "Sekundarstufe i", "Deutsch als zweitsprache" and "Mint" for MINT. 23 of 152
   * concepts across the six tables were affected (checked against the SKOS
   * sources of record on 2026-08-11).
   *
   * WHERE that shows: `formatNode` prefers the server's `<property>_DISPLAYNAME`
   * and only falls back here (`resolveLabels`), so a normal hit list usually
   * carries the repository's label, not ours. What has no DISPLAYNAME to fall
   * back on — and is therefore rendered from this table alone — is the facet
   * breakdown, the licence, `lookup_vocabulary`, and the topic-page fields
   * that come from raw URIs, `variantPreset.educationLevelLabels` among them.
   *
   * A test now fails any label whose continuation is lowercase, so this cannot
   * come back through a new entry; the concepts whose official prefLabel is not
   * simply the capitalised alias are pinned individually. Both in
   * `tests/vocabs/vocabs.test.ts`.
   *
   * Casing costs the matching nothing: `resolveVocab` and `labelFromUri`
   * lowercase both sides. A display form that differs by more than casing —
   * "Umweltgefährdung, Umweltschutz" gained a comma — must KEEP the previous
   * spelling as an alias, or the exact-match path loses it.
   *
   * The AGGREGATED LRT table is the one that does not simply mirror its source:
   * 9 of its 48 display forms are shortened on purpose ("Tests" for "Tests /
   * Fragebögen"), and every dropped part exists as an alias. Only the casing was
   * fixed there. `vocabs-lrt.ts` is the opposite — 220 of 220 verbatim.
   */
  labels: string[];
}

// ── Licenses ─────────────────────────────────────────────────────────────────
// edu-sharing stores license keys (ccm:commonlicense_key) like "CC_BY_SA".
// We map them to human-readable labels here for consistent output.

// NOTE: For licenses we store the *display form* as the primary label
// (e.g. "CC BY-SA" instead of "cc by-sa"). Capitalize-logic in
// labelFromUri only kicks in for fully-lowercase primary labels — otherwise
// "cc by-sa" would render as the unhelpful "Cc by-sa".
//
// The display forms come from the REPOSITORY's own UI strings —
// `GET /config/v1/language/defaults` → `LICENSE.NAMES`, 15 keys, read
// 2026-08-12 — 14 licences plus `MULTI`, which is not one (see below). The mds `values` endpoint is deliberately NOT the source here:
// asked for `ccm:commonlicense_key` it returns the bare key as its own
// `displayString` for all 16 values in every locale, i.e. the set of values the
// index holds rather than a captioned vocabulary. (For every other vocabulary we
// mirror it DOES carry captions, which is why `scripts/sync-vocabs.mjs` uses it
// for those and this resource for licences.)
//
// Where the repository's wording is merely different and ours is at least as
// clear — `PDM` ("Public Domain Mark" vs the official "PDM"), `CUSTOM`, `NONE`,
// `CC_0` — ours stays. A rename with no defect behind it is taste.
//
// No primary label carries a version. Measured 2026-08-12:
// `ccm:commonlicense_version` is absent on 90 of 90 sampled CC records, is not
// in DISPLAY_PROPS and is not facetable, so the former "CC BY 4.0" asserted a
// fact nothing in the data supports — on 62 093 CC_BY records alone. The
// versioned spellings are kept as ALIASES so prompts and tool descriptions that
// already use them keep resolving.
const LICENSE: VocabEntry[] = [
  { id: 'CC_0',         labels: ['CC 0', 'cc0', 'cc-0', 'public domain dedication'] },
  { id: 'PDM',          labels: ['Public Domain Mark', 'gemeinfrei'] },
  { id: 'CC_BY',        labels: ['CC BY', 'CC BY 4.0', 'creative commons by'] },
  { id: 'CC_BY_SA',     labels: ['CC BY-SA', 'CC BY-SA 4.0', 'creative commons by-sa'] },
  { id: 'CC_BY_ND',     labels: ['CC BY-ND', 'CC BY-ND 4.0', 'creative commons by-nd'] },
  { id: 'CC_BY_NC',     labels: ['CC BY-NC', 'CC BY-NC 4.0', 'creative commons by-nc'] },
  // `CC_BY_SA_NC` is a legacy spelling of the same three terms carried by 497
  // records. As an alias rather than an entry of its own, those records get a
  // readable label and are not dropped by `filterByExactLicense` when a caller
  // asks for CC BY-NC-SA — two keys for one licence must not read as two.
  { id: 'CC_BY_NC_SA',  labels: ['CC BY-NC-SA', 'CC BY-NC-SA 4.0', 'creative commons by-nc-sa', 'cc_by_sa_nc'] },
  { id: 'CC_BY_NC_ND',  labels: ['CC BY-NC-ND', 'CC BY-NC-ND 4.0', 'creative commons by-nc-nd'] },
  // NOT "urheberrechtsfrei", which claims the opposite. The repository's own
  // description: "Das Werk ist kostenfrei zugänglich. Nutzung und Quellenangabe
  // gemäß den allgemeingültigen gesetzlichen Regelungen (UrhG)" — copyrighted,
  // merely free to access. Third most common licence in the corpus (12 445
  // records), so the wrong word was on a lot of screens. The alias is gone with
  // it: someone typing "urheberrechtsfrei" is asking for material free OF
  // copyright, and `gemeinfrei` → PDM is the answer to that question.
  { id: 'COPYRIGHT_FREE', labels: ['Copyright, freier Zugang', 'copyright free'] },
  { id: 'COPYRIGHT_LICENSE', labels: ['Copyright, lizenzpflichtig', 'copyright license'] },
  { id: 'UNTERRICHTS_UND_LEHRMEDIEN', labels: ['§60b Unterrichts- und Lehrmedien', 'unterrichts- und lehrmedien'] },
  { id: 'CUSTOM',       labels: ['Individuelle Lizenz', 'custom', 'andere lizenz'] },
  { id: 'NONE',         labels: ['Keine Angabe', 'no license info'] },
  // Kept although the staging index holds zero records with it: the repository
  // lists it as a current licence, so a record carrying it must still get a
  // label rather than the raw key.
  { id: 'SCHULFUNK',    labels: ['Schulfunk (§47 UrhG)', 'schulfunk'] },
];

// ── Topic-page target audience ───────────────────────────────────────────────
// `ccm:page_variant_profiling_target_group` is sometimes a slug,
// sometimes a URI. Map both to readable German labels.

const TARGET_GROUP: VocabEntry[] = [
  { id: 'teacher',  labels: ['lehrkräfte', 'lehrkraefte', 'lehrer', 'lehrerinnen', 'teacher'] },
  { id: 'learner',  labels: ['lernende', 'schüler', 'schueler', 'schülerinnen', 'learner', 'students'] },
  { id: 'general',  labels: ['allgemein', 'general', 'public'] },
];

// ── Generic resolver ─────────────────────────────────────────────────────────

const VOCAB_MAP: Record<BuiltinVocabKey, VocabEntry[]> = {
  license: LICENSE,
  targetGroup: TARGET_GROUP,
};

/** Snapshot vocabularies converted to table form once, on first use. */
const snapshotTables = new Map<string, VocabEntry[]>();

/**
 * The entries of a vocabulary. A snapshot vocabulary carries the repository's
 * own caption as its only label — no aliases, nothing corrected by hand; that
 * is what a built-in table adds.
 */
function entriesOf(vocab: VocabKey): VocabEntry[] {
  if (Object.hasOwn(VOCAB_MAP, vocab)) return VOCAB_MAP[vocab as BuiltinVocabKey];
  if (!vocab.startsWith('snapshot:')) return PROFILE.tables[vocab as LabelTable] ?? [];
  let table = snapshotTables.get(vocab);
  if (!table) {
    table = snapshotVocabulary(vocab.slice('snapshot:'.length))
      .filter(e => e.label.trim())
      .map(e => ({ id: e.id, labels: [e.label] }));
    snapshotTables.set(vocab, table);
  }
  return table;
}

/** How a value resolved — the caller decides what an uncertain match may do. */
export type VocabMatchKind = 'exact' | 'alias' | 'fuzzy';

/** Resolve a label or URI to a full URI. Returns null if nothing matches. */
export function resolveVocab(input: string, vocab: VocabKey): string | null {
  return resolveVocabMatch(input, vocab)?.value ?? null;
}

/**
 * The same resolution, saying HOW it matched: `exact` (a URI, the repository's
 * own key, or the entry's main label), `alias` (another listed spelling) or
 * `fuzzy` (a substring guess). One function, so a search and a write can never
 * disagree about what a value means; they differ only in what they do with
 * `fuzzy` — a filter that matches nothing is harmless, a write that stores the
 * wrong entry is not.
 *
 * Licences never resolve fuzzily: their labels nest ("CC BY" inside
 * "CC BY-SA"), so a substring guess names a different licence than the caller
 * meant.
 */
export function resolveVocabMatch(
  input: string,
  vocab: VocabKey,
): { value: string; match: VocabMatchKind } | null {
  if (!input?.trim()) return null;
  const trimmed = input.trim();

  // Already a URI. The scheme is required: a plain word merely starting with
  // "http" is a typo, and passing it through as a filter value produced a
  // guaranteed empty result with no "did you mean" hint — a non-null return
  // means "resolved" to every caller.
  if (/^https?:\/\//i.test(trimmed)) return { value: trimmed, match: 'exact' };

  const lower = trimmed.toLowerCase();
  const entries = entriesOf(vocab);
  // 0) Already the repository's own value. For most vocabularies the id IS a
  //    URI and the branch above caught it; licences are the exception, where
  //    edu-sharing stores bare keys (`CC_BY`). Without this, "label or the raw
  //    repository value" — what every filter description promises — would hold
  //    for every vocabulary except that one.
  for (const entry of entries) {
    if (entry.id.toLowerCase() === lower) return { value: entry.id, match: 'exact' };
  }
  if (vocab === 'license') {
    const key = resolveLicenseKey(trimmed, entries);
    return key ? { value: key, match: 'exact' } : null;
  }
  // 1) Exact label/alias match wins — precise and order-independent. The first
  //    label is the entry's name, every further one an alias.
  for (const entry of entries) {
    const at = entry.labels.findIndex(l => l.toLowerCase() === lower);
    if (at >= 0) return { value: entry.id, match: at === 0 ? 'exact' : 'alias' };
  }
  // 2) Fuzzy fallback, but ONLY between tokens of length >= 4 on both sides.
  //    The old unbounded bidirectional `includes` mis-resolved short inputs
  //    (e.g. "it" → "arbeit", "uni" → "kommunikation") and was order-
  //    dependent. The length guard kills the short-token false positives
  //    while keeping legitimate fuzzy matches for longer terms.
  for (const entry of entries) {
    if (entry.labels.some(l => {
      const ll = l.toLowerCase();
      if (ll.length < 4 || lower.length < 4) return false;
      return ll.includes(lower) || lower.includes(ll);
    })) {
      return { value: entry.id, match: 'fuzzy' };
    }
  }
  return null;
}

/**
 * Reduces a licence spelling to its terms, so that the spellings people and
 * harvesters actually use compare equal: `CC-BY-SA 4.0 International`,
 * `CC_BY_SA`, `creative commons by-sa` and `CC BY-SA` all become `cc by sa`.
 *
 * Only a DOTTED version is dropped. A bare digit is part of the licence itself
 * (`CC 0`), and stripping it would turn CC0 into a plain "cc" that any input
 * mentioning Creative Commons resolves to.
 */
function normalizeLicense(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/creative\s+commons/g, 'cc')
    .replace(/\b\d+\.\d+\b/g, ' ')
    .replace(/\b(international|deed|license|licence|lizenz)\b/g, ' ')
    .replace(/[-_/,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Licence resolution: normalised EXACT comparison, never substring matching.
 *
 * The licence labels nest — "CC BY" is a substring of "CC BY-SA", "CC BY-NC"
 * of "CC BY-NC-ND" — so the containment fallback every other vocabulary uses
 * resolved `CC BY-SA 4.0 International` to CC_BY, whichever entry came first.
 * A wrong licence is worse than none: the filter then asks for a different
 * licence than the caller named, and `filterByExactLicense` drops every record
 * that carries the right one. An input that matches nothing stays unresolved,
 * and `buildFilterCriteria` reports it with suggestions.
 */
function resolveLicenseKey(input: string, entries: VocabEntry[]): string | null {
  const wanted = normalizeLicense(input);
  if (!wanted) return null;
  for (const entry of entries) {
    if (normalizeLicense(entry.id) === wanted) return entry.id;
    if (entry.labels.some(l => normalizeLicense(l) === wanted)) return entry.id;
  }
  return null;
}

/** Extract the trailing slug from a URI: ".../teacher" → "teacher" */
function trailingSlug(uri: string): string {
  if (!uri) return '';
  const cleaned = uri.split(/[#?]/, 1)[0]!.replace(/\/+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf(':'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

/** Get German label for a URI/key, or the original input as fallback. */
export function labelFromUri(uri: string, vocab: VocabKey): string {
  if (!uri) return uri;
  const entries = entriesOf(vocab);

  // Direct match (full URI or simple key)
  let entry = entries.find(e => e.id === uri);

  // Trailing-slug match for namespaced values like "ccrep://.../teacher"
  if (!entry) {
    const slug = trailingSlug(uri).toLowerCase();
    if (slug) {
      entry = entries.find(e => {
        const eSlug = trailingSlug(e.id).toLowerCase();
        return eSlug === slug;
      });
    }
  }

  // Label/alias match (case-insensitive) for inputs that are already labels
  if (!entry) {
    const lower = uri.toLowerCase();
    entry = entries.find(e => e.labels.some(l => l.toLowerCase() === lower));
  }

  // University subjects are display-only: a discipline URI from the
  // Hochschulfächersystematik is absent from the local (school) table, but a
  // facet or result can surface it. Resolve it to a readable label here — for
  // DISPLAY only. It is deliberately NOT in resolveVocab (input), so a filter
  // like discipline="Mathematik" is never ambiguous between the two vocabularies.
  if (!entry) {
    if (vocab === 'discipline') {
      const uni = universitySubjectLabel(uri);
      if (uni) return uni;
    }
    return uri;
  }
  return displayLabel(entry.labels[0]);
}

/**
 * `labels[0]` as it should be shown.
 *
 * If it carries any uppercase already ("CC BY-SA 4.0", "MINT", "Sekundarstufe
 * I"), the table author chose the display form deliberately — leave it alone.
 * Otherwise upper-case the first character, which is all a one-word lowercase
 * entry like "mathematik" needs.
 *
 * One function rather than two: `labelFromUri` had the uppercase guard and
 * `listVocab` did not, so the two could disagree on any label that STARTS
 * lowercase and contains capitals ("eLearning" → "eLearning" vs "ELearning").
 * No such entry exists today (measured 2026-08-11), which is exactly why the
 * divergence would have gone unnoticed until one was added.
 */
function displayLabel(raw: string): string {
  if (/[A-ZÄÖÜ]/.test(raw)) return raw;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Return all entries of a vocabulary (for lookup tool). */
export function listVocab(vocab: VocabKey): Array<{ uri: string; label: string; aliases: string[] }> {
  return entriesOf(vocab).map(e => ({
    uri: e.id,
    label: displayLabel(e.labels[0]),
    aliases: e.labels.slice(1),
  }));
}
