/**
 * services/write/fields.ts – what may be written, and in what shape.
 *
 * The single source of truth for the write surface. A tool declares WHICH node
 * and WHICH values; it cannot widen the set of properties, because anything not
 * listed here is refused by name. That keeps the decision about what a
 * conversation may change in reviewed code rather than in a prompt.
 *
 * Two entries carry weight beyond tidiness:
 *
 *   - `ccm:commonlicense_key` is checked against a fixed key list. An invented
 *     licence on an OER record is a defect that outlives the conversation, and
 *     a model asked for "the licence" will happily answer with a university's
 *     name. Unknown keys are rejected WITH the value named, never dropped.
 *   - `ccm:oeh_lrt_aggregated` is deliberately absent. Measured evidence says
 *     the repository derives it from `ccm:oeh_lrt`; writing it ourselves would
 *     fight that derivation.
 *
 * Values are always arrays — edu-sharing's property model has no scalar case,
 * and a lone string reaching the API is one of the ways a write vanishes.
 */

import { resolveVocabMatch, listVocab, type VocabKey } from '../../vocabs/vocabs.js';
import { suggestEntries, lookupVocabularyHint } from '../../vocabs/vocab-suggest.js';
import { scaleEntry, scaleKeys } from '../../vocabs/vocabs-quality-scale.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import { validateContentTypes } from './fields-lrt.js';
import {
  DIMENSIONS, collectionTextContentWriteProperty, collectionTextWriteProperty, dimension, humanVerdicts, qualityAspects, writeProperty, writableVocabularies,
  type Dimension, type QualityAspect,
} from '../../profile/profile.js';

/**
 * Which endpoint can actually write a property: the metadata endpoint, the
 * property endpoint (which bypasses the metadata set), or the property-content
 * endpoint (a text kept beside the record, sent as `text/plain`).
 */
export type FieldRoute = 'mds' | 'property' | 'content';

export interface FieldSpec {
  /** German label, used in the confirmation preview the user reads. */
  label: string;
  route: FieldRoute;
}

export type FieldValidation =
  | {
      ok: true;
      values: string[];
      /**
       * Something the curator should know although the value was accepted —
       * currently only the content types the repository cannot aggregate.
       * A tool surfaces this; it is not a soft rejection.
       */
      note?: string;
    }
  | {
      ok: false;
      reason: string;
      /**
       * Every value a vocabulary refused, each with the entries near it, named
       * as this same check accepts them. All of them, not the first: a list of
       * three with two wrong is corrected in one round.
       */
      refused?: RefusedValue[];
    };

/** A vocabulary value the write refused, and what the caller may have meant. */
export interface RefusedValue { value: string; suggestions: string[] }

/**
 * Licence keys edu-sharing accepts. Both the underscore and the space spelling
 * occur in live data, so both are allowed through rather than normalised — we
 * do not know which one a given record already uses, and rewriting it would be
 * an unrequested change.
 */
const LICENCE_KEYS: readonly string[] = [
  'NONE',
  'CC_0', 'CC0',
  'CC_BY', 'CC BY',
  'CC_BY_SA', 'CC BY-SA',
  'CC_BY_ND', 'CC BY-ND',
  'CC_BY_NC', 'CC BY-NC',
  'CC_BY_NC_SA', 'CC BY-NC-SA',
  'CC_BY_NC_ND', 'CC BY-NC-ND',
  'PDM', 'CUSTOM', 'SCHULFUNK', 'UNTERRICHTS_UND_LEHRMEDIEN',
  'COPYRIGHT_FREE', 'COPYRIGHT_LICENSE',
];

/** The CC licences that carry a version number. CC0 is excluded on purpose. */
const CC_VERSIONED = /^CC[_ ]BY([_ -](SA|ND|NC|NC[_ -]SA|NC[_ -]ND))?$/i;

/** The German label a dimension carries in the confirmation preview. */
const DIMENSION_LABEL: Record<Dimension, string> = {
  publisher: 'Herausgeber',
  license: 'Lizenz',
  learningResourceType: 'Inhaltstyp',
  educationalContext: 'Bildungsstufe',
  discipline: 'Fach',
  userRole: 'Zielgruppe',
};

/**
 * The German label a quality aspect carries in the confirmation preview.
 *
 * Findings say WHO checked and whether anything was found; they take a machine
 * verdict only (`HUMAN_VERDICTS`). Scales are positions the metadata set
 * declares with a caption each, and the value written is the DECLARED form,
 * which may differ per field (WLO: a URI for six scales, a bare digit for
 * `currentness`) — `vocabs-quality-scale.ts` holds both. `login` and
 * `relevance` are yes/no questions declared as 0–1, not truncated scales; the
 * same resolver serves them, its range read off the scale.
 *
 * Measured on WLO and binding for its profile (2026-08-17/18/19): 11 of 14
 * quality fields store values outside their declared vocabulary, and the star
 * fields hold both a URI and a bare digit for one position; a field whose
 * stored values a write would add a third spelling to stays out of the profile
 * (`ccm:containsAdvertisement`: 0–5 declared, 69 628 of 69 688 values yes/no).
 */
const QUALITY_LABEL: Record<QualityAspect, string> = {
  correctness: 'Sachrichtigkeit (Prüfergebnis)',
  copyrightLaw: 'Urheberrecht (Prüfergebnis)',
  criminalLaw: 'Strafrecht (Prüfergebnis)',
  personalLaw: 'Persönlichkeitsrecht (Prüfergebnis)',
  protectionOfMinors: 'Jugendschutz (Prüfergebnis)',
  didactics: 'Didaktik (Bewertung)',
  language: 'Sprache (Bewertung)',
  medial: 'Medien (Bewertung)',
  neutralness: 'Neutralität (Bewertung)',
  transparentness: 'Transparenz (Bewertung)',
  dataPrivacy: 'Datenschutz (Bewertung)',
  currentness: 'Aktualität (Bewertung)',
  login: 'Login',
  relevance: 'Bildungsrelevanz',
};

/** The write-surface entries of the writable quality aspects. */
function qualityFields(): Record<string, FieldSpec> {
  return Object.fromEntries(qualityAspects()
    .filter(a => a.write)
    .map(a => [a.property, { label: QUALITY_LABEL[a.name], route: 'mds' as const }]));
}

/**
 * The property the content type is written to when the profile separates it
 * from the one read (`writeProperty`), or `undefined` where it does not.
 */
function separateContentTypeWriteProperty(): string | undefined {
  const spec = dimension('learningResourceType');
  return spec?.write && spec.writeProperty ? spec.writeProperty : undefined;
}

/** The write-surface entry for one dimension, or nothing where it may not be written. */
function dimensionField(name: Dimension): Record<string, FieldSpec> {
  const property = writeProperty(name);
  return property ? { [property]: { label: DIMENSION_LABEL[name], route: 'mds' } } : {};
}

/**
 * The hint for a READ property whose dimension is written elsewhere: the
 * repository derives the read one (WLO: `ccm:oeh_lrt_aggregated` from
 * `ccm:oeh_lrt`), so the caller is pointed at the one that takes a value.
 */
function derivedFieldHint(property: string): string {
  for (const name of DIMENSIONS) {
    const spec = dimension(name);
    if (spec?.write && spec.writeProperty && spec.property === property) {
      return ` Dieses Feld leitet das Repository aus „${spec.writeProperty}“ ab — bitte diesen setzen.`;
    }
  }
  return '';
}

export const WRITABLE_FIELDS: Record<string, FieldSpec> = {
  'cclom:title': { label: 'Titel', route: 'mds' },
  'cclom:general_description': { label: 'Beschreibung', route: 'mds' },
  'cclom:general_keyword': { label: 'Schlagwörter', route: 'mds' },
  'ccm:wwwurl': { label: 'Quell-URL', route: 'mds' },
  'cclom:general_language': { label: 'Sprache', route: 'mds' },
  'ccm:lifecyclecontributer_author': { label: 'Autor', route: 'mds' },
  // The subject dimensions, on the properties the profile names and only where
  // it allows writing them. A dimension that is missing cannot be reached.
  ...dimensionField('publisher'),
  ...dimensionField('license'),
  'ccm:commonlicense_cc_version': { label: 'Lizenzversion', route: 'mds' },
  ...dimensionField('learningResourceType'),
  ...dimensionField('educationalContext'),
  ...dimensionField('discipline'),
  ...dimensionField('userRole'),
  // A collection's running text, where the profile names one and lets it be
  // written. Its own endpoint: the metadata set does not declare it.
  ...(collectionTextWriteProperty()
    ? { [collectionTextWriteProperty()!]: { label: 'Kompendialtext', route: 'property' as const } }
    : {}),
  // The same text in the repository's content store, where the instance has one.
  ...(collectionTextContentWriteProperty()
    ? { [collectionTextContentWriteProperty()!]: { label: 'Kompendialtext', route: 'content' as const } }
    : {}),
  // A COLLECTION's own title and description. Listed because this server
  // already writes both — `collectionBody` sends `cm:title`, `writeDescription`
  // sends `cm:description` — and a write surface that does not name what it
  // writes cannot bound it or put it in a confirmation preview. Materials use
  // the `cclom:` pair above; these two are reachable only from the collection
  // tools, which is what `CONTENT_FIELDS` decides.
  'cm:title': { label: 'Titel', route: 'mds' },
  'cm:description': { label: 'Beschreibung', route: 'mds' },
  // The quality aspects the profile records and lets be written. Which aspects
  // these are, and why the rest stay closed, is the profile's call; the rules
  // that bind every instance are in the comments on QUALITY_LABEL below.
  ...qualityFields(),
};

/** The writable quality aspects of `kind`, as their properties, in `QUALITY_ASPECTS` order. */
function writableQualityProperties(kind: 'finding' | 'scale'): string[] {
  return qualityAspects().filter(a => a.write && a.kind === kind).map(a => a.property);
}

/** The ordinal quality scales this server writes (WLO: seven 0–5, two 0–1). */
export const QUALITY_SCALE_FIELDS: readonly string[] = writableQualityProperties('scale');

/** The quality fields that draw from the findings vocabulary. */
export const QUALITY_FINDING_FIELDS: readonly string[] = writableQualityProperties('finding');

/**
 * The two verdicts this tool refuses to write.
 *
 * The value names WHO carried out the check, and the caller here is a model. A
 * model writing "geprüft (Mensch)" would put an editorial seal on a record no
 * person looked at — and unlike a wrong title, that claim cannot be checked by
 * reading the record afterwards. The values stay in the vocabulary
 * (`lookup_vocabulary` must not misreport what the repository holds); only
 * writing them is closed.
 */
const HUMAN_VERDICTS = new Set(humanVerdicts());

/**
 * Which controlled vocabulary a property draws its values from.
 *
 * `ccm:oeh_lrt` is deliberately absent: it draws from `new_lrt`, a 220-concept
 * hierarchy that is a different axis from the flat `lrt` table these keys point
 * at, and it needs its own handling for shared labels and missing aggregations.
 */
const FIELD_VOCAB: Record<string, VocabKey> = {
  ...Object.fromEntries(writableVocabularies().map(v => [v.property, v.table])),
  ...Object.fromEntries(QUALITY_FINDING_FIELDS.map(f => [f, 'qualityFinding' as VocabKey])),
};

/**
 * Upper bounds per property. Where the design names one, it is that number; the
 * rest are guards — an unbounded string out of a conversation should not reach
 * the repository unchecked, whether or not edu-sharing would take it.
 */
const MAX_LENGTH: Record<string, number> = {
  'cclom:title': 255,
  'cclom:general_description': 20_000,
  // Same bounds as the material pair above — a collection's title and
  // description are the same kind of text with the same kind of author.
  'cm:title': 255,
  'cm:description': 20_000,
  ...(collectionTextWriteProperty() ? { [collectionTextWriteProperty()!]: 100_000 } : {}),
  ...(collectionTextContentWriteProperty() ? { [collectionTextContentWriteProperty()!]: 100_000 } : {}),
  ...(writeProperty('publisher') ? { [writeProperty('publisher')!]: 255 } : {}),
  'cclom:general_keyword': 255,
  'ccm:lifecyclecontributer_author': 1_000,
  // Longer than any URL a browser will follow; short enough that a pasted
  // document body is refused rather than stored as a "source".
  'ccm:wwwurl': 2_048,
};

/**
 * How many values one property may carry. No repository limit is known; this
 * bounds the request, which the length cap alone does not — a thousand short
 * keywords pass every per-value check. The HTTP transport caps the body
 * (`read-body.ts`), stdio does not, so the guard belongs here.
 */
const MAX_VALUES = 100;

/**
 * Escape one value for a vCard 3.0 property (RFC 2426 §2.4.2).
 *
 * The realistic trigger is a paste, not an attack: an author copied out of a web
 * page arrives as "Maria Schmidt⏎Universität Musterstadt", and an unescaped line
 * break makes the following text a line that is not a vCard property at all. A
 * strict parser drops the whole card then — the author vanishes from the record
 * rather than being merely wrong.
 */
function escapeVcard(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Turn a plain name into the VCARD string edu-sharing stores for an author.
 * Split at the LAST space, so "Dr. Maria Schmidt" keeps the title with the
 * given name and yields the family name alone — the same rule the WLO metadata
 * agent applies, which is what the existing records were written with.
 *
 * The split runs on the RAW name and the escaping on the parts, so a `;` inside
 * a name never becomes one of the five component separators of `N:`.
 */
export function toVcard(name: string): string {
  const trimmed = name.trim();
  const cut = trimmed.lastIndexOf(' ');
  const family = escapeVcard(cut > 0 ? trimmed.slice(cut + 1) : trimmed);
  const given = cut > 0 ? escapeVcard(trimmed.slice(0, cut)) : '';
  return `BEGIN:VCARD\nVERSION:3.0\nN:${family};${given};;;\nFN:${escapeVcard(trimmed)}\nEND:VCARD`;
}

function reject(reason: string): FieldValidation {
  return { ok: false, reason };
}

/**
 * A value quoted back into a rejection.
 *
 * The reason names the offending value so the user can correct it, and that
 * value is not always theirs: `decide_suggestion` validates a value stored
 * by someone else before applying it, so a refusal can carry repository text
 * into a reply the model reads as our own words. Sanitizing here rather than at
 * each call site keeps the fixed German prose out of the 120-character cap.
 */
function quote(value: string): string {
  return sanitizeText(value);
}

/**
 * Validate and normalise one property's values.
 *
 * Accepts a single value or an array and always answers with an array.
 * A rejection names the offending value, because the user has to be able to
 * correct it — "ungültiger Wert" tells them nothing.
 */
export function validateField(property: string, input: string | string[]): FieldValidation {
  const spec = WRITABLE_FIELDS[property];
  if (!spec) {
    return reject(
      `Das Feld „${quote(property)}“ kann über dieses Werkzeug nicht geschrieben werden.` +
        derivedFieldHint(property),
    );
  }

  const raw = (Array.isArray(input) ? input : [input]).map(v => String(v ?? '').trim());
  const values = raw.filter(v => v.length > 0);
  if (values.length === 0) {
    return reject(`Für „${spec.label}“ wurde kein Wert angegeben.`);
  }
  if (values.length > MAX_VALUES) {
    return reject(
      `„${spec.label}“ hat ${values.length} Werte — erlaubt sind höchstens ${MAX_VALUES}. ` +
        'Bitte auf die tatsächlich zutreffenden beschränken.',
    );
  }

  const max = MAX_LENGTH[property];
  if (max !== undefined) {
    const tooLong = values.find(v => v.length > max);
    if (tooLong !== undefined) {
      return reject(`„${spec.label}“ ist zu lang (${tooLong.length} Zeichen, erlaubt sind ${max}).`);
    }
  }

  if (property === writeProperty('license')) return licenceKeys(values);

  switch (property) {
    case 'ccm:wwwurl':
      return allHttpUrls(values, spec.label);
    case 'cclom:general_language':
      return languageCodes(values);
    case 'ccm:commonlicense_cc_version':
      return licenceVersions(values);
    case 'ccm:lifecyclecontributer_author':
      return { ok: true, values: values.map(v => (v.startsWith('BEGIN:VCARD') ? v : toVcard(v))) };
    default:
      break;
  }

  // A content type written to a property other than the one it is read from
  // draws from the editorial hierarchy the read property is derived from (WLO:
  // `new_lrt` → aggregated), with its own rules for shared labels and missing
  // aggregations.
  if (property === separateContentTypeWriteProperty()) return validateContentTypes(values);

  if (QUALITY_SCALE_FIELDS.includes(property)) {
    return scalePositions(values, property, spec.label);
  }

  const vocab = FIELD_VOCAB[property];
  if (vocab) {
    const resolved = vocabularyUris(values, vocab, spec.label, lookupNameOf(property, vocab));
    if (resolved.ok && vocab === 'qualityFinding') {
      const human = resolved.values.find(uri => HUMAN_VERDICTS.has(uri));
      if (human) {
        return reject(
          `„${spec.label}“ nimmt hier nur ein MASCHINELLES Prüfergebnis entgegen — `
          + '„Auffälligkeiten gefunden (Maschine)“, „keine Auffälligkeiten gefunden (Maschine)“ '
          + 'oder „ungeprüft“. Ein Ergebnis, das eine Person geprüft hat (manuell), trägt die '
          + 'Redaktion selbst ein; ein Modell kann nicht bezeugen, dass ein Mensch hingesehen hat.',
        );
      }
    }
    return resolved;
  }

  return { ok: true, values };
}

function allHttpUrls(values: string[], label: string): FieldValidation {
  for (const v of values) {
    let url: URL;
    try {
      url = new URL(v);
    } catch {
      return reject(`„${label}“: „${quote(v)}“ ist keine gültige URL. Erwartet wird eine http(s)-Adresse.`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return reject(`„${label}“: nur http- und https-Adressen sind erlaubt, „${quote(v)}“ ist keine.`);
    }
  }
  return { ok: true, values };
}

function languageCodes(values: string[]): FieldValidation {
  const out: string[] = [];
  for (const v of values) {
    if (!/^[a-z]{2}$/i.test(v)) {
      return reject(`„${quote(v)}“ ist kein Sprachcode nach ISO 639-1 (zwei Buchstaben, z. B. „de“ oder „en“).`);
    }
    out.push(v.toLowerCase());
  }
  return { ok: true, values: out };
}

function licenceKeys(values: string[]): FieldValidation {
  for (const v of values) {
    if (!LICENCE_KEYS.includes(v)) {
      return reject(
        `„${quote(v)}“ ist kein gültiger Lizenzschlüssel. Erlaubt sind unter anderem: ` +
          'CC_BY, CC_BY_SA, CC_BY_NC, CC_BY_NC_SA, CC_BY_ND, CC_0, PDM, COPYRIGHT_LICENSE, NONE.',
      );
    }
  }
  return { ok: true, values };
}

function licenceVersions(values: string[]): FieldValidation {
  for (const v of values) {
    if (!/^\d\.\d$/.test(v)) {
      return reject(`„${quote(v)}“ ist keine Lizenzversion. Erwartet wird z. B. „4.0“ oder „3.0“.`);
    }
  }
  return { ok: true, values };
}

/**
 * Resolve a position on an ordinal quality scale to the value the metadata set
 * declares for it.
 *
 * A caller may send the digit, the caption or the URI; what reaches the
 * repository is always the declared form, which differs per field (URI for six
 * scales, bare digit for `currentness`). A rejection lists the positions rather
 * than saying "invalid": the scale is short, and a curator who mistyped needs to
 * see what was available.
 */
function scalePositions(values: string[], property: string, label: string): FieldValidation {
  const out: string[] = [];
  for (const value of values) {
    const entry = scaleEntry(property, value);
    if (!entry) {
      const keys = scaleKeys(property);
      return reject(
        `„${quote(value)}“ ist keine Position der Skala „${label}“. `
        + `Erlaubt sind ${keys[0]} bis ${keys[keys.length - 1]} — `
        + 'oder die Beschriftung der Stufe. Alle Stufen: lookup_vocabulary mit '
        + 'vocabulary="qualityScale".',
      );
    }
    out.push(entry.id);
  }
  return { ok: true, values: out };
}

/**
 * The name `lookup_vocabulary` lists a written field's vocabulary under: the
 * dimension's own name (the content type's is `lrt`), else the table's.
 */
function lookupNameOf(property: string, table: VocabKey): string {
  const name = DIMENSIONS.find(n => dimension(n)?.property === property);
  if (!name) return table;
  return name === 'learningResourceType' ? 'lrt' : name;
}

/**
 * Resolve labels to vocabulary URIs and refuse anything the vocabulary does not
 * contain — including a well-formed URI from somewhere else. `resolveVocabMatch`
 * passes unknown `http…` inputs through, which is right for search (a filter
 * that matches nothing is harmless) and wrong for a write.
 *
 * A value is taken by its name, a listed alias or its URI only. The substring
 * guess a search lives with would store "Wirtschaft" as Agrarwirtschaft here,
 * and these fields REPLACE what a record carries. The guess is not thrown
 * away: it leads the candidates, and whoever asked chooses.
 */
function vocabularyUris(values: string[], vocab: VocabKey, label: string, lookupName: string): FieldValidation {
  const entries = listVocab(vocab);
  const known = new Set(entries.map(e => e.uri));
  // What may be OFFERED: for a quality finding never a human verdict — the
  // write refuses those, and a candidate is a promise that it will be taken.
  const offerable = vocab === 'qualityFinding' ? entries.filter(e => !HUMAN_VERDICTS.has(e.uri)) : entries;
  const out: string[] = [];
  const refused: RefusedValue[] = [];
  for (const v of values) {
    const hit = resolveVocabMatch(v, vocab);
    if (hit && hit.match !== 'fuzzy' && known.has(hit.value)) {
      out.push(hit.value);
      continue;
    }
    // Not for a quality finding: there the guess for "keine Auffälligkeiten
    // gefunden" is "Auffälligkeiten gefunden", its opposite.
    const guessed = hit?.match === 'fuzzy' && vocab !== 'qualityFinding' ? hit.value : undefined;
    refused.push({ value: v, suggestions: candidatesFor(v, offerable, guessed) });
  }
  if (refused.length > 0) {
    return {
      ok: false,
      reason: refused.map(r => `„${quote(r.value)}“ kommt im Vokabular für „${label}“ nicht vor.`
        + (r.suggestions.length ? ` Meintest du: ${r.suggestions.join(', ')}?` : lookupVocabularyHint(lookupName))).join(' '),
      refused,
    };
  }
  // Two spellings of one entry are one value.
  return { ok: true, values: [...new Set(out)] };
}

/** How many near entries a refusal names — enough to choose from, few enough to read. */
const MAX_CANDIDATES = 5;

/**
 * The entries to offer for a refused value, as LABELS, each entry once
 * whichever of its spellings was near. The search's guess leads, then what
 * `suggestEntries` finds.
 */
function candidatesFor(
  input: string,
  entries: ReadonlyArray<{ uri: string; label: string; aliases: string[] }>,
  guessedUri: string | undefined,
): string[] {
  const ranked = [
    ...entries.filter(e => e.uri === guessedUri),
    ...suggestEntries(input, entries),
  ];
  return [...new Set(ranked.map(e => e.label))].slice(0, MAX_CANDIDATES);
}

/**
 * Fill in the licence version when a CC BY-family key was chosen without one.
 * 4.0 is the current CC version and what new WLO records carry.
 *
 * CC0 is excluded deliberately: it exists only as 1.0, so defaulting it to 4.0
 * would state something untrue about the licence. It is left without a version
 * rather than guessed.
 */
export function applyLicenceDefaults(desired: Record<string, string[]>): Record<string, string[]> {
  const licence = writeProperty('license');
  const key = licence ? desired[licence]?.[0] : undefined;
  if (!key || !CC_VERSIONED.test(key)) return desired;
  if (desired['ccm:commonlicense_cc_version']?.length) return desired;
  return { ...desired, 'ccm:commonlicense_cc_version': ['4.0'] };
}
