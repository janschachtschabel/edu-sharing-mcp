# Planned writes and the `*_many` tools on `core` (port from release/v1.8.0)

Design and tasks in one file. Source of every ported module: `origin/release/v1.8.0`.

## Goal

One approval for a write that does not fit one call: the person confirms a plan
once, the server holds it and runs it in time-budgeted calls. On top of that
mechanism, the batch tools release ships:

| release name                  | core name                 | runs on                          |
|-------------------------------|---------------------------|----------------------------------|
| `wlo_update_contents`         | `update_contents`         | `update-many.ts`                 |
| `wlo_add_to_collections`      | `add_to_collections`      | `filing-plan.ts`                 |
| `wlo_remove_from_collections` | `remove_from_collections` | `remove-plan.ts`                 |
| `wlo_submit_contents`         | `submit_contents`         | `submit-plan.ts`                 |
| `wlo_attach_fulltexts`        | `attach_fulltexts`        | `fulltext-plan.ts`               |
| `wlo_create_collection_tree`  | `create_collection_tree`  | `collection-tree.ts`             |
| `wlo_delete_collections`      | `delete_collections`      | `delete-empty-plan.ts`           |

No `wlo_` prefix and no alias (Kern-Umbau rule). Every tool goes through
`registerCurationTool`.

## Out of scope (decided 2026-12-16, revisit after this package)

- File batch upload (`prepare_file_batch`, `store_batch_file`,
  `store_batch_manifest`, `list_my_batches`, `/api/uploads`).
- The tools `order_collection`, `move_collection`,
  `list/decide_collection_proposal`. Their SERVICE parts that group 1 needs are
  ported (see D3); the tools are not.
- Moving `delete_own_content` onto the plan mechanism; it keeps its one-call
  form on core.

## Decisions

- **D1 — the single-use exception is adopted (user, 2026-12-16).** A key
  presented again by the SAME identity within 30 minutes of its confirmation
  continues the stored plan or replays its result. It cannot do anything the
  approved plan did not name, and every item carries its own state, so nothing
  is created twice. Without it a lost answer (client timeout) costs the whole
  plan. This deliberately deviates from "single-use token" in the write-support
  rules; the CLAUDE.md write-support block must say so when the package lands.
- **D2 — plans live in memory, one instance.** After a restart a plan answers
  `plan_expired`; the way back is a new preview the person confirms again. Same
  standing as the confirmation keys. Bounds as on release: `PLAN_TTL_MS` 30 min,
  `PLAN_BUDGET_MS` 40 s, `PLAN_POOL` 4, `MAX_PLANS` 200 over two trust pools,
  `PLANS_PER_IDENTITY` 5 unfinished.
- **D3 — transitive service modules come along, unchanged in behaviour.**
  `filing-plan.ts` files into a collection the caller may not write as a
  PROPOSAL (`collection-proposals.ts`, `proposeForCollection`), and
  `collection-tree.ts` orders the children it created (`collection-order.ts`).
  Both are ported as services; release behaviour is kept. Further:
  `timeouts.ts`, `create-filing.ts`, `field-routing.ts`, `collection-fields.ts`,
  `collection-children.ts`, `text-line.ts`, `curation-public.ts`,
  `curation-fulltext-input.ts`, and `readNodeMetadata` (release `wlo-node.ts`)
  — each placed in core's folder layout, not release's.
- **D4 — symbols that exist on release and not on core are ported into the
  existing core module**, not as a second copy: `confirm.ts` (`budgetIdentity`,
  `currentBudget`, `currentIdentity`, `accountOf`, `MAX_PENDING*`),
  `curation-shared.ts` (`isPreviewCall`, `loginRequiredReply`,
  `personalLoginRefusal`, `wrongKindReply`, `candidatesOf`/`candidatesField`,
  `repositoryAliasIn`), `collections.ts` (`completeCollection`, `findReference`,
  `listMembers`, `removeReference`, …), `change-set.ts` (`addedValues`; `displayValue` exists on core unexported and
  only needs exporting),
  `failure-code.ts` (`writeFailureCode`, plan codes). Where core already
  diverged from release (renames, profile params, error codes), core wins and
  the ported code is adapted.
- **D5 — capabilities.** `attach_fulltexts` is registered under exactly the
  condition `attach_fulltext` is; `submit_contents` where `submit_content` is.
  No tool that could only answer "not available here" is listed. Profile-driven
  field surfaces (`profileParams`, `hiddenParams`) apply to `update_contents`
  as they do to `update_content`.

## Rules that bind the implementation (from release, re-stated for core)

1. The ORDER of a planned call is the safety property and lives once
   (`tools/curation/curation-plan.ts`, `runPlannedCall`): stored plan → prepare
   → preview → look for the plan AGAIN → capacity and last refusal BEFORE the
   key is redeemed → redeem, start, run. Guard in
   `tests/guards/shared-rule-discipline.test.ts`: every planned tool calls
   `runPlannedCall`, none redeems a key itself.
2. Everything a plan will send is in the previewed change set; the token binds
   to its fingerprint.
3. Every write reads back; an aborted request is an open outcome
   (`timeoutOrError`, `outcomeOpen`), never a failure.
4. Siblings under one parent are created serially (measured on release
   2026-11-06: parallel siblings fail with 500 while landing); parallel only
   across parents.
5. Metadata writes on a collection reference go to the original
   (`readWriteBaseline`), as for the single tools.

## Tasks

Each task red first, the violation injected as counter-check for every guard.
`npm test` (both profiles), `npm run typecheck`, `npm run lint` after each phase.

**P0 — groundwork**
- [x] T0.1 Diff each release module of the table above and D3/D4 against core;
      list renamed paths, symbols core already has, and core divergences.
- [x] T0.2 Port the missing symbols into `confirm.ts`, `curation-shared.ts`,
      `collections.ts`, `change-set.ts`, `failure-code.ts` (+ `ERROR_CODES` and
      `docs/ERROR-CODES.md` for new codes).
- [x] T0.3 Port the D3 helper modules with their release tests.

**P1 — the plan mechanism**
- [x] T1.1 `store-budget.ts`, `plan-runner.ts`, `confirm-replay.ts` + tests
      (`plan-runner`, `plan-step-outcomes`, `plan-item-label`,
      `write-confirm-replay`, `write-store-pools`, `write-stores`).
- [x] T1.2 `curation-plan.ts`, `curation-plan-reply.ts`; guard for rule 1.
- [x] T1.3 Plan metrics in `rest/metrics-route.ts` as on release; chart alerts
      only on series the source emits (`helm-chart.test.ts`).

**P2 — tools** (one commit-sized step each, texts in `*.texts.ts`)
- [x] T2.1 `update_contents`   T2.2 `add_to_collections`
- [x] T2.3 `remove_from_collections`   T2.4 `submit_contents`
- [x] T2.5 `attach_fulltexts`   T2.6 `create_collection_tree`
- [x] T2.7 `delete_collections`
- [x] T2.8 Registration order in `server.ts` (destructive ones last),
      `tools/list` snapshots per profile, `tool-names` and `docs-claims` guards.

**P3 — live and docs**
- [x] T3.1 Live tests from release (`collection-structure`, the tree/filing
      parts) against `LIVE_HOSTS` only — run needs the user's go-ahead.
      **Run 2026-12-17: 6/6 green** against the local backend (stock profile).
- [x] T3.2 Docs: `MCP-REFERENZ.md`, `INTEGRATION.md`, `ERROR-CODES.md`,
      README tool counts, CLAUDE.md (D1 exception, tool counts),
      CHANGELOG `[Unreleased]` with ", ported from release/v1.8.0".

## Risks

- Core diverged from release since the split (profiles, error codes, folder
  layout); a mechanical copy compiles and is wrong. T0.1 exists for that.
- The offline suite proves only what we send. Tree creation and filing were
  measured against staging on release; core re-measures before claiming done.

## P0 — concrete (T0.1 result, 2026-12-16)

Release sources: `git show origin/release/v1.8.0:<path>`. Nothing is registered
as a tool in P0; it ends with core compiling, both profile runs green, and the
ported helpers tested.

### Release → core names (apply to every ported line)

| release                                   | core                                          |
|-------------------------------------------|-----------------------------------------------|
| `src/wlo-api.ts`                          | `src/repo/repo-api.ts` (barrel)               |
| `src/wlo-config.ts` / `wlo-fetch.ts`      | `src/repo/repo-config.ts` / `repo-fetch.ts`   |
| `src/wlo-node.ts` / `wlo-types.ts`        | `src/repo/repo-node.ts` / `repo-types.ts`     |
| `wloFetch`, `WloNode`                     | `repoFetch`, `EduNode`                        |
| `WloToolResult`, `WloCredential`          | `ToolResult`, `RepoCredential`                |
| `src/node-kind.ts`, `src/node-match.ts`   | `src/nodes/node-kind.ts`, `src/nodes/node-match.ts` |
| `src/text-sanitize.ts`, `logger.ts`, `read-json.ts`, `upstream-error.ts` | `src/text/…`, `src/server/logger.ts`, `src/repo/read-json.ts`, `src/repo/upstream-error.ts` |
| `src/tools/curation-*.ts`                 | `src/tools/curation/curation-*.ts`            |
| `services/write/timeouts.ts`              | NOT ported — `isOutcomeOpen`, `isUpstreamTimeout`, `isConnectionLost` are in `src/services/failure-code.ts` |
| `src/text-line.ts`                        | NOT ported — `oneLine`, `quotedTitle`, `nodeIdLine` are in `src/nodes/formatter.ts` |
| `writeFailureCode(err)`                   | NOT ported — use `writeFailureFields(err).code` (`failure-code.ts`), same rule |
| `env-flags.ts`, `request-scope.ts`, `upstream-gate.ts`, `auth/upstream-auth.ts` | NOT ported — only reached through release's `wlo-fetch.ts`/`curation-shared.ts`, which core replaces |

### T0.2 — symbols added to existing core modules

Port each from release, adapted to core; where core already holds the logic
privately, EXPORT it instead of copying.

- `nodes/node-kind.ts`: `wrongKind`, `KindMismatch`
- `nodes/node-match.ts`: `titleFromProperties`, `collectionTitleFromProperties`
  (check against `nodeTitle` first — one title chain, not two)
- `services/write/change-set.ts`: `addedValues`; export the existing `displayValue`
- `services/write/collections.ts`: `completeCollection`, `listMembers`,
  `removeReference`, `CollectionMember`, `ReferenceLookup`, `noReference`;
  export the existing `findReference`
- `services/write/nodes-lifecycle.ts`: export the existing `REVIEW_STATUS`
- `services/write/nodes.ts`: `rejectedWriteIsOpen`
- `services/write/fulltext.ts`: `RefusalCode`
- `services/write/suggestions.ts`: `newProposals`
- `tools/curation/curation-fields.ts`: `ADD_FIELDS`, `ADD_SCHEMA`, `FIELD_SCHEMA`, `MAX_KEYWORDS`
- `tools/curation/curation-shared.ts`: `codedError`, `isPreviewCall`,
  `FieldCandidates`, `candidatesField` (core error replies go through its
  existing structured-error helpers; `codedError` must produce the same
  `structuredContent.error {code, message}` shape — `docs/ERROR-CODES.md`)

Deferred to P1 (they belong to the trust pools of `store-budget.ts`):
`confirm.ts` `budgetIdentity`, `currentBudget`, `currentIdentity`, `accountOf`,
`MAX_PENDING*`.

### T0.3 — new service/tool helper modules

In dependency order: `services/write/field-routing.ts` (34),
`collection-fields.ts` (54), `collection-children.ts` (93), `create-filing.ts`
(118, uses `services/node-collections.ts`), `collection-order.ts` (154),
`collection-proposals.ts` (189), `tools/curation/curation-public.ts` (43),
`tools/curation/curation-fulltext-input.ts` (39).

Tests: port `tests/write-collection-children.test.ts` and the parts of
`collection-metadata-routing.test.ts`, `collection-maintenance.test.ts` and
`collection-move-and-proposals.test.ts` that exercise ONLY these modules (no
tool registration, no plan-runner). Place them per core layout
(`tests/services/write/…`). Every other release test is P1/P2 and listed as
deferred in the hand-back.

### Done when

`npm test` (both profiles), `npm run typecheck`, `npm run lint` green; no
`wlo`/`WLO` identifier introduced (`tests/guards/branding.test.ts`,
`tool-names.test.ts`); a list of every deviation from release and why.

### P0 outcome (2026-12-16)

Done; `npm test` 3048/3012 pass (wlo) and 2762/2540 pass (stock), 0 fail;
typecheck and lint clean. Deviations from the list above:

- Not ported, core has the logic: `codedError` (core `errorText`),
  `FIELD_SCHEMA` (core `fieldSchema()`), `RefusalCode` (core `FulltextRefusal`),
  `SOURCE_SCHEMA` (per-tool `toolText` schemas).
- Added because the ported modules need a repository status: `httpStatus` on
  `MutationOutcome`/`FieldWriteStatus`, `WriteFailure`, `setPropertyWithStatus`,
  `getCollectionContents` `opts.stored`. `setProperty`/`deleteProperty` keep
  their return types.
- `removeFromCollection` delegates to the new `removeReference`; the listing
  page constant is shared (`LISTING_PAGE` = 100, unchanged value).
- `DIRECT_PROPERTIES` and `HOLDS_SEVERAL` are built from the profile's write
  properties, not from literals (metadata-literal guard).
- `ADD_FIELDS`/`addSchema()` exist and `UNWRITABLE_PARAMS` lists the add
  parameters of unwritable dimensions; no tool carries them yet.

Left for P2 (release behaviour core still lacks; needed by the tools):
`candidatesOf` (needs `RefusedValue`/`candidatesFor` in `fields.ts`),
`createCollection`'s guard around `finishCollection`, `CollectionFields.extra`,
`httpStatus` on create/rename failures, `MutationOutcome.code`,
`FieldChange.mode`, `ChangeSet.named`/`addTo`, the `added`/`subject` options of
`buildChangeSet`, `collectDesired`'s `addMap`/`added`/`candidates`, and
`.max(MAX_KEYWORDS)` on `fieldSchema().keywords`. Moved to P1:
the `confirm.ts` budget symbols.

## P1 — concrete (2026-12-16)

Release sources as in P0 (`git show origin/release/v1.8.0:<path>`). Nothing is
registered as a tool in P1. It ends with the plan mechanism and the planned-call
course tested offline, both profile runs green.

### Finding that shapes P1

Core's `confirm.ts` fingerprints the change set WITHOUT the identity that
previewed it: a token issued to one person can be redeemed by another caller
presenting the identical change set, who then writes under their own rights on
somebody else's approval (release audit 2026-11-05). Release closed this; the
plan mechanism binds plans to the same identity. P1 ports the closure first.

### T1.0 — `confirm.ts` and `store-budget.ts`

- New `services/write/store-budget.ts` (release, 97 lines): `TrustPool`,
  `StoreBudget`, `UNPROVEN_POOL_FRACTION`, `poolShare`, `budgetOf`.
  Adapt: core's `RepoCredential` has no `acct` field — drop `accountBudget` and
  the `acct:` branch; `budgetOf` keys `jti:` / `service:` / `user:<label>:<keyed
  digest>` / `anonymous` exactly as release otherwise. `keyedDigest` is
  `src/server/keyed-digest.ts`.
- `confirm.ts` gains from release: `currentIdentity()` (no `acct`),
  `budgetIdentity()`, `currentBudget()`, the identity IN the fingerprint,
  `MAX_PENDING` (exported) split over the two pools, `MAX_PENDING_PER_IDENTITY`
  (50), `MAX_PENDING_SHARED_IDENTITY` (500), per-identity eviction from the
  identity's own oldest previews, and the expired-token tombstones (`expired`
  answered for an hour instead of `unknown`).
  NOT in P1: the `replay` outcome and `markRedeemed`/`lookupReplayInCall`
  (`confirm-replay.ts`, `tools/curation-replay.ts`) — that is the generic safe
  retry for EVERY single curation tool, a behaviour change of 16 existing tools,
  and the plan mechanism does not need it (a plan is found by its key BEFORE the
  key is consumed). Separate decision after P2.
  Also not yet: `addTo` and `mode` in the fingerprint — those fields arrive with
  P2; when they do, they MUST join the fingerprint in the same change.
- Tests: port release `write-stores.test.ts`, `write-store-pools.test.ts` and the
  confirm parts that do not need replay; add one test that a token minted under
  identity A answers `mismatch` (or the release equivalent) for identity B with
  the identical change set — red first against today's core.
- Rule: an identity string can hold a `jti`, which is a SECRET (`AUTH.md` §4) —
  never log, return or render an identity or budget key.

### T1.1 — `plan-runner.ts`

Port `services/write/plan-runner.ts` (345 lines) to core names
(`mapPool` from `server/concurrency.ts`, `log` from `server/logger.ts`,
`writeFailureCode(err)` → `writeFailureFields(err).code`). Keep every bound
and rule of its header (TTL never extended, budget 40 s, pool 4, 200 plans over
two pools, 5 unfinished per identity, room only from the identity's own
COMPLETE plans, `MAX_OPEN_TRIES`). Item statuses that belong to tools not in
this package (`moved`, batch-upload states) stay in the union only if removing
them would break a ported test; otherwise drop them and record it.
Tests: release `plan-runner.test.ts`, `plan-step-outcomes.test.ts`,
`plan-item-label.test.ts` (the last needs T1.2).

### T1.2 — `tools/curation/curation-plan.ts` and `curation-plan-reply.ts`

Port both (134 + 147 lines) to core: `ToolResult`, `oneLine` from
`nodes/formatter.ts`, `confirmOrExplain`/`timeoutOrError` from core's
`curation-shared.ts` (its `ConfirmOutcome` has no `replay` — handle exactly
the outcomes core has), `isPreviewCall` (P0). The ORDER in `runPlannedCall` is
the safety property; keep it verbatim in substance.
Guard in `tests/guards/shared-rule-discipline.test.ts`: no module outside
`curation-plan.ts` calls `startPlan` or `consumeToken` together with
`findPlan`; inject a violation, see red, remove it.
Tests: a fake planned tool (in the test) driven through `runPlannedCall`:
preview without key; confirm runs; same key again by the same identity
continues/replays; same key by another identity is refused; capacity refusal
leaves the key redeemable; a budget of a few ms (`setPlanBudgetForTest`)
forces continuation over several calls.

### T1.3 — metrics

`plansHeld` gauge (`planStoreSize`) in `rest/metrics-route.ts` under core's
`METRIC_PREFIX` naming; NOT the full-text bytes gauge (arrives with
`attach_fulltexts` in P2). If `deploy/helm/…` alerts or `helm-chart.test.ts`
enumerate series, keep them consistent; add no alert.

### Done when

`npm test` (both profiles), `npm run typecheck`, `npm run lint` green; every
deviation listed with its reason; deferred release tests listed with the phase.

### P1 outcome (2026-12-16)

Done; `npm test` 3092/3056 pass (wlo) and 2806/2584 pass (stock), 0 fail;
typecheck and lint clean. A confirmation key is bound to the identity that
previewed it; presented by another identity it answers `mismatch` and stays
redeemable by its owner. New error codes `plan_expired`, `plan_mismatch`,
`too_many_plans` (`docs/ERROR-CODES.md` §2); metric `plans_held`.
`timeoutOrError` takes `{preview}` so an aborted preview reports
`outcomeOpen: false`. `ItemStatus` without `moved`, `kept` and the upload
states. Guards: plan-runner and `consumeToken` call sites, and the order inside
`runPlannedCall`; each was checked red with an injected violation.

Deferred to P2: the tool-driven parts of `plan-step-outcomes.test.ts` and the
source-reading parts of `plan-item-label.test.ts`. Deferred to the replay
decision: `write-confirm-replay.test.ts` and the replay parts of
`write-confirm.test.ts`.

## P2 — concrete (2026-12-16)

The import closure of the seven release tools against core after P1 is ONLY
the seven service modules themselves (`update-many.ts`, `filing-plan.ts`,
`remove-plan.ts`, `submit-plan.ts`, `fulltext-plan.ts`, `collection-tree.ts`,
`delete-empty-plan.ts`); every symbol they import exists now. What is still
missing is BEHAVIOUR on existing functions (the "Left for P2" list of the P0
outcome). P2 runs as three sub-packages, one after the other, because each
touches `server.ts`, `curation-tools.ts`, the texts and the `tools/list`
snapshots.

Common to every tool:
- Module `src/tools/curation/curation-<x>.ts` + `curation-<x>.texts.ts`
  (titles, descriptions, parameter texts via `toolText`, read at registration);
  every name added to `CURATION_TOOLS` (`curation-tools.ts`) and registered
  through `registerCurationTool`; planned ones run through `runPlannedCall`.
- Core names: no `wlo_`, error replies through core's structured helpers,
  profile-driven parameters through `profileParams`/`hideParams` like the
  single tool they extend; a parameter the profile cannot write is hidden and
  reported, never dropped.
- `tools/list` snapshots for both built-in profiles updated by the test's own
  update path, and the diff read: only the new tools may appear.
- Tool counts in docs are NOT touched in P2 (P3 does docs); if
  `tests/guards/docs-claims.test.ts` measures a count against the docs and goes
  red, record it and adjust only the number the guard names.
- Registration order: after the single tool each extends; destructive ones at
  the end (before/after `delete_own_content` as on release).

### P2a — change-set behaviour + `update_contents`

1. Port to core (release `change-set.ts`, `confirm.ts`, `curation-shared.ts`,
   `curation-fields.ts`, `collections.ts`, `verify.ts`, `nodes.ts`):
   `FieldChange.mode`, `ChangeSet.named`, `ChangeSet.addTo`, the `added` and
   `subject` options of `buildChangeSet`; `addTo` and `mode` INTO the confirm
   fingerprint (same change — a preview that adds and one that replaces must
   not share a key); `collectDesired`'s `addMap`/`added`; `.max(MAX_KEYWORDS)`
   on `fieldSchema().keywords`; `createCollection`'s guard around
   `finishCollection`, `CollectionFields.extra`, `httpStatus` on
   create/rename failures; `MutationOutcome.code` and release's statuses/codes
   of `removeFromCollection`. Existing single tools (`update_content`,
   `create_content`, `add_to_collection`, …) must keep their current answers
   unless the release behaviour is the point — list every visible change.
   `update_content` gains the add parameters only if release's single tool has
   them; check, do not assume.
2. `services/write/update-many.ts` + tool `update_contents`.
3. Tests: release `write-add-values.test.ts`, `tools-update-contents.test.ts`,
   the tool tests of `collection-metadata-routing.test.ts`, the update-many
   parts of `plan-step-outcomes.test.ts`.

### P2b — `add_to_collections`, `remove_from_collections`, `submit_contents`

`filing-plan.ts`, `remove-plan.ts`, `submit-plan.ts` + the three tools. Filing
into a collection the caller may not write proposes (`collection-proposals.ts`,
P0). Tests: `tools-add-to-collections`, `tools-submit-contents`,
`tools-submit-content-outcomes` (if it covers the many tool), the remove parts
of `collection-maintenance`, the filing/submit parts of
`plan-step-outcomes`, the source-reading parts of `plan-item-label`,
`curation-open-outcomes` parts for these tools.

### P2c — `attach_fulltexts`, `create_collection_tree`, `delete_collections`

`fulltext-plan.ts`, `collection-tree.ts`, `delete-empty-plan.ts` + the three
tools; the `fulltext_held_bytes` gauge (core metric naming) with
`attach_fulltexts`. Siblings under one parent are created serially. Tests:
`tools-attach-fulltexts`, `tools-collection-tree`,
`tools-collection-tree-metadata`, `services-collection-tree`, the tree/delete
parts of `collection-maintenance` and `plan-step-outcomes`, the `findExisting`
test deferred from P0's `write-collection-children`.

### P2a outcome (2026-12-16)

`update_contents` registered; `npm test` 3160/3124 pass (wlo), 2874/2630 pass
(stock), 0 fail; typecheck and lint clean. Visible changes of existing tools:
`update_content` gains `addDiscipline`/`addEducationalContext`/`addUserRole`
(hidden per profile), `keywords` is bounded at `MAX_KEYWORDS`, the dimension
fields of `update_content`/`create_content` take one label or a list, the
preview opens with the named subject, a collection's title in a change set
comes from `cm:title` first; `addTo` and `mode` are in the confirm
fingerprint; `create_collection` reports a read-back that throws after the
collection exists as created-but-unverified. `update_contents` routes fields
that need editorial approval to suggestions, as on release.

Open, needs a decision of its own (safety-relevant): release refuses a
fuzzy vocabulary guess on WRITES and answers with candidates
(`resolveVocabMatch`, `RefusedValue`, `candidatesOf`); core still stores a
substring guess ("Wirtschaft" → Agrarwirtschaft), now also per
`update_contents` item. Also not ported: `update_content` routing a
collection's title/description to `cm:*`, and release's single-tool reading of
a rejected field write (`not_stored`, `outcomeOpen` from the status).

### P2b outcome (2026-12-16)

`add_to_collections`, `remove_from_collections`, `submit_contents` registered;
`npm test` 3232/3195 pass (wlo), 2946/2675 pass (stock), 0 fail; typecheck and
lint clean. No visible change to an existing tool's answer. `submit_contents`
checks the review receiver before it issues a key (no receiver or an unknown
one: `rejected`, no key). Item codes `is_original`/`not_checked` are item
states, not `ERROR_CODES`. `ItemStatus` gains `moved`. Not ported: the
single-tool changes of `removeFromCollection`, `submit_content` and
`add_to_collection` (proposing) — release behaviour of the single tools,
outside this package.

### P2c outcome (2026-12-16)

`attach_fulltexts`, `create_collection_tree`, `delete_collections`
registered (56 tools under WLO, 23 curating); `npm test` 3307/3270 pass (wlo),
3021/2750 pass (stock), 0 fail; typecheck and lint clean. Gauge
`fulltext_held_bytes`; the plan-store guard lets `fulltext-plan.ts` read
`livePlans` (a count for the 64 MiB hold bound) and nothing else. No visible
change to an existing tool. `create_collection_tree` writes subject and level
through `validateField` and so inherits the fuzzy-guess gap noted under P2a;
the preview shows the resolved label and the key binds to it.

## P3 — concrete

### T3.1 live tests (run 2026-12-17: 6/6 green)

**Outcome (2026-12-17, run with the user's go-ahead):** 6/6 green against the
local backend (`repository.127.0.0.1.nip.io:8100`, stock profile,
`MDS_ID=-default-`), cleanup complete. Measured: the tree endpoint is
available and takes 251 nodes in one request (HTTP 200, 9.2 s); `order=true`
stores positions, `order=false` stores none; contents are ordered by their
reference ids; a move files first and removes then. Not run against staging.

Port from `origin/release/v1.8.0:tests/live/collection-structure.test.ts` the
tests that exercise what group 1 ported: S3 (a new collection keeps subject,
level, keywords), "P3: contents are ordered by their REFERENCE ids, a move
files first and removes then, only empty collections are deleted" and
"P3: a tree created in one plan stands in the order of its input". S1 (order
read through the flat collection list) only if core has the reading side;
otherwise drop it and say why in the outcome. Bring `tests/live/cleanup.ts`
(`makeCollection`, `withCleanup`) along if the tests need it, adapted to core
names. Every live test goes through `requireLiveTarget` (`LIVE_HOSTS`) — no
new host. Release → core renames as in the P0 table. The file is excluded from
`npm test` by location; `npm run typecheck` must cover it. Running it writes to
a real repository and needs the user's explicit go-ahead — the implementer
does NOT run `npm run test:live`.

### T3.2 docs

- `docs/MCP-REFERENZ.md`, `docs/INTEGRATION.md`: the plan mechanism as a
  client sees it — one preview, one confirmation key, continuation calls with
  the same key, the 30-minute window, `plan_expired`/`plan_mismatch`/
  `too_many_plans`, the D1 exception (same identity may present the key again
  within 30 min to continue or replay; a key is bound to the identity that
  previewed it — another identity gets `mismatch` and the key stays unused),
  in-memory, one instance, gone after a restart. Name the seven tools.
- `docs/ERROR-CODES.md`: check that the three plan codes are complete (they
  were added in P1); add nothing that `ERROR_CODES` does not have.
- README.md / README.de.md / TOOLS.md / TOOLS-KOMPAKT.md: rows exist since P2;
  check every tool count stated in prose (the `docs-claims` guard measures
  them) and the count of curation tools.
- `CLAUDE.md`: (a) the migration block's sentence "Deferred until there is
  demand: release's plan/batch mechanics (`*_many`, `plan-runner`, batch
  upload)" becomes: plan runner and group-1 tools ported (2026-12-16, this
  plan file), batch upload / order / move / proposal tools still deferred;
  (b) the write-support block's "single-use token" rule gets the D1 exception
  in one sentence, plus the identity binding of keys; (c) the tool counts in
  the Architecture section ("16 under WLO, 15 on stock" curation tools, and
  any read-tool counts if wrong) — take the numbers from the `tools/list`
  snapshots, not from prose.
- `CHANGELOG.md` `[Unreleased]`: one entry per user-visible thing, each ending
  ", ported from release/v1.8.0": the seven tools; confirm keys bound to the
  previewing identity (a key from another identity answers `mismatch`); the
  D1 replay/continuation window; the new error codes; the metrics
  `edusharing_mcp_plans_held` and `edusharing_mcp_fulltext_held_bytes`; the
  visible `update_content` changes listed under "P2a outcome". Do not edit
  older entries.
- Never name `docs/edusharing-core-mcp-ziel.md` anywhere; do not edit other
  `docs/plans/*` files.

### P3 outcome (2026-12-16)

T3.1: `tests/live/collection-structure.test.ts` and `tests/live/cleanup.ts`
written and typechecked, NOT run (a run writes to a real repository and needs
the user's go-ahead). Ported all four release tests: S3 (a new collection keeps
subject, level, keywords), S1 (order read through `getChildCollectionsResult`
with `stored` and `listCollectionTree` — core has the reading side), the P3
contents/move/remove/delete-empty test and the tree-order test. Only renames
and import paths changed; both files go through `requireLiveTarget`.
T3.2: `MCP-REFERENZ.md` (seven rows, a plan section), `INTEGRATION.md`,
`ERROR-CODES.md` (`confirm_invalid` row names the identity binding; the three
plan codes were complete), `CLAUDE.md` (migration sentence, D1 exception,
curation counts 23 WLO / 22 stock), `PRIVACY.md`, `DEPLOYMENT.md` and the
submission checklist (16 -> 23 curation tools), `CHANGELOG.md`.

### P3 live run (2026-12-16, local backend, stock profile `-default-`)

4/4 green after one test fix. S3 first failed with `not_visible`: it resolved
`Physik`/`Sekundarstufe I` against the WLO tables, which are empty under the
stock profile, and wrote `[null]`. A probe (created and deleted again) showed
the repository stores `ccm:taxonid`/`ccm:educationalcontext` with valid stock
values (`460`, `compulsory education`) on a collection at creation, through the
metadata route, through the property route, and on a `ccm:io`. S3 now resolves
through the active profile (`vocabTable`) and fails if no label resolves.
Not run against staging (WLO profile) yet.
