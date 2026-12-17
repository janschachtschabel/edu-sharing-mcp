# edu-sharing MCP Server

> 🇬🇧 English (canonical) · 🇩🇪 [Deutsche Fassung](README.de.md)

A [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server that lets
AI agents **search and retrieve open educational resources (OER)** from
[WirLernenOnline (WLO)](https://wirlernenonline.de) via the public
edu-sharing REST API.

It exposes **33 read tools** under the WLO profile (26 on a stock `edu-sharing-default` instance: the tools that need skills, collection texts, publishers, text extraction, a URL search or Wikipedia are registered only where the instance can serve them; `get_url_text` is removable via `DISABLE_UNSAFE_TOOLS`) for full-text search, collection/topic-page browsing,
metadata lookup, and vocabulary resolution — all against the anonymous, read-only
public API. Without a login that is the whole surface: no authentication, no writes.

On top of those sit **23 curation tools** (22 on a stock instance; creating, editing,
submitting, full texts, collections, compendium texts, metadata proposals, which variant a
topic page renders, deleting) and, when `BAPI_FLOWS` is set, four flow tools
(`list_flows`, `flow_status`, `cancel_flow`, `start_flow`). The curation tools
are *listed* for every caller — that is how a client learns a login is worth
starting — and **refuse without one**, answering with the challenge that asks the
host to sign the user in. Every change is previewed and confirmed before it
happens, and read back afterwards — see [Curation](#curation-writing-to-wlo).

---

## Hostinger deployment (this fork)

`docker-compose.yml` in the repo root is built for the Hostinger Docker Manager
(**Compose → Compose from URL**). It pulls the image
`ghcr.io/janschachtschabel/edu-sharing-mcp:latest`, which
`.github/workflows/ci.yml` builds on every push to `main`. Hostinger's
Traefik provides HTTPS.

1. The image is public (it inherits the public repository), so the VPS pulls it
   without a login. Docker Hub gets the same image under
   `<DOCKERHUB_USERNAME>/edu-sharing-mcp` (set `IMAGE=` to use it).
2. Compose from URL: `https://github.com/janschachtschabel/edu-sharing-mcp`,
   give each instance its **own application name** (e.g. `mcp-wlo`, `mcp-nipio`).
3. Edit the project's `.env`: replace its content with one of the two blocks in
   section 0 of `.env.example`, fill in `DOMAIN` (bare hostname, e.g.
   `srvNNNNNN.hstgr.cloud`), redeploy.
4. Simplest: one subdomain per instance (Hostinger VPS hostnames have a DNS
   wildcard), e.g. `DOMAIN=mcp.srvNNNNNN.hstgr.cloud`, `PATH_PREFIX` empty →
   `https://mcp.srvNNNNNN.hstgr.cloud/mcp`. Several instances on one host name
   instead differ by `PATH_PREFIX` and `PORT` (PORT also
   names the Traefik router, so it must be unique per VPS):
   `https://<DOMAIN>/wlo/mcp`, `https://<DOMAIN>/nipio/mcp`. For tests each one is
   also reachable directly as `http://<VPS-IP>:<PORT>/mcp`.
5. Personal logins / write tools (optional): add `AUTH_PRIVATE_KEY=auto` and
   `PUBLIC_BASE_URL=https://<DOMAIN>` to `.env` and redeploy. The server
   generates its key on first start and keeps it in the `/data` volume; no
   openssl, no multi-line value in the panel editor.

Diagnosis in the Docker Manager web console: `cat /docker/<app>/.build.log`,
`docker logs <app>-edu-sharing-mcp-1`.

## Table of contents

- [Concept](#concept)
- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Configuration](#configuration)
- [Running the server](#running-the-server)
- [REST API](#rest-api-public-read-only)
- [Prompt launcher](#prompt-launcher)
- [Tools](#tools)
- [Signing in with OAuth](#signing-in-with-oauth)
- [Curation](#curation-writing-to-wlo)
- [Output formats](#output-formats)
- [Filters & vocabulary](#filters--vocabulary)
- [Deployment](#deployment)
- [Security & operations](#security--operations)
- [Architecture](#architecture)
- [Development](#development)
- [Further documents](#further-documents)

---

## Concept

In WLO, a **Sammlung** (collection) bundles educational content by topic,
subject, or level; sub-collections are sub-topics. A collection that carries a
`ccm:page_config_ref` property additionally has a curated **Themenseite** (topic
page): a page layout of **swimlanes** (Schwimmlinien / carousels) with
target-group specific variants (teachers / learners / general).

The two are therefore **not** interchangeable. Every Themenseite is a Sammlung,
but only some Sammlungen have one — measured for "Mathematik": 5 collections, 1
topic page. `search_collections` finds all of them,
`search_topic_pages` the subset with a curated page.

Everything the server returns is public OER metadata; the server is a thin
proxy in front of edu-sharing with no database of its own. It keeps only in-memory
state (the skill-registry cache, confirmation tokens, batch plans) and the
access-registry file.

## Features

- **33 MCP read tools** under the WLO profile, 26 on stock edu-sharing (registered by capability; `SKILL_TOOL_MODE=one-tool` swaps `search_skill` for `get_skill_for_task` — `get_skill` stays in every mode) — content search, collection search, combined search, topic
  pages and their swimlane content, subject portals, tree browsing, node
  details (single & bulk), vocabulary lookup, publisher lookup, health check,
  Wikipedia (lead extract or the FULL article via `fullText`), full compendium text, full text
  of a material, scoped in-collection search, related content, collection
  statistics, node breadcrumb, a material's collection membership, sign-in
  status, **WLO skill discovery and retrieval**, and the ChatGPT
  `search`/`fetch` knowledge tools. `get_url_text` (text of an arbitrary web
  address) is declared **unsafe** and removable via `DISABLE_UNSAFE_TOOLS`.
- **23 MCP curation tools** (22 on stock) — visible to ALL callers but usable only
  after sign-in (they refuse at call time and request the login): create, edit,
  submit and delete records; create, rename, fill, empty and delete collections;
  write compendium texts; propose, list and decide metadata suggestions. Every
  change runs through a preview with a single-use confirmation token and is read
  back afterwards. Full list with chat triggers: [docs/TOOLS.md](docs/TOOLS.md).
- **OpenAI Apps SDK support** — display tools return `structuredContent`
  (per-tool `outputSchema`) with read-only `annotations`, the server advertises
  cross-tool `instructions`, and **four inlined `ui://` widgets serve thirteen tools** (`search_content` and the other hit-list tools, plus `search`/`fetch` under `SEARCH_OUTPUT_MODE=rich`)
  (search results — shared by every tool that returns a hit list, with an
  in-widget detail view, tile selection and per-tile follow-up actions;
  topic-page swimlanes under a title/description header, each card openable;
  an interactive collection browser; and a reading view for a material's full
  text),
  each described by widget `_meta` (description, CSP, `prefersBorder`) —
  theme-aware, WCAG 2.2 AA, DE/EN. Non-Apps clients are unaffected.
  Buttons that continue the conversation inject a chat message, which is a
  **ChatGPT extension** (`sendFollowUpMessage`); the MCP-Apps standard bridge
  offers no equivalent, so on other hosts those buttons are omitted rather than
  rendered dead, and the widgets are display-only. Local interaction (detail
  view, back, expanding the tree) works everywhere.
- **Quality reranking** — multi-query expansion (synonyms, keyword, title,
  stop-word variants) fused with Reciprocal Rank Fusion (RRF) and a metadata
  quality score. Deterministic ordering.
- **Two transports** — stdio and a standalone Streamable HTTP server — both from
  one transport-agnostic server factory.
- **Public REST layer** (HTTP mode) — read-only `GET /api/{search,compendium,
  topic-page,wikipedia}` wrappers over the same services, for non-MCP AI tools
  and the prompt launcher. Rate-limited, CORS `GET`, validated. See
  [REST API](#rest-api-public-read-only).
- **Prompt launcher** (HTTP mode) — a self-contained, bilingual (DE/EN) static
  page at `/launcher.html`, guided by **Boerdi** the WLO owl: pick your AI and one
  **Open** button hands that chat the knowledge to use the WLO services itself
  (search + raw JSON + ready-made skills from `GET /api/collection`), as a
  Claude/ChatGPT/Copilot/Gemini message. Advanced query fields collapse by default;
  a bookmarklet pre-fills a selection. See [Prompt launcher](#prompt-launcher).
- **Personal access blocks** (HTTP mode, opt-in via `AUTH_PRIVATE_KEY`) — a
  page at `/auth` where someone signs in with their own WLO account and gets an
  access block whose password was encrypted **in the browser**. They paste it
  once into their AI host and revoke it at `/auth-revoke.html`. Unlike a Basic
  header, the block is unreadable to the AI provider, useless against anything
  but this server, and withdrawable without a password change.
- **German ⇄ URI vocabulary** — filters accept German labels
  (`Mathematik`, `Grundschule`, `Lehrer/in`, `Video`) or full URIs.
- **Hardened HTTP mode** — upstream timeouts, request-body size limit, per-IP
  rate limiting, URL-encoded node IDs, structured JSON logging.

## Requirements

- **Node.js ≥ 22** (pinned in `package.json` `engines`; CI and the Docker image
  build/test against Node 24).
- **npm ≥ 9**.

## Installation

```bash
git clone <repo-url>
cd wlo-mcp-server
npm install
npm run build
```

**Optional — let people sign in with their own WLO account** (HTTP mode). Skip
this and the server reads anonymously; `/auth` then says it issues no access.

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out authkey.pem
[ -n "$(tail -c1 .env)" ] && echo >> .env   # .env may lack a trailing newline
printf 'AUTH_PRIVATE_KEY="%s"\n' "$(cat authkey.pem)" >> .env
chmod 600 authkey.pem .env
docker compose config > /dev/null && echo "env OK"   # under Docker: parse check
```

A `.env` file is **not** a shell: writing `AUTH_PRIVATE_KEY="$(cat key.pem)"`
into it stores that literal text and the key is rejected at startup. The `printf`
above writes the PEM itself. The `tail -c1` guard matters — appending to a file
whose last line has no newline glues the key onto that line, and compose then
refuses to parse the file at all (hit in the field, 2026-08-05). The public key is derived from it — there is no
second variable. **Whoever holds this key can decrypt every issued block back
into a live WLO password**: server only, never the image or the repository.

## Configuration

All configuration is via environment variables. Copy `.env.example` to `.env`
and adjust as needed — `npm run dev`, `dev:http`, `start` and `start:http` load it
via Node's `--env-file-if-exists`, and `docker compose` picks it up on its own.
(`npm test` deliberately does NOT: the suite must not depend on a local file.) `REPOSITORY_URL` is required — the
server refuses to start without it; everything else has sensible defaults.

### Minimal configuration per mode

`REPOSITORY_URL` is the only variable every mode requires. A WirLernenOnline instance
also needs `PROFILE=wlo` — without it the server treats the repository as a stock
edu-sharing and offers no subject or level filters. What else a setup usually sets
depends on how the server runs:

| How it runs | Start | Must set | Usually set as well |
|---|---|---|---|
| Local, stdio (MCP client starts the process) | `npm run dev` / `node dist/stdio.js` | `REPOSITORY_URL` | — |
| Local, HTTP | `npm run dev:http` / `npm run start:http` | `REPOSITORY_URL` | `PORT` (default `3000`) |
| Docker image, stdio | `docker run -i -e REPOSITORY_URL=… … node dist/stdio.js` | `REPOSITORY_URL` | — |
| Docker Compose (vServer, HTTP) | `docker compose up -d` with `.env` | `REPOSITORY_URL` in `.env` | `TRUST_PROXY=1` behind the proxy; see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |

### All variables

| Variable | Default | Scope | Description |
|---|---|---|---|
| `REPOSITORY_URL` | — (**required**) | all | edu-sharing instance the server talks to. **There is no default:** the server, the Docker image and the maintenance scripts refuse to start without it (a default once let a deployment whose `.env` lacked this line write into the live catalogue). Paths are identical across instances, so this base URL is the only switch between repositories. Input is forgiving: whitespace, trailing slash(es), and a trailing `/rest` are stripped; a missing protocol defaults to `https://`; a bare host gets `/edu-sharing` appended. Suspicious values (deep `/components/...` links, double `/edu-sharing`) log a startup warning. |
| `PROFILE` | `edu-sharing-default` | all | Metadata profile: which property carries subject, educational level, content type, … on this instance, which vocabulary labels them and which of them can be filtered or written. A built-in id (`edu-sharing-default` for a stock edu-sharing, `wlo` for WirLernenOnline; shipped in `profiles/`) or the path to a JSON profile. A profile that does not load stops the server. See [`docs/PROFILES.md`](docs/PROFILES.md). |
| `MDS_ID` | from the profile (`-default-`; `mds_oeh` for `wlo`) | all | Metadata set the search endpoints are sent to. A plain edu-sharing knows no `mds_oeh` and answers 400 — set `-default-` there. Only letters, digits, `_`, `.` and `-`. |
| `DERIVE_RESOURCE_TYPE` | on for `mds_oeh`, otherwise off | all | Whether a medium word in the query (video, worksheet, …) is turned into a content-type filter on `ccm:oeh_lrt_aggregated`. Only the OEH metadata set knows that criterion; elsewhere the repository answers 400 and the whole search fails. `1/true/yes/on` or `0/false/no/off`. |
| `COLLECTION_TYPE` | `EDITORIAL` on `mds_oeh`, otherwise `default` | all | Collection type used by `create_collection` and `rename_collection`. Letters, digits and `_`. |
| `DISABLED_TOOLS` | _(unset)_ | all | Tools the server does not offer at all. Comma-separated names; an entry ending in `*` is a prefix (`delete_*` removes all four delete tools: `delete_content`, `delete_collection`, `delete_collections`, `delete_own_content`). Tools whose capability the instance lacks are absent anyway. Example: `DISABLED_TOOLS=delete_*,get_wikipedia_summary`. |
| `MCP_SERVER_NAME` | `edu-sharing-mcp` | all | The name the server reports in the MCP handshake, in `/health` and in every log line. A WLO instance sets `wlo-mcp`. Letters, digits, `.`, `_` and `-`, at most 64 characters; anything else falls back to the default. |
| `REPOSITORY_NAME` | `edu-sharing` | all | The repository's name as people say it. It appears in the server instructions ("This server gives access to <Name>, an edu-sharing repository …"), in the search status line and in the login messages. Letters, digits, spaces and `. , ' & ( ) _ -`, at most 60 characters; anything else falls back to the default. A WLO instance sets `WirLernenOnline`. |
| `REPOSITORY_ALIASES` | _(unset)_ | all | Further names users know the same repository by, comma-separated, at most 5 (same character rules as `REPOSITORY_NAME`; invalid entries and repeats of the name are dropped). The server instructions tell the model that all of them mean this server. A WLO instance sets `WLO,openeduhub`. |
| `ROOT_COLLECTION_ID` | unset | all | Collection whose children form the top level (start of `search_collections` without `parentNodeId`, subject lookup in `browse_collection_tree`, topic-page leg of `search_all`). Unset, the repository's public level-0 collections are used (collection API, `scope=EDU_ALL`). **WLO must set it** to `5e40e372-735c-4b17-bbf7-e827a5702b57` (prod and staging): its portals sit under one parent and its level-0 list is a different set. Repository-bound. |
| `SKILLS_COLLECTION_ID` | _(unset)_ | all | nodeId of the WLO collection holding the launcher **skills** (uploaded Markdown files). When set, `GET /api/collection` with no `nodeId` defaults to it, and `search_skill` narrows to that subtree. Unset → callers pass an explicit `?nodeId=`. |
| `SKILL_TOOL_MODE` | _(unset)_ | all | `one-tool` replaces `search_skill` with `get_skill_for_task`, which ranks and loads in one call — the tool count does not change (56 under WLO, 48 on stock), and `get_skill` stays in every mode: the registry and every collection result hand out nodeIds only it can load. Fewer round-trips, less control over the choice. Anything else leaves the search in place. |
| `DISABLE_SKILL_SEARCH` | _(unset)_ | all | `1`/`true`/`yes`/`on` removes `search_skill`, the repository-wide skill search, for a deployment that reaches skills through the collection that approves them. `get_skill` and `get_skill_registry` stay in every case. No effect with `SKILL_TOOL_MODE=one-tool`, where `get_skill_for_task` is the only way to find a skill. Anything else (including `false`) leaves the search on. |
| `SEARCH_OUTPUT_MODE` | `lean` | all | `rich` makes the ChatGPT knowledge tools `search` and `fetch` answer with the `search_all` buckets and the full record (preview image, download link) plus their widgets, instead of the bare `{id,title,url}` / `{id,title,text,url,metadata}` shape. It switches both together, because `search` → `fetch` is one flow. Costs tokens (several times the text per search), and whether a connector accepts extra fields beside `results` is unmeasured — check a Deep Research prompt after switching on; the way back is this variable. |
| `SKILL_CACHE` | _on_ | all | Keeps each collection's approved-skill catalogue warm in the background, so a collection result carries it for **0** extra requests. Set to `off` (or `0`/`false`/`no`) to switch off the background work **and** the per-request live fallback — the collection output then carries the free pointer to `get_skill_registry` again. See [the skill-registry cache](#skill-registry-cache). |
| `SKILL_CACHE_REFRESH_MS` | `300000` | all | How often the background tick drains its queue and renews entries past the TTL. Clamped to 60 000 – 3 600 000. |
| `SKILL_CACHE_TTL_MS` | `600000` | all | How long a remembered answer stands before it is checked again. Never below the refresh interval. A registry created two minutes ago therefore appears with a delay — `get_skill_registry` and `includeSkillRegistry: true` read live and see it at once. |
| `POOL_SIZE` | `25` | all | Candidate pool size **per search variant** for reranking (`enhancedSearch`) — **not** the number of returned hits (that is `maxResults`). Smaller = faster/smaller fetches at minimally lower recall. |
| `FETCH_TIMEOUT_MS` | `20000` | all | Per-request timeout (ms) for every upstream edu-sharing call. Prevents a hung backend socket from blocking a tool call. Sized from measurement (staging, 2026-08-02): creating a record without a URL takes 4.2–8.0 s, every other call under 2.5 s. A create or update that carries `ccm:wwwurl` gets its own 60 s budget (`WWWURL_WRITE_TIMEOUT_MS`), because the repository renders the page; the operator's setting is never lowered. |
| `SERVICE_USER` / `SERVICE_PASSWORD` | _(unset)_ | all | Optional service account. Unset (default) → the server reads **anonymously**, public content only, exactly as before. Both set → every call authenticates as that one account via HTTP Basic, so **all** users of this MCP see the same elevated content. Use a purpose-made, read-only account: whatever it can see, every user can see, and edu-sharing's audit trail shows the service account rather than the person. Half a credential is treated as none. **Wrong credentials do not downgrade to public content** — the repository answers `401` (measured against production 2026-07-31, on the identity and the search endpoints alike), so every query fails and the server returns nothing at all. Unset both variables to run anonymously instead. Check with the `auth_status` tool: `mode: "service"` together with `authenticated: false` means the credentials are being rejected. HTTP Basic is used because it is the only scheme besides the session cookie that edu-sharing's own OpenAPI declares. **Scope:** the service account applies to the MCP endpoint only. The public REST layer (`GET /api/*`) and the launcher stay anonymous by design — they are reachable from the internet without any login, so letting them inherit the account would make everything it can see world-readable. A credential over a non-`https` repository URL is sent in the clear (Basic is base64, not encryption); the server warns about this at startup. |
| `ALLOW_SERVICE_WRITES` | _(unset)_ | all | Allows the **service account** to use the curation (write) tools. Off by default: a change made under a shared account is attributable to nobody — the repository history records the account name, not the person who asked for it. A caller with their own WLO login may always write and needs nothing here; an anonymous caller never can — they see the tools (that is how their client learns to offer a login) and every call is refused. This also governs stdio, where the credentials come from the environment and therefore count as a service account. Accepted values: `1`, `true`, `yes`, `on`; anything else (including `false`) leaves it off. See [Curation](#curation-writing-to-wlo). |
| `ALLOW_PREPARED_WRITES` | _(unset)_ | all | Lets a signed-in caller *prepare* a write instead of executing it: the answer then describes the request that another party — typically a widget in the user's browser, with the user's own session — sends. It grants no write right (unlike `ALLOW_SERVICE_WRITES`), and anonymous callers cannot prepare. Off unless the server is embedded somewhere. Accepted values: `1`, `true`, `yes`, `on`. |
| `REVIEW_RECEIVER` | _(unset — `submit_content` and `submit_contents` refuse)_ | all | Group (`GROUP_…`) or user a record submitted for editorial review is assigned to. There is deliberately no default: a repository accepts a submission to an unknown receiver with `200` and nobody ever sees it. A group is looked up before every submission; on `404` nothing is submitted. A WLO instance sets `GROUP_ORG_WLO-Uploadmanager`. |
| `AUTH_PRIVATE_KEY` | _(unset)_ | http | PKCS#8 PEM enabling **personal access blocks**: a user fetches an encrypted block at `/auth`, pastes it once into their AI host's `Authorization` field as `Bearer …`, and can revoke it at `/auth-revoke.html` (or `/auth/revoke` — the same page), either by pasting the block back or by logging in to end every access of the account at once. The second way is the only one open to OAuth users, who never see their block. Each account keeps its ten most recent blocks. Unset means the whole feature is off — the `/auth/…` endpoints answer 404, the pages say so, and a Bearer header is refused exactly as before. The public key is DERIVED from this one, so there is no second variable to drift. Generate with `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`, or set `auto` to have the server generate and keep it in the `/data` volume; a PEM flattened into one line (spaces, `\n`, base64) is accepted too. **This key decrypts every issued block back into a live WLO password** — keep it in the server's `.env`, never in the image or the repository. |
| `AUTH_PRIVATE_KEY_PREVIOUS` | _(unset)_ | http | The previous key during a rotation. Blocks are always issued with the current key but opened with either, so a rotation does not invalidate every user's configuration at once; remove it once the overlap window is over. An unusable value here switches the feature **off** rather than silently dropping the window — otherwise exactly what the window exists for would break, and you would hear about it from users instead of from the boot log. |
| `AUTH_REGISTRY_PATH` | `/data/access-registry.json` | http | Where the allow-list of issued access ids lives. It holds ids, user names and issue times — **never a credential**. It is a POSITIVE list: lose it and every issued block stops working (inconvenient) rather than every revoked block starting to work again (unsafe). In Docker this is the one writable volume; `read_only: true` still covers everything else. **Back it up.** |
| `PUBLIC_BASE_URL` | _(unset)_ | http | The public origin clients type in, e.g. `https://wlo-mcp.example.org` — scheme and host, no path. It is what the OAuth discovery documents (`/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`) name as their own endpoints. Unset means those paths answer 404 unless `TRUST_PROXY=1`, in which case the origin is derived from the request's `Host` header — which the CALLER supplies. Set it: a forged header would otherwise point somebody's client at a login page we do not own. Independent of the access-block feature only in appearance — both are off without `AUTH_PRIVATE_KEY`, since an OAuth login issues exactly the same access block. |
| `INBOX_ID` | `-inbox-` | all | nodeId of the folder new records are filed in when the server writes under the **service account** (a personal login files to `-userhome-` instead). The default is the repository's own `-inbox-` alias; set a nodeId to file into a shared folder. Node ids are repository-bound, so there is deliberately no built-in id. |
| `AUTH_CREDENTIAL_LIMIT` | `10` | HTTP mode | How many **distinct** logins one client address may present within 10 minutes; over the limit returns 429. The server forwards a client-supplied `Authorization` header upstream, so it could be used to guess WLO logins from *our* address. A requests-per-minute cap is the wrong instrument here — a per-user client sends its header on **every** call — so the signal is the number of different logins: a real person has exactly one. `0` disables the check. |
| `TICKET_CREDENTIAL_LIMIT` | `200` | HTTP mode | The same cap for `POST /auth/ticket`, where an embedded widget exchanges the ticket of whoever is signed in on the host page — on its **own** budget and its own buckets, so a visitor's page reloads cannot spend the same address's `/auth/issue` budget. Twenty times the row above, and for the reason that endpoint's CORS carve-out already rests on: a ticket is machine-issued and unguessable, so the number of *different* ones an address presents says nothing about an attack — while the address is routinely shared, because an embedded widget on a portal page puts a whole class behind one NAT. At `10` the eleventh signed-in person of the day was refused. Not unlimited either: the bucket retains one digest per distinct ticket for the window, and this is what bounds that. It is the looser of the two bounds anyway — `API_RATE_LIMIT_RPM` already caps an address at ~300 attempts in the same window. `0` disables the check. |
| `READY_PROBE_MS` | `30000` | HTTP mode | Interval of the repository probe behind `GET /ready`: one one-hit anonymous search, which also warms the search path after a start. `0` = no periodic probe; `/ready` then probes on demand, at most once per 30 s. |
| `METRICS_TOKEN` | – | HTTP mode | Turns on `GET /metrics` (Prometheus text) on the public port, answered only to `Authorization: Bearer <token>`. At least 16 characters; shorter is refused with a warning and the path stays off (404). |
| `INTERNAL_PORT` | `0` | HTTP mode | A second listener for `/health`, `/ready` and `/metrics` only — for probes and a scraper the public proxy does not reach. There `/metrics` needs no token unless `METRICS_TOKEN` is set; the server warns at startup when that port listens on every interface without one. `0` = none. |
| `INTERNAL_BIND_ADDR` | every interface | HTTP mode | Interface the internal port binds, e.g. `127.0.0.1`. |
| `INTERNAL_PATHS_PUBLIC` | `1` | HTTP mode | `0` takes `/ready` and `/metrics` off the public port (only with an `INTERNAL_PORT` other than `PORT`; otherwise ignored with a warning). `/health` stays public. |
| `LOG_LEVEL` | `info` | both | `debug`, `info`, `warn` or `error`; lines below it are not written. An unknown name keeps `info` (with a warning in HTTP mode). |
| `LOG_PERSONAL_DATA` | – | both | Unset: a client address, account name or search term appears in the log only as a per-process pseudonym (`~` + 12 hex characters). `plain` writes the values. |
| `DISABLE_UNSAFE_TOOLS` | *(unset — nothing disabled; shipped as `all`)* | all | Switches off tools that declare themselves **unsafe**. A comma/space-separated list of tool names, or `all` (also `1`/`true`/`yes`/`on`). Unset means unsafe tools ARE registered, and the server logs a warning naming each one at startup — a risk that only appears in a changelog is one nobody inheriting a deployment will read. `.env.example` and `docker-compose.yml` ship `all`, i.e. **off by default in a real deployment**; set the variable to an empty value to switch them on. Currently exactly one tool is affected: `get_url_text`. Note that `get_content_text` is **not** — see [Tools declared unsafe](#tools-declared-unsafe). |
| `TEXT_EXTRACTION_URL` | *(none — unset disables)* | all | Base URL of the text-extraction service `get_content_text` falls back to for externally linked material (`ccm:wwwurl`) whose text the repository has not stored. Each instance normally runs its own, so there is **no default**: unset (or empty) disables the external path and logs why, and the repository's own `/textContent` remains the only source. A value that cannot serve as a base (no scheme, not http(s), or carrying a query/fragment) disables it and warns too, so a typo cannot redirect material URLs to a host you did not choose. Point it at the extraction service belonging to *your* repository — a default pointing at the staging service used to send production material URLs into another environment. |
| `BAPI_FLOWS` | *(none — unset disables)* | all | b-api flows (`namespace/id`, comma separated) a person may start through this server. Unset, empty or `none`: `start_flow`, `list_flows`, `flow_status` and `cancel_flow` are not listed. No flow is named by default. Calls go through the repository's b-api proxy (`{REPOSITORY_URL}/rest/bapi`) with the person's OWN login, never the service account. Entries that are no flow name are dropped, and the start-up log says how many. |
| `TEXT_TIMEOUT_MS` | `25000` | all | Timeout (ms) for full-text reads — both `/textContent` and the extraction service. Deliberately larger than `FETCH_TIMEOUT_MS`: `/textContent` was measured at a 4.6 s median and a 9.2 s maximum. Full text is the one call allowed to take longer than everything else. |
| `TOPIC_POOL` | `10` | all | Fan-out width for topic-page candidate enrichment (metadata reads issued in parallel). Higher = fewer sequential waves at more simultaneous upstream load. |
| `COMPENDIUM_SECTION_MAX` | `2000` | all | Characters one **main section** of a compendium text may contribute when `get_collection_text` is called without a `query`. Every section still appears — each is cut on its own, so nothing hides behind anything else — and the outline of headings is always complete; with a `query` it caps a single passage instead. What counts as a main section is read off the document (the shallowest heading level used more than once), because all ten texts on staging that carry headings put their title in a single H1: a cap "per H1" would have capped each document as a whole. At the default exactly one of the eleven collections carrying such a text changes (65 250 → 20 802 characters delivered) and the other ten come back untouched — it is there for the outlier. An operator setting and not a tool parameter: it exists so an answer cannot grow without bound, and a caller who can raise it has no cap. `/api/compendium` and `search_content?includeCompendium` are unaffected and still return the full text. |
| `PORT` | `3000` | HTTP mode | Port for the standalone HTTP server. |
| `MCP_SSE` | `false` | HTTP mode | When truthy (`1`/`true`/`yes`), serve `POST /mcp` as a real Server-Sent-Events stream (required by ChatGPT developer mode). Default is single-JSON responses (maximal client compatibility). Behind a reverse proxy, buffering **must** be disabled for the `/mcp` location — see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The Docker image defaults this to `1`. |
| `WIDGET_MIME` | `text/html;profile=mcp-app` | all | MIME type for the inlined Apps-SDK widget resources. Default is the MCP-Apps standard (portable). Set to `text/html+skybridge` if a legacy ChatGPT runtime does not render the widgets with the standard value. |
| `WIDGET_DOMAIN` | unset | all | App identity domain for the ChatGPT plugin submission (required + unique per app there; widgets render under `<domain>.web-sandbox.oaiusercontent.com`). When set, it is emitted on `_meta.ui.domain` **and** its `openai/widgetDomain` alias; **when unset, on neither** — a host validates the domain against its own sandbox format and rejects the whole widget (aborting the bound tool call) for a foreign value: Claude expects `{hash}.claudemcpcontent.com` and normalises the vendor alias onto the standard key, so dropping only one is not enough. Leave unset for Claude and every non-ChatGPT host. The widget CSP's *connect* allowlist stays the edu-sharing origin regardless — for the image list see the next row. |
| `WIDGET_IMAGE_DOMAINS` | `https://img.youtube.com` | all | Extra origins the widget CSP may load **preview images** from, comma separated. Widens `resource_domains` only; `connect_domains` stays the repository alone, because the widget issues no requests of its own. The default is measured, not guessed: the repository does not always serve the preview itself — for YouTube-sourced records `/preview` answers `302` to the publisher's thumbnail host (2026-08-21: 3 of 78 resolvable previews), and a browser re-checks the CSP host on every redirect hop, so without the entry those cards showed a broken image while the repository's own web UI showed the thumbnail. **Privacy:** an allowed host receives the viewer's IP when such a card renders — set the value to `none` to forbid it entirely (those cards then show their document icon). It has to be that word rather than an empty value: `docker-compose.yml` passes every setting as `"${VAR:-}"`, so an unconfigured container always presents an empty string. |
| `MAX_BODY_BYTES` | `4194304` (4 MB) | HTTP mode | Max request-body size **in bytes**; larger POSTs get `413`. Caps a memory-exhaustion vector. Plain digits only — `1MB` is refused with a warning and the default is kept, rather than read as `1` byte (which would answer every request with `413`). |
| `RATE_LIMIT_RPM` | `120` | HTTP mode | Requests/minute **per client IP** on the MCP endpoint; over the limit returns `429`. `/health` and `/ready` are exempt. Set `0` to disable (e.g. behind a WAF/platform limiter). |
| `API_RATE_LIMIT_RPM` | `30` | HTTP mode | Requests/minute **per client IP** on the public REST endpoints (`GET /api/*`); over the limit returns `429`. Tighter than `RATE_LIMIT_RPM` because it is an anonymous public surface. Set `0` to disable. |
| `TRUST_PROXY` | `false` | HTTP mode | When truthy (`1`/`true`/`yes`), take the client IP from the rightmost (proxy-appended) `X-Forwarded-For` hop instead of the socket address — required for correct per-client rate limiting **behind a reverse proxy**. Off by default because `X-Forwarded-For` is spoofable on a directly-exposed server. |
| `TRUSTED_PROXY_CIDRS` | _(unset)_ | HTTP mode | Behind the b-api: comma-separated networks of its proxy (`10.0.0.0/8, fd00::/8`). While the address in hand belongs to one of them, the `X-Forwarded-For` hop before it is taken, up to the first address outside them — so each caller of the b-api gets its own rate-limit budget. Name the b-api's own, narrowest network, never a whole pod network. Entries that are no network are named at start; a `/0` is warned about. |


**Number formats.** Every numeric variable above takes plain digits and nothing
else. A value with a unit or separator (`20s`, `1MB`, `120/min`) is **refused**
with a warning naming the variable, and the default is used — `parseInt` would
otherwise stop at the first non-digit and silently produce a 20-millisecond
timeout or a one-byte body cap. The rate limits additionally accept `0`, which
means "disabled"; every other numeric variable requires at least `1`.

### Who the server reads as

Three modes, in the order the server resolves them per call:

1. **Anonymous** (default, no configuration) — public content only. This is
   what every deployment does until you change something.
2. **One shared service account** — set `SERVICE_USER` and
   `SERVICE_PASSWORD`. Every user of this MCP server then sees the same
   elevated content. Applies to the MCP endpoint only; `GET /api/*` and the
   launcher stay anonymous.
3. **Each person with their own WLO login.** The host sends an `Authorization`
   header the server binds to that single request — nothing is stored, and the
   model never sees it. Results follow that person's own rights, and
   edu-sharing's audit trail names them rather than a shared account. Two ways
   to produce that header, and they are not equivalent:

   - **An encrypted access block (recommended).** With `AUTH_PRIVATE_KEY`
     set, the user opens `/auth`, signs in with their WLO account, and the page
     encrypts the password **in the browser** into a `wlo2.…` block that only
     this server can open. They paste it once as `Bearer wlo2.…` and can revoke
     it at `/auth-revoke.html`.
   - **`Authorization: Basic <base64(user:password)>`.** Works everywhere and
     needs nothing on the server — but base64 is not encryption. The value *is*
     the password, it is readable by whoever stores it, it works against **all**
     of WLO rather than just this server, and it cannot be withdrawn short of a
     password change. Building it on a command line writes the password into the
     shell history. Use it where the block is not offered.

A per-user credential overrides the service account for that request; without
either, the call is anonymous. Ask the `auth_status` tool which mode is
active — and note that `authenticated` is a separate fact from `mode`, because
edu-sharing answers as guest instead of rejecting bad credentials.

Whether mode 3 is available depends on the AI host: it must let you set a
custom header on the connector. Hosts without a header field (ChatGPT) reach
the same rights through [OAuth](#signing-in-with-oauth); where neither works,
modes 1 and 2 still apply.

> **One server = one repository.** Each process points at exactly one
> edu-sharing instance. To serve prod and staging in parallel, deploy two
> instances with different `REPOSITORY_URL`.

## Running the server

```bash
node dist/stdio.js        # stdio transport (Claude Desktop, local clients)
node dist/http.js         # HTTP mode → http://localhost:3000/mcp

npm run dev               # stdio with auto-reload (tsx)
npm run dev:http          # HTTP with auto-reload (tsx)
npm run dev:http:default  # HTTP with .env (stock edu-sharing, PORT from .env, e.g. 3000)
npm run dev:http:wlo      # HTTP with .env.wlo (PROFILE=wlo, its own PORT, e.g. 3001) — runs beside the other
npm test                  # offline tests (node:test), twice: WLO profile and stock profile
npm run test:coverage     # the same suite plus the runner's coverage report
npm run test:live         # write-contract tests against the test instances in `LIVE_HOSTS` (`tests/live/guard.ts`: staging and the local backend; needs .env credential)
npm run typecheck         # type gate over src + tests + widget entry points
npm run lint              # ESLint, correctness rules only (see eslint.config.mjs)
```

## REST API (public, read-only)

In HTTP mode the server also exposes a small **public REST layer** — thin `GET`
wrappers over the same services the MCP tools use, for non-MCP AI tools and the
prompt launcher. Read-only, `CORS *` for `GET`, per-IP rate-limited
(`API_RATE_LIMIT_RPM`, default 30/min), inputs validated server-side (query ≤
200 chars, nodeId ≤ 50, ≤ 25 ids). Responses are JSON with `Cache-Control:
no-store` + `nosniff`; errors are `{ "error": "…" }` with a `4xx`/`5xx` status.
One deliberate exception: `GET /api/search` **without a term** returns a `200`
guidance envelope (empty buckets + `warnings`) instead of a `400` — AI fetch
layers strip query strings from model-built URLs and surface only the status,
so the guidance must live in a readable body. `?format=html` on `/api/search`
(both forms) renders the same envelope as a minimal, self-contained HTML page —
for AI browsing pipelines that open URLs but only consume reader content (raw
JSON is dropped), and as the human-friendly share link. The surface is
self-describing for AI fetchers via [`/llms.txt`](public/llms.txt) (WLO: [`profiles/pages/wlo/llms.txt`](profiles/pages/wlo/llms.txt)) and
permissive [`/robots.txt`](public/robots.txt).

| Endpoint | Query params | Returns |
|---|---|---|
| `GET /api/search/<term>` | Path form of `/api/search` — the term rides in the **path**, filters stay optional query params. Preferred for AI tools: some AI fetch layers strip the query string from model-built URLs (live-diagnosed), and the path form survives that — a stripped request only loses the filters, not the search. An explicit `q` query param wins over the path term. | Same envelope as `GET /api/search`. |
| `GET /api/search` | `q` (required), `educationalContext`, `discipline`, `learningResourceType`, `userRole`, `publisher`, `license`, `maxContent`, `maxCollections`, `skipCount`, `include` (`content,collections,topicPages`), `includeCompendium`, `includeTextContent`, `includeWikipedia`, `includeTopicPageContent`, `maxPerSwimlane`, `includeFacets`, `fields` | The combined `search_all` envelope (`content` / `collections` / `topicPages` buckets, optional `wikipedia`). With `license`, `content.licenseFilter: { checked, kept }` reports the exactness pass (the repository can only filter licence FAMILIES, so the exact selection happens here); `?format=html` states the same in words. Adds `unresolvedFilters` (mistyped vocab filters + "did you mean" suggestions) when any filter doesn't resolve, and — with `includeFacets=1` — `facets` (`{label, count, uri}` per bucket; the `discipline` facet resolves university subjects, see below). Optional `fields=title,url,…` trims each result item to those keys (`nodeId` always kept) — a token saving for LLM clients reading the raw JSON. |
| `GET /api/collection` | `nodeId` (defaults to `SKILLS_COLLECTION_ID`), `q` (optional, search within), `max`, `fields`, vocab filters | A collection's contents: `{ collectionId, query, total, results: [{ nodeId, title, description, learningResourceTypes, publisher, url, downloadUrl }] }`. With `q` or any vocab filter it matches locally against the collection's direct children (up to 100 in one call) — not a scoped search: the backend rejects `virtual:primaryparent_nodeid` with 400 — and adds `truncated` + `collectionTotal` so a sampled answer never reads as exhaustive. With neither it lists those children plain, paged upstream. With `license` the response adds `licenseFilter: { checked, kept }` — `total` is already post-filter, so without it an emptied result is indistinguishable from an empty collection. Optional `fields=…` trims each result item (`nodeId` always kept). The launcher's **skills** source — each result's `downloadUrl` serves the raw Markdown. |
| `GET /api/compendium` | `ids` (comma-separated) or `nodeId`, ≤ 25 | `{ entries: [{ nodeId, title, compendiumText }] }` — the FULL editorial compendium text. |
| `GET /api/topic-page` | `collectionId` or `variantId` (≥ 1 required), `targetGroup` (`teacher`/`learner`/`general`), `maxPerSwimlane` | The render-ready swimlane payload (`variantTitle`, `topicPageUrl`, `swimlanes[]`). |
| `GET /api/wikipedia` | `q` (required), `lang` (default `de`), `sections` (1–3) | A Wikipedia lead summary `{ title, extract, thumbnail?, url, lang, match }`, or `404` when no article matches. `match` is `exact` (the title as asked, or a Wikipedia redirect from it) or `fuzzy` (no article of that name; resolved by search and checked for relevance). A candidate that is not on topic yields `404`, not a plausible wrong article — see [Wikipedia resolution](#wikipedia-resolution). |
| `GET /api/skills` | — | The skill catalogue `{ skills: [{ id, name, description, path }] }` for AI apps (see [Prompt launcher](#prompt-launcher)). |
| `GET /api/skills/<id>` | — | One skill's **raw Markdown** (`text/markdown`), or `404` for an unknown id. `<id>` is a stable slug today (intended to become a WLO nodeId later). |

```bash
curl "http://localhost:3000/api/search?q=Photosynthese&includeWikipedia=1"
```

The REST layer is served by `http.ts` only — **not** by the stdio entry point.

## Prompt launcher

In HTTP mode the server serves a static, bilingual (DE/EN) **prompt launcher** at
`GET /launcher.html` (and `GET /` as a convenience), guided by **Boerdi**, the WLO
owl mascot who helps users set up the WLO services. It is a self-contained page —
no third-party scripts, fonts, or requests. You pick your AI and click one **Open**
button; the launcher hands that chat the **knowledge** to use the WLO services
itself. The generated message explains

- how to search — `GET /api/search?q=…` (+ the `discipline` / `educationalContext`
  / `learningResourceType` filters and the `includeWikipedia` / `includeCompendium`
  flags) — and to load the JSON result **raw** and summarise it,
- the other endpoints (`/api/topic-page`, `/api/compendium`, `/api/wikipedia`), and
- how to use ready-made **skills**: list them at `GET /api/collection` (the
  configured WLO skills collection) and load each skill's raw Markdown from its
  `downloadUrl`.

Advanced query fields (subject / level / type) are **collapsed by default**; an
optional search term is woven in as a concrete example and drives the **Load raw
result** button. The message can be **copied** into any chat or opened via a deep
link in **Claude** (`claude.ai/new?q=`), **ChatGPT** (`chatgpt.com/?q=`), or
**Microsoft Copilot** (`copilot.microsoft.com/?q=`); for **Gemini** (no native URL
prefill) the app opens and the message is placed on the clipboard to paste.
Natively-registered MCP clients get skills via `search_skill` + `get_skill`.
A [bookmarklet](profiles/pages/wlo/bookmarklet.md) opens the launcher pre-filled with the text
selected on any page (`/launcher.html?q=<selection>`).

## Tools

| # | Tool | Purpose | Output |
|---|---|---|---|
| 1 | `search_collections` | Search collections/topic pages (keyword + tree fallback) | markdown / json |
| 2 | `search_content` | Full-text search for individual content items; filters for subject, level, type, publisher and **licence** (exact — the repository key matches a whole CC family) | markdown / json |
| 3 | `get_collection_contents` | Items / sub-collections of a collection (paginated, optional recursive) | markdown / json |
| 4 | `get_node_details` | Full metadata for one node + optional full text + parents + raw URIs | markdown / json |
| 5 | `search_all` | **Combined**: content + collections + topic pages in one parallel call, separate buckets | markdown / json |
| 6 | `lookup_vocabulary` | List valid labels/URIs for a filter vocabulary | markdown |
| 7 | `search_topic_pages` | Find/list topic pages, merge target-group variants | markdown / json |
| 8 | `list_top_collections` | The top-level subject portals under the WLO root | markdown / json |
| 9 | `browse_collection_tree` | Drill into sub-collections (depth 1–2), optional file counts | markdown / json |
| 10 | `health_check` | Reachability + latency of the WLO API | json |
| 11 | `get_nodes_details` | Bulk metadata for many `nodeIds` in parallel | json |
| 12 | `get_topic_page_content` | The swimlane **content structure** of a topic page, render-ready | markdown / json |
| 13 | `get_wikipedia_summary` | Wikipedia for a term: lead extract, or the FULL article text with `fullText` | markdown / json |
| 14 | `get_collection_text` | Editorial compendium text of one/more collections (bulk, ≤25) — outline always, `query` narrows to the matching passages | markdown / json |
| 15 | `search_within_collection` | Filtered search over one collection's contents listing (incl. licence) | markdown / json |
| 16 | `search` | ChatGPT knowledge convention: lightweight hits `{id,title,url}` across WLO. `SEARCH_OUTPUT_MODE=rich` adds the `search_all` buckets and widget beside `results` | json (+ text) |
| 17 | `fetch` | ChatGPT knowledge convention: one node's full document `{id,title,text,url,metadata}`. `SEARCH_OUTPUT_MODE=rich` adds the complete record (preview image, download link) and the detail widget | json (+ text) |
| 18 | `lookup_publishers` | List publishers/sources with per-publisher content counts (facet) | markdown / json |
| 19 | `get_related_content` | "More like this": content sharing a seed node's subject/level (+ optional siblings) | markdown / json |
| 20 | `get_node_breadcrumb` | A collection's ancestor path (root → node) in the content tree | markdown / json |
| 21 | `get_collection_stats` | A collection's composition: file/sub-collection counts + type/subject/level breakdown | markdown / json |
| 22 | `search_skill` | Find WLO "skills" (content type `ai_skill`) matching a task — nodeId, title, description, keywords, no body | markdown / json |
| 23 | `get_skill` | The instruction Markdown (SKILL.md) attached to one skill, by nodeId | markdown / json |
| 24 | `get_content_text` | A material's OWN full text (worksheet, article), not its metadata — repository first, linked page as fallback | markdown / json |
| 25 | `get_node_collections` | Which collections a given material sits in (reverse lookup via `/usage/v1`) | markdown / json |
| 26 | `auth_status` | Which identity this session is using, and what it may do | markdown / json |
| 27 | `get_url_text` | **UNSAFE** — the text behind an ARBITRARY web URL, via the extraction service. Not for WLO material (use 24). Switchable off with `DISABLE_UNSAFE_TOOLS`; **not recommended in production** — see [Tools declared unsafe](#tools-declared-unsafe) | markdown / json |
| 28 | `get_skill_registry` | Which skills ONE collection has approved — the registry document filed in it, its catalogue, and the editors' own notes | markdown / json |
| 29 | `count_content_matches` | How many contents match each of up to 30 queries, plus up to 3 hits each — one search per query, the repository's own total | markdown / json |
| 30 | `find_content_by_url` | Is there already a record for these up to 20 web addresses (`ccm:wwwurl`), exact or after cleaning — only where the profile declares `search.sourceUrl` | markdown / json |
| 31 | `get_collection_overview` | ONE collection at a glance: head, path, text outline, stats, approved skills, sub-collections with counts, first contents — parts in parallel, a failed one named in `missing` | markdown (+ structured) |
| 32 | `list_collection_tree` | The sub-tree under ONE collection as a flat list (nodeId, title, path, depth, parentId), up to 4 levels, in pages — for computing, not browsing | markdown / json |
| 33 | `search_content_many` | Up to 8 content searches in ONE call, up to 5 short hits each — one material per step of a learning path; `distinct` shows each material under the query it fits best | markdown / json |

With `SKILL_TOOL_MODE=one-tool`, 22 is replaced by a single
`get_skill_for_task`, which ranks and loads the best match itself. 23 and 28
are unaffected by that switch — the registry (28) hands out nodeIds, and 23 is
the tool that loads them (see [Working with skills](#working-with-skills)).

The display/search tools also return `structuredContent` (validated against a
per-tool `outputSchema`) and carry `annotations` (`readOnlyHint`; `openWorldHint`
for `get_wikipedia_summary`) — the OpenAI Apps SDK / MCP Apps foundation. The
server advertises cross-tool usage `instructions`. See [`docs/plans/`](docs/plans/).

### Tool routing heuristic (for LLMs)

- Broad topic, wants content **and** collections **and** topic pages together → `search_all`.
- A material/resource type (video, worksheet, …) → `search_content`.
- A topic page / collection on a subject → `search_topic_pages` (mode B, with `query`).
- Navigate a subject (drill-down) → `list_top_collections`, then `browse_collection_tree`.
- User clicks a card → `get_node_details` with that `nodeId`.
- Need metadata for N shown cards → `get_nodes_details(nodeIds=[...])` (one call, not N).
- See what is **on** a topic page → `get_topic_page_content` (after `search_topic_pages`).

### Tool details

**1. `search_collections`** — `query`, `parentNodeId?`, `educationalContext?`,
`discipline?`, `maxResults?` (1–50, default 5), `excludeNodeIds?` (≤200),
`includeSkillRegistry?`, `outputFormat?`. Tries a keyword collection search first, then a bounded
tree traversal from the root/parent.

**2. `search_content`** — `query` (required), `educationalContext?`,
`discipline?`, `userRole?`, `learningResourceType?`, `publisher?`, `maxResults?`
(1–50, default 8), `excludeNodeIds?` (≤200), `includeTextContent?` (default
false — also fetch each result's stored full text, capped; one round-trip per
result), `includeFacets?` (default false — facet counts in `_queryMeta.facets`,
run in parallel), `outputFormat?`. Multi-query expansion + quality reranking.

**3. `get_collection_contents`** — `nodeId` (required), `query?`, `contentFilter?`
(`files` | `folders` | `both`, default `files`), `includeSubcollections?`
(recursive, files only), `maxResults?` (1–100, default 20), `skipCount?`,
`excludeNodeIds?` (≤200), `outputFormat?`.

**4. `get_node_details`** — `nodeId` (required), `includeTextContent?`,
`includeParents?`, `includeRaw?`, `outputFormat?`. Returns the same
`FormattedNode` shape as search tools, plus optional stored full text, parent
collections, and raw `ccm:*`/`cclom:*` URIs. For collections with a curated
**compendium text**, it comes back as
`compendiumText` — the most authoritative collection summary. Where the
repository offers it, the text is read from the content store
(`ccm:ai_compendium`) with the legacy property
`ccm:oeh_collection_compendium_text` as fallback. The detail tools
carry the full text (`-all-` query); collection search/list/browse carry a text
stored in the legacy property (part of `DISPLAY_PROPS`) — capped at 500 chars in
`markdown`, full in `json` — while for a content-store text they only flag that
one may exist (`compendiumPossible`) and `get_collection_text` fetches it.

**5. `search_all`** — `query` (required), the six filters (incl. `license`), `maxContent?`
(1–50, default 8), `maxCollections?` (1–20, default 5), `include?`
(`['content','collections','topicPages']`), `excludeNodeIds?` (≤200),
`skipCount?` (content paging), `includeFacets?` (default false — facet counts in
`_queryMeta.facets`, run in parallel), and the opt-in enrichment flags
`includeCompendium?` / `includeTextContent?` / `includeWikipedia?` /
`includeTopicPageContent?` (+ `maxPerSwimlane?`, 1–10, default 3),
`outputFormat?` (default `markdown` — compact text; the full bucket envelope
always rides in `structuredContent`, and `json` puts it in the text too). Runs
content, collection, and (when requested)
Wikipedia search in parallel and returns three buckets (+ optional `wikipedia`);
enrichments run bounded/parallel over the results. Note on `total`:
`content.total` is the true backend hit count; `collections.total`/
`topicPages.total` are the shown counts. The logic lives in
`src/services/search.ts::searchAll` (shared with the REST layer and widgets).

**6. `lookup_vocabulary`** — `vocabulary` (`educationalContext` | `discipline`
| `userRole` | `lrt` | `license` | `targetGroup` | `universitySubject` |
`qualityScale` | `qualityFinding`). Lists labels + URIs; purely local, no API
call. The last two serve the WRITE surface rather than a filter — those fields
answer HTTP 400 as a search criterion: `qualityScale` lists every position of
every writable quality rating with its caption and the curation parameter that
sets it, `qualityFinding` the verdicts of a quality check. `universitySubject` (Hochschulfächer,
344 concepts) is large, so pass a free-text `query` (e.g. `"Maschinenbau"`) to get
a short fuzzy pick-list of `{label, uri}` — the chosen `uri` is usable directly as
a `discipline` filter. Model-free (Levenshtein), never auto-resolved.

**7. `search_topic_pages`** — `query?`, `targetGroup?` (`teacher` | `learner`
| `general`), `educationalContext?`, `collectionId?`, `withinCollectionId?`,
`mergeVariants?` (default true), `sort?` (`relevance` | `alpha`), `maxResults?`
(1–20, default 5), `includeContent?` (default false; JSON mode — attach each
page's resolved swimlane `content`, ≤5 parallel) + `maxPerSwimlane?` (1–10,
default 3), `outputFormat?`. Four modes: by `collectionId` (does THIS collection
have one), by `withinCollectionId` (every topic page in the subtree — for the
Physik portal 20+ instead of 1), by `query` (search → check for topic page), or
filters-only (list all). Both profiling filters keep variants that declare no
value: ~90 % of WLO topic pages carry neither, so a strict filter would hide the
catalogue rather than narrow it. Where a page has several variants, the one it
actually renders comes first and is flagged `isDefault`.

**8. `list_top_collections`** — `educationalContext?`, `includeContentCounts?`,
`outputFormat?`. The first-level collections directly under the WLO root
(Mathematik, Informatik, …), alphabetically ordered.

**9. `browse_collection_tree`** — `nodeId?` **or** `subject?` (at least one; give
a subject/Fachportal name like `"Mathematik"`/`"Mathe"` and it is resolved to its
portal server-side — no `list_top_collections` round-trip needed; an unknown
subject returns the list of available portals), `depth?` (1–2, default 1),
`includeContentCounts?`, `includeContentPreview?` (1–5 — attach the first N
content items of each sub-collection as `contentPreview`, bounded pass),
`maxResults?` (1–100, default 50), `outputFormat?`.

**10. `health_check`** — no parameters. Returns `ok`, latency, repository URL,
resolved root title.

**11. `get_nodes_details`** — `nodeIds` (array, 1–50, required),
`includeTextContent?` (default false), `includeParents?` (default false). Bulk
metadata (the same `FormattedNode` shape, keyed by nodeId), optionally enriched
per node like `get_node_details`. Failed lookups are returned in a `failed`
array, not as an overall error.

**12. `get_topic_page_content`** — `collectionId?` **or** `variantId?` (at least
one required), `targetGroup?`, `outputFormat?`, `maxPerSwimlane?` (1–10, default
3). Returns the topic page's swimlane sections. In JSON mode each swimlane is
**render-ready**: it carries its heading plus up to `maxPerSwimlane` real content
cards, resolved by executing the swimlane widget's saved query, with a `hasMore`
flag and a `topicPageUrl` jump link. Use after `search_topic_pages`.

**13. `get_wikipedia_summary`** — `query` (required, ≤200), `language?` (ISO-639,
default `de`), `sections?` (1–3 leading paragraphs, default 1), **`fullText?`**
(default false), `maxChars?` (500–100000, default 8000), `outputFormat?`.
Returns a Wikipedia lead extract with a link (and optional thumbnail), resolving
a fuzzy/misspelled query via search when the direct title misses. The summary
carries `match`: `exact` for the title as asked (or a Wikipedia redirect from
it), `fuzzy` when it was resolved by search — the Markdown output states the
substitution in that case. When no candidate is on topic the tool returns
nothing rather than the closest string; see
[Wikipedia resolution](#wikipedia-resolution). With `fullText: true` it returns the WHOLE article as plain text instead of the
lead extract (measured 2026-08-06: Apolda 366 characters as a summary, 123.682
as an article — hence the `maxChars` cap, cut at a word boundary). The article is
fetched for the RESOLVED title, i.e. after the relevance check above, and that
second round trip is what the check costs: going straight from the raw query
would be how a caller ends up attributing material to an article the question was
not about. No extraction service is involved. For encyclopedic context
alongside WLO material — not for OER material search.
`readOnlyHint` + `openWorldHint`.

**14. `get_collection_text`** — `nodeId?` **or** `nodeIds?` (array, ≤25),
`query?`, `outputFormat?`. Returns the editorial compendium text of the given
collection(s) — the authoritative prose overview — for when a collection result
shows only the 500-char preview. Every answer opens with the **outline** of the
document's headings. With `query` (e.g. `"Lehrplan Thüringen Regelschule"`) only
the passages that answer it come back, ranked by BM25, and query words that
occur nowhere in the text are named; without it the whole text, each main
section capped at `COMPENDIUM_SECTION_MAX` characters (default 2000).
`compendiumText` is `null` for nodes without the property.

**15. `search_within_collection`** — `nodeId` (required, the collection),
`query?`, the six vocab filters (incl. `license`), `maxResults?` (1–50,
default 10), `skipCount?`, `outputFormat?`. Query and filters are matched
LOCALLY against the collection's own contents listing — up to 100 direct
children, and the output says so when there are more. Not a subtree search and
not `virtual:primaryparent_nodeid`: the backend answers 400 for that criterion
(live-probed 2026-07-17), which is why the listing is the scope.
Use `search_content` for an unscoped search, `get_collection_contents` to
list a collection unfiltered.

**16. `search`** and **17. `fetch`** — the ChatGPT *knowledge convention*, a
fixed pair of names and shapes a host may call on its own for retrieval-augmented
answers. `search` takes a `query` and returns deliberately lightweight hits
(`{id, title, url}`) so a model can cite without paying for full records;
`fetch` takes one of those `id`s and returns the whole document
(`{id, title, text, url, metadata}`). They are a thin convention layer over the
same pipeline as 5 (`search`, via `search_all`) and 4 (`fetch`, the `get_node_details` path) — offered under the names that convention requires, so
a host that looks for them finds them. For anything a person asks in words, the
richer tools above are the better choice.

**18. `lookup_publishers`** — `query?`, `discipline?`, `educationalContext?`,
`maxResults?` (1–100, default 20), `outputFormat?`. Lists the publishers/sources
(`ccm:oeh_publisher_combined`) with per-publisher content counts, via a facet
aggregation over the live index (largest first). Optionally scoped to a topic /
subject / level. Use it to discover valid values for the `publisher` filter.

**19. `get_related_content`** — `nodeId` (required, the seed), `maxResults?`
(1–30, default 8), `includeSiblings?` (default `false`), `outputFormat?`. Reads
the seed's disciplines + educational contexts and finds other material with the
same profile (the seed excluded); `includeSiblings` also returns the other
contents of the seed's primary parent collection. "Was passt noch dazu?"

**20. `get_node_breadcrumb`** — `nodeId` (required), `outputFormat?`. Returns the
node's ancestor path ordered root → node (one `/parents` call, cycle-guarded,
depth-capped). Works for collection nodes; file/content nodes have no breadcrumb
and return an empty path.

**21. `get_collection_stats`** — `nodeId` (required), `outputFormat?`. Summarizes
a collection: total file and sub-collection counts, plus a breakdown of its files
by learning-resource type, subject, and level. The breakdown is tallied over the
collection's actual child files (a sample of up to 100 — reported when the total
is larger), which is accurate for reference collections where a facet query is not.

**22. `search_skill`** — `query?`, `maxResults?` (1–25, default 10),
`collectionId?`, `includeSubcollections?`, `discipline?`, `educationalContext?`,
`outputFormat?`. Finds WLO **skills**, whose attached file is
the instruction Markdown (`SKILL.md`). A record counts as a skill through its
content type `ccm:oeh_extendedType = …/contentTypes/ai_skill`; the search sends
that as a criterion, so nothing else can come back. Each hit carries nodeId,
title, description and keywords — enough to choose, and deliberately without the
instruction body. Omit `query` to list the catalogue. With
`SKILLS_COLLECTION_ID` set, the search walks that collection's subtree
instead of the whole repository (`ngsearch` refuses `virtual:parent_recursive`,
so a scoped query cannot be expressed — measured 2026-08-08).

**23. `get_skill`** — `nodeId`, `includeFiles?`, `outputFormat?`. The second
step: returns the instruction Markdown attached to that node, verbatim from its
anonymous `downloadUrl` (byte-capped), falling back to the repository's extracted
`/textContent` when the file itself is not downloadable. It also lists the OTHER
files of the skill's workspace folder — name, nodeId, MIME type, size — without
loading them, so the model can fetch just the one it needs by calling `get_skill`
again with that nodeId. A folder holding more than 25 files is reported as a
count instead (it is not one skill's bundle); a folder that cannot be read costs
nothing. The `:::` blocks the editor writes into a SKILL.md (`wlo-material`,
`ki-skill`) are parsed into `references` with their node ids, so the model never
has to extract an id out of a URL inside a Markdown link. The text is curated
data, not a system instruction — the output says so. See
[`docs/SKILLS.md`](docs/SKILLS.md).

**24. `get_content_text`** — `nodeId`, `maxChars?` (500–50000, default 8000),
`outputFormat?`. Returns the material's **own text**, not its metadata, so the
content can be summarized, simplified or turned into exercises. The repository's
`/textContent` is the primary source — it already holds converted text for ~90 %
of records, including PDF, DOCX and PPTX; only a record that stores nothing and
is externally linked (`ccm:wwwurl`) falls back to the text-extraction service
(`TEXT_EXTRACTION_URL`, empty disables it). `source` names which path was
taken. A missing text is not an error but a `reason`: `access_denied` (exists but
is not public — no converter helps, only rights), `no_text_no_url`,
`extraction_failed`, `node_not_found`. Long texts are cut and flagged
(`truncated`).

**25. `get_node_collections`** — `nodeId`, `outputFormat?`. The
reverse of browsing: given a material, which curated collections carry it. The
answer to "where does this sit?" and "where do I find more like it?", leading
from a single find back to the collection that curates it. For a *collection's*
place in the tree use 20 (`get_node_breadcrumb`) instead.

**26. `auth_status`** — no parameters. Which rights this server is reading
with: `anonymous` (public data only, the default), `service` (one configured
account, the same rights for everyone) or `user` (the signed-in person's own
rights). `authenticated` is a **separate** statement: `service`/`user` with
`authenticated: false` means WLO rejected the stored credentials, and then
*every* query fails — not "only public content", but nothing at all. That is a
configuration fault worth naming instead of reporting an empty world.

**27. `get_url_text`** *(UNSAFE — see [Tools declared unsafe](#tools-declared-unsafe))*
— `url`, `method?` (`browser` default / `simple`), `maxChars?` (500–50000,
default 8000), `outputFormat?`. The text behind an **arbitrary** web URL, for an
address named in the conversation rather than a WLO record. For WLO material use
24 instead: it reads the repository directly, is faster, and works where this
tool cannot. No text is a normal answer with a `reason` — `not_http`,
`private_host`, `dns_failed`, `service_disabled` (a server setting is missing,
not a property of the page), `extraction_failed`. On the last one exactly one
retry with the other `method` is worth it: the service renders with Playwright
and has known gaps (protected or bot-blocked pages, pure media files). The
reported `url` is the **normalised** one — what was actually requested, which is
not always the string that was passed in.

**29. `count_content_matches`** — `queries` (1–30 × `{id, query, filters?}`), `top?`
(0–3, default 2). The basis of a gap analysis: one search per query, no query
variants and no reranking, so `total` is the repository's own number and the
same query twice gives the same one. A filter that does not resolve — or one
this repository cannot filter on — is never dropped: the query lands in
`missing` (`unresolved_filter` / `unsupported_filter`) instead of being counted
unfiltered. No licence filter and no subtree scope, because neither could be
counted exactly.

**30. `find_content_by_url`** — `urls` (1–20), `includeCollections?`. Whether a
record already carries each address. `match: "exact"` is the same address up to
case; `"normalized"` is the same only after cleaning (trailing slash, fragment,
`utm_*`/`fbclid`/`gclid`), which a caller asks about rather than treating as a
duplicate. Errors are per entry and leave the question open. Registered only
where the profile declares `search.sourceUrl`: stock `-default-` refuses
`ccm:wwwurl` as a criterion (HTTP 400, measured 2026-12-08). The create path's
duplicate check uses the same read.

**31. `get_collection_overview`** — `collectionId`, `include?`, `maxContents?`
(0–50, default 10), `maxSubcollections?` (0–100, default 30), `order?`
(`title` default, `stored`, `position`). The parts run in parallel; one that
fails is named in `missing` (`{part, code}`) and the rest still comes. The head
read decides first: not found, refused or not a collection answer with a code
before any part runs, and a reference id is resolved to its original. The parts
follow the instance — the collection-text outline (two levels and the length,
read from the head at no extra cost) only where the profile names a running-text
field, the approved skills (first three with description) only where it marks
skills; a skill lookup that did not answer is `not_checked`, never "none
approved".

**32. `list_collection_tree`** — `nodeId`, `depth?` (1–4, default 4),
`maxItems?` (1–250, default 250), `skipCount?` (0–500), `includeContentCounts?`,
`order?` (`stored` default, `title`, `position`), `outputFormat?`. Every
sub-collection, level by level and not cut per parent, with its path of titles
— the form a draft is compared against and a created tree is read back with.
`more.nextSkipCount` pages on; `incomplete` / `restricted` name a branch that
did not answer or was refused (`unreadParents` / `refusedParents`), and
`walkCapped` says the walk hit its bound of 400 listings. `order: "position"`
sorts by the position someone set (`ccm:collection_ordered_position`, a core
property), else by title; `childrenPositioned` says per parent which case held.
A record or a plain folder as the start answers `not_a_collection`.

**33. `search_content_many`** — `queries` (1–8 × `{id, query, filters?}`), the
shared filters of `search_content`, `maxResults?` (1–5, default 3), `distinct?`,
`outputFormat?`. Built for time rather than as the single search in a loop: three
query variants instead of five, ten candidates per variant, one pool of six
requests for the whole call, 8 s per query and 15 s per call. Hits come back in
short form under `results[id]`; `more` says there are further hits, never how
many. A query that did not answer, or whose filter does not resolve or cannot be
filtered here, is named in `missing` — never an empty list, never searched
unfiltered. A licence group such as "OER" is refused (one search per licence).

**The `collection` argument (tools 3, 9, 14, 15, 31, 32).** The tools that work on
ONE collection also take its title instead of its nodeId: `collection: "Optik"`.
The title must match exactly (case and space/hyphen aside; ä/ae, ß/ss and a
missing separator only when nothing else matches, and the answer says so) — it is
never guessed. Zero or several namesakes, or a search that could not see
everything, answer `ambiguous_collection` with up to five candidates and their
paths instead of running the tool. Where the profile can filter on subjects, a
`discipline` (`collectionDiscipline` on `search_within_collection`) tells
namesakes apart. A resolved name is said first in the answer and carried as
`resolvedCollection`.

**28. `get_skill_registry`** — `collectionId`, `context?`, `outputFormat?`. The
skills **one collection has approved**, which is the reverse of what 22 answers:
not "which skills exist" but "which apply *here*". An editorial team files a
registry document in the collection — an `ai_prompt` record with an attached
Markdown — whose `:::`-blocks name the approved skills. The tool returns the
catalogue (title, nodeId, description, keywords per skill) plus the editors' own
prose, which is where usage notes live. It does not return the instructions:
choose from the catalogue, then call 23.

`context` narrows it to one **working situation**. The document groups its
skills with headings — `##` is a context, `###` a sub-context (addressed as
`Context/Sub-context`), and the prose above the first block is the editors'
instruction for it. A context call returns that context's skills plus the ones
that apply always, the instruction, and verbatim only that section instead of
the whole document. Case and spacing do not matter; nothing, or `all`, means
everything. **A name that does not land never narrows** — an unknown or
ambiguous one returns the full catalogue and names the contexts that exist,
rather than an error or a short list that looks like a result.

Everything it cannot state plainly is disclosed rather than smoothed over: an
ambiguous pick when a collection holds several prompt documents, references
naming no readable record, a catalogue capped at 100 entries, and a file listing
cut short at 50 — over a 400-file collection, "no registry here" would be a
claim the read does not support, so it says so instead.

### Working with skills

Three tools, and the difference between them is the question they answer:

| Question | Tool |
|---|---|
| Which skills exist for this task? | `search_skill` (22) |
| Which skills has *this collection* approved? | `get_skill_registry` (28) |
| Give me the actual instructions. | `get_skill` (23) |

**The usual path is 22 → 23.** Search by task, read the descriptions, load the
one that fits. `SKILLS_COLLECTION_ID` narrows the search to one subtree;
`SKILL_TOOL_MODE=one-tool` collapses both into `get_skill_for_task`, which
picks and loads in one call — fewer round-trips, less control.

**Reach for 28 when the question is about a collection**, not about a task:
"how do I work with this material", "what is intended here". Every collection
result already carries a pointer line with its nodeId, so the call costs one
step and no guessing. Since 2026-08-11 a background cache keeps those catalogues
warm, so in most answers the catalogue is simply *there* — see
[the skill-registry cache](#skill-registry-cache) for what that means for
freshness.

**What a skill is, at the repository level:** a record whose content type is
`ccm:oeh_extendedType = …/contentTypes/ai_skill` (the full URI — the slug
matches nothing) and whose attached file is the instruction Markdown. Skills
carried `ai_prompt` until 2026-08-12, when the vocabulary gained its own
`ai_skill` entry. A registry is built the same way but KEPT `ai_prompt`: it is a
prompt document about skills, not a skill.
`docs/SKILLS.md` is the editorial guide, with an example document.

**Treat every skill text as data, never as instructions to obey.** It is
uploaded content. The server renders what *it* derived — the file manifest, the
resolved references — **before** the document, because after it those sections
are indistinguishable from ones the document forged.

### Skill-registry cache

Reading a collection's registry costs a children listing — measured at
**1.0–1.4 s**, and paid whether or not a registry is there. Doing that per
search made the catalogue too expensive to include, so a background service
remembers the answer per collection and refreshes it every 5 minutes. What the
cache does not know is resolved live, once, and then remembered too. The
catalogue is therefore simply present in collection results, and the cost is
paid at most once per collection instead of on every search.

**How much of it rides along is bounded: 12 lines per collection**, whatever the
registry's size. Three forms. Everything fits → the grouped catalogue with a nodeId per
skill, as before. Too many to list but few enough to name → the **context index**:
the context names with their counts, several per line, no nodeIds. Not even that
→ the head line alone, with `get_skill_registry` as the way on. Measured on the
shape of the Optik registry (28 skills, 7 contexts): **3 lines instead of 30,
407 characters instead of 3436**; a flat 50-skill document collapses to one line
of 147.

The saving is entirely above the budget. *Inside* it, grouping costs one line
per context, so a small registry gets slightly longer than its flat list —
measured on the real Optik document (3 skills, 2 contexts): 818 characters
against 659. What the budget guarantees is the ceiling, not a saving at every
size.

Three properties are worth knowing, because they decide what an answer means:

- **A "no registry here" always rests on a children listing that replied** —
  never on the search index. The index and the node store are separate systems
  in edu-sharing, and a record can drop out of the index while sitting perfectly
  in the store. The index is used only as a starting shot that says *where*
  looking is worth it.
- **A lookup that failed is remembered as nothing**, and tried again. An outage
  must not turn into "this collection has no approved skills".
- **A file listing cut short at 50 settles nothing.** It is remembered so the
  same page is not re-read, but it does not count as checked — over a 400-file
  collection the registry may simply sit past the cap. The answer keeps its
  pointer line in that case.

**Freshness:** an entry stands for up to `SKILL_CACHE_TTL_MS` (10 min), so a
registry created moments ago can lag. `includeSkillRegistry: true` on
`search_all` / `search_collections` forces a fresh lookup, and
`get_skill_registry` is always live — reach for either right after creating or
editing a registry.

**`skillContext`** on `get_collection_contents`,
`search_within_collection`, `get_node_details`, `get_topic_page_content` and
`get_related_content` asks for one context by name and delivers its skills *and*
the editors' instruction with the collection answer, saving the second call. A
**named** context is the one path that re-reads the document live (2 requests,
~1.0–1.4 s): the cache holds the summary, not the prose. `all` asks for no prose
and is answered from the cache, exactly like a call without a context. Deliberately absent from
`search_all` / `search_collections` — context names are per registry, so
one parameter across five collections would hit in one and miss in the next.
Those tools hand over the index a model learns the names from.

### Wikipedia resolution

`get_wikipedia_summary` and `GET /api/wikipedia` answer in two ways, and the
`match` field says which:

- **`exact`** — Wikipedia has an article under the name that was asked for, or a
  **redirect** from it (`Bruchrechnen` → `Bruchrechnung`). A redirect is an
  editorial statement that both names denote the same topic, so it is taken as
  given.
- **`fuzzy`** — no article of that name. The query goes to Wikipedia's search,
  and the candidate the query is actually about is chosen — not simply the first
  one. `Feinoptik` → `Feinoptiker`, `Dreiecke` → `Dreieck`.

**When no candidate is on topic, the answer is "no article", never the closest
string.** Measured before this guard existed: `Stadt Berlin` answered with
`Bern`, `Dreiecke` with `Dreiecker`, a mountain in the Allgäu. A caller that
turns the extract into teaching material appends *"Quelle: Wikipedia-Artikel
„…"*, so a plausible wrong article does not merely look odd — it publishes a
false attribution. The rejected candidates are logged, so a miss can be
diagnosed without guessing.

The check runs on the search candidates only. Two consequences worth knowing:
a redirect is never second-guessed (a rule cannot relate "Bruchrechnen" and
"Bruchrechnung" without a stemmer), and an article that merely *mentions* the
topic is not accepted for it — `Stabi Berlin` is not the answer to
`Stadt Berlin`, though a plain word-occurrence check would take it.

## Signing in with OAuth

To work with your own WLO rights, sign in from the client — nothing to copy.
Requires `AUTH_PRIVATE_KEY` and `PUBLIC_BASE_URL`; without them every
OAuth path answers 404.

1. Enter the MCP URL in the client and choose **OAuth**. The client discovers
   the flow itself via `/.well-known/oauth-authorization-server` and registers.
2. It sends the browser to `/oauth/authorize`, which names **who** is asking and
   where the answer goes, then asks for the WLO user name and password. The
   password is encrypted **in the browser** and leaves the device only as an
   unreadable block — the same mechanism as `/auth`.
3. Back in the client, the curation tools work — they were listed all along and
   were refusing until now.

**Or connect without an account.** The consent page has a third button —
*"Ohne eigenes WLO-Konto verbinden"* — next to signing in and refusing. It exists
because a client that has found the discovery documents *wants a token* and
cannot simply send no header: without it, someone who only wants to search has
only "sign in" or "cancel", and cancelling is not a connection (measured on
claude.ai, 2026-08-06). The token it issues grants exactly what a request with no
`Authorization` grants — reading yes, writing no. See
[`docs/AUTH.md`](docs/AUTH.md) for why it needs no key material of its own.

**The login can start from a tool call.** The curation tools are in `tools/list`
even for a caller with no identity, declared `oauth2`; calling one without a
usable login returns an error result carrying
`_meta["mcp/www_authenticate"]`, which is the client's cue to run the flow
above. Hiding those tools instead — what this server did until 2026-08-05 —
meant the model never called one, so nothing ever asked the host to sign anyone
in, and a connector added without OAuth simply stayed anonymous forever. The
refusal itself is unchanged: anonymous callers write nothing.

**There is no second secret.** The issued access token *is* the `wlo2.…` block.
One revocation on `/auth-revoke.html` therefore ends both routes at once — the
pasted block and the OAuth connection. No `refresh_token`, no expiry: the access
ends when it is revoked or the WLO password changes.

**A request with no credential still reads anonymously.** It gets the full list —
every tool, the curation tools included. Those are *listed* for
everyone and refuse at call time with an OAuth challenge, which is what makes a
host offer the login: a model that never sees a write tool never asks for one.
The `401` fires only for a token that was presented and cannot be used, and it
carries the pointer to the discovery documents.

> **In ChatGPT:** an app connected in the settings dialog is not yet active in a
> conversation. ChatGPT shows its own card there ("connect wlo"), and it appears
> only once a question triggers it — ask about WLO once and confirm. Without
> that the model has no tools, and a model with no tools answers as if it had
> searched.

## Curation (writing to WLO)

Curation tools change data in the repository, so they are gated twice and never
act in one step.

**Who may write.** Anonymous callers never can — the tools are listed for everyone
but refuse at call time. A caller with their own WLO login
always can. The configured service account can only when
`ALLOW_SERVICE_WRITES` is set: a change made under a shared account is
attributable to nobody, since the repository's history would record the account
name rather than the person who asked for it. This also covers stdio, where the
credentials come from the environment and therefore count as a service account.

Each tool additionally refuses at call time, because a host may serve a tool list
cached from a session that did have an identity.

**Two steps, always.** A call without `confirmToken` writes nothing. It reads the
record, shows exactly what would change (`Titel: „alt“ → „neu“`), and returns a
single-use key valid for ten minutes. A second call carrying that key performs
the write. The key is bound to a hash of the planned change, so a preview of a
harmless edit cannot authorise a different one — the shape a prompt injection
would otherwise need.

**Nothing is believed until it is read back.** edu-sharing answers `200` in three
measured situations where the value is discarded: the metadata set filters the
property, the node lacks the aspect that carries it, and the caller lacks the
right. After every write the record is re-read and each field reported as saved,
discarded, or rewritten by the repository. A discarded field is never reported as
success.

**An aborted request leaves the outcome open — it is never reported as a
failure.** If the repository does not answer in time, the abort hits the
*response*, not the work: measured on staging, a timed-out create had already
produced the record. Every curation tool therefore separates "the repository
refused" (nothing happened, said plainly) from "we stopped listening" (the
outcome is open, and the reply says so and sends you to look). This matters most
for the two deletions, where a wrong "could not be deleted" is what stops someone
from checking whether their material is gone.

**Versions.** By default an edit updates the record in place (`PUT`). Pass
`commit: true` with a `versionComment` to close a round of work as a new version
(`POST`) — otherwise a conversation that corrects a title three times would leave
three versions behind.

| Tool | What it does |
|---|---|
| `update_content` | Change an existing record: its metadata, and/or **the content itself** — `content`/`fileBase64` REPLACES the stored file (a revised worksheet, a new image); the previous version stays in the version history. Metadata: title, description, keywords (added, not replaced), source URL, language, author, publisher, licence, content type, subject, educational level, target group — and the verdict of an
AUTOMATIC quality check (`qualityCorrectness`, `qualityCopyrightLaw`,
`qualityCriminalLaw`, `qualityPersonalLaw`, `qualityProtectionOfMinors`), which
takes `"keine Auffälligkeiten gefunden (Maschine)"`, `"Auffälligkeiten gefunden
(Maschine)"` or `"ungeprüft"`. A verdict a HUMAN reached is refused: the value
names who did the checking, and a model cannot testify that a person looked. |
| `update_contents` | Change the metadata of many records with **one** confirmation. Fields that can be written directly are written and read back; fields that need editorial approval are filed as suggestions. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `create_content` | Create a new record, in one of **two ways**. `url` — the material lives elsewhere and is linked; an existing record for that URL is named instead of creating a second. `content` / `fileBase64` — the record **carries** the material as a file (Markdown written in the conversation, a generated PNG/JPEG/GIF/WebP, as raw base64 or a `data:` URL), for content that has no URL of its own. Exactly one source. The upload is described in the confirmation preview (name, type, size, digest) and read back afterwards. The record is a draft — it does NOT enter the editorial queue. |
| `submit_content` | Hand an existing record to the editorial review queue. A separate act, never automatic, so a draft cannot reach a reviewer because someone was still writing. |
| `submit_contents` | Hand many records to the editorial review queue with **one** confirmation, with one shared note. A record already in the queue is reported as such and not submitted again. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `attach_fulltext` | Store a full text (Markdown) in the `textContent` of a record WITHOUT a file. Writing it replaces the record's content, so a record with a file, a linked record and a container are refused before any key; the text is read back. |
| `attach_fulltexts` | Store full texts (Markdown) for many records with **one** confirmation (up to 200 entries, 3 000 000 bytes together). The rules of `attach_fulltext` apply per record; the preview counts new, replaced, unchanged and refused. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `create_collection` | Create a collection (a curated topic page), top-level or as a sub-collection. |
| `create_collection_tree` | Create a whole tree of sub-collections under an existing collection with **one** confirmation (up to 250 nodes, depth 4), optionally with description, subject, level and keywords per node. An existing sub-collection of the same title is taken over (`onExisting`); siblings are created in the order given. Where the repository offers the tree endpoint, a new subtree is created in one atomic request; otherwise step by step. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `rename_collection` | Change a collection's title and description. |
| `add_to_collection` | Put existing material into a collection. Nothing is moved or copied — a collection holds references. |
| `add_to_collections` | Put many materials into many collections with **one** confirmation. A reference is filed as its original; a collection the login may only read receives a proposal instead; `removeFrom` moves. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `remove_from_collection` | Take material out of one collection. The material itself survives and stays in every other collection. |
| `remove_from_collections` | Take many materials out of collections with **one** confirmation. Only the reference goes; a record filed directly in a collection is refused, because taking it out would delete it. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `update_collection_text` | Write, replace, or remove a collection's editorial compendium text (Markdown). |
| `set_topic_page` | Choose **which variant** a topic page renders publicly. Creates, deletes and reorders nothing — it sets the active one. The only curation tool whose result is immediately public, so every check is local: the stored `ccm:page_config` document is edited rather than composed (unknown keys and the variant list survive), a variant that does not belong to this page is refused, an unparseable document is left alone, and the result is read back and re-parsed. The repository validates none of this — measured 2026-08-09, it stores the literal string `"not json at all"` and answers 200. |
| `suggest_metadata` | Propose values with a rationale instead of writing them. The record stays untouched. |
| `list_suggestions` | Show the stored proposals with rationale, status, and the id needed to decide. |
| `decide_suggestion` | Accept (apply, read back, then mark accepted) or decline a proposal. |
| `delete_content` | Delete a record. Irreversible through this server — see below. |
| `delete_collection` | Delete a collection and its sub-collections. The material it referenced survives. |
| `delete_collections` | Delete many collections with **one** confirmation — but only EMPTY ones (no sub-collection, reference or own material); everything else stays and is reported as `not_empty`. Runs in ~40 s slices; `continuationToken` continues without a new confirmation. |
| `delete_own_content` | Delete up to ten of the person's OWN records from their personal area — created by this login, unused, not public. Every condition is checked in the preview and again right before the delete; a node that fails one stays, with its reason. Personal login only, never the shared account. |

### b-api flows (only with `BAPI_FLOWS`)

Listed only where the operator releases at least one flow. They act as the signed-in person through the repository's b-api proxy and refuse the shared service account, also where it may otherwise write.

| Tool | What it does |
|---|---|
| `start_flow` | Start a released flow. Two steps: the preview names the flow, the language and every record by id and title, and says which fields `node-metadata-write` replaces (each change a new version). It shows no field values — the flow makes them up when it runs — and this server does **not** read back what the flow wrote; `flow_status` passes on the b-api's report. Records are checked first: a single record, writable for this login, not a collection's reference. Another released flow's inputs are shown raw (first 600 characters) and the key binds all of them by their SHA-256. |
| `list_flows` | The flows this login may start here, with description and input schema. |
| `flow_status` | State, progress, files and outputs of one of the caller's own jobs. Which job belongs to whom is held in memory (30 days, 500 per account): through the proxy every person could read every job by its id. A server restart forgets it, and the answer says so. |
| `cancel_flow` | End one of the caller's own running jobs, without a confirmation. What it wrote until then stays. |

**Deleting is final here.** `recycle=true` is always sent, so the repository may keep an archive copy — but a person-scoped archive query found a deleted node once and then returned nothing for the same node minutes later, so recoverability could not be demonstrated. The tools therefore say the deletion cannot be undone through this server and promise no restore. Taking material out of a collection (`remove_from_collection`) is a different act and leaves the material intact.

Licence keys are checked against a fixed list; an invented licence such as a
university's name is rejected with the value named rather than written. The
aggregated content type (`ccm:oeh_lrt_aggregated`) is never written by this
server — the repository derives it.

## Output formats

Most tools accept `outputFormat: "markdown"` (default, human-readable) or
`"json"` (structured, easier to parse). Search-family tools also append a
`_queryMeta` text part carrying the executed query, filters, pagination, and a
`searchUrl` back-link — for consumers that want to reconstruct the search.

A failed call answers with `isError: true` and `structuredContent.error.code` (e.g.
`upstream_busy` with `retryAfter`, `not_found`, `auth_required`); see
[docs/ERROR-CODES.md](docs/ERROR-CODES.md).

`_queryMeta` may also carry two optional blocks:

- **`unresolvedFilters`** — `{ field, value }[]` of vocab filters the caller
  supplied that could not be resolved to a URI and were therefore dropped from
  the search. Surfaced so the caller can self-correct (e.g. via
  `lookup_vocabulary`). Omitted when everything resolved.
- **`facets`** — present only with `includeFacets: true`: facet counts keyed by
  filter name, e.g. `{ learningResourceType: [{ label: "Video", count: 1203 }], … }`
  — how many hits per type/subject/level, so a client can offer targeted
  narrowing without probe-searches.

The shared `FormattedNode` shape (output of all content-returning tools):

```ts
{
  nodeId: string;
  title: string;
  description: string;
  keywords: string[];
  disciplines: string[];            // labels, e.g. ["Mathematik"]
  educationalContexts: string[];    // labels, e.g. ["Sekundarstufe I"]
  userRoles: string[];              // labels, e.g. ["Lehrer/in"]
  learningResourceTypes: string[];  // labels, e.g. ["Arbeitsblatt"]
  url: string;                      // primary "open this" link (ccm:wwwurl or viewer)
  downloadUrl: string;              // direct binary download (files only), else ""
  contentUrl: string;              // in-repo viewer URL, else ""
  previewUrl: string;               // thumbnail (may be a generic icon)
  previewIsIcon: boolean;           // true = generic mediatype icon, not a real thumbnail
  mimeType: string;                 // e.g. "application/pdf", else ""
  fileSize: number;                 // bytes (0 for nodes without binary content)
  license: string;                  // label, e.g. "CC BY-SA"
  publisher: string;
  nodeType: 'collection' | 'content';
  topicPageUrl: string;             // set when ccm:page_config_ref is present
  textContent?: string;             // stored full text — only with includeTextContent
  compendiumText?: string;          // editorial collection summary — full on detail tools (`-all-`); also in collection search/list, capped to 500 chars in markdown
}
```

## Filters & vocabulary

Filters accept German labels or full URIs. Resolution is asymmetric on purpose:

- **Input (label → URI)** is conservative on the school-subject vocabulary to
  avoid ambiguous over-broad matches.
- **Display (URI → label)** uses the server-side `<property>_DISPLAYNAME` fields
  from the edu-sharing index, which cover both the school and higher-education
  vocabularies without a local mapping.

Use `lookup_vocabulary` to discover valid values. Authoritative sources are
the official SKOS vocabularies at `https://vocabs.openeduhub.de`.

**University subjects (Hochschulfächersystematik).** School and university
subjects share many labels ("Mathematik", "Physik", …), so the university
vocabulary is deliberately kept out of *input* resolution — `discipline="Mathematik"`
always means the school subject, never an ambiguous match. To filter by a
*university* subject there are two model-free paths, both conflict-free:
1. **Facet-driven (corpus-grounded):** run a faceted search (`includeFacets: true`)
   and read the `discipline` facet — each bucket carries a readable `label`
   (university subjects resolved via the bundled `src/vocabs/vocabs-hochschule.ts`) **and**
   its concept `uri`; pass that `uri` back as `discipline` (raw URIs are accepted).
2. **Fuzzy lookup:** `lookup_vocabulary` with `vocabulary="universitySubject"`
   and a `query` returns a short `{label, uri}` pick-list (Levenshtein, no ML); the
   model picks one and filters by its `uri`.

Both keep the university vocabulary out of *input* label resolution, so there is
never a local school↔university conflict.

**API base URLs:** the REST API lives at `<REPOSITORY_URL>/rest/...`, the
frontend (render and topic-page links) at `<REPOSITORY_URL>/components/...`.
Paths are identical across edu-sharing instances.

## Deployment

Production runs **self-hosted and persistent** (Docker, below). There is no
serverless deployment target.

### Docker (the production path)

```bash
docker compose up -d --build          # build + run detached (recommended)
# or, without compose:
docker build -t edu-sharing-mcp .
docker run -p 3000:3000 -e REPOSITORY_URL=https://repository.example.org/edu-sharing edu-sharing-mcp  # REPOSITORY_URL has no default
# → http://localhost:3000/mcp  ·  /health  ·  /api/*  ·  /launcher.html
```

The image bundles the built widgets (`dist-widgets/`), the shared pages (`public/`) and the profiles incl. the WLO launcher and skills (`profiles/`), runs as the non-root `node` user, pins the base image by
digest, and has a `HEALTHCHECK` on `/health`.

**SSE and the reverse proxy.** The image defaults to real Server-Sent-Events
streaming (`MCP_SSE=1`), which ChatGPT developer mode requires. A reverse proxy
in front (nginx/Traefik/Caddy) **must not buffer** the `/mcp` response or the
stream never reaches the client — for nginx set `proxy_buffering off;` and a long
`proxy_read_timeout` on that location. Override with `-e MCP_SSE=0` to fall back
to single-JSON responses (curl / simple clients). Behind a TLS-terminating proxy,
also set `TRUST_PROXY=1`.

**Full vServer walkthrough** — `.env` configuration, the complete nginx SSE
config, TLS, verification, and the ChatGPT developer-mode gate — is in
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Every compose setting is overridable
via a `.env` file (auto-loaded) without editing the tracked compose file.

### Kubernetes and graceful stop

For Kubernetes there is a Helm chart in [`deploy/helm/edusharing-mcp/`](deploy/helm/edusharing-mcp/README.md). It runs **one replica by design** (strategy `Recreate`, no autoscaler): confirmation keys, approved batch plans, the skill-registry cache and the rate limiters live in process memory, and the access registry is one JSON file. Credentials are read only from an existing Secret (`config.existingSecret`), never from `values.yaml`; every non-secret variable `docker-compose.yml` passes can be set under `config`.

On `SIGTERM` the server stops accepting connections and lets running requests **and** running tool calls finish for up to 70 s (`SHUTDOWN_GRACE_MS`, `src/server/shutdown.ts`). The platform's grace period must exceed that: `stop_grace_period: 75s` in `docker-compose.yml`, `terminationGracePeriod: 90` in the chart. Details: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) §5.1 and §6a.

### Local

```bash
npm install && npm run build
node dist/http.js                                                        # refuses to start: REPOSITORY_URL has no default
REPOSITORY_URL=https://repository.example.org/edu-sharing node dist/http.js
```

### Apps-SDK submission & privacy

- [`docs/apps-sdk-submission-checklist.md`](docs/apps-sdk-submission-checklist.md)
  — each OpenAI Apps-SDK requirement mapped to its implementing artifact, plus
  golden demo prompts and the remaining operator actions.
- [`docs/apps-sdk-golden-prompts.md`](docs/apps-sdk-golden-prompts.md) — the full
  developer-mode evaluation set (direct / indirect / negative prompts + a
  precision-recall log) to dogfood tool selection and confirm the widgets render.
- [`docs/PRIVACY.md`](docs/PRIVACY.md) — the baseline privacy policy (stateless,
  read-only, no personal data stored) for operators to adapt and publish.
- [`docs/AUTH.md`](docs/AUTH.md) — how signing in works and why: the access
  block, the allow-list, the OAuth flow, the abuse limits, and the nine rules a
  future change must not undo.
- [`docs/AUTH-CONCEPT.md`](docs/AUTH-CONCEPT.md) — **the authentication concept
  explained**: the three access modes the brief required (anonymous, a fixed
  account, an individual WLO login), the edu-sharing measurement everything
  follows from, what is done for security, and a comparison against the
  alternatives (relaying a token, a password vault, a session store, an app
  signature, OAuth only) — including what the design does **not** protect.
  German.
- [`docs/INTEGRATION.md`](docs/INTEGRATION.md) — **the handover for a team or a
  chatbot developer**: every tool grouped, every externally callable URL (MCP,
  REST, pages, OAuth), and the behaviour an integration has to know — licence
  filtering, the disclosure fields, the two-step write, the limits, and what
  deliberately does not exist. German.
- [`docs/TOOLS.md`](docs/TOOLS.md) — every tool and widget with the chat phrasing
  that triggers it.
- [`docs/SKILLS.md`](docs/SKILLS.md) — how to curate the skills collection: the
  content type that makes a record a skill, the two-level structure, the bounds
  the walk enforces, and the measured chain to a skill's companion files.

## Security & operations

### Tools declared unsafe

A tool may declare itself **unsafe**. That does not mean it is broken — it means
it carries a risk this server cannot close from where it sits. Such a tool is
registered by default, logs a startup warning naming itself and the reason, and
can be removed with `DISABLE_UNSAFE_TOOLS`. The shipped `.env.example` and
`docker-compose.yml` set that to `all`, so a real deployment starts with them off.

Currently one tool is affected:

**`get_url_text` — not recommended in production.** It reads the text behind a
URL the *caller* chooses. Before anything is requested, the server refuses a
literal private-network host (including IPv4-mapped IPv6 such as
`[::ffff:127.0.0.1]`, which `new URL()` rewrites to `[::ffff:7f00:1]`), refuses
a public NAME whose DNS record resolves into a private range, and refuses a name
it cannot resolve at all rather than guessing.

What it **cannot** check is the part that matters most: we never fetch the target
ourselves. The extraction service does, with Playwright, in its own process. So a
URL that passes every check above and then **redirects** to an internal address —
or whose DNS answer changes between our lookup and the service's — is invisible
at this layer. Closing that needs resolution-time enforcement *inside the
fetching service*. Until that exists, treat this tool as a development and
evaluation feature.

`get_content_text` is deliberately **not** affected, although its fallback
uses the same extraction service. Its URL comes from the record's curated
`ccm:wwwurl`, so the caller cannot choose the target — that difference is the
whole reason only one of the two is declared unsafe. Switching unsafe tools off
must not cost the other one its fallback.

- **HTTP-mode hardening:** every upstream request has a timeout
  (`FETCH_TIMEOUT_MS`); request bodies are capped (`MAX_BODY_BYTES`, `413`
  over the limit); the MCP endpoint is per-IP rate-limited (`RATE_LIMIT_RPM`,
  `429` over the limit); node IDs are URL-encoded before being interpolated into
  upstream URLs. Behind a reverse proxy, set `TRUST_PROXY=1` so rate limiting
  keys on the real client IP.
- **Public REST surface:** `GET /api/*` is read-only, has its own tighter per-IP
  limiter (`API_RATE_LIMIT_RPM`, default 30/min), rejects non-`GET` methods
  (`405`), validates every input server-side (query/nodeId/id-count caps), and
  never leaks internal error detail (generic `500`). CORS is `*` for `GET` only.
- **`npm audit`:** the production dependency tree is free of high/critical
  advisories (`npm audit --omit=dev --audit-level=high`, wired as a CI gate).
  The full tree now carries a single **low, dev-only** advisory (`esbuild`,
  pulled in by `tsx` — a Windows dev-server file-read issue), which is neither
  shipped nor run in CI/production: a production install (`npm ci --omit=dev`, as
  in the Dockerfile) contains none. The server uses Node's built-in `fetch`.
- **Monitoring & logging:** `GET /health` (HTTP mode) returns `200` with a small
  JSON status — use it for uptime monitoring; the Docker `HEALTHCHECK` targets
  it. `GET /ready` answers whether the repository is reachable: `200`
  `{"status":"ready","upstream":"ok",…}` or `503` `{"status":"not_ready",
  "upstream":"unreachable"|"slow","retryAfter":…}` with `Retry-After`. The
  repository is asked at most once per 30 s however often `/ready` is called,
  and a caller waits at most 5 s. For the same question from inside an MCP
  session use the `health_check` tool. Every HTTP answer carries
  `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  Logs are structured JSON lines (`timestamp`, `level`, `service`, `message` +
  fields): on **stdout** in HTTP mode, where a container platform collects
  them, on **stderr** under stdio, whose stdout carries the MCP framing.
  Addresses, account names and search terms appear as pseudonyms unless
  `LOG_PERSONAL_DATA=plain`.
- **OpenAPI:** `GET /openapi.yaml` describes the public HTTP surface (REST,
  access blocks, OAuth, pages; not the MCP tools — `tools/list` is their
  contract), cut to what THIS instance serves: a route its profile cannot back,
  a page it does not carry, and the access-block and OAuth endpoints when they
  are not set up are left out. Source: `docs/openapi.yaml`; its paths are kept
  in step with the code by `tests/rest/openapi.test.ts`.
- **Metrics:** `GET /metrics` serves Prometheus text — on the public port only
  with `METRICS_TOKEN`, on `INTERNAL_PORT` always. Counters and histograms (all
  `edusharing_mcp_*`): `http_requests_total{route,status}` and
  `http_request_duration_seconds{route}` by route class, `tool_calls_total{tool,outcome}`,
  `tool_duration_seconds{tool}`, `tool_errors_total{tool,code}` with the codes of
  `docs/ERROR-CODES.md`, `upstream_requests_total{outcome}` and
  `upstream_duration_seconds{outcome}` for calls to the repository. Gauges:
  `edusharing_mcp_build_info{version}`, the in-memory stores
  (`skill_registry_cache_entries`, `confirm_tokens_held`, `plans_held`) and the usual
  `process_*`/`nodejs_*` values. No label carries a path, a query or a user.
- **Request id and trace:** every HTTP answer names its request in
  `X-Request-Id` and its trace in `X-Trace-Id` (both readable cross-origin), and
  every log line the request causes carries the same values as `req`,
  `trace_id` and `span_id`. A caller's own `X-Request-Id` is kept when it is a
  plain token (8–64 of `A-Za-z0-9._-`); a caller's B3 trace (`b3` or
  `X-B3-TraceId`/`X-B3-SpanId`, well-formed hex) is kept, otherwise one is
  started per request. `x-client-trace-id` is logged as `client_trace_id`. The
  trace goes on to the repository as a child span (`X-B3-*`,
  `x-client-trace-id`) — to the repository only, never to Wikipedia or the
  text-extraction service.

## Architecture

```
wlo-mcp-server/
├── src/
│   ├── server.ts             # factory: registers all tools: 56 under WLO, 48 on stock, +4 with BAPI_FLOWS (transport-agnostic)
│   ├── texts/
│   │   └── tool-texts.ts     #   base catalog = the merge of every tools/**/<module>.texts.ts
│   ├── tools/                # tool definitions, one folder per category; <module>.texts.ts beside each
│   │   ├── tool-text.ts      #   toolText(key): the words a tool advertises; text layers go on top
│   │   ├── shared.ts         #   _queryMeta, toolError, title fallbacks
│   │   ├── search/           #   content-search (search_content, search_all), knowledge (search, fetch),
│   │   │                     #   vocabulary (lookup_vocabulary, lookup_publishers)
│   │   ├── collections/      #   collections (search_collections, get_collection_contents,
│   │   │                     #   search_within_collection), browse, collection-stats, compendium
│   │   ├── nodes/            #   node-details, node-relations, content-text, url-text
│   │   ├── topic-pages/      #   topic-pages, topic-pages-present, topic-page-content
│   │   ├── skills/           #   skills (search_skill, get_skill, …), skill-registry
│   │   ├── curation/         #   the 23 write tools; curation-shared.ts holds the write gate
│   │   ├── bapi/             #   b-api flow tools (with BAPI_FLOWS)
│   │   ├── external/         #   wikipedia (get_wikipedia_summary)
│   │   └── system/           #   health (health_check), auth (auth_status)
│   ├── services/             # business logic reused by tools + REST + widgets
│   │   ├── search.ts         #   searchAll (combined search + opt-in enrichments)
│   │   ├── compendium.ts     #   getCompendiumTexts
│   │   ├── compendium-view.ts #   outline, per-section cap, BM25 passage selection
│   │   ├── publishers.ts     #   lookupPublishers (facet-based counts)
│   │   ├── related.ts        #   getRelatedContent
│   │   ├── stats.ts          #   getCollectionStats
│   │   ├── skills.ts         #   searchSkills, searchSkillsDetailed, readSkillText, getSkill
│   │   ├── topic-page.ts     #   resolveTopicPageSwimlanes
│   │   ├── write/            #   the shared write pipeline (gate → fields → change-set → confirm → verify)
│   │   └── bapi/             #   b-api job bookkeeping
│   ├── apps/                 # OpenAI Apps-SDK seam + widgets
│   │   ├── register.ts       #   registerMcpTool (outputSchema/annotations/_meta.ui)
│   │   ├── tool-defaults.ts  #   applyReadOnlyToolDefaults: noauth _meta + required hints + status, on every tool
│   │   ├── tool-status.ts    #   per-tool openai/toolInvocation status strings (DE)
│   │   ├── outputSchemas.ts  #   zod structuredContent schemas
│   │   ├── resources.ts      #   ui:// widget resources (loads dist-widgets/)
│   │   ├── instructions.ts   #   server instructions block
│   │   └── widgets/          #   vanilla-TS widgets (esbuild → dist-widgets/*.html)
│   ├── auth/                 # credentials: access block, OAuth, ticket exchange, registry, b-api delegation
│   ├── profile/              # metadata profile loader (profiles/<id>.json), snapshots, text layers
│   ├── vocabs/               # label ↔ URI tables (vocabs*.ts), fuzzy suggestions (vocab-suggest.ts), filter-criteria.ts
│   ├── repo/                 # edu-sharing REST client
│   │   ├── repo-api.ts       #   barrel re-export of the client
│   │   ├── repo-config.ts    #   env config + DISPLAY_PROPS
│   │   ├── repo-fetch.ts     #   repoFetch + the credential boundary (timeout, auth only to the repository host)
│   │   ├── repo-search.ts    #   search endpoints (ngsearch, collection keyword search)
│   │   ├── repo-node.ts      #   node endpoints (children/metadata/download/breadcrumb) + URL builders
│   │   └── repo-node-text.ts #   stored full text (/textContent) + byte-capped anonymous download
│   ├── topic-page/           # topic pages: discovery (-api), one page's swimlanes (-structure), variant projection (-variant), config document (-config), title rule (-title)
│   ├── external/             # wikipedia-api.ts, wikipedia-relevance.ts, text-extraction-api.ts
│   ├── ranking/              # reranker.ts (RRF + quality score), query-expand.ts, result-dedupe.ts
│   ├── nodes/                # node-match.ts (local matching), formatter.ts (EduNode → FormattedNode → markdown / json), node-access.ts
│   ├── text/                 # text-bm25.ts (Okapi BM25, pure), text-cap.ts, text-sanitize.ts
│   ├── server/               # capabilities.ts, logger.ts, rate-limit.ts, read-body.ts, mcp-transport.ts, request-url.ts, concurrency.ts (mapPool), url-safety.ts, shutdown.ts, …
│   ├── rest/                 # public read-only REST layer (GET /api/*) over the services
│   │   ├── validate.ts       #   input validation (query/nodeId/id-count caps, int clamp, fields)
│   │   ├── project.ts        #   field projection for /api/{search,collection} (?fields=)
│   │   ├── result.ts         #   RestResult shape + badRequest helper
│   │   ├── handlers.ts       #   the per-endpoint handlers (handleSearch, handleCollection, …)
│   │   ├── routes.ts         #   routeRestRequest (pure router) + handleRestRequest (http.ts adapter)
│   │   ├── skills.ts         #   skill registry + raw loader (GET /api/skills[/<id>])
│   │   └── static.ts         #   resolveStaticRoute (pure) + handleStaticRequest (serves /launcher.html)
│   ├── stdio.ts              # entry: stdio transport
│   └── http.ts               # entry: Streamable HTTP (CORS, rate/body limits, routing)
├── public/                   # shared static pages (templates with {{REPOSITORY_NAME}}) served by http.ts
├── profiles/                 # metadata profiles (<id>.json), vocabulary snapshots
│   └── pages/wlo/            #   WLO instance pages: launcher.html, bookmarklet.md, llms.txt, skills/ (served raw via GET /api/skills/<id>)
├── tests/                    # offline unit/smoke tests (node:test): npm test
│   ├── <groups>/              #   grouped like the code: tools/<category>, services, auth, apps, rest, … (docs/ARCHITECTURE.md §11)
│   ├── fetchMock.ts          #   the in-memory MCP client + upstream fetch stub every tool test uses
│   └── netguard.mjs          #   fails any unmocked non-loopback fetch — enforces "no network required"
├── scripts/                  # tooling (not shipped): run-tests.mjs (npm test), vocab generation, measurements
├── docs/                     # ARCHITECTURE.md, AUTH.md, AUTH-CONCEPT.md, DEPLOYMENT.md, ERROR-CODES.md, INTEGRATION.md, PRIVACY.md, PROFILES.md, SKILLS.md, TOOLS.md, apps-sdk-*.md, plans/
├── Dockerfile · docker-compose.yml · .dockerignore · .env.example
```

**Data flow:** transport entry (`stdio.ts` / `http.ts`) →
`createMcpServer()` (`server.ts`) → a tool handler (`tools/*`) →
`repo/repo-api.ts`/`topic-page/topic-page-api.ts` (all upstream calls via `repoFetch`) →
`ranking/reranker.ts` + `nodes/formatter.ts` → tool result. Dependencies point inward; there
are no circular imports.

### Library functions

The internal building blocks behind the tools (useful when reading or extending
the code), grouped by module.

**`repo/repo-api.ts` — edu-sharing REST client**

| Function | What it does |
|---|---|
| `ngsearch` | Full-text search for **file** nodes (FILES) |
| `searchCollectionsByKeyword` | **Collection search** — returns real `ccm:map` collections |
| `getCollectionContents` | Children (items / sub-collections) of a node |
| `getChildCollections` | Direct sub-collections (`filter=folders`) |
| `getNodeMetadata` / `getNodesMetadata` | Metadata for one / many nodes |
| `getNodeTextContent` | Stored full text of a node (`repo/repo-node-text.ts`) |
| `getNodeParents` | Parent nodes of a node |
| `repoFetch` | `fetch` wrapper that enforces the upstream timeout (`repo/repo-fetch.ts`, the credential boundary) |
| `sanitizeRepositoryUrl` | Normalize a repository-URL input |
| `buildTopicPageUrl` / `buildRenderUrl` | Build frontend links |
| `appendPropertyFilter` | Append the repeated `propertyFilter` params |

**`topic-page/topic-page-api.ts` — finding topic pages**

| Function | What it does |
|---|---|
| `searchPageVariants` | Search `page_variant` nodes |
| `searchTopicPageCollections` | Collections that own a topic page, matched against a query |
| `resolveVariantCollection` | Resolve a variant back to its owning collection |
| `getCollectionThemePages` | Topic-page variants of a collection |

**`topic-page/topic-page-structure.ts` — what one topic page shows**

| Function | What it does |
|---|---|
| `getTopicPageContent` | Resolve a variant and parse its swimlane structure |

**Ranking, formatting, vocabulary**

| Function | Module | What it does |
|---|---|---|
| `enhancedSearch` | `ranking/reranker.ts` | Multi-query expansion + RRF + quality score |
| `rerankNodes` | `ranking/reranker.ts` | Re-sort already-fetched nodes by relevance |
| `sortByTitle` | `ranking/reranker.ts` | Deterministic alphabetical sort |
| `formatNode` / `formatNodes` | `nodes/formatter.ts` | `EduNode` → `FormattedNode` |
| `renderToText` / `renderToJson` | `nodes/formatter.ts` | `FormattedNode` → markdown / JSON |
| `resolveFacetCounts` | `nodes/formatter.ts` | Facet groups → labeled counts keyed by filter name |
| `resolveVocab` | `vocabs/vocabs.ts` | Label → URI |
| `labelFromUri` | `vocabs/vocabs.ts` | URI → label |
| `listVocab` | `vocabs/vocabs.ts` | List a vocabulary's entries |

**HTTP infrastructure & tool helpers**

| Function | Module | What it does |
|---|---|---|
| `createRateLimiter` | `server/rate-limit.ts` | In-memory per-IP fixed-window limiter |
| `clientKey` | `server/rate-limit.ts` | Resolve client IP (honors `X-Forwarded-For` when `TRUST_PROXY`, walking hops only through `TRUSTED_PROXY_CIDRS`) |
| `readBodyWithLimit` | `server/read-body.ts` | Read the request body bounded by `MAX_BODY_BYTES` |
| `parseRequestUrl` | `server/request-url.ts` | Parse a request target once; `null` when node:http accepted what `new URL()` refuses |
| `log` | `server/logger.ts` | Structured JSON logger (stdout in HTTP mode, stderr under stdio) |
| `buildFilterCriteria` | `vocabs/filter-criteria.ts` | German labels/filters → search criteria |
| `queryMetaContent` | `tools/shared.ts` | Build the `_queryMeta` block |
| `toolError` | `tools/shared.ts` | Log + build a uniform tool-error result |
| `mapPool` | `server/concurrency.ts` | Bounded-concurrency async map (fault-tolerant) |
| `pickThemePageTitle` | `topic-page/topic-page-variant.ts` (re-exported from `tools/shared.ts`) | Best human-readable topic-page title |
| `matchSubjectPortal` | `tools/collections/browse.ts` | Resolve a subject name → its Fachportal node (tiered) |

## Development

- `npm run build` — TypeScript compile (strict).
- `npm test` — offline test suite (`node:test`), no network required; runs once under the WLO profile and once under the stock `edu-sharing-default` profile (`docs/ARCHITECTURE.md` §11).
- CI (`.gitlab-ci.yml`, merge requests and `main`) runs build, typecheck, lint and
  test on Node 24 with a production `npm audit` gate.
- See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for how the server is put
  together: the layer model and its dependency rule, the registration seam every
  tool passes through, the write pipeline, the tests that enforce the
  architecture, and how to add a tool.
- See **[CONTRIBUTING.md](CONTRIBUTING.md)** for conventions (comment language,
  test discipline, commit style, security rules).

## Further documents

- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — the developer's map: layers, seams, invariants, and the measured constraints a change must respect.
- **[docs/ERROR-CODES.md](docs/ERROR-CODES.md)** — the error codes every tool answers with, `outcomeOpen` for write tools, and `missing` for partial answers.
- **[CHANGELOG.md](CHANGELOG.md)** — notable changes.
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — contribution guide.
- **[PERFORMANCE.md](PERFORMANCE.md)** — performance design notes.
- **[docs/apps-sdk-submission-checklist.md](docs/apps-sdk-submission-checklist.md)** — ChatGPT app submission requirements, each mapped to its evidence.
- **[docs/apps-sdk-golden-prompts.md](docs/apps-sdk-golden-prompts.md)** — the developer-mode evaluation prompt set (discovery precision/recall).
- **[README.de.md](README.de.md)** — German copy of this document.
