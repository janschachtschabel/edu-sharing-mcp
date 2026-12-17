# Metadata profiles

edu-sharing instances share their REST endpoints but not their metadata. The same
property can mean something different from one instance to the next, and a field
one instance relies on may not exist on another. A **profile** records, as data,
how one instance names its metadata. Every tool reads its field names from the
active profile instead of naming them itself.

This document covers four things:

- what a profile contains;
- how the tools change with the profile;
- how to create a profile for a new instance;
- how to write code that respects the profile.

## Why a profile is needed

Measured on a stock edu-sharing 12.0 (metadata set `-default-`) and on
WirLernenOnline (`mds_oeh`), 2026-12-03:

| | WirLernenOnline (`mds_oeh`) | stock edu-sharing (`-default-`) |
|---|---|---|
| Subject | `ccm:taxonid`, OEH URIs (`…/discipline/380`), **filterable** | **same property**, different keys (`020` = Arbeitslehre), **not filterable**, writable |
| Educational level | `ccm:educationalcontext`, OEH URIs, filterable | same property, keys like `primary school`, **not filterable**, writable |
| Content type | `ccm:oeh_lrt_aggregated` (read), `ccm:oeh_lrt` (write) | `ccm:educationallearningresourcetype`, filterable, writable |
| Target group | `ccm:educationalintendedenduserrole` | in the content model, but no vocabulary and not filterable |
| Publisher | `ccm:oeh_publisher_combined` (free text) | none (a write answers `400`) |
| Licence | `ccm:commonlicense_key` | `ccm:commonlicense_key`, filterable, writable |

Writable on `-default-` means: written with `PUT …/metadata?obeyMds=false` and read
back as the stored vocabulary id, with the repository's own `_DISPLAYNAME`
(measured 2026-12-03). The quality fields (`ccm:oeh_quality_*`) do not exist there;
a write answers `400`.

Two lessons follow from this table:

- **The same field name does not mean the same vocabulary.** A profile that only
  renames fields is not enough.
- **A labelled field is not necessarily filterable.** A field can be declared in
  the metadata set and still be refused as a search criterion.

Which criteria a search accepts is set by the metadata set's `ngsearch` query. The
REST API does not expose that query, so filterability has to be **measured**.

## Built-in profiles

| Id | For | Notes |
|---|---|---|
| `edu-sharing-default` | a stock edu-sharing (`-default-`). **Default when `PROFILE` is unset.** | Subject and level are shown but not filterable. Content type and licence are filterable. No target group, no publisher. The four dimensions it declares (subject, level, content type, licence) are marked `write: true`; the live read-back that justifies that is described under [Writing](#writing). |
| `wlo` | WirLernenOnline, staging and production (`mds_oeh`) | All six dimensions, with curated vocabulary tables. Writable as verified against staging. |

Select one with `PROFILE=<id>`, or point `PROFILE` at your own file
(`PROFILE=./profiles/my-instance.json`). **A WirLernenOnline deployment must set
`PROFILE=wlo`.** Without it, the server treats the repository as a stock
edu-sharing.

`MDS_ID` still overrides the profile's metadata set. Only use it for an instance
that has the profile's field layout under a different set name.

### What happens at startup

- **The profile is loaded and validated** (schema, snapshot file, metadata set of
  the snapshot). If any of these checks fails, the server refuses to start. The
  log names the problem by its path, for example
  `dimensions.discipline.property: …`. The server never falls back to another
  profile, because that would serve one instance's field names against another.
- **The log line `profile` names the profile in use**, with `id` and
  `metadataSet`.
- **The vocabulary snapshot is compared with the live metadata set once,** in
  the background, if the profile has a snapshot. Differences are logged as a
  warning: new values, values that are gone, and changed labels. The warning
  includes the command that regenerates the snapshot. **The snapshot stays in
  effect regardless.** An unreachable repository is a warning too, never a
  startup failure.

## The profile file

```json
{
  "id": "edu-sharing-default",
  "label": "edu-sharing (Standard-Metadatensatz)",
  "metadataSet": "-default-",
  "dimensions": {
    "discipline": {
      "property": "ccm:taxonid",
      "vocabulary": { "source": "snapshot" },
      "filter": false, "facet": false, "write": true
    },
    "learningResourceType": {
      "property": "ccm:educationallearningresourcetype",
      "vocabulary": { "source": "snapshot" },
      "filter": true, "facet": true, "write": true
    },
    "license": {
      "property": "ccm:commonlicense_key",
      "vocabulary": { "source": "builtin", "table": "license" },
      "filter": true, "facet": false, "write": true
    }
  },
  "licenseGroups": { "OER": ["CC_0", "PDM", "CC_BY", "CC_BY_SA"] },
  "vocabularySnapshot": "vocabularies/edu-sharing-default.json"
}
```

### Top-level fields

| Field | Meaning |
|---|---|
| `id` | Lowercase letters, digits and `-`. For a built-in profile, it must equal the file name. |
| `label` | A human-readable name for logs. |
| `metadataSet` | The metadata set the search endpoints use (`/search/v1/queries/-home-/<set>/…`). |
| `dimensions` | Which subject dimensions the instance has; see below. A dimension that is left out **does not exist** on this instance. |
| `licenseGroups` | Named sets of licence keys that a caller can ask for by the group name (`"OER"`). `oer`, `freie Lizenz` and similar words also select the group named `OER`. Optional. |
| `vocabularySnapshot` | The snapshot file, relative to the profile file. Required as soon as one dimension uses `"source": "snapshot"`. |
| `texts` | Tool texts worded for this metadata set, keyed like the tool text catalog: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>` (the keys are in `src/tools/<category>/<module>.texts.ts`). Optional. See [Rewording tool texts](#rewording-tool-texts). |
| `vocabularyTables` | Data files beside the profile, relative to it: curated label tables (`discipline`, `educationalContext`, `userRole`, `lrt`, `qualityFinding`, `universitySubject`), the content-type hierarchy a separately written content type draws from (`contentTypeHierarchy`) and the captions of the quality scales (`qualityScales`). Optional. See [Data files](#data-files). |
| `collections` | Collection fields beyond title and description. `text: {content?, property?, write}` names where an editorial running text on a collection lives (WLO: the compendium, `ccm:ai_compendium` in the content store and `ccm:oeh_collection_compendium_text` as the ordinary property). Optional; without it the instance has no collection text. See [Optional capabilities](#optional-capabilities). |
| `skills` | How skills and skill registries are recognised: `{property, skillValue, registryValue}`. Optional; without it the instance has no skills. |
| `quality` | The quality aspects the instance records, keyed by aspect. Optional; without it no quality field is read or written. |
| `search` | Search criteria beyond the dimensions, each measured. `sourceUrl: true`: `ccm:wwwurl` is accepted as a criterion. Optional; without it there is no lookup by source address. See [Optional capabilities](#optional-capabilities). |
| `pages` | A directory beside the profile with the instance's own pages. Optional; see [Instance pages](#instance-pages). |

Unknown keys are refused at every level. This way, a typo like `"filtr"` cannot be
read as "not filterable".

### Dimensions

The server knows exactly six: `discipline`, `educationalContext`, `userRole`,
`learningResourceType`, `publisher`, `license`.

| Field | Meaning |
|---|---|
| `property` | The property that is read, filtered, faceted and displayed. |
| `writeProperty` | The property that is written, where it differs from the one read. Only allowed with `write: true`. On WLO, the content type is read from `ccm:oeh_lrt_aggregated`, which the repository derives from `ccm:oeh_lrt`, and is written to `ccm:oeh_lrt`. |
| `vocabulary` | `{"source": "builtin", "table": "license"}` uses the licence table shipped in `src/vocabs/vocabs.ts`, the only curated table the server carries. `{"source": "table", "table": …}` uses a curated label table the profile brings as a data file (`discipline`, `educationalContext`, `userRole`, `lrt`; named under `vocabularyTables`), with aliases and corrected labels. `{"source": "snapshot"}` uses the instance's own declared values from the snapshot file. Omit it for free text (the WLO publisher). |
| `filter` | Whether the search accepts the property as a criterion. **Measured, not assumed:** see [Creating a profile](#creating-a-profile-for-a-new-instance). |
| `facet` | Whether `includeFacets` counts hits per value. Only useful together with `filter`, because a facet offers a narrowing someone has to be able to apply. |
| `write` | Whether the write tools may set the property. Only set `true` after a live test with read-back; see [Writing](#writing). |

### Optional capabilities

Four blocks describe capabilities only some instances have. A block that is left
out means the instance has no such capability: nothing is read, nothing can be
written, and no request asks the repository for a property it does not have.

**`collections.text`** — an editorial running text on a collection.

```json
"collections": { "text": { "content": "ccm:ai_compendium", "property": "ccm:oeh_collection_compendium_text", "write": true } }
```

The two keys name two stores, and at least one is required. `content` is a
CONTENT property: edu-sharing 12.0 reads and writes it through
`GET`/`PUT …/node/v1/nodes/-home-/{id}/property/content?property=…` (plain
text, UTF-8). It is not in the node's metadata and not in the search index, and
the repository answers "no text" with an empty 200. `property` is an ordinary
property of the record: the store of an instance without that endpoint, and the
fallback while texts have not moved. The server does not need to be told which
the instance has — it probes the endpoint once per process (a read of
`…/property/content?property=cm:title` on a node that does not exist: 400 where
the endpoint exists, 404 where it does not; anything else counts as "not
available" for that call and is asked again). Reading prefers a non-empty
content text and falls back to the ordinary property; writing goes to the
content store where the endpoint exists and to the ordinary property otherwise;
removing clears both. A profile with only `property` behaves as before and never
asks the content endpoint.

`write` follows the same rule as a dimension: `true` only after a live write with
read-back against that metadata set. The ordinary property is written through the
node's property endpoint, because a metadata set need not declare it.

**`search.sourceUrl`** — the metadata set accepts `ccm:wwwurl` as a search
criterion, so a record can be found by its source address. Set it only after one
measured search answers 200: stock `-default-` answers 400 (measured
2026-12-08). It registers `find_content_by_url`; without it the create path's
duplicate check by address degrades to "no evidence" and logs that.

```json
"search": { "sourceUrl": true }
```

**`skills`** — a skill is an ordinary record whose `property` carries
`skillValue`; a skill registry carries `registryValue`. Use full vocabulary URIs
where the property is vocabulary-backed: on WLO the short form is not indexed.
Skill and registry need different values.

```json
"skills": {
  "property": "ccm:oeh_extendedType",
  "skillValue": "http://w3id.org/openeduhub/vocabs/contentTypes/ai_skill",
  "registryValue": "http://w3id.org/openeduhub/vocabs/contentTypes/ai_prompt"
}
```

**`quality`** — the server knows fourteen quality aspects, each with its own tool
parameter and wording: `correctness`, `copyrightLaw`, `criminalLaw`,
`personalLaw`, `protectionOfMinors`, `didactics`, `language`, `medial`,
`neutralness`, `transparentness`, `dataPrivacy`, `currentness`, `login`,
`relevance`. The profile names the property for each one it records:

| Field | Meaning |
|---|---|
| `property` | The property holding the aspect. |
| `kind` | `finding`: a verdict from the findings vocabulary (who checked, and whether anything was found); the write tools accept only a machine verdict. `scale`: a position on an ordinal scale the metadata set declares (0–5, or 0–1 for a yes/no question). |
| `write` | As for a dimension: `true` only after a live write with read-back. |

An aspect the profile leaves out, or does not let be written, has its
`quality<Aspect>` parameter hidden from `create_content`, `update_content` and
`suggest_metadata`.

**What a missing block removes from the tool surface.** A tool that could only
answer "not available here" is not listed, and an optional parameter that
switches on something the instance cannot do is hidden (a value sent anyway is
still accepted and has no effect). The rule is one table in
`src/server/capabilities.ts`:

| Capability | Tools | Parameters | REST |
|---|---|---|---|
| `skills` | `search_skill` / `get_skill_for_task`, `get_skill`, `get_skill_registry` | `includeSkillRegistry`, `skillContext` | |
| `collections.text` | `get_collection_text` | `includeCompendium` | `/api/compendium` |
| `collections.text.write` | `update_collection_text` | | |
| dimension `publisher` | `lookup_publishers` | | |

Without `skills`, the skill-registry cache neither starts nor looks anything up
per request, and no answer points at the registry tool. Three capabilities come from
the deployment rather than the profile: `get_url_text` is listed only when
`TEXT_EXTRACTION_URL` is set, `includeWikipedia` and `/api/wikipedia` go
away together with `get_wikipedia_summary` when `DISABLED_TOOLS` names it, and
`start_flow`, `list_flows`, `flow_status` and `cancel_flow` (`bapiFlows`) are
listed only when `BAPI_FLOWS` names at least one flow — a repository runs its
b-api proxy or not, and which flows a person may start is the operator's call.
`lookup_vocabulary` offers only the vocabularies the instance can list:
licences and topic-page target groups always, each dimension with a vocabulary,
and the university subjects and quality vocabularies where the profile brings them.

### Instance pages

`pages` names a directory beside the profile, relative to it (WLO: `pages/wlo`). A
file there replaces the file of the same name under `public/`, so an instance ships
its own start page without touching the neutral one:

| File | Served at | Without it |
|---|---|---|
| `launcher.html` | `/`, `/launcher.html` | the neutral start page from `public/` |
| `llms.txt` | `/llms.txt` | the neutral description from `public/` |
| `bookmarklet.md` | `/bookmarklet.md` | 404 (the core has none) |
| `skills/index.json` + the Markdown files it names | `/api/skills`, `/api/skills/<id>` | both routes answer 404 |

The REST skills are instructions an instance writes about its own REST API, not
the repository's skill records (those follow the `skills` block). The index is
`{"skills": [{"id", "name", "description", "file"}]}`; `file` is a bare name in
`skills/`. A directory that is named and missing stops the server; an index that
does not parse is logged and the two routes stay absent.

Every served page may carry `{{REPOSITORY_NAME}}`, filled from the deployment's
`REPOSITORY_NAME` (escaped in HTML). The access-key pages (`/auth`,
`/auth-revoke.html`, the OAuth consent page) exist once, in `public/`, and name the
repository only through that placeholder.

### Data files

A profile can bring the vocabularies its instance curates as JSON files beside
it (WLO: `profiles/vocabularies/wlo/`). The server itself ships only neutral
edu-sharing tables: licence keys and the topic-page target groups. A file that
is named and does not load stops the server, because an empty table would leave
every filter on that dimension unresolved with nothing saying why.

Every file has a `source` (where the data comes from) and `notes` (the curation
decisions behind it, for the next person to edit it), then its data, one entry
per line so a change diffs as the entries that changed:

| Key | Shape | Used for |
|---|---|---|
| `discipline`, `educationalContext`, `userRole`, `lrt` | `entries: [{id, labels}]`; `labels[0]` is the display form, the rest are aliases | Filter input, labels for facets and results, `lookup_vocabulary` |
| `qualityFinding` | as above, plus `"human": true` on a verdict that states a person checked | Labels of the quality findings; the write path refuses the `human` verdicts |
| `universitySubject` | as above, one label each | Display and suggestion only; never resolves a filter input, because many labels equal school subjects |
| `contentTypeHierarchy` | `concepts: [{uri, label, aggregatedUri, path, aliases}]` | Writing a content type to a separate `writeProperty` (WLO: `new_lrt` → `ccm:oeh_lrt`) |
| `qualityScales` | `scales: [{property, positions: {<segment>: {id, caption}}}]` | Captions of scale positions, and the declared form a write sends |

Two files are generated and must not be edited by hand:
`npm run generate:lrt-vocab` writes the WLO hierarchy from the published SKOS
vocabulary, and `npm run generate:quality-scales` writes the active profile's
scales from the metadata set. The label tables are curated by hand;
`npm run sync:vocabs` (with the profile set) compares them with the repository
and only reports.

### The snapshot file

Written by `npm run generate:profile`. It contains one concept per line, so a
regenerated snapshot diffs as the changed values:

```json
{
  "metadataSet": "-default-",
  "generated": "2026-12-03",
  "vocabularies": {
    "ccm:taxonid": [
      {"id":"020","label":"Arbeitslehre"},
      …
```

The snapshot must come from the profile's metadata set. It must also contain a
vocabulary for every snapshot dimension. A snapshot of another set would label
one instance's values with another instance's captions, so the server refuses to
start with it.

### Rewording tool texts

`texts` replaces single tool texts without touching code, for example example media
or a dimension's name that only fit this metadata set:

```json
"texts": {
  "search_content.param.learningResourceType": "Content type, e.g. \"Übung\", \"Abbildung\" or \"interaktives Material\".",
  "get_content_text.param.maxChars": "At most {maxChars} characters."
}
```

- The keys are those of the base catalog (`src/tools/<category>/<module>.texts.ts`); a text you
  leave out keeps its base wording.
- A `{placeholder}` may be moved or dropped, but only placeholders the base text has
  may be used, because the tool fills in no others.
- The texts are applied once at startup, after the profile loads and before the first
  server is created (`src/profile/profile-texts.ts`). An unknown key, an empty text or
  a foreign placeholder stops the server with the profile named.
- Several tool descriptions are built from the profile already (offered filters,
  hidden parameters). A text in `texts` replaces the base text that construction
  starts from; placeholders it fills keep working.
- Texts that belong to one instance rather than to its metadata set (its name, a
  local contact) come from the deployment instead (`REPOSITORY_NAME`, …).
- The server instructions are not part of the catalog and cannot be reworded here.

The WLO profile (`profiles/wlo.json`) is the worked example. It rewords the
content-type parameters of `search_content`, `search_all` and
`search_within_collection` and the publisher parameter of `search_content`. On WLO
those name example media the WLO vocabulary holds and the medium word derived from
the query; the base texts take their examples from the profile's own vocabulary and
promise no derivation, because it runs on the WLO metadata set only.
It also carries WLO's own vocabulary for its features, which the base texts keep
generic: "Fachportale" for the top-level collections, "Kompendiumstext" for the
collection text, "WLO-Skills" and the "WLO …" tool titles. Three answer headings are
catalog texts for the same reason (`list_top_collections.heading`,
`lookup_publishers.heading`, `search_skill.heading`). A guard
(`tests/guards/branding.test.ts`) keeps WirLernenOnline terms out of the base
catalog and out of code. The instance's NAME in generated pages (search page, OAuth
refusal) comes from `REPOSITORY_NAME`.

## How the tools adapt to the profile

Every tool that touches a subject dimension asks the profile at runtime. This
table shows what each setting changes.

| Setting | Effect on the tools |
|---|---|
| Dimension **absent** | Results carry an empty list or empty string for it (`disciplines: []`, `publisher: ""`). The search tools **do not offer** its filter parameter, and descriptions and server instructions do not name it. A value sent anyway (an older tool list, a hand-written call) still reaches the tool and is **not sent** upstream. Instead, the answer says `⚠ Filter <dimension> wird auf diesem Repository nicht unterstützt; "<value>" wurde ignoriert.` This hint carries no "did you mean" suggestions, because no spelling can match. In JSON it is the entry `{field, value, reason: "unsupported"}` in `unresolvedFilters`. Write tools leave its parameter out of their schema and **refuse** a value sent anyway: `„discipline“ kann auf diesem Repository nicht geschrieben werden …`. They never drop the value silently, because a write that leaves out a field reads as done. |
| `filter: false` | Same as absent for filtering. The dimension is still **displayed** and labelled. |
| `filter: true` | `search_content`, `search_all`, `search_collections`, `search_within_collection`, `GET /api/search` and the skill search send the criterion on `property`, after resolving the caller's label through the vocabulary. An unknown label is reported with suggestions. |
| `facet: true` | `includeFacets` returns counts for this dimension under its name (`discipline`, `learningResourceType`, …). |
| `vocabulary` | Labels for result fields come from the repository's `<property>_DISPLAYNAME` first and from the vocabulary second. Facets, `lookup_vocabulary`, filter input ("Mathematik" → URI or key) and the confirmation preview use only the vocabulary. |
| `write: true` | `create_content`, `update_content`, `suggest_metadata` and `decide_suggestion` accept the parameter (`discipline`, `educationalContext`, `userRole`, `contentType`, `publisher`, `licenseKey`). They validate it against the vocabulary and show it labelled in the preview. |
| `licenseGroups` | `license: "OER"` selects the group. Each key is searched separately and checked exactly. The reranker gives the `OER` group's licences a bonus. |

These tools depend on particular dimensions:

| Tool | Needs |
|---|---|
| `get_related_content` | `discipline` and `educationalContext` with `filter: true`. On a stock edu-sharing it finds nothing, because neither can be filtered there. |
| `lookup_publishers` | `publisher`. Without it the tool is not listed. |
| `get_node_details` with `includeRaw` | Lists the raw values of every dimension the profile has. |
| Search URL (`components/search?filters=…`) | Carries only filterable dimensions. |

`tools/list` therefore differs per profile. There is one snapshot for each built-in
profile: `tests/fixtures/tools-list.json` (WLO) and
`tests/fixtures/tools-list.edu-sharing-default.json` (stock edu-sharing). On stock
edu-sharing, `search_content`, `search_all` and `search_within_collection` offer only
`learningResourceType` and `license`, `search_collections` offers no filter at all,
and `create_content`/`update_content` offer `contentType`, `educationalContext`, `discipline` and `licenseKey` (`update_content` also `addDiscipline` and `addEducationalContext`), but no user-role parameter.

**Not yet profile-dependent (planned):**

- `search_within_collection` matches locally. In principle it could filter on a
  dimension the upstream search refuses, but today it follows `filter` like
  every other path.
- Subject portals filter by educational context through the curated label
  table; on an instance without one, that filter resolves nothing.

## Creating a profile for a new instance

1. **Measure and draft:**

   ```bash
   npm run generate:profile -- --id my-instance --label "My instance" \
     --url https://repository.example.org/edu-sharing --mds <metadata set>
   ```

   The generator reads the metadata set definition. For each dimension it tries the
   candidate properties (the `CANDIDATES` list in
   `scripts/generate-profile.mjs`) and runs **one search for a single hit** per
   candidate: 200 means filterable, 400 means not. It prints a table of what it
   measured and the draft profile. Without `--write` it changes nothing.

2. **Write:** Add `--write` to the same command. It writes
   `profiles/vocabularies/my-instance.json` (the snapshot). It also writes
   `profiles/my-instance.json`, but only if that file does not exist yet. An
   existing profile is curated work; the generator refreshes its snapshot for the
   properties *that profile* takes from the snapshot and leaves the profile itself
   alone.

3. **Review the draft.** The generator decides mechanically. Check:
   - **Candidate choice:** Is the chosen property really this dimension on this
     instance? If an instance names a dimension differently, add the property to
     `CANDIDATES` and run again.
   - **Licence groups:** The generator proposes the four standard keys as `OER`.
     Change them if the instance's keys differ.
   - **Every dimension comes out `write: false`.** That is on purpose; see below.

4. **Use it:** Set `PROFILE=my-instance` (built-in) or `PROFILE=./path/to/file.json`.
   Start the server and read the `profile` log line and the snapshot check.

5. **Keep the snapshot current:** When the drift warning appears, run the command
   it names, review the diff, and commit it.

### Writing

edu-sharing answers `200` to a metadata write it **discarded**, and whether it
discards one depends on the metadata set. No measurement of the definition can
reveal this, so only a live write with read-back can prove a dimension writable.
`npm run test:live` holds such tests. They run only against the test instances listed
in `LIVE_HOSTS` (`tests/live/guard.ts`); add the instance's test host there and run
them before you set `write: true`.

## For developers: making code profile-aware

### Rules

1. **Never write a dimension property as a literal.** Ask the profile. A guard in
   `tests/guards/shared-rule-discipline.test.ts` fails any quoted dimension
   property in the converted modules. It reads the property list from
   `profiles/wlo.json`. To add a module to the guard, list it in
   `PROFILE_READERS`.
2. **Handle absence.** Every helper returns `undefined` or an empty value for a
   dimension the profile lacks. Absence must change the answer visibly (a hint, a
   refusal), never silently.
3. **Measure before you mark a capability.** `filter` and `write` are statements
   about a repository; do not set them from what seems plausible.

### Helpers (`src/profile/profile.ts`)

| Helper | Returns |
|---|---|
| `PROFILE` | The active profile, loaded once at module load. |
| `dimension(name)` | The dimension's spec, or `undefined`. |
| `filterProperty(name)` | The property to filter on, or `undefined` if absent or `filter: false`. |
| `vocabTable(name)` | The vocabulary key for `vocabs.ts` (`'discipline'` … or `snapshot:<property>`), or `undefined` for free text. |
| `facetDimensions()` | `[{name, property}]` for the facet dimensions. |
| `writeProperty(name)` | The property to write, or `undefined` if not writable. |
| `writableVocabularies()` | `[{property, table}]` for writable dimensions whose written value comes from their vocabulary. |
| `snapshotVocabulary(property)` | The snapshot entries of a property. |
| `collectionTextProperty()` / `collectionTextContent()` | The ordinary / the content property of the collection text; `undefined` where the profile names none. |
| `collectionTextOf(props)` | The ordinary-property text a property bag carries. Only `readCollectionText` (`services/compendium.ts`) reads a collection text; it knows both stores. |
| `collectionTextWriteProperty()` / `collectionTextContentWriteProperty()` | The ordinary / the content property where it may be written. |
| `skillMarker()` | `{property, skillValue, registryValue}`, or `undefined`. Code reads it through `skill-catalogue.ts` (`isSkillNode`, `isRegistryNode`, `markerCriterion`). |
| `qualityAspect(name)` / `qualityAspects()` | The spec of one aspect, or all recorded aspects in fixed order. |
| `sourceUrlSearchable()` | Whether `search.sourceUrl` is declared. |

Most of them take an optional `profile` argument, and so does
`buildFilterCriteria(params, profile)`. A test can pass a profile built with
`parseProfile(...)` instead of starting a process (see the `SPARSE` profile in
`tests/profile/profile.test.ts`). For behaviour that depends on module-load state,
`tests/profile/profile-snapshot.test.ts` runs a short script in a fresh process
with `PROFILE` unset.

### Tool parameters and descriptions (`src/tools/profile-params.ts`)

A tool parameter named after a dimension is offered only where the profile lets it
work. Build the schema through one of two helpers and spread the result into the
tool definition:

```ts
registerMcpTool(server, {
  name: 'search_content',
  description: toolText('search_content.description', { filterClause: searchContentFilterClause() }),
  ...profileParams({
    query: z.string(),
    discipline: z.string().optional().describe(…),
    // …
  }),
  handler: …,
});
```

| Helper | Does |
|---|---|
| `profileParams(shape)` | Removes every key named after a dimension the profile cannot filter on, `includeFacets` when the profile has no facet, and every optional parameter whose capability the instance lacks (`src/server/capabilities.ts`). Returns `{ inputSchema, hiddenParams }`. |
| `hideParams(shape, names)` | The same for an explicit list, e.g. `UNWRITABLE_PARAMS` for the write tools, whose parameter names differ from the dimension ids (`contentType`, `licenseKey`). |
| `filterableAmong(dimensions)` | The given dimensions that can be filtered, in the given order, for a description. |
| `dimensionLabel(name)` | The German label (`Fach`, `Stufe`, `Medientyp` …), from the text catalog. |
| `facetList()`, `disciplineFacetFilters()` | The facet ids for the `includeFacets` text, and whether the university-subject hint applies. |

`hiddenParams` is not decoration: `registerMcpTool` then accepts keys the schema does
not declare, so a value sent for a hidden parameter reaches the handler, and the
handler's existing path reports it (`buildFilterCriteria` → `unsupported`,
`collectDesired` → refused). Without it, schema validation would drop the key and
the answer would read as filtered.

An enrichment parameter whose capability is missing (`includeCompendium`,
`includeSkillRegistry`, `skillContext`, `includeWikipedia`) has no handler path of
its own, so `registerMcpTool` reports it for every tool (`unsupportedParamNotice`): a value that asks for
something (not `false`, not empty) gets a text block right after the answer, e.g.
`⚠ includeCompendium wird auf diesem Repository nicht unterstützt (es führt keine
redaktionellen Sammlungstexte); der Wert wurde ignoriert.` Without it the answer
reads as if the enrichment had run and found nothing — "this collection has no
text" — which is a claim about the content when the reason is the instance. The
wording is in the text catalog (`profile.unsupportedParam`,
`profile.capability.*`).

A description that lists filters takes them as a `{placeholder}` and the tool
computes the value from the same profile, so it never names a parameter the schema
lacks. Where the list can be empty, the whole clause is its own text key
(`search_content.filterClause`, `search_all.filterSentence`, …) and is left out.
The server instructions do the same in `src/apps/instructions.ts`
(`filterGuidance`, `mediumAsFilter`).

When you add a tool with a dimension parameter, regenerate both snapshots
(`UPDATE_SNAPSHOT=1`, see `tests/tools/tools-list-snapshot.test.ts`). The guard in
`tests/tools/profile-params.test.ts` fails if the stock edu-sharing surface offers a
parameter for a dimension it cannot use; the two tools that filter locally
(`search_topic_pages`, `list_top_collections`) are listed there as exceptions.

### Vocabularies

`resolveVocab`, `labelFromUri`, `listVocab` and `suggestVocab` (`src/vocabs/vocabs.ts`)
accept the built-in tables (`license`, `targetGroup`), the profile's label tables
by name (`discipline`, …) and `snapshot:<property>`. A table the active profile
does not bring is empty. A snapshot vocabulary carries only the repository's
caption; a label table can add aliases ("Mathe") and corrected labels. Licences
are always resolved by normalised exact comparison, never by substring.

### Adding a dimension

1. Add it to `DIMENSIONS` in `src/profile/profile.ts`.
2. Map it in every consumer you need:
   - `buildFilterCriteria` (`requested` list);
   - `formatNode` and `FormattedNode`, and its zod schema in
     `src/apps/outputSchemas.ts`, because zod drops undeclared fields from
     `structuredContent`;
   - `DISPLAY_PROPS`;
   - the write labels in `services/write/fields.ts` and the parameter in
     `tools/curation/curation-fields.ts`.
3. Describe it in **both** built-in profiles, or leave it out of the one that
   lacks it.
4. Add its candidate properties to `CANDIDATES` in the generator.
5. Add tests for both cases, dimension present and absent.

### Adding a built-in profile

Generate it (above), review it, and commit `profiles/<id>.json` plus its snapshot.
`profiles/` ships in the Docker image (`COPY profiles/ ./profiles/`). The test
`every shipped profile loads, and its file name is its id` covers it
automatically.
