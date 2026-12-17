# Collection text from `ccm:ai_compendium` (content property, edu-sharing 12.0)

Design and tasks in one file. Status: **implemented** (2026-12-16), T1–T6 done; see Outcome.

## Goal

edu-sharing 12.0 keeps a collection's compendium text as the CONTENT property
`ccm:ai_compendium` of the aspect `ccm:ai_data` (Markdown, UTF-8), read and
written through

- `GET  /node/v1/nodes/-home-/{id}/property/content?property=ccm:ai_compendium` (`Accept: text/plain`)
- `PUT  /node/v1/nodes/-home-/{id}/property/content?property=ccm:ai_compendium` (`Content-Type: text/plain; charset=UTF-8`)

The server reads and writes the collection text there wherever the repository
offers the endpoint, falls back to the legacy property while texts are not
migrated, and keeps today's path on instances without the endpoint (WLO
staging 11.0). The tool surface does not change.

Out of scope: migrating existing texts (external, by the core team); the
"speaking collection" switch `ccm:collection_speaking` (unchanged property,
nothing to do); offering the text on stock instances (D8, a decision).

## Measurements (2026-12-16; re-measure before contradicting)

Read-only unless stated. Local backend = 12.0 with the feature merged.

| # | Finding |
|---|---|
| M1 | **Availability:** `GET …/nodes/-home-/00000000-0000-0000-0000-000000000000/property/content?property=cm:title` answers **400** (JSON) where the endpoint exists (local) and **404** `plain/text` "Not Found" where it does not (pre-staging, WLO staging 11.0). Anonymous, no write, no real node needed. Pre-staging and the 12.0 test server will be brought to the local state (the user, 2026-12-16). |
| M2 | **No text** answers **200 with an empty body** (local, existing collection). "Never written" and "removed" are therefore the SAME answer. |
| M3 | **WLO's legacy property is `ccm:oeh_collection_compendium_text`** (`profiles/wlo.json`; on pre-staging "Testsammlung Tommy" carries its text there). The core team's note names `ccm:collection_compendium_text`, the CORE model's field, which WLO never used. Migration and fallback for WLO must use the `oeh` property. |
| M4 | **Not in the properties, not indexed:** the text is absent from `GET …/metadata` and from search. Search and node DTOs DO carry `aspects` (local, both endpoints). |
| M5 | **API contract:** a blank body removes the text; the server adds the aspect when needed; a write creates no new version and leaves the modification date unchanged; only `ccm:ai_compendium` is accepted (400 otherwise, confirmed by M1); only `-home-`. M6–M9 confirm the measurable part. The aspect is generic ("AI data"), so even present it is no proof of a text. |
| M6 | **Round trip (T1, local, service user):** PUT 200 with empty body; GET returns the text **byte-exact** (umlauts, `€`, „“, trailing newline kept), `text/plain;charset=UTF-8`. ~200 kB: PUT 130 ms, read back identical. The text never appears in `properties`. `modifiedAt` unchanged after PUT and after removal. |
| M7 | **Removal:** a blank (`"   \n"`) and an empty body both answer 200; GET then returns 200 empty. The aspect `ccm:ai_data` **stays** on the node and in search hits. |
| M8 | **Aspect as signal:** absent before the first write; present in the node DTO immediately after it; present in **search hits 3–6 s** after a write to an already indexed collection (index lag, polled at +1/+3/+6 s). Present aspect = "a text was written at some point"; absent aspect = no text in the new store (modulo that lag). |
| M9 | **Rights:** anonymous GET on a public collection → 200 with the text. Anonymous PUT → **403** (JSON `DAOSecurityException`), text unchanged. GET on an unknown node → **404** `application/json` (distinct from M1's `plain/text` 404 of a missing route). |

## Design

**D1 — Profile shape.** `collections.text` names both places:

```json
"text": { "content": "ccm:ai_compendium", "property": "ccm:oeh_collection_compendium_text", "write": true }
```

`content` = the content property (new store), `property` = the legacy
property (fallback, and today's store on instances without the endpoint). At
least one of the two is required. Capability `collectionText` stays static:
WLO has the legacy property everywhere, so the tool is never one that can only
answer "not available".

**D2 — Detect, don't configure.** `contentStoreAvailable()` probes M1 once per
process and caches `true`/`false`; anything else (5xx, network) is not cached
and counts as unavailable for this call. Same shape as `treeEndpointAvailable`
(`collection-tree-bulk.ts`); both probes move into one small module
(`services/repo-features.ts`) so a third one has a home. No env variable.

**D3 — One reader.** `readCollectionText(nodeId, props?)` in
`services/compendium.ts` is the ONLY place that knows the two stores:
endpoint available → GET content; non-empty → that text (`source: 'content'`);
empty → legacy property from `props` (`source: 'legacy'`), else none. A GET
that fails (403/404/5xx) is an `unread`, never "no text". Every reader goes
through it: `getCompendiumTexts` (→ `get_collection_text`, `includeCompendium`,
`/api/compendium`), `collection-overview.ts`, `tools/nodes/node-details.ts`,
`tools/search/knowledge.ts`. A guard in `shared-rule-discipline.test.ts`
forbids `collectionTextOf` outside the service. Cost: +1 request per
collection on these paths (pool unchanged at 8); search hits pay nothing (D4).

**D4 — The search signal.** `hasCompendium: true` keeps its meaning ("a text is
there") and keeps coming free from the legacy property. For the new store
there is no free proof (M4/M5). Decided by M8: a second signal
`compendiumPossible: true` (aspect `ccm:ai_data` present, no legacy text),
rendered as "Sammlungstext: möglicherweise vorhanden — get_collection_text",
declared in `formattedNodeSchema`/`outputSchemas` (zod strips undeclared keys).
"Möglicherweise", because the aspect survives a removal (M7) and is generic.
`DISPLAY_PROPS`/projections need no change — `aspects` is part of every DTO.
Absence of both signals is never rendered as "kein Sammlungstext" (index lag,
M8); it renders nothing, as today.

**D5 — Writing.** `update_collection_text` writes the store the reader prefers:
content endpoint when available, legacy property otherwise (today's path,
unchanged). The change set gets a field `ccm:ai_compendium` whose BEFORE is the
text `readCollectionText` returns (whichever store), so preview and confirm
key show and bind what a person actually sees. `WRITABLE_FIELDS` gains
`route: 'content'`; `updateNodeMetadata` sends such fields as `PUT …/property/content`
(`writeTimeoutMs` default) and `verifyWrite` reads them back through GET
content, comparing the text after trimming the trailing newline only. A legacy
text is left in place on write — the reader prefers the new store.

**D6 — Removal clears BOTH stores.** Because of M2 a removal that cleared only
the new store would make the legacy text reappear and report success. `remove`
therefore sends an empty PUT AND `deleteProperty(legacy)` when the legacy
property holds a text; the preview says which stores are cleared; the read-back
checks both. A partial outcome (one cleared, one not) is reported as such
(`write_unverified` with what remained).

**D7 — Suggestions.** A suggestion with `propertyId` `ccm:ai_compendium` OR the
profile's legacy property is accepted into the ACTIVE store (D5) — both ids
are one field, "Kompendialtext". `list_suggestions` labels both the same.
Accepting still writes and reads back before marking `ACCEPTED`.

**D8 — Stock instances (decision, not part of T1–T6).** Core 12.0 gives every
instance this text, so `collectionText` could become a core feature. Static
capabilities cannot know the endpoint exists; the clean route is a startup
probe in `http.ts`/`stdio.ts` (never at module load — `netguard`) feeding
`capabilitiesOf`, with "unreachable at startup → not offered, logged". Proposed
as a follow-up package once pre-staging runs the feature.

**D9 — Docs.** The mds collection search no longer finds a collection through
its compendium text once it lives in the new store (M4); say so in
`MCP-REFERENZ.md` and the CLAUDE.md collection-search block.

## Tasks

- [x] **T1 Measure on the local backend** (done 2026-12-16 → M6–M9; both
  throwaway collections deleted, 404 afterwards) (writes; throwaway collection under
  the standing test tree, deleted afterwards; needs the user's go-ahead):
  PUT a text → GET returns it byte-exact (umlauts, trailing newline); does
  `aspects` of the node DTO AND of a search hit show `ccm:ai_data` afterwards,
  and after how long; PUT blank → GET empty — is the aspect still there; does
  `modifiedAt` stay unchanged (M5); PUT as anonymous / without write right →
  status. Record as M6–M10 here.
- [x] **T2 Profile + probe:** schema (D1, red test for "neither key" and for
  the WLO/stock profiles loading), `services/repo-features.ts` with both probes
  (move `treeEndpointAvailable`, tests unchanged and green), `contentStoreAvailable`
  tests (400 → true cached, 404 → false cached, 503 → false not cached).
- [x] **T3 Reader (D3, D4):** `readCollectionText` + migrate the four readers;
  tests: content wins, empty content → legacy, failed GET → `unread`, endpoint
  missing → legacy only and NO content request; the discipline guard (inject a
  violation, see it red). D4 per T1's result.
- [x] **T4 Writer (D5, D6):** route `content`, change set, verify;
  `update_collection_text` write + remove over both stores; tests for preview
  text, token binding to the before-text, partial removal, endpoint-missing
  path unchanged (existing tests stay green).
- [x] **T5 Suggestions (D7):** both property ids into the active store; red test
  first for a `ccm:ai_compendium` suggestion that today would go through
  `PUT …/metadata` and be dropped.
- [x] **T6 Live + docs:** `tests/live/compendium-content.test.ts` (local
  backend: write, read through `get_collection_text`, remove, both stores
  cleared; skipped where M1 says 404); CHANGELOG `[Unreleased]`,
  `MCP-REFERENZ.md`, `PROFILES.md` (D1), CLAUDE.md block. Gates: `npm test`
  (both profiles), typecheck, lint, `npm run test:live` against local.

## Deferred (with the reason)

- Stock instances (D8): needs a startup probe and a decision.
- Batch writing of collection texts: no demand yet.
- Dropping the legacy fallback: only after the migration has run on every
  instance the server talks to.

## Suggested commit

`feat: read and write collection texts via ccm:ai_compendium where the repository offers it`

## Outcome (2026-12-16)

Built as designed (D1–D7, D9); D8 stays a decision, not built.

**What was built**

- T2: `collections.text` is `{content?, property?, write}` (at least one; zod refine). `profiles/wlo.json` names
  both. `services/repo-features.ts` holds both probes (`treeEndpointAvailable` moved out of
  `collection-tree-bulk.ts`, behaviour and `_resetTreeEndpointProbe` unchanged; `contentStoreAvailable` with
  `_resetContentStoreProbe`). Capabilities `collectionText`/`collectionTextWrite` are true when either store is named.
- T3: `readCollectionText(nodeId, props?)` in `services/compendium.ts` (result `{ok, text, source}` or
  `{ok:false, unread, status?}`); `getCompendiumTexts`, `collection-overview` (now a pooled part, so an unread text
  is a `missing` entry instead of `hasText:false`), `get_node_details` (collections only) and `fetch` use it.
  Guard in `shared-rule-discipline.test.ts` (seen red on the three unmigrated readers before they were moved).
  D4: `compendiumPossible` from `aspects` (`CONTENT_STORE_ASPECT`), declared in `formattedNodeSchema`, rendered
  "Sammlungstext: möglicherweise vorhanden — get_collection_text."; tools-list fixtures regenerated (both profiles).
- T4: field route `'content'` (`WRITABLE_FIELDS`, 100 000 chars), `setPropertyContent` (PUT text/plain),
  `updateNodeMetadata` routes it, `verifyWrite` reads it back through the endpoint (final line break ignored on both
  sides; an empty answer after a write is `dropped`; an unreadable read-back throws). `update_collection_text` writes
  the active store (`services/write/collection-text.ts`: `activeTextProperty`, `withVisibleText`), diffs against the
  text a person sees, removes from both stores with the stores named in the preview/token, and answers a partial
  removal as `write_unverified` naming what remained.
- T5: `decide_suggestion` maps either id of the text to the active store and diffs against the visible text.
- T6: `tests/live/compendium-content.test.ts`; CHANGELOG, `MCP-REFERENZ.md`, `PROFILES.md`, a note in the
  collection-search block of `CLAUDE.md`.

**Tests** (final `npm test`): WLO profile 3389 tests, 3349 pass, 0 fail, 40 skipped; stock profile 3103 tests, 2803 pass, 0 fail, 300 skipped. New files
`tests/services/repo-features.test.ts`, `collection-text-reader.test.ts`, `write/write-verify-content.test.ts`,
`tests/tools/curation/tools-curation-compendium-content.test.ts`, `tools-curation-suggestions-compendium.test.ts`,
plus cases in `formatter.test.ts` and `profile-capabilities.test.ts`.

**Deviations, with reasons**

1. **The guard has three owners, not one:** `profile/profile.ts` (definition), `services/compendium.ts` and
   `nodes/formatter.ts`. The formatter derives the free `hasCompendium` signal of a search hit from the ordinary
   property, which is exactly what the content store cannot offer (D4); routing that through the async reader would
   cost a request per hit.
2. **`get_node_details` and `fetch` read the text only for collections** (`nodeType === 'collection'`): the new
   reader costs a request, and a material has no such text. Three existing fixtures modelled a collection as a
   `ccm:io`; they now are `ccm:map` (realistic).
3. **`update_collection_text` checks its arguments before the availability probe**, so an invalid call still costs no
   upstream request.
4. **A content URL carries `property=ccm%3Aai_compendium`** (URL-encoded colon, like every other property query in
   the client); the probe uses the literal `cm:title`. Servers decode both.
5. **The overview test "costs no read of its own"** now counts the availability probe as the one extra call.
6. **Live run against the local backend** (`PROFILE=wlo`, because `.env.lokal` selects the stock profile, which
   skips the test): write, byte-exact read-back, the `ccm:ai_data` aspect and the removal through the tool pass.
   The local backend does **not keep** `ccm:oeh_collection_compendium_text` on a collection (the property endpoint
   answers 200, the record does not carry it), so the two-store removal and the legacy fallback are covered by the
   offline tests only; the live test notices this and stops after the content-store removal.
