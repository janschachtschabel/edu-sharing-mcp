/**
 * profile.ts – what a repository calls its metadata, as data.
 *
 * edu-sharing instances share their REST endpoints but not their metadata: the
 * same property (`ccm:taxonid`) holds OEH subject URIs on WirLernenOnline and
 * bare keys (`020` = Arbeitslehre) on a stock installation, and fields such as
 * `ccm:oeh_lrt_aggregated` exist on one and not the other. A profile names, per
 * subject DIMENSION (subject, educational level, content type, …), the property
 * that carries it, where its values and labels come from, and what the server
 * may do with it (filter, facet, write). A dimension the profile leaves out does
 * not exist on that instance.
 *
 * A profile is a JSON file and never code: it is checked by `profileSchema` and
 * the server refuses to start on one that does not pass. Built-in profiles live
 * in `profiles/<id>.json` at the repository root (beside `public/`, so the same
 * relative path works from `src/` and `dist/`); `PROFILE` selects one by id or
 * names a file path. A profile is read only when it is selected.
 *
 * What a profile can say about WRITING is a claim nobody can derive from the
 * metadata set: edu-sharing answers 200 to a write it discarded, and whether it
 * does depends on the set. `write: true` is therefore reserved for dimensions a
 * live test with read-back has confirmed against that metadata set.
 *
 * Leaf module: it imports nothing from this project except the logger, so every
 * config module may depend on it.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { log } from '../server/logger.js';

/** The subject dimensions a profile can map; the server knows no others. */
export const DIMENSIONS = [
  'discipline',
  'educationalContext',
  'userRole',
  'learningResourceType',
  'publisher',
  'license',
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** The vocabulary tables shipped with the server (`vocabs.ts`): neutral edu-sharing data only. */
const BUILTIN_TABLES = ['license'] as const;
export type BuiltinTable = (typeof BUILTIN_TABLES)[number];

/**
 * The curated label tables a profile may bring as data files. A dimension may
 * take its vocabulary from the first four; `qualityFinding` labels the quality
 * findings, `universitySubject` is display and suggestion only.
 */
export const LABEL_TABLES = ['discipline', 'educationalContext', 'userRole', 'lrt', 'qualityFinding', 'universitySubject'] as const;
export type LabelTable = (typeof LABEL_TABLES)[number];
const DIMENSION_TABLES = ['discipline', 'educationalContext', 'userRole', 'lrt'] as const;

/**
 * How `vocabs.ts` addresses a vocabulary: a built-in table, a label table the
 * profile brings, or a snapshot vocabulary as `snapshot:<property>`.
 */
export type VocabularyKey = BuiltinTable | LabelTable | `snapshot:${string}`;

/** A repository property name such as `ccm:taxonid` or `cclom:title`. */
const propertyName = z.string().regex(/^[a-z]+:[A-Za-z0-9_]+$/, 'kein Property-Name der Form präfix:name');

/**
 * Where a dimension's values and labels come from.
 *
 * `builtin`: a table shipped in `vocabs.ts` (licences). `table`: a curated
 * label table the profile brings as a data file (`vocabularyTables`) — aliases,
 * corrected labels (WLO: the OEH vocabularies). `snapshot`: the vocabulary the
 * instance's own metadata set declares for the property, captured by
 * `npm run generate:profile` into the profile's `vocabularySnapshot` file and
 * checked in, so the server needs no network to start and its behaviour does
 * not depend on whether the repository answered at boot.
 */
const vocabularySchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('builtin'), table: z.enum(BUILTIN_TABLES) }),
  z.strictObject({ source: z.literal('table'), table: z.enum(DIMENSION_TABLES) }),
  z.strictObject({ source: z.literal('snapshot') }),
]);

const dimensionSchema = z.strictObject({
  /** The property searched, filtered, faceted and displayed. */
  property: propertyName,
  /**
   * The property written, where it differs from the one read. WLO filters on the
   * repository-derived `ccm:oeh_lrt_aggregated` and writes the editorial
   * `ccm:oeh_lrt` it is derived from.
   */
  writeProperty: propertyName.optional(),
  /** Absent: free text, matched as given (the publisher on WLO). */
  vocabulary: vocabularySchema.optional(),
  filter: z.boolean(),
  facet: z.boolean(),
  write: z.boolean(),
});

/**
 * The quality aspects the server knows how to read and write. Like
 * `DIMENSIONS`, the list is fixed in code because each aspect carries its own
 * tool parameter and wording; the profile says which property holds it on an
 * instance, or leaves it out where the instance has no such field.
 */
export const QUALITY_ASPECTS = [
  'correctness',
  'copyrightLaw',
  'criminalLaw',
  'personalLaw',
  'protectionOfMinors',
  'didactics',
  'language',
  'medial',
  'neutralness',
  'transparentness',
  'dataPrivacy',
  'currentness',
  'login',
  'relevance',
] as const;
export type QualityAspect = (typeof QUALITY_ASPECTS)[number];

const qualityAspectSchema = z.strictObject({
  property: propertyName,
  /**
   * `finding`: a verdict from the findings vocabulary (who checked, and whether
   * anything was found). `scale`: a position on an ordinal scale the metadata
   * set declares (0–5, or 0–1 for a yes/no question).
   */
  kind: z.enum(['finding', 'scale']),
  /** Same rule as a dimension: `true` only after a live write with read-back. */
  write: z.boolean(),
});

/**
 * Where a collection's running text lives, and whether it may be written.
 * `content`: a CONTENT property (read and written through the repository's
 * property-content endpoint, absent from the metadata and the search index).
 * `property`: an ordinary property of the record — the store of instances
 * without that endpoint, and the fallback while texts have not moved. At least
 * one of the two is required.
 */
const collectionTextSchema = z.strictObject({
  content: propertyName.optional(),
  property: propertyName.optional(),
  write: z.boolean(),
}).refine(t => t.content !== undefined || t.property !== undefined, {
  message: 'content oder property muss angegeben sein',
});

/**
 * How a skill and a skill registry are recognised: both are ordinary records
 * whose `property` carries a marker value. Without this block the instance has
 * no skills.
 */
const skillsSchema = z.strictObject({
  property: propertyName,
  skillValue: z.string().min(1),
  registryValue: z.string().min(1),
});

export const profileSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'nur Kleinbuchstaben, Ziffern und -'),
  label: z.string().min(1),
  /** Path segment of `/search/v1/queries/-home-/<id>/…`; `MDS_ID` overrides it. */
  metadataSet: z.string().regex(/^[A-Za-z0-9_.-]+$/, 'nur Buchstaben, Ziffern, _ . -'),
  dimensions: z.partialRecord(z.enum(DIMENSIONS), dimensionSchema),
  /** Named sets of licence keys a caller may ask for as one (WLO: `OER`). */
  licenseGroups: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)).default({}),
  /**
   * The vocabulary snapshot file, relative to the profile file. Required as soon
   * as one dimension takes its vocabulary from `snapshot`.
   */
  vocabularySnapshot: z.string().min(1).optional(),
  /**
   * Tool texts this metadata set wants worded differently, keyed like the base
   * catalog (`<tool>.description`, `<tool>.param.<name>`, …). Applied as a text
   * layer at startup (`profile-texts.ts`), where unknown keys and placeholders
   * the base text lacks are refused; this module stays a leaf and only checks
   * the shape.
   */
  texts: z.record(z.string().min(1), z.string().min(1)).default({}),
  /**
   * Collection-level fields beyond title and description. `text`: an editorial
   * running text on a collection (WLO: the compendium text).
   */
  collections: z.strictObject({ text: collectionTextSchema.optional() }).default({}),
  /**
   * Data files beside the profile, relative to it: curated label tables, the
   * editorial content-type hierarchy a separately written content type draws
   * from (WLO: `new_lrt`), and the captions of the quality scales.
   */
  vocabularyTables: z.strictObject({
    ...Object.fromEntries(LABEL_TABLES.map(t => [t, z.string().min(1).optional()])) as Record<LabelTable, z.ZodOptional<z.ZodString>>,
    contentTypeHierarchy: z.string().min(1).optional(),
    qualityScales: z.string().min(1).optional(),
  }).default({}),
  /** Skill records and registries; absent where the instance has none. */
  skills: skillsSchema.optional(),
  /**
   * A directory beside the profile, relative to it, holding the instance's own
   * pages: a file there replaces the file of the same name under `public/`
   * (WLO: its launcher, `llms.txt`, the bookmarklet), and `skills/index.json`
   * lists the downloadable REST skills. Absent: the neutral pages only.
   */
  pages: z.string().min(1).optional(),
  /** The quality aspects the instance records, keyed by aspect. */
  quality: z.partialRecord(z.enum(QUALITY_ASPECTS), qualityAspectSchema).default({}),
  /**
   * Search criteria beyond the dimensions, each MEASURED against the metadata
   * set (one search: 200 or 400). `sourceUrl`: `ccm:wwwurl` is accepted as a
   * criterion, so a record can be found by its source address. Stock
   * `-default-` refuses it with 400 (measured 2026-12-08, two instances).
   */
  search: z.strictObject({ sourceUrl: z.boolean().optional() }).default({}),
});

/** One concept of a snapshot vocabulary: the stored value and its label. */
export interface VocabularyEntry {
  id: string;
  label: string;
}

/** The snapshot file `npm run generate:profile` writes beside a profile. */
export const vocabularySnapshotSchema = z.strictObject({
  /** The metadata set the vocabularies were read from; must match the profile's. */
  metadataSet: z.string().min(1),
  /** ISO date of the capture, so a reader can tell how old it is. */
  generated: z.string().min(1),
  vocabularies: z.record(propertyName, z.array(z.strictObject({ id: z.string().min(1), label: z.string() }))),
});
export type VocabularySnapshot = z.infer<typeof vocabularySnapshotSchema>;

/** One concept of a label table: `labels[0]` is the display form, the rest are aliases. */
const tableEntrySchema = z.strictObject({
  id: z.string().min(1),
  labels: z.array(z.string().min(1)).min(1),
  /** A quality verdict that states a PERSON checked; never written by this server. */
  human: z.literal(true).optional(),
});
export type TableEntry = z.infer<typeof tableEntrySchema>;

/** Provenance and the curation decisions behind a data file, for its reader. */
const fileHead = { source: z.string().min(1), notes: z.array(z.string()).default([]) };

const labelTableFileSchema = z.strictObject({ ...fileHead, entries: z.array(tableEntrySchema).min(1) });

/** One concept of the editorial content-type hierarchy. */
const hierarchyConceptSchema = z.strictObject({
  /** The value written. */
  uri: z.string().min(1),
  /** German prefLabel. */
  label: z.string().min(1),
  /** The aggregated concept the repository derives, or null where it derives none. */
  aggregatedUri: z.string().min(1).nullable(),
  /** Label of the parent concept — what tells two same-named concepts apart. */
  path: z.string(),
  /** German altLabels. */
  aliases: z.array(z.string()),
});
export type HierarchyConcept = z.infer<typeof hierarchyConceptSchema>;
const hierarchyFileSchema = z.strictObject({ ...fileHead, concepts: z.array(hierarchyConceptSchema).min(1) });

/** One position of an ordinal scale: the value as declared, and its caption. */
const scaleValueSchema = z.strictObject({ id: z.string().min(1), caption: z.string() });
export type ScaleValue = z.infer<typeof scaleValueSchema>;
const scalesFileSchema = z.strictObject({
  ...fileHead,
  scales: z.array(z.strictObject({ property: propertyName, positions: z.record(z.string(), scaleValueSchema) })).min(1),
});

/** A validated profile, with its snapshot vocabularies and data files loaded (empty without them). */
export type Profile = z.infer<typeof profileSchema> & {
  vocabularies: Record<string, VocabularyEntry[]>;
  tables: Partial<Record<LabelTable, TableEntry[]>>;
  contentTypeHierarchy: HierarchyConcept[];
  /** property → (value segment → declared value and caption). */
  qualityScales: Record<string, Record<string, ScaleValue>>;
  /** `pages`, resolved to an absolute directory; absent without one. */
  pagesDir?: string;
};
export type DimensionSpec = z.infer<typeof dimensionSchema>;
export type QualityAspectSpec = z.infer<typeof qualityAspectSchema>;

/**
 * The profile used when `PROFILE` is unset: what a stock edu-sharing offers.
 * An instance with its own metadata set (WirLernenOnline: `PROFILE=wlo`) names
 * its profile explicitly.
 */
export const DEFAULT_PROFILE_ID = 'edu-sharing-default';

/** Where the built-in profiles live, resolved from this module's location. */
export const BUILTIN_PROFILE_DIR: string = fileURLToPath(new URL('../../profiles/', import.meta.url));

/** Ids of the profiles shipped in `dir`, sorted. Empty when the folder is missing. */
export function builtinProfileIds(dir: string = BUILTIN_PROFILE_DIR): string[] {
  try {
    return readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(f => f.slice(0, -'.json'.length))
      .sort();
  } catch {
    return [];
  }
}

/**
 * What a `PROFILE` value names: a built-in id (a bare lowercase word) or a file
 * path (anything else). Blank selects the default. Pure for testability.
 */
export function resolveProfileSource(
  raw: string | undefined,
): { kind: 'builtin'; id: string } | { kind: 'file'; path: string } {
  const v = (raw ?? '').trim();
  if (!v) return { kind: 'builtin', id: DEFAULT_PROFILE_ID };
  if (/^[a-z0-9][a-z0-9-]*$/.test(v)) return { kind: 'builtin', id: v };
  return { kind: 'file', path: v };
}

/**
 * Validates parsed JSON as a profile. Throws with every problem named by its
 * path, because an operator fixes a file from that message and nothing else.
 */
export function parseProfile(raw: unknown, origin: string): Profile {
  const result = profileSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map(i => `${i.path.length ? i.path.join('.') : '(Wurzel)'}: ${i.message}`)
      .join('; ');
    throw new Error(`Profil ${origin} ist ungültig: ${problems}`);
  }
  const profile = result.data;
  for (const [dimension, spec] of Object.entries(profile.dimensions)) {
    if (spec?.writeProperty && !spec.write) {
      throw new Error(
        `Profil ${origin} ist ungültig: dimensions.${dimension}.writeProperty ist gesetzt, write aber false`,
      );
    }
  }
  if (snapshotProperties(profile).length && !profile.vocabularySnapshot) {
    throw new Error(
      `Profil ${origin} ist ungültig: eine Dimension nutzt "source": "snapshot", aber vocabularySnapshot fehlt`,
    );
  }
  for (const [dimension, spec] of Object.entries(profile.dimensions)) {
    const vocabulary = spec?.vocabulary;
    if (vocabulary?.source === 'table' && !profile.vocabularyTables[vocabulary.table]) {
      throw new Error(
        `Profil ${origin} ist ungültig: dimensions.${dimension} nutzt die Tabelle "${vocabulary.table}", `
          + `aber vocabularyTables.${vocabulary.table} fehlt`,
      );
    }
  }
  return { ...profile, vocabularies: {}, tables: {}, contentTypeHierarchy: [], qualityScales: {} };
}

/** The properties whose vocabulary comes from the snapshot. */
function snapshotProperties(profile: z.infer<typeof profileSchema>): string[] {
  return Object.values(profile.dimensions).flatMap(spec =>
    spec?.vocabulary?.source === 'snapshot' ? [spec.property] : [],
  );
}

/**
 * Reads the snapshot a profile names and checks it belongs to it: same
 * metadata set, and a vocabulary for every property that takes one from it.
 * A snapshot of another set would label one instance's values with another's.
 */
export function loadVocabularySnapshot(profile: Profile, profilePath: string, origin: string): Profile {
  const properties = snapshotProperties(profile);
  if (!properties.length || !profile.vocabularySnapshot) return profile;
  const path = resolve(dirname(profilePath), profile.vocabularySnapshot);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(
      `Vokabular-Schnappschuss ${path} zu Profil ${origin} ist nicht lesbar: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  const result = vocabularySnapshotSchema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map(i => `${i.path.join('.') || '(Wurzel)'}: ${i.message}`).join('; ');
    throw new Error(`Vokabular-Schnappschuss ${path} ist ungültig: ${problems}`);
  }
  const snapshot = result.data;
  if (snapshot.metadataSet !== profile.metadataSet) {
    throw new Error(
      `Vokabular-Schnappschuss ${path} stammt aus Metadatensatz "${snapshot.metadataSet}", `
        + `Profil ${origin} nutzt "${profile.metadataSet}"`,
    );
  }
  const missing = properties.filter(p => !snapshot.vocabularies[p]?.length);
  if (missing.length) {
    throw new Error(`Vokabular-Schnappschuss ${path} enthält kein Vokabular für ${missing.join(', ')}`);
  }
  return { ...profile, vocabularies: snapshot.vocabularies };
}

/**
 * Reads and validates the profile a `PROFILE` value names. Throws on an unknown
 * id, an unreadable file, broken JSON or a profile that does not validate — the
 * caller decides how loudly. `dir` and `cwd` exist for tests.
 */
export function loadProfile(
  raw: string | undefined,
  dir: string = BUILTIN_PROFILE_DIR,
  cwd: string = process.cwd(),
): Profile {
  const source = resolveProfileSource(raw);
  let path: string;
  let origin: string;
  if (source.kind === 'builtin') {
    const known = builtinProfileIds(dir);
    if (!known.includes(source.id)) {
      throw new Error(
        `PROFILE=${source.id} ist kein eingebautes Profil (vorhanden: ${known.join(', ') || 'keines'}). `
          + 'Eine eigene Profildatei wird mit ihrem Pfad angegeben, z. B. PROFILE=./mein-profil.json.',
      );
    }
    path = join(dir, `${source.id}.json`);
    origin = `"${source.id}"`;
  } else {
    path = isAbsolute(source.path) ? source.path : resolve(cwd, source.path);
    origin = path;
  }

  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new Error(`Profil ${origin} ist nicht lesbar: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new Error(`Profil ${origin} ist kein gültiges JSON: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  const profile = parseProfile(json, origin);
  if (source.kind === 'builtin' && profile.id !== source.id) {
    throw new Error(`Profil ${origin} trägt die id "${profile.id}"; Dateiname und id müssen übereinstimmen`);
  }
  const loaded = loadVocabularyTables(loadVocabularySnapshot(profile, path, origin), path, origin);
  return profile.pages ? { ...loaded, pagesDir: resolvePagesDir(profile.pages, path, origin) } : loaded;
}

/** The profile's page directory as an absolute path; one that is named and missing stops the profile. */
function resolvePagesDir(pages: string, profilePath: string, origin: string): string {
  const dir = resolve(dirname(profilePath), pages);
  let isDir = false;
  try {
    isDir = statSync(dir).isDirectory();
  } catch { /* reported below */ }
  if (!isDir) throw new Error(`Profil ${origin}: pages "${pages}" ist kein Verzeichnis (${dir})`);
  return dir;
}

/** Reads and validates one data file a profile names, relative to the profile file. */
function readDataFile<T>(schema: z.ZodType<T>, profilePath: string, file: string, origin: string): T {
  const path = resolve(dirname(profilePath), file);
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(
      `Datei ${path} zu Profil ${origin} ist nicht lesbar: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map(i => `${i.path.join('.') || '(Wurzel)'}: ${i.message}`).join('; ');
    throw new Error(`Datei ${path} zu Profil ${origin} ist ungültig: ${problems}`);
  }
  return result.data;
}

/**
 * Loads the data files `vocabularyTables` names. A file that is named and does
 * not load stops the profile: a table that silently came back empty would
 * leave every filter on that dimension unresolved with nothing saying why.
 */
export function loadVocabularyTables(profile: Profile, profilePath: string, origin: string): Profile {
  const files = profile.vocabularyTables;
  const tables: Profile['tables'] = {};
  for (const name of LABEL_TABLES) {
    const file = files[name];
    if (file) tables[name] = readDataFile(labelTableFileSchema, profilePath, file, origin).entries;
  }
  const contentTypeHierarchy = files.contentTypeHierarchy
    ? readDataFile(hierarchyFileSchema, profilePath, files.contentTypeHierarchy, origin).concepts
    : [];
  const qualityScales = files.qualityScales
    ? Object.fromEntries(readDataFile(scalesFileSchema, profilePath, files.qualityScales, origin)
      .scales.map(s => [s.property, s.positions]))
    : {};
  return { ...profile, tables, contentTypeHierarchy, qualityScales };
}

/** A profile with no dimensions; only ever in place while startup is being refused. */
const EMPTY_PROFILE: Profile = {
  id: 'none',
  label: 'no profile loaded',
  metadataSet: '-default-',
  dimensions: {},
  licenseGroups: {},
  texts: {},
  collections: {},
  quality: {},
  search: {},
  vocabularyTables: {},
  vocabularies: {},
  tables: {},
  contentTypeHierarchy: [],
  qualityScales: {},
};

/**
 * The outcome of loading the configured profile once, at module load.
 *
 * A broken profile must stop the server, not fall back to some other profile:
 * the fallback would serve one instance's field names against another. Module
 * load cannot exit cleanly, though — every module that imports this would crash
 * with a stack trace instead of a message — so the failure is RECORDED here and
 * `requireProfile()`, called first by both entry points, turns it into the
 * refusal. Until then `PROFILE` holds the built-in default so the modules that
 * read it at load still evaluate; nothing is ever served with it, because the
 * process exits before a transport connects.
 */
const loaded: { profile: Profile; error?: string } = (() => {
  try {
    return { profile: loadProfile(process.env['PROFILE']) };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    try {
      return { profile: loadProfile(undefined), error };
    } catch {
      // The default is broken too (a checkout without `profiles/`). The
      // placeholder knows no dimension; it only lets the modules evaluate so
      // `requireProfile` can report the first error.
      return { profile: EMPTY_PROFILE, error };
    }
  }
})();

/** The active profile. See `loaded` for why it is never a silent fallback. */
export const PROFILE: Profile = loaded.profile;

/**
 * Throws when the configured profile could not be loaded. Called first by the
 * entry points, beside `requireRepositoryUrl`, so the server refuses to start
 * with the reason instead of serving another instance's field names.
 */
export function requireProfile(): Profile {
  if (loaded.error) throw new Error(loaded.error);
  log.info('profile', { id: PROFILE.id, metadataSet: PROFILE.metadataSet });
  return PROFILE;
}

/** The dimension's spec in the active profile, or `undefined` where it does not exist. */
export function dimension(name: Dimension, profile: Profile = PROFILE): DimensionSpec | undefined {
  return profile.dimensions[name];
}

/**
 * The property a dimension is FILTERED on, or `undefined` where the profile
 * does not let callers filter by it (absent, or `filter: false`).
 */
export function filterProperty(name: Dimension, profile: Profile = PROFILE): string | undefined {
  const spec = profile.dimensions[name];
  return spec?.filter ? spec.property : undefined;
}

/** The vocabulary table that labels a dimension's values, or `undefined` for free text. */
export function vocabTable(name: Dimension, profile: Profile = PROFILE): VocabularyKey | undefined {
  const vocabulary = profile.dimensions[name]?.vocabulary;
  if (!vocabulary) return undefined;
  return vocabulary.source === 'snapshot' ? `snapshot:${profile.dimensions[name]!.property}` : vocabulary.table;
}

/** The snapshot vocabulary of `property` in the active profile; empty when it has none. */
export function snapshotVocabulary(property: string, profile: Profile = PROFILE): VocabularyEntry[] {
  return profile.vocabularies[property] ?? [];
}

/** The dimensions the profile offers as facets, in `DIMENSIONS` order, with their property. */
export function facetDimensions(profile: Profile = PROFILE): Array<{ name: Dimension; property: string }> {
  return DIMENSIONS.flatMap(name => {
    const spec = profile.dimensions[name];
    return spec?.facet ? [{ name, property: spec.property }] : [];
  });
}

/**
 * The property a dimension is WRITTEN to, or `undefined` where the profile does
 * not let it be written. `writeProperty` where the profile separates the two.
 */
export function writeProperty(name: Dimension, profile: Profile = PROFILE): string | undefined {
  const spec = profile.dimensions[name];
  return spec?.write ? spec.writeProperty ?? spec.property : undefined;
}

/**
 * The writable dimensions whose written value comes from their vocabulary,
 * with that property and table. Excluded: the licence (bare keys with their
 * own rules) and a dimension written to a property other than the one it is
 * read from — the table labels the READ property, and the written one may draw
 * from another vocabulary (WLO: `ccm:oeh_lrt`, a 220-concept hierarchy, beside
 * the flat aggregated table).
 */
export function writableVocabularies(profile: Profile = PROFILE): Array<{ property: string; table: VocabularyKey }> {
  return DIMENSIONS.flatMap(name => {
    const spec = profile.dimensions[name];
    const table = vocabTable(name, profile);
    if (!spec?.write || !table || name === 'license' || spec.writeProperty) return [];
    return [{ property: spec.property, table }];
  });
}


/**
 * The ordinary property that holds a collection's running text (WLO:
 * `ccm:oeh_collection_compendium_text`), or `undefined` where the profile names
 * none. It is the only store an instance without the content endpoint has.
 */
export function collectionTextProperty(profile: Profile = PROFILE): string | undefined {
  return profile.collections.text?.property;
}

/** The content property that holds a collection's running text, or `undefined` where the profile names none. */
export function collectionTextContent(profile: Profile = PROFILE): string | undefined {
  return profile.collections.text?.content;
}

/**
 * The aspect a record carries once something has been written to its content
 * properties. The only free hint that a collection MAY have a text in the
 * content store: the text itself is neither in the metadata nor in the search
 * index, and the aspect stays after a text is removed, so it proves nothing.
 */
export const CONTENT_STORE_ASPECT = 'ccm:ai_data';

/** Whether the profile names a collection running text in any store. */
export function collectionTextConfigured(profile: Profile = PROFILE): boolean {
  return profile.collections.text !== undefined;
}

/** Whether the profile names a collection running text in any store AND lets it be written. */
export function collectionTextWritable(profile: Profile = PROFILE): boolean {
  return profile.collections.text?.write === true;
}

/**
 * The collection running text a property bag carries, or `undefined` where it
 * carries none or the instance has no such field.
 */
export function collectionTextOf(
  props: Record<string, string[]> | undefined,
  profile: Profile = PROFILE,
): string | undefined {
  const property = collectionTextProperty(profile);
  return property ? props?.[property]?.[0] : undefined;
}

/** The ordinary collection running-text property, where the profile lets it be written. */
export function collectionTextWriteProperty(profile: Profile = PROFILE): string | undefined {
  const text = profile.collections.text;
  return text?.write ? text.property : undefined;
}

/** The collection running-text content property, where the profile lets it be written. */
export function collectionTextContentWriteProperty(profile: Profile = PROFILE): string | undefined {
  const text = profile.collections.text;
  return text?.write ? text.content : undefined;
}

/** How skills and registries are marked, or `undefined` where the instance has none. */
export function skillMarker(profile: Profile = PROFILE): z.infer<typeof skillsSchema> | undefined {
  return profile.skills;
}

/** Whether the metadata set accepts a record's source address as a search criterion. */
export function sourceUrlSearchable(profile: Profile = PROFILE): boolean {
  return profile.search.sourceUrl === true;
}

/** The spec of one quality aspect, or `undefined` where the instance does not record it. */
export function qualityAspect(name: QualityAspect, profile: Profile = PROFILE): QualityAspectSpec | undefined {
  return profile.quality[name];
}

/** The recorded quality aspects in `QUALITY_ASPECTS` order, with their spec. */
export function qualityAspects(profile: Profile = PROFILE): Array<{ name: QualityAspect } & QualityAspectSpec> {
  return QUALITY_ASPECTS.flatMap(name => {
    const spec = profile.quality[name];
    return spec ? [{ name, ...spec }] : [];
  });
}

/**
 * The quality verdicts that state a PERSON checked (`"human": true` in the
 * findings table). Listed so the write path can refuse them by value.
 */
export function humanVerdicts(profile: Profile = PROFILE): string[] {
  return (profile.tables.qualityFinding ?? []).filter(e => e.human).map(e => e.id);
}
