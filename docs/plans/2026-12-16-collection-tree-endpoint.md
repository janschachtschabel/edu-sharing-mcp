# `create_collection_tree` over the repository's tree endpoint

Design and tasks in one file. Status: **implemented** (2026-12-16); see Outcome.

## Goal

Since edu-sharing 12.0 the repository creates a whole collection tree in ONE
request and ONE transaction (`POST /collection/v1/collections/{repo}/{parent}/tree`,
core commit 5b065d85cf, 2026-11-11). `create_collection_tree` uses it where the
instance has it and keeps today's node-by-node path everywhere else. The tool
surface, the preview, the confirm key and the plan key do not change: a caller
cannot tell which path ran, except that a tree no longer ends half-built.

Out of scope: `GET …/tree` for the read tools (`list_collection_tree`,
`browse_collection_tree`, `delete_collections`, the skill walk) — the gain is
unmeasured on large trees, see "Deferred". `POST …/fromFolder` — no use case.

## Measurements (2026-12-16; re-measure before contradicting)

Local backend 12.0 (service user, writes) and pre-staging 12.0 (anonymous,
reads). Every throwaway collection was deleted and answers 404 afterwards.
Probe scripts are not checked in; the live test below replaces them.

| # | Finding |
|---|---|
| M1 | **Availability:** `GET …/-home-/-root-/tree` answers **400** where the endpoint exists (local 12.0, 12.0 test server, pre-staging) and **404** where it does not (WLO staging 11.0). Anonymous, no write. |
| M2 | **Atomic:** a blank title deep in the tree, and a property refused under `obeyMds=false`, each answered 400 and left **nothing** behind (the parent's child count unchanged). |
| M3 | **Speed:** 57 collections (1 + 7 + 49) in **2.2 s** via POST, **19.9 s** via our `createCollection` per node. `GET …/tree` over the same 57: 0.3 s; with `includeReferences&fetchCounts`: 0.8 s. |
| M4 | **Properties land:** `cclom:general_keyword`, `ccm:taxonid` and the description (`cm:description`) read back as sent. |
| M5 | **Scope is NOT inherited.** Root `EDU_ALL`, child without scope → anonymous GET root 200, child **403**. No scope at all → whole tree private, root scope `null`. A child sent with `scope: EDU_ALL` is public (200). |
| M6 | **Silent drop:** an unknown property under `obeyMds` (default) → 200, not stored. `obeyMds=false` → 400. A vocabulary value outside the vocabulary (`ccm:taxonid = http://example.org/…`) is **stored unchecked** (200). |
| M7 | **Read visibility:** `GET …/tree` (sub collections with `SearchScope.MY` in the code) returned exactly the ids of our `/children` walk, anonymous and authenticated, local and pre-staging. |
| M8 | **Delete:** deleting the root of a POST-created tree removes the children too (404). |
| M9 | **Not settled:** whether `order=true` stores positions — creation order and requested order coincided in the probe. T1 measures it. |

## Design

**D1 — Detect, don't configure.** `treeEndpointAvailable()` probes M1 once per
process and caches `true`/`false`. Any other answer (5xx, network) is NOT
cached and counts as unavailable for this call — the old path is always safe.
No env variable and no `capabilities.ts` entry: the tool exists either way,
only its route differs. Lives in `services/write/collection-tree-bulk.ts`.

**D2 — One POST per NEW subtree.** With `onExisting: merge`, new collections
hang below existing ones at several places. The plan items are grouped by their
topmost new ancestor (a new item whose parent is the tool's root or an
`existing` step); each group is one POST below that parent. POSTs under the
SAME parent run one after another (the existing `lane`: siblings created at
once failed with an ACL concurrency 500 on staging, and there is no
measurement that the tree endpoint is immune); under different parents in
parallel.

**D3 — The plan runner stays the frame.** `treeStep` keeps its per-item
signature. The step of a group's root sends the POST and records the outcome
of every node of the group in a per-run map; the steps of its descendants
(which run after it, `after`) take their state from that map. A failed group
fails all its items with the group's code; `parent_failed` stays the rule for
items below a failed one. Nothing in `plan-runner.ts` changes.

**D4 — What is sent.** Every node carries `title`, `description` (if given),
`type: COLLECTION_TYPE`, `scope` and `properties` = the validated `extra` plus
`cm:title` (as `collectionBody` does). **Scope on EVERY node** (M5) =
`scopeForNewCollection(parentScope)` of the group's existing parent — the rule
the single path already applies, written out because the endpoint does not
inherit it. Query: `order=true` (if T1 confirms it; otherwise the existing
`withOrder` sets the order inside new subtrees too) and `obeyMds` left at its
default — values are validated before sending (`validateField`, M6 makes that
mandatory, not optional), and the read-back catches a silent drop.

**D5 — Read-back in ONE request.** After a 200, `GET …/{groupRoot}/tree?maxDepth=<group depth>&propertyFilter=-all-`
and compare every node by title path against what was sent — title,
description, `extra`, and scope (M5 is exactly the kind of loss a 200 hides).
The comparison is the one `confirmCollection` makes today, extracted as a pure
`collectionMismatch(node, fields)` in `collections.ts` and used by both paths —
no second copy of "what counts as landed". A mismatch makes the node
`unverified` with the detail, never `failed`: it exists. A read-back that
does not answer makes the group `unverified`, as today.

**D6 — Open outcomes.** Abort, timeout, 5xx, 429 → the group's items stay
`pending` with a code (today's rule: the abort hits the response, not the
work). The next call finds the group root by title under its parent (the
existing `mayExist` look). Because the POST is atomic (M2), a found root means
the WHOLE group exists: resolve the descendants' ids from one `GET …/tree`,
then run D5. A 4xx other than 429 → `failed`, `outcomeOpen: false` (M2:
nothing was created). The request gets its own time budget
(`TREE_POST_TIMEOUT_MS`, 60 s; 250 nodes ≈ 10 s by M3's rate, measured in T1).

**D7 — Order beside existing siblings.** A group root under an EXISTING parent
still goes behind that parent's existing children in plan order: `withOrder`
keeps running at those levels. Inside a new group, D4's `order=true` (or
`withOrder`, see M9) does it.

## Tasks

Each package opens with `/better-coding-workflow`; tests red first, a guard
proven red by injecting the violation.

- [x] **T1 — Live measurement of the open points** (local backend, throwaway
  data, cleanup; in `tests/live/collection-structure.test.ts`, skipped where
  M1 says unavailable): `order=true` stores positions that
  `listOrderChildren` reports (`hasPosition`) and a list order that differs
  from creation order; 250 nodes in one POST — time and success; the probe of
  M1 against the configured repository. Result goes into this file.
- [x] **T2 — `collectionMismatch`**: extract the pure comparison from
  `confirmCollection`, add scope. Existing tests stay green unchanged.
- [x] **T3 — `collection-tree-bulk.ts`**: `treeEndpointAvailable` (D1, caching
  rules tested with `fetchMock`: 400 → true and cached, 404 → false and cached,
  500/throw → false and NOT cached); `groupItems` (D2: interleaved existing
  nodes give several groups; a group never spans an existing node);
  `bulkBody` (D4: scope on every node, type, properties, `cm:title`);
  `createGroup` (POST + D5 read-back → per-item states; D6 status mapping).
- [x] **T4 — `treeStep` switch** (D3, D6, D7): bulk when available, today's
  code otherwise, untouched. Tests: a merge tree with two groups under one
  parent sends two POSTs in sequence; a 400 fails the whole group with
  `outcomeOpen: false` and leaves sibling groups alone; an abort leaves the
  group `pending`, the re-presented plan key finds the root, resolves the
  descendants from one GET and does NOT post again; a read-back missing a
  keyword gives `unverified` on exactly that node; 404 probe → node-by-node
  requests as before (assert the request list).
- [x] **T5 — Live contract** (local backend): the existing tree test runs the
  bulk path; add one merge case (existing middle node) and assert scope
  public-readable on a grandchild when the parent is `EDU_ALL` (M5 is the
  regression this guards). Staging (11.0) runs the fallback with the same test.
- [x] **T6 — Docs**: CHANGELOG `[Unreleased]` (Changed: one request and atomic
  on 12.0); `docs/MCP-REFERENZ.md` tool note (atomic per new subtree on 12.0,
  node by node before); `docs/ARCHITECTURE.md` if it describes the tree path.
  No new error code.

## Deferred (with the reason)

- **Read tools over `GET …/tree`.** M3/M7 say it is correct and fast on 57
  nodes; pre-staging's trees have ≤ 12 nodes and there the walk was not slower.
  Needs a measurement on a large tree (WLO-sized, ~1 700 collections) and a
  bound of our own — the endpoint caps only per level (`maxItems` 500), not in
  total. Candidates then: `list_collection_tree`, `delete_collections`' subtree
  read, `findExisting` in the preview.
- **`POST …/fromFolder`.** Folder → collections plus references; no caller.

## Suggested commit

`feat: create collection trees in one atomic request where the repository offers it`

## Outcome (2026-12-16)

**T1 (local backend 12.0, throwaway data, all deleted).**
`order=true` stores explicit positions: five children created with it listed in the requested order with
`hasPosition` true on all five, the same request with `order=false` listed them in the same order with
`hasPosition` false on all five (M9 settled: D4 sends `order=true`). 251 nodes (1 + 5 + 35 + 210, depth 4) in one
POST: HTTP 200 in 7.1 s and 8.5 s (two runs), all 251 read back through one `GET …/tree?maxDepth=4`. Probe of M1
against the configured local repository: 400, so the endpoint is there. Staging (11.0) was NOT run — live tests
were restricted to the local backend; the fallback is covered by the mock test with a 404 probe.

**T2** `collectionMismatch(node, fields, scope?)` in `collections.ts` is the one rule of "landed" for
`confirmCollection` and the tree read-back (scope compared only where stated; `CUSTOM_PUBLIC` equals `CUSTOM`).
`EduNode.collection` gained `scope`. `createCollection` reads the parent's scope through the exported
`newCollectionScope`, which the subtree route uses too.

**T3** `src/services/write/collection-tree-bulk.ts`: `treeEndpointAvailable` (400 true, 404 false, both cached;
anything else false, not cached; `_resetTreeEndpointProbe` for tests), `groupItems`, `bulkBody`, `createGroup`
(POST with `order=true`, 60 s budget, read-back in one GET), `resolveGroup` (the continuation read).

**T4** `treeStep` (`collection-tree.ts`) asks the probe once per run. A group's root step posts the subtree, or —
when a collection of that title already stands under the parent after an attempt of ours that carried a code —
reads it; the steps below a root report what the request made (or read the subtree themselves in a continuation
call). A root that appeared since the preview is `existing` and what hangs below it goes node by node. Siblings
under one parent keep the `lane`. A subtree below an existing node starts a group of its own. `withOrder` runs
only for the level of a group root; inside a group `order=true` set the positions. `plan-runner.ts` is untouched.
Deviation from D3: items below a refused root are failed by the runner as `parent_failed`, not with the root's
code (the runner's own rule, kept). The node-by-node code is unchanged: the existing tree and curation tests (443 in `tests/tools/curation`)
pass unmodified, because their mock answers 200 to the probe, which counts as "not available" and is not cached.
The tests that need the route use `collectionRepo({ tree: true })` (new opt-in in `tests/tools/curation/collection-repo.ts`).

**T5** `tests/live/collection-structure.test.ts`: T1 test, plus a merge case below an existing middle node under a
public (`EDU_ALL`) parent; the grandchild reports scope `EDU_ALL` and answers 200 to an anonymous read. The
existing "tree stands in the order of its input" test now runs the subtree route against the local backend.
`node --env-file=.env --import tsx --test tests/live/collection-structure.test.ts`: 6 tests, 6 pass, nothing left.

**T6** `CHANGELOG.md` `[Unreleased]` (Changed), `docs/MCP-REFERENZ.md` tool row. `ARCHITECTURE.md` does not
describe the tree path. No new error code, no tool text changed (`tools/list` snapshots unchanged).

**Gates.** `npm run typecheck` and `npm run lint` clean. `npm test`: WLO profile 3350 tests, 3312 pass, 0 fail,
38 skipped; stock profile 3064 tests, 2791 pass, 0 fail, 273 skipped. New offline tests: 10 in
`tests/services/write/collection-tree-bulk.test.ts`, 3 in `tests/services/write/collection-mismatch.test.ts`, 10 in
`tests/tools/curation/tools-curation-collection-tree-bulk.test.ts`. Dropping the scope from `bulkBody` turned 7 of
them red (restored).
