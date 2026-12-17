# Deployment — self-hosted vServer (Docker)

How to run the WLO MCP server on your own server so an AI host (ChatGPT developer
mode, Claude, an MCP client) can reach it over HTTPS. The image is self-contained:
it bundles the built widgets (`dist-widgets/`) and the public pages
(`public/` plus the active profile's `pages` directory, e.g. `profiles/pages/wlo/`), runs as a non-root user, and exposes MCP, a health check, the public
REST API, and the prompt launcher.

This is the **self-hosted / ChatGPT-developer-mode** path — the only deployment
target. It needs real SSE, which is why a correctly configured reverse proxy
matters.

## 1. Prerequisites

- Docker + the Compose plugin (`docker compose version`).
- For ChatGPT developer mode: a public domain with TLS, terminated by a reverse
  proxy (nginx / Traefik / Caddy) in front of the container.
- Outbound network access to the repository named in `REPOSITORY_URL` (no default;
  e.g. `repository.staging.openeduhub.net` for WLO staging, `redaktion.openeduhub.net`
  for production) and, when the Wikipedia
  tool is used, to `*.wikipedia.org`.

## 2. Quick start

```bash
git clone https://scm.edu-sharing.com/edu-sharing/projects/wlo/wlo-mcp-server.git && cd wlo-mcp-server
cp .env.example .env          # required — set REPOSITORY_URL (no default)

# Optional: let people sign in with their own WLO account (see §3).
# Without this the server reads anonymously and /auth says it issues no access.
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out authkey.pem
# The `tail -c1` guard is not decoration: an .env whose last line has no newline
# would otherwise get the key glued onto it, and compose fails to parse the file
# at all (hit in the field, 2026-08-05).
[ -n "$(tail -c1 .env)" ] && echo >> .env
printf 'AUTH_PRIVATE_KEY="%s"\n' "$(cat authkey.pem)" >> .env
chmod 600 authkey.pem .env    # this key decrypts every issued block
docker compose config > /dev/null && echo "env OK"   # parses the .env like `up` does

docker compose up -d --build
curl localhost:3000/health    # -> {"status":"ok",...,"widgets":{"browse":"<hash>",...}}
```

`widgets` is the **deploy fingerprint**: a build hash per widget. Note the hash
covers the widget HTML *and* its `_meta`, and that meta carries the configured
edu-sharing origin — so two servers running identical code but different
`REPOSITORY_URL` values have different hashes **by design**. Compare it
against **the same server before the deploy**, not against a local build
pointing somewhere else; a mismatch across differently-configured servers proves
nothing either way (measured 2026-08-05).

The container listens on port 3000 inside; compose publishes it on
`127.0.0.1:3000` by default (loopback — meant to sit behind the reverse proxy).

## 3. Configuration

Every setting is an environment variable. Put overrides in a `.env` next to
`docker-compose.yml` (auto-loaded) or export them in the shell — never edit the
tracked compose file. The full list with defaults is in
[`.env.example`](../.env.example). Which variables each way of running the server
needs is summarised in the README under [Minimal configuration per mode](../README.md#minimal-configuration-per-mode);
the deployment-relevant ones:

| Variable | Default | Purpose |
|----------|---------|---------|
| `REPOSITORY_URL` | — (**required**) | Upstream edu-sharing repository. **No default** in code, image or compose: the server refuses to start until it is set (e.g. `https://repository.staging.openeduhub.net/edu-sharing` for WLO staging, `https://redaktion.openeduhub.net/edu-sharing` for WLO production). |
| `ROOT_COLLECTION_ID` | unset | Collection whose children form the top level. Unset = the repository's public level-0 collections. **A WLO deployment must set `5e40e372-735c-4b17-bbf7-e827a5702b57`** — there is no per-host default any more, and WLO's level-0 list does not contain its subject portals. |
| `PROFILE` | `edu-sharing-default` | Metadata profile: a built-in id from `profiles/` (shipped in the image) or the path to a JSON file mounted into the container. **A WirLernenOnline deployment must set `PROFILE=wlo`.** A profile that does not load stops the server. See [PROFILES.md](PROFILES.md). |
| `MDS_ID`, `DERIVE_RESOURCE_TYPE`, `COLLECTION_TYPE`, `DISABLED_TOOLS`, `MCP_SERVER_NAME` | see `.env.example` | Settings for a repository that is not WLO (metadata set, collection type, tools to drop, reported server name). Compose forwards them. |
| `MCP_SSE` | `1` | `1` = real SSE streaming (needed by ChatGPT). `0` = single-JSON responses. |
| `TRUST_PROXY` | `1` | Take the client IP from the rightmost (proxy-appended) `X-Forwarded-For` hop for per-client rate limiting behind a proxy. Set `0` if directly exposed. |
| `TRUSTED_PROXY_CIDRS` | _(unset)_ | Only behind the b-api: its proxy's networks (comma-separated CIDRs). Their `X-Forwarded-For` hops are believed up to the first address outside them, so every caller of the b-api gets its own budget. The b-api's own, narrowest network — never the cluster's pod network. A call through the b-api's proxy that brings no login of its own (only the b-api's `bdt_…` delegation token) is served as the repository's guest, never with the service account (`docs/AUTH.md` §2). |
| `RATE_LIMIT_RPM` | `120` | Per-IP requests/min on `/mcp` (`0` disables). Every per-address budget counts an IPv6 client by its /64. |
| `API_RATE_LIMIT_RPM` | `30` | Per-IP requests/min on the public `/api/*` surface. |
| `COMPENDIUM_SECTION_MAX` | `2000` | Characters one main section of a compendium text may contribute when `get_collection_text` is called without a `query`; with one it caps a single passage. Raise it if a deployment wants the untruncated prose back — at the default one of the eleven texts on staging is affected (65 250 → 20 802 delivered). The REST route `/api/compendium` is unaffected either way. |
| `FETCH_TIMEOUT_MS` | `20000` | Per-upstream-request timeout. Sized from measurement (creating a record takes 4.2–8.0 s); the compose file deliberately forwards it with an **empty** default so this number lives only in `src/repo/repo-config.ts`. |
| `DISABLE_UNSAFE_TOOLS` | `all` (set by compose) | Switches off tools declared unsafe. Compose ships `all`, so `get_url_text` is **absent in a default deployment** — which is the recommendation, see the README section "Tools declared unsafe". Set the variable to an empty value in `.env` to switch them on; the server then logs `registering a tool declared UNSAFE` at startup, which is how you confirm the switch took effect either way. |
| `SERVICE_USER` / `SERVICE_PASSWORD` | _(unset)_ | One shared WLO identity for every call on `POST /mcp` — the mode a chatbot or portal deployment uses. Unset = anonymous, public content only. It applies to the MCP endpoint **alone**: the public `/api/*` surface and the launcher stay anonymous by design and never inherit these rights. Wrong credentials do not degrade to public — edu-sharing answers `401` and the server can then answer nothing at all; the startup log names that case. |
| `ALLOW_SERVICE_WRITES` | _(unset)_ | Lets the service account use the 23 curation (write) tools. Off by default: a change under a shared account is attributable to nobody — the history records the account, not the person who asked. A caller with their own WLO login may always write and needs nothing here. Accepted: `1`, `true`, `yes`, `on`; anything else (including `false`) leaves it off. |
| `ALLOW_PREPARED_WRITES` | _(unset)_ | For the **embedded** deployment: the chatbot runs inside a repository page where the visitor is already signed in, so a confirmed curation step comes back as a *described* request that the page performs with **their** session — this server writes nothing and needs no write rights. Off by default; anonymous callers never reach it, since building the preview reads the record under the service identity. Not a substitute for `ALLOW_SERVICE_WRITES` and not implied by it: that one lets the shared account change data, this one lets it change nothing. Currently the route exists for `add_to_collection`, `remove_from_collection` and `suggest_metadata` — the curation steps whose write is a single request; every other curation tool keeps refusing as before, because a create or a rename lands through two calls and half of that is not something to hand a browser. The proposal descriptor carries a body (the drafts) and the provenance query `type=AI`; the executing page cannot drop it, so nothing filed this way can claim a human wrote it. Deciding on a proposal (`decide_suggestion`) stays here: accepting writes the value into the record, which is a different act from proposing. Accepted: `1`, `true`, `yes`, `on`. |
| `BAPI_FLOWS` | _(unset)_ | b-api flows (`namespace/id`, comma separated) a person may start through this server; unset = `start_flow`, `list_flows`, `flow_status` and `cancel_flow` are not listed. They call the repository's b-api proxy (`{REPOSITORY_URL}/rest/bapi`) with the person's own login, never the service account — `ALLOW_SERVICE_WRITES` does not open them. Which job belongs to whom is held in memory, so a restart forgets it (the jobs keep running; their results stay on the records). The start-up log names how many flows are on and how many entries were dropped. |
| `INBOX_ID` | `-inbox-` | nodeId of the folder new records are filed in under the service account; editing existing records does not need it. Default is the repository's `-inbox-` alias. |
| `AUTH_PRIVATE_KEY` | _(unset)_ | Switches on **personal access blocks**: a user fetches an encrypted block at `https://<host>/auth`, pastes it once into their AI host's `Authorization` field, and revokes it at `/auth-revoke.html`. Unset = off; the `/auth/…` endpoints answer 404 and the pages say the server is not issuing access. Generate with `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048`. **It decrypts every issued block into a live WLO password** — `.env` on the server only, never the image. Multi-line value: a `.env` file is **not** a shell, so `"$(cat key.pem)"` there is stored as that literal text and the key is rejected at startup (measured). Write the PEM itself, in double quotes — `printf 'AUTH_PRIVATE_KEY="%s"\n' "$(cat authkey.pem)" >> .env` does it in one step. |
| `AUTH_PRIVATE_KEY_PREVIOUS` | _(unset)_ | The previous key during a rotation, so a key change does not invalidate every user's configuration at once. Remove it after the overlap window. An unusable value switches the feature off rather than silently dropping the window. |
| `AUTH_REGISTRY_PATH` | `/data/access-registry.json` | The allow-list of issued access ids — ids, user names and issue times, never a credential. Must point into the `access-registry` volume; anywhere else is read-only and the feature stays off with an error in the log. |
| `PUBLIC_BASE_URL` | _(unset)_ | The public origin clients type in (`https://<host>`, no path). The OAuth discovery documents name it as their own endpoints. Unset = the `/.well-known/oauth-*` paths answer 404, unless `TRUST_PROXY=1` lets the origin be derived from the caller-supplied `Host` header. Set it explicitly; behind Caddy that is the same host the site block serves. |
| `BIND_ADDR` | `127.0.0.1` | Host interface compose publishes on. Set `0.0.0.0` **only** with `TRUST_PROXY=0` for direct exposure. |
| `HOST_PORT` | `3000` | Host-side port of the published mapping. |

Further settings, grouped by purpose. Compose forwards each of them with an
**empty** default (`"${VAR:-}"`), so an unset variable means the code default
named here; long explanations are in [`.env.example`](../.env.example). An
invalid number is refused with a startup warning and the default applies.

**Identity and wording**

| Variable | Default | Purpose |
|----------|---------|---------|
| `REPOSITORY_NAME` | `edu-sharing` | Name of the repository in server instructions, texts and pages. Letters, digits, spaces and `. , ' & ( ) _ -`, at most 60 characters; anything else falls back to the default. A WLO deployment sets `WirLernenOnline`. |
| `REPOSITORY_ALIASES` | _(unset)_ | Further names users know the repository by (comma-separated, at most 5); the instructions tell the model they all mean this server. A WLO deployment sets `WLO,openeduhub`. |
| `REVIEW_RECEIVER` | _(unset)_ | Receiver (a user name or `GROUP_…`) that `submit_content` hands records to. It is looked up before every submission; a 404 means nothing is submitted. A WLO deployment sets `GROUP_ORG_WLO-Uploadmanager`. An invalid value counts as unset. |

**Listening, operations and metrics**

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | Port of the Node process (`npm run start:http`). **Not forwarded by compose** — the container is fixed to 3000; pick the host side with `HOST_PORT`/`BIND_ADDR`. |
| `READY_PROBE_MS` | `30000` | Interval of the repository probe behind `GET /ready` (one one-hit search). `0` = no periodic probe; `/ready` then probes on demand, at most once per 30 s. |
| `METRICS_TOKEN` | _(unset)_ | Enables `GET /metrics` on the public port; it answers only to `Authorization: Bearer <token>`, and the token needs at least 16 characters (a shorter one is rejected at startup). Unset = 404. On `INTERNAL_PORT` the path needs no token unless this is set. |
| `INTERNAL_PORT` | `0` (none) | Second listener serving `/health`, `/ready` and `/metrics` only, for probes and a scraper the public proxy does not reach. Who may reach it is decided by the network. |
| `INTERNAL_BIND_ADDR` | _(unset)_ = every interface | Interface the internal port binds, e.g. `127.0.0.1`. The server warns at startup when it is every interface and no `METRICS_TOKEN` is set. |
| `INTERNAL_PATHS_PUBLIC` | `1` | `0` = `/ready` and `/metrics` only on the internal port (needs `INTERNAL_PORT`); `/health` stays public. The Helm chart sets `0`. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. An unknown name keeps `info` and is reported at startup (HTTP mode). |
| `LOG_PERSONAL_DATA` | _(unset)_ | By default client addresses, account names and search terms appear in the log only as short per-process pseudonyms (`~3f9a…`). `plain` writes the values — only for an operator with a legal ground to keep them. |

**Limits and timeouts**

| Variable | Default | Purpose |
|----------|---------|---------|
| `AUTH_CREDENTIAL_LIMIT` | `10` | Distinct logins one identity may present on `POST /mcp` within the window (per client address for `Basic`, per access id for a block). `0` disables the check. |
| `TICKET_CREDENTIAL_LIMIT` | `200` | Same guard for `POST /auth/ticket`, in its own bucket and deliberately higher (a ticket is server-generated, not guessable). `0` disables it. |
| `MAX_BODY_BYTES` | `4194304` (4 MiB) | Largest request body; a larger POST gets 413. Integer ≥ 1. |
| `TEXT_TIMEOUT_MS` | `25000` | Timeout of a full-text read (`/textContent`, extraction service) — the one call allowed to take longer than `FETCH_TIMEOUT_MS`. Integer ≥ 1. |
| `POOL_SIZE` | `25` | Candidate pool per search variant used for reranking (not the number of returned hits). Smaller = faster, slightly lower recall. Integer ≥ 1. |
| `TOPIC_POOL` | `10` | Concurrent upstream fetches while resolving topic-page variants to their collections (`search_topic_pages` without a query). Raise it on a well-provisioned repository, lower it if the backend throttles. Integer ≥ 1. |

**Text extraction and search output**

| Variable | Default | Purpose |
|----------|---------|---------|
| `TEXT_EXTRACTION_URL` | _(unset)_ | Base URL of the text-extraction service behind `get_content_text` for linked material and behind `get_url_text`. **No default in code**: unset = the repository's own `/textContent` is the only source and `get_url_text` is not listed. Pair it with the `REPOSITORY_URL` of the same environment. |
| `SEARCH_OUTPUT_MODE` | `lean` | `lean` or `rich` (an unknown value warns and uses `lean`). `rich` enriches the ChatGPT-convention tools `search` and `fetch` (buckets, widget, full record). Check a Deep Research prompt after switching on. |

**Skills** (only profiles with the `skills` capability, e.g. `PROFILE=wlo`; elsewhere these have no effect)

| Variable | Default | Purpose |
|----------|---------|---------|
| `SKILLS_COLLECTION_ID` | _(unset)_ | Narrows the skill search to the skills below this collection (walked, not indexed). Unset = repository-wide. |
| `SKILL_TOOL_MODE` | `two-tool` | `two-tool`: `search_skill` returns a catalogue, `get_skill` the instruction. `one-tool`: `get_skill_for_task` replaces the search alone; `get_skill` stays registered in both modes. |
| `DISABLE_SKILL_SEARCH` | _(unset)_ | `1`/`true`/`yes`/`on` = `search_skill` is not registered (`get_skill` and `get_skill_registry` stay). No effect under `one-tool`. |
| `SKILL_CACHE` | on | `off`, `0`, `false` or `no` stops the background registry cache and the live fallback; collection results then carry only the pointer to `get_skill_registry`. |
| `SKILL_CACHE_REFRESH_MS` | `300000` | Background tick (5 min). Range 60000–3600000. |
| `SKILL_CACHE_TTL_MS` | `600000` | How long a remembered answer holds (10 min). Range 60000–86400000, never below the refresh interval. A new registry can take that long to appear in listings. |

**Apps-SDK widgets**

| Variable | Default | Purpose |
|----------|---------|---------|
| `WIDGET_MIME` | `text/html;profile=mcp-app` | Widget MIME type; set `text/html+skybridge` only for a legacy ChatGPT runtime. |
| `WIDGET_DOMAIN` | _(unset)_ | App identity domain for a ChatGPT plugin submission, emitted in `_meta`. Leave unset for Claude and every other host — a foreign value makes a host reject the widget. |
| `WIDGET_IMAGE_DOMAINS` | `https://img.youtube.com` | Extra origins preview images may load from (comma-separated; `resource_domains` only). `none` switches the default off. |

### 3.1 The one thing to back up

If personal access blocks are switched on, compose creates a named volume
`access-registry` mounted at `/data`. It is the **only** writable path — the
read-only root filesystem still covers everything else — and it holds the
allow-list of issued access ids.

That list is a POSITIVE list, which is deliberate: lose it and every issued block
stops working, so people fetch a new one. The alternative — a deny-list — would
mean that losing the file silently makes every *revoked* block valid again.
Inconvenient beats unsafe, but it does mean the volume belongs in your backup:

```bash
docker run --rm -v access-registry:/data -v "$PWD:/backup" alpine \
  cp /data/access-registry.json /backup/access-registry.json
```

`docker compose down` keeps the volume; `docker compose down -v` deletes it.

The file is bounded on its own: each WLO account keeps its ten most recent
entries **per kind**, so a lost block ages out once that person has fetched ten
more. The two kinds are blocks someone fetched and pasted, and entries an
embedded widget filed by exchanging a ticket — counted apart since 2026-08-13,
because a widget files roughly one per session and would otherwise retire the
blocks that person had deliberately pasted into their AI hosts. So budget for up
to twenty entries per active account, not ten. Deleting a line by hand revokes
that block immediately — the list is read into memory at startup, so an edit
needs a restart to take effect.

**Rotating the key.** Move the current value to `AUTH_PRIVATE_KEY_PREVIOUS`,
put the new one in `AUTH_PRIVATE_KEY`, restart. Blocks issued under either
key work during the window; new ones use the new key. Remove the previous entry
once everyone has re-fetched. Skipping the window invalidates every user's
configuration at the same moment.

## 4. Reverse proxy for SSE (required for ChatGPT)

The image serves `POST /mcp` as a **Server-Sent-Events stream** (`MCP_SSE=1`). SSE
breaks the moment a proxy buffers the response, so the `/mcp` location **must**
disable buffering and use a long read timeout. Without this the client connects
but never receives the stream.

Sample nginx server block (adapt the domain and TLS paths):

```nginx
server {
    listen 443 ssl http2;
    server_name mcp.example.org;

    ssl_certificate     /etc/letsencrypt/live/mcp.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mcp.example.org/privkey.pem;

    # MCP endpoint — real SSE. Buffering MUST be off.
    location /mcp {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection        '';
        proxy_buffering            off;        # <- required for SSE
        proxy_cache                off;
        proxy_read_timeout         3600s;
        chunked_transfer_encoding  off;
    }

    # Health, public REST, launcher — normal buffered proxying is fine.
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Notes for other proxies:
- **Caddy** does not buffer by default, so a plain `reverse_proxy 127.0.0.1:3000`
  works; keep `flush_interval -1` for the `/mcp` path to be explicit.
- **Traefik** — disable response buffering on the router/service for `/mcp` (no
  `buffering` middleware, or set `maxResponseBodyBytes: 0`).

Because `TRUST_PROXY=1`, keep `BIND_ADDR=127.0.0.1` (the default) so only the
proxy can reach the container — otherwise a direct client could spoof
`X-Forwarded-For` and evade the rate limiter.

## 5. Verify the deployment

```bash
# Local (on the host):
curl localhost:3000/health
curl localhost:3000/ready     # 200 {"status":"ready",...} once the repository answers
curl -H "Authorization: Bearer $METRICS_TOKEN" localhost:3000/metrics   # only with METRICS_TOKEN set
curl -s -X POST localhost:3000/mcp -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | head -c 80
# -> "event: message\ndata: {..."   (SSE framing confirms MCP_SSE is on)

# Through the proxy (public):
curl https://mcp.example.org/health
curl https://mcp.example.org/launcher.html -I    # 200 text/html
curl https://mcp.example.org/api/skills          # 200 JSON page list (only with a profile that ships a page catalogue, e.g. PROFILE=wlo)
```

A `resources/list` MCP call should return four `ui://widget/...` resources
(`search-results`, `topic-page`, `browse`, `reading`) — that confirms the bundled
widgets shipped.

`GET /health` also carries the **deploy fingerprint**: the content hash of each
built widget. It changes with every widget or widget-metadata change, so
comparing it before and after answers "is the new build actually live?" without
diffing bytes:

```bash
curl -s https://mcp.example.org/health | grep -o '"widgets":{[^}]*}'
```

### 5.1 Rolling back

The image is the unit of rollback; there is no migration and no persistent state
to unwind (confirmation tokens and rate-limit counters live in memory and are
meant to be lost on restart).

A stop is clean: on SIGTERM the server takes no new connections, lets running
requests and tool calls finish — at most 70 s (`SHUTDOWN_GRACE_MS`), for a
write that sets a source URL — and exits. `docker-compose.yml` therefore gives
it `stop_grace_period: 75s`; a stop that seems to hang is a long call finishing,
not a hung process. Its log line names what it waited for.

```bash
# Tag every deploy so there is something to go back TO.
docker build -t edu-sharing-mcp:$(git rev-parse --short HEAD) .
docker tag edu-sharing-mcp:$(git rev-parse --short HEAD) edu-sharing-mcp:current

# Roll back: point the tag at the previous build and restart.
docker tag edu-sharing-mcp:<previous-sha> edu-sharing-mcp:current
docker compose up -d
curl -s https://mcp.example.org/health   # fingerprint should show the old hashes
```

Two things do **not** roll back with the image and have to be undone
deliberately:

- **Configuration.** `.env` is not part of the image. If the bad deploy also
  changed a variable, change it back — a rolled-back image with the new `.env` is
  a combination that was never tested.
- **Anything the curation tools wrote.** Those changes live in the repository,
  not here. Rolling the server back does not revert them; use the repository's
  own version history.

## 6. ChatGPT developer mode (the one manual gate)

Point ChatGPT developer mode at `https://mcp.example.org/mcp` and run the golden
prompts from [`apps-sdk-golden-prompts.md`](apps-sdk-golden-prompts.md).
Confirm each widget renders and the `search` / `fetch` tools resolve. This is the
only check that cannot be automated offline (see the P3.6 note in the plan).

**Two things that look like server faults and are not** (both measured
2026-08-05):

- **ChatGPT asks a second time, inside the conversation.** A connector linked in
  the settings is not yet active in a chat: ChatGPT shows a card — "wlo
  verbinden · ChatGPT benötigt Zugriff auf wlo" — and it only appears once a
  request calls for it. Until it is confirmed, the model has no tools, and a
  model with no tools answers as if it had searched: fluently, and entirely made
  up. Tell users to ask about WLO once and confirm the card.
- **Read the server log before anything else.** Every MCP request builds a
  server and logs at least one line. An empty log means the client never called,
  which rules out this server in one step. Both of the above cost an afternoon
  of searching in the right place for the wrong thing.

With `AUTH_PRIVATE_KEY` set, choose **OAuth** as the authentication method;
the connector registers itself and sends the user to `/oauth/authorize` to log
in with their own WLO account. Without a key, choose "no authentication" — the
read tools work anonymously.

The curation tools are listed either way. Without a usable login they refuse and
answer with the challenge that asks the client to start the OAuth flow, so a
connector set up as "no authentication" can still be told to sign in. If
`AUTH_PRIVATE_KEY` is unset there is nothing to sign in to, and the refusal
is simply final.

## 6a. Kubernetes (Helm)

A chart after the platform's deployment rules lives in
[`deploy/helm/edusharing-mcp/`](../deploy/helm/edusharing-mcp/README.md): one
pod (`replicas: 1`, `Recreate`), the access registry on a claim, credentials
only from an existing Secret, `config.REPOSITORY_URL` required, optional
Ingress, NetworkPolicy, ServiceMonitor and PrometheusRule. Read its README
before the first install — it is linted and rendered, not yet installed on a cluster.

## 7. Stdio variant (local MCP clients)

For a desktop MCP client that speaks stdio instead of HTTP, override the image
command:

```bash
docker run --rm -i -e REPOSITORY_URL=https://redaktion.openeduhub.net/edu-sharing \
  edu-sharing-mcp:latest node dist/stdio.js
```

## 8. Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| Client connects to `/mcp` but never gets a response | Proxy is buffering SSE — set `proxy_buffering off;` and a long `proxy_read_timeout` on the `/mcp` location (§4). |
| Widgets don't render in the host | `dist-widgets/` missing from the image — rebuild (`docker compose build --no-cache`); `resources/list` should list 4 `ui://` widgets. |
| `/launcher.html` or `/api/skills` returns 500 | `public/` or the profile's pages directory (`profiles/pages/<id>/`) missing from the image — rebuild. Under a profile without a page catalogue (the stock default) `/api/skills` is not a route at all (404). |
| Frequent `429` | Lower traffic or raise `RATE_LIMIT_RPM` / `API_RATE_LIMIT_RPM`; confirm `TRUST_PROXY=1` so limits key on the real client IP, not the proxy. |
| Rate limits keyed on one IP (the proxy) | `TRUST_PROXY` is `0` behind a proxy — set it to `1`. |

## 9. Privacy & submission

Before exposing publicly, complete [`PRIVACY.md`](PRIVACY.md) (add the operator
contact) and walk the [`apps-sdk-submission-checklist.md`](apps-sdk-submission-checklist.md).
