# Error codes

Every error answer of this server carries a **code** a program can act on,
beside the German sentence a model or a person reads. The codes are part of the
contract: stable, English, `snake_case`. A profile may reword the sentences
(through its `texts` layer); it never changes a code.

The authoritative list is `ERROR_CODES` in `src/services/failure-code.ts`.
`tests/guards/docs-claims.test.ts` keeps this document and that list equal.

## 1. The shape

A tool call that fails answers with `isError: true` and

```json
{
  "error": {
    "code": "upstream_busy",
    "message": "search_content: Das Repository ist gerade ausgelastet. Bitte in 12 s erneut versuchen. (ngsearch failed: 503 Service Unavailable retry-after=12)",
    "retryAfter": 12
  }
}
```

in `structuredContent`. `message` is the text block. A call that asked for
`outputFormat: "json"` gets the same object as its first text block, so a client
parsing block 0 never meets prose.

Every advertised `outputSchema` is published as `anyOf: [success, error]`. A
client that validates `structuredContent` against the schema (the MCP SDK client
does, also on `isError` results) therefore accepts a coded error instead of
throwing `-32602`.

Fields beside `code` and `message`:

| Field | When | Meaning |
|---|---|---|
| `retryAfter` | `upstream_busy` only | Seconds to wait: the repository's own `Retry-After` (delta seconds), else an estimate of 10. Never below 1. |
| `outcomeOpen` | every error of a write tool | `true`: the work may have happened although the call failed — look before repeating. `false`: proven that nothing was written. |
| code-specific | see the table | e.g. `candidates`, `reason`, `field`, `reasons`, `nodeId`. |

## 2. The codes

| Code | Raised when | Retry? |
|---|---|---|
| `invalid_input` | The arguments contradict themselves or lack a part (no id and no name, duplicate ids, a licence group where one licence is needed, a filter name `search_content_many` does not know). Also when they fall outside the tool's input schema or name no tool — the MCP SDK refuses those before the tool runs, and `message` is its text. Nothing was asked upstream. `field` names the argument where one is to blame. `start_flow`: `reason: "bad_inputs"`, with `problems: [{nodeId, problem}]` naming each record that may not go to the flow (`not_a_record`, `is_reference`, `not_writable`, `not_found`, `not_readable`, `unchecked`). | No — change the arguments. |
| `unsupported_filter` | A filter on a dimension this instance cannot filter on. | No. |
| `unresolved_filter` | A filter value that is in no vocabulary. | No — use another value. |
| `ambiguous_collection` | A collection title matched none or several collections. `reason` is `several`, `none` or `unverified`; `candidates` lists up to five with path. | No — pick an id. |
| `not_a_collection` | The id names something that is not a collection. | No. |
| `not_found` | The repository answered 404, or a name matched nothing. `reason: "unknown_job"` (`flow_status`): a job this login did not start through this server — answered without asking the b-api, also after a server restart. | No. |
| `forbidden` | The repository answered 401/403: not public, or the login is not enough. From the b-api (`list_flows`, `flow_status`, `cancel_flow`): `reason: "rejected"`, and the b-api's own word as `bapiCode` (e.g. `EDU_USER_NOT_VERIFIED`, or the missing b-api tool permission). | No (perhaps with another login). |
| `auth_required` | A write tool was called without a login. The answer carries `_meta["mcp/www_authenticate"]` so the host can offer the login. `reason: "personal_login_required"`: the tool needs the person's OWN login and refuses the shared service account even where it may write (`delete_own_content`). The flow tools answer the same case with `reason: "login_required"`, and `reason: "edu_user_required"` when the b-api recognised no person behind a login. | After logging in. |
| `timeout` | We stopped waiting. The work may have finished upstream. | Yes. For a write: look first (`outcomeOpen: true`). |
| `upstream_busy` | The repository answered 429 or 503 (for the flow tools: the b-api, `reason: "rate_limited"`). | Yes, after `retryAfter` seconds. |
| `upstream_error` | Any other repository failure, including a lost connection. A repository that could not be reached names the network cause in `message`, e.g. `fetch failed (UNABLE_TO_GET_ISSUER_CERT_LOCALLY)`. | Yes, a bounded number of times. |
| `internal_error` | A mistake of this server. The detail is in the server log only, never in the answer. | No — tell the operator. |
| `confirm_invalid` | The confirmation token is unknown, used, expired, belongs to another change or was previewed by another login. `reason`: `unknown`, `expired`, `mismatch`. | Call again without a token and confirm the new preview. |
| `rejected` | A write refused before anything was sent: invalid field values (`reasons`; a vocabulary value that is no name, alias or URI of an entry is refused, and `candidates: [{field, value, suggestions}]` names the entries near it), a duplicate (`reason: "duplicate"`, `existingNodeId`), a step this instance cannot perform. `attach_fulltext` names its cause in `reason`: `would_replace_file` (the record carries a file or an earlier text, which the write would replace), `link_record`, `not_a_record`, `exists`, `changed_since_preview` (checked again right before the write). `start_flow`: `reason: "not_allowed"` — the flow is not in `BAPI_FLOWS`, or the b-api does not release it for this login. | No — change the request. |
| `write_unverified` | The repository accepted a write and the read-back does not confirm it. `outcomeOpen` says whether it may still have landed. `attach_fulltext`: `reason` `not_stored` (the text read back differs), `unverified` (it could not be read back). | Look at the record first. |
| `nothing_to_do` | The requested change is already in place. | No. |
| `plan_expired` | A continuation or confirmation key names a stored plan that is gone: older than 30 minutes from its confirmation, or lost when the server restarted. `outcomeOpen: true` — earlier calls of the same plan may already have run steps. | Call again without a key; the new preview shows what is already done, and the person confirms again. |
| `plan_mismatch` | The key belongs to a plan of another login or of other arguments. `outcomeOpen: true` — that plan may have run steps and continues with its own arguments. | Repeat the call with exactly the confirmed arguments, or without a key for a new preview. |
| `too_many_plans` | The login already holds five unfinished plans. Nothing was written and the confirmation key stays valid until it expires. `outcomeOpen: false`. | Finish a running plan with its `continuationToken`, then repeat the call with the same key. |

Not errors: `get_content_text` and `get_url_text` answer a text they could not
obtain normally, with an empty `text` and a `reason` (`text_unreadable`,
`access_denied`, `private_host`, …), because their widgets render that state.

## 3. `outcomeOpen` for write tools

Every error of a write tool carries `outcomeOpen`. It is `false` only where the
repository is **proven** to have done nothing:

- the call was refused before anything was sent (validation, missing login,
  unknown token, record not found), or
- the repository answered with a 4xx other than 429, or
- the connection was never made (`ECONNREFUSED`, DNS failure, TLS failure).

Everything else is open: a timeout, a connection lost after sending, a 5xx, a
429, a read-back that could not be done. A client that repeats a create on
"failed" makes a duplicate; on `outcomeOpen: true` it looks first.

## 4. `missing`: parts of an answer that did not come back

An answer that bundles several reads names the parts that failed instead of
handing out an empty list that reads as "there is nothing":

```json
"missing": [{ "part": "collections", "code": "upstream_busy", "retryAfter": 10 }]
```

`code` is one of `timeout`, `forbidden`, `not_found`, `upstream_busy`,
`upstream_error`; answers with per-part filters add `unsupported_filter` and
`unresolved_filter`, `get_collection_overview` adds `not_checked`. The rest of the
answer is complete.

| Tool | Parts |
|---|---|
| `search_all` | `collections`, `topicPages`, `wikipedia` |
| `get_related_content` | `seed`, `siblings` |
| `get_node_details` | `node`, `parents`, `textContent` |
| `get_nodes_details` | each node id |
| `get_collection_overview` | `breadcrumb`, `subcollections`, `contents`, `stats`, `skills`, `collectionText` |
| `count_content_matches`, `search_content_many` | each query id |
| `get_collection_text` | each collection id |
| `search_topic_pages` (by `query`), `get_topic_page_content` (by `query`) | `portals` (the top-level listing), `collections` (the keyword search, when neither backend answered), `candidates` (a matched collection whose pages could not be read; the code of the first such failure) |

### `notices`: a parameter this instance cannot serve

A SUCCESS answer can carry `notices` beside its own fields. Today there is one
code, `capability_missing`: the call sent an enrichment parameter whose
capability this instance lacks (`includeCompendium`, `includeSkillRegistry`,
`skillContext`, `includeWikipedia`). The value was ignored, and the rest of the
answer is complete:

```json
"notices": [{ "code": "capability_missing", "param": "includeCompendium", "capability": "collectionText" }]
```

The same notice is a text block right after the first one. It is not an error
code (the call did not fail), so it is not in §2. Every advertised success shape
declares `notices`, so a strict client accepts it.

## 5. REST

`/api/*` answers a failed handler with HTTP 500 and the same code:
`{ "error": "Internal server error", "code": "upstream_busy", "retryAfter": 8 }`.
A malformed request is 400 with `code: "invalid_input"`, an absent resource 404
with `code: "not_found"`, a refused one 403 with `code: "forbidden"`.

## 6. This server's own 429

When one of THIS server's limiters refuses — not the repository's — every
surface answers `429` with `Retry-After` set to the rest of that limiter's
window (whole seconds, at least 1), and the body repeats the wait beside a code:

| Code | Raised when |
|---|---|
| `rate_limited` | A request budget is spent: `RATE_LIMIT_RPM` on `/mcp`, `API_RATE_LIMIT_RPM` on `/api/*`, the `/auth*` and `/oauth*` budgets. |
| `too_many_logins` | One address (or one access block on `/mcp`) presented too many DISTINCT logins in its window (`AUTH_CREDENTIAL_LIMIT`, `TICKET_CREDENTIAL_LIMIT`). |

On `/mcp` the body is a JSON-RPC error, because its clients parse every answer
as JSON-RPC:

```json
{ "jsonrpc": "2.0", "id": null,
  "error": { "code": -32029, "message": "Rate limit exceeded. Retry after 37s.",
             "data": { "code": "rate_limited", "retryAfter": 37 } } }
```

Everywhere else it is plain JSON, `{ "error": "…", "code": "rate_limited",
"retryAfter": 37 }`; on `/auth*` and `/oauth*` the `error` text is German,
because those pages show it to a person. These codes describe an HTTP refusal,
not a tool answer, and are therefore not in the table of §2.
