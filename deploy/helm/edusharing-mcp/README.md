# edusharing-mcp — Helm chart

Deploys the edu-sharing MCP server: the access to **one** edu-sharing
repository for MCP clients. Shaped after the platform's deployment rules (IT,
2026-12-02): the edu-sharing Common Lib for names, labels, image and
NetworkPolicy, `global` values first. Ported from release/v1.8.0 and adapted to
this branch (neutral names, the core's variables, no session exchange). It has
been linted (`helm lint --strict`) and rendered without values (refused: no
`REPOSITORY_URL`), with only `REPOSITORY_URL`, and with every switch on, against
the Common Lib `Chart.lock` pins (helm 3.22) — **not installed on a cluster**.
`tests/guards/helm-chart.test.ts` checks what the files say. The
running installation is Docker Compose on one host (`docker-compose.yml`,
`docs/DEPLOYMENT.md`).

## Install

```bash
helm repo add edu-sharing https://artifacts.edu-sharing.com/repository/helm/
helm dependency build deploy/helm/edusharing-mcp      # the Common Lib as Chart.lock pins it (no login)
helm install edusharing-mcp deploy/helm/edusharing-mcp -n <namespace> \
  --set-string config.REPOSITORY_URL=https://<repository-host>/edu-sharing
```

`config.REPOSITORY_URL` is the one required value: the server has no default
repository and refuses to start without one, so the chart refuses to render
without one rather than ship a pod that crash-loops. A WirLernenOnline instance
also sets `config.PROFILE=wlo` (`docs/PROFILES.md`).

That serves the repository anonymously. For more, with a Secret you create
yourself (the chart never builds one from values; every key is optional):

```bash
kubectl -n <namespace> create secret generic edusharing-mcp-secrets --from-file=AUTH_PRIVATE_KEY=authkey.pem --from-literal=METRICS_TOKEN="$(openssl rand -hex 32)"
helm install edusharing-mcp deploy/helm/edusharing-mcp -n <namespace> --set-string config.REPOSITORY_URL=https://<repository-host>/edu-sharing --set config.existingSecret=edusharing-mcp-secrets --set-string config.PUBLIC_BASE_URL=https://<public-host>
```

`--from-file` matters for the private key: it is a multi-line PEM and must
arrive unchanged.

## Values at a glance

| Value | Default | Meaning |
|---|---|---|
| `global.image.registry` / `.repository` | `docker.edu-sharing.com` / `community` | image prefix (Common Lib `images.image`) |
| `global.image.pullPolicy` | `Always` | IT rule §1: pull on every pod start |
| `image.name` / `image.tag` | `edusharing-mcp` / `""` | an empty tag is the chart's `appVersion` (= `package.json` version) |
| `global.cluster.networkPolicy.enabled` | `false` | Common Lib NetworkPolicy, see "Limits" |
| `global.metrics.servicemonitor.enabled`, `global.metrics.rules.enabled` | `false` | ServiceMonitor and PrometheusRule, only where the cluster knows `monitoring.coreos.com/v1` |
| `global.cluster.storage.data.spec` | `{}` | merged into the claim, e.g. `storageClassName` |
| `service.port.api.internal` / `.external` | `3000` | `/mcp`, `/api/*`, `/auth*`, `/oauth/*` |
| `service.port.management` | `9090` | `/health`, `/ready`, `/metrics` only |
| `ingress.enabled` | `false` | the b-api calls the service inside the cluster |
| `networkPolicy.clients` | `[bildungs-api]` | apps of the same namespace that may call the API |
| `config.REPOSITORY_URL` | `""` — **required** | the repository this instance serves |
| `config.*` | runnable | every other environment variable, see "Configuration" |
| `config.existingSecret` | `""` | the credentials, see "Configuration" |
| `config.metrics.rules.<rule>` | on | `enabled`, `for`, `labels`, `threshold` per alert |

Every value carries a `## @param` line in `values.yaml`.

## TRUST_PROXY and the client address — check before going live

> **Derived from the code (`clientKey`, `src/server/rate-limit.ts`), not
> measured on a cluster.**

The chart sets `TRUST_PROXY=1`. The server then takes the **last** entry of
`X-Forwarded-For` — the one the proxy directly in front of it appended, i.e.
the address *that proxy* saw — as the client. (Without the header it falls back
to the socket address. The rule assumes exactly one proxy of our own in front;
a further one — the b-api — is named by network, see below.)

So the limits are only per client if the **ingress controller itself sees real
client addresses**. If it sits behind a load balancer or a `NodePort` that
rewrites the source (SNAT), what it appends is a node or load-balancer address,
and **every user shares one bucket** of each per-address budget:
`RATE_LIMIT_RPM` (`/mcp`), `API_RATE_LIMIT_RPM` (`/api/*`, `/auth*`,
`/oauth/authorize`), `AUTH_CREDENTIAL_LIMIT` (distinct `Basic` logins per
address) and `TICKET_CREDENTIAL_LIMIT`. An access block (`Bearer wlo2.…`) on
`/mcp` is counted per block, not per address.

**Behind the b-api** the proxy directly in front is the b-api, and every caller
arrives with its address. Name its networks in `config.TRUSTED_PROXY_CIDRS` —
only its own, narrowest network, never the cluster's pod network (every address
in it may set `X-Forwarded-For` freely) — and release `X-Forwarded-For` in its
proxy entry. The server then reads the caller's address from that header, only
on a connection from those networks, passing hops of theirs up to the first
address that is not one of them (calling the Service directly: the last entry;
through this chart's Ingress, which appends the b-api: the one before). Whether
the b-api's own ingress overwrites a client's forged header or only appends to
it is not measured; until it is, size `RATE_LIMIT_RPM` and `API_RATE_LIMIT_RPM`
for the whole b-api.

A call through the b-api's generic proxy that brings only the b-api's
delegation token (`Bearer bdt_…` or `X-Bapi-Delegation`) is served as the
repository's guest, never with the service account (`docs/AUTH.md` §2).

What to do otherwise: let the controller see the client — `externalTrafficPolicy: Local`
on its Service, or PROXY protocol between load balancer and controller — and
make sure it **appends** to `X-Forwarded-For` (ingress-nginx does). The reverse
mistake is as bad: with `TRUST_PROXY=1` and nothing in front that appends, a
client chooses its own bucket by sending the header.

## Configuration

- **`config.<VARIABLE>`** — every non-secret environment variable
  `docker-compose.yml` passes, as a string; keys in CAPITALS are variable
  names. An empty string means *not set*: the variable is not emitted and the
  code's default applies. Leave the numbers empty; a value here beats the
  code's default for good. What a variable means: `.env.example` and
  `docs/DEPLOYMENT.md`. A key that is not written in CAPITALS and is no setting
  of the chart (`existingSecret`, `metrics`) fails the render — a lower-case
  typo such as `repositoryUrl` is caught; whether a name in CAPITALS is a
  variable the server reads is not checked.
- **`config.existingSecret`** — the five credential-like variables, read key by
  key with `optional: true`: `SERVICE_USER`, `SERVICE_PASSWORD`,
  `AUTH_PRIVATE_KEY`, `AUTH_PRIVATE_KEY_PREVIOUS`, `METRICS_TOKEN`. Putting one
  of them under `config` fails the render.
- **Set by the chart itself**, each tied to another object: `PORT`
  (`service.port.api.internal`), `INTERNAL_PORT` (`service.port.management`),
  `AUTH_REGISTRY_PATH` (the `/data` mount).

A changed ConfigMap restarts the pod (`checksum/configmap-env`). A changed
Secret does **not** — the chart does not own it; run
`kubectl rollout restart deployment/edusharing-mcp` after rotating a key
(rotation window: `AUTH_PRIVATE_KEY_PREVIOUS`).

## What gets created

| Object | Notes |
|---|---|
| Deployment `edusharing-mcp` | `replicas: 1`, `strategy: Recreate`, non-root (uid 1000), read-only root filesystem, all capabilities dropped, no service-account token |
| Service `edusharing-mcp` | `type: ClusterIP`; port `http-api` (3000) and `http-management` (9090) |
| ConfigMap `edusharing-mcp-env` | from `config` and the fixed values |
| PersistentVolumeClaim `edusharing-mcp-data` | ReadWriteOnce, 100Mi, kept on uninstall — the access registry |
| NetworkPolicy, Ingress, ServiceMonitor, PrometheusRule | optional, off by default |

## Deliberately not in the chart

| Not offered | Why |
|---|---|
| A default for `REPOSITORY_URL` | The server has none on purpose: a deployment must name the repository it serves (production was once served by accident through a default, 2026-08-06). |
| A `replicaCount` value (allowed to be missing by the IT rules §3), a HorizontalPodAutoscaler, a PodDisruptionBudget | Confirmation keys, approved batch plans (plan store), held full texts, b-api job owners, OAuth codes, the skill-registry cache and the rate limiters live in process memory; the access registry is one JSON file. With two pods a preview issued by one is unknown to the other and each grants the full rate budget. A PDB over one replica would only block node drains. |
| `RollingUpdate` | It keeps two pods alive at once, and the ReadWriteOnce claim would stall it anyway. `Recreate` costs a gap of "longest running call + start" per rollout; clients see `502`/`503` and retry. |
| A probe on `/ready` | `/ready` answers 503 while the **repository** is unreachable. As a readiness probe it would take the only pod out of service for a fault that is not its own; as a liveness probe it would restart it in a loop. Both probes use `/health`; the repository's state is the `EduSharingMcpRepositoryFailing` alert. |
| A Secret built from values | A credential in `values.yaml` ends up in a repository or in the release history. `AUTH_PRIVATE_KEY` decrypts every issued access block into a live password. Secrets by name only, `config.existingSecret`. |
| `PORT`, `INTERNAL_PORT`, `AUTH_REGISTRY_PATH` under `config` | Each must agree with a container port, a Service or the volume mount; the chart derives them. |
| `BIND_ADDR`, `HOST_PORT` | They configure the compose file's host port mapping; a Service does that here. |
| The compose file's `init: true` | No equivalent is needed: the HTTP entry point installs its own SIGTERM handler (`src/server/shutdown.ts`), so the stop does not depend on an init process. |
| The compose file's log rotation (`max-size`, `max-file`) | Container log rotation belongs to the node / the platform's log pipeline. The server writes one JSON line per event to stdout. |
| The image's `HEALTHCHECK` | Kubernetes ignores it; the probes replace it. |
| TLS termination, certificates | The ingress controller's job. The pod speaks plain HTTP. |
| Backups | The claim must be in the platform's backup; the chart only keeps it on uninstall. |
| Egress rules in the NetworkPolicy | The Common Lib renders ingress rules only; egress is IT open point 5. |
| The session-exchange Ingress of release/v1.8.0 | `/auth/session` is not on this branch (and falls away with the MCP auth concept of 2026-12-09). |

## Probes, stopping, sizing

- **Liveness** → `GET /health` on the **management** port: it keeps answering
  while the public listener drains, so a draining pod is not killed early.
  **Readiness** → `GET /health` on the **API** port: once it stops accepting,
  traffic stops.
- **Stop.** On SIGTERM the server stops accepting, lets the work in hand finish
  — running requests and tool calls — and exits: at once when idle, after at
  most 70 s (`SHUTDOWN_GRACE_MS`, `src/server/shutdown.ts`) when a long write
  runs. `terminationGracePeriod: 90` is deliberately above that and above the
  compose file's 75 s.
- **Resources** (measured on release/v1.7.0, 2026-11-13): 72 MB idle, 172 MB
  under a search burst, 0.3 core under load. The plan runner and its full-text store
  (`attach_fulltexts`; watch `edusharing_mcp_fulltext_held_bytes`) are on this
  branch and can hold a large plan's texts in memory — the figures above predate
  them; only the file batch-upload store of release is not here.
  Hence request 256Mi / 100m, limit 512Mi / 1 CPU — the compose file's limit,
  a proposal to re-measure on the target hardware.

## Limits — read before relying on it

- **Not installed on a cluster.** Linted and rendered only (see the top of this
  file).
- **The default image does not exist yet.** `docker.edu-sharing.com/community/edusharing-mcp`
  follows the IT rules (registry path: open point 11); it appears once a
  pipeline builds there.
- **NetworkPolicy is off by default** (`global.cluster.networkPolicy.enabled`).
  Until it is on, nothing restricts who reaches the pod's two ports inside the
  cluster — including `/metrics` on the management port, which needs no token
  unless `METRICS_TOKEN` is set. On, it admits the API from
  `networkPolicy.clients` (default `bildungs-api`, same namespace) and — with
  an Ingress — from the ingress controller's namespace (`ingress-nginx`, Common
  Lib default); the management port from `cattle-monitoring-system`. A b-api in
  **another namespace**:

  ```yaml
  networkPolicy:
    extraIngress:
      - from:
          - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: b-api}}
            podSelector: {matchLabels: {app.kubernetes.io/name: bildungs-api}}
        ports: [{protocol: TCP, port: api}]
  ```

  A wrong namespace cuts the traffic silently (the scrape fails, the b-api
  gets no answer).
- **Ingress annotations are ingress-nginx-specific** and apply to the whole
  Ingress, not to `/mcp` alone. The requirement behind them holds for any
  controller: no response buffering, a 3600 s read timeout, body size ≥
  `MAX_BODY_BYTES`.
- **The API port also serves `/health`** — the readiness probe asks it there.
  `/ready` and `/metrics` are answered on the management port only: the chart
  sets `config.INTERNAL_PATHS_PUBLIC: "0"`. Set it to `""` to have them on both
  ports again.
- **`MCP_SSE` is `"0"` here** (JSON on `/mcp`). The b-api's proxy passes a
  stream for at most 15 minutes; ChatGPT, reached directly through the Ingress,
  needs `"1"` — and a controller that does not buffer.
- **`METRICS_TOKEN` applies to the management port too.** Without it,
  `/metrics` there needs no token (the network decides who reaches it). With
  it, set `config.metrics.servicemonitor.bearerToken.enabled`.
- **Alert thresholds are proposals** without operating history. The rules use
  only series the server exports (plus `up`); each can be switched off or
  re-labelled under `config.metrics.rules.<rule>`.
- **What `/metrics` exports** (`src/server/metrics.ts`,
  `src/rest/metrics-route.ts`): the counters
  `edusharing_mcp_http_requests_total{route,status}`,
  `edusharing_mcp_tool_calls_total{tool,outcome}`,
  `edusharing_mcp_tool_errors_total{tool,code}`,
  `edusharing_mcp_upstream_requests_total{outcome}`,
  `edusharing_mcp_rate_limited_total{limiter}`; the histograms
  `edusharing_mcp_http_request_duration_seconds{route}`,
  `edusharing_mcp_tool_duration_seconds{tool}`,
  `edusharing_mcp_upstream_duration_seconds{outcome}`; the gauges
  `edusharing_mcp_build_info{version}`,
  `edusharing_mcp_skill_registry_cache_entries`,
  `edusharing_mcp_confirm_tokens_held`, `edusharing_mcp_plans_held`,
  `edusharing_mcp_fulltext_held_bytes`; plus `process_*`, `nodejs_heap_*`,
  `nodejs_external_memory_bytes` and `nodejs_eventloop_lag_seconds`.
- **Two alerts of release/v1.8.0 are not here:** the ones on shed and queued
  repository calls. They watch a bound on open repository calls this branch
  does not have.
- **No alert here can see a crash loop.** A recreated pod is a new series, so
  the server's own metrics cannot count restarts; `EduSharingMcpRecentlyStarted`
  (info) only says "this process is younger than 10 minutes". Take restarts
  from kube-state-metrics (`kube_pod_container_status_restarts_total`) and
  memory from cAdvisor where those are scraped.
- **The counters start at zero with the process**, and a counter series exists
  only from its first event on. The alerts on rare events
  (`EduSharingMcpToolThrows`, `EduSharingMcpServerErrors`) are written to catch
  that first event; a rule you add with a bare `increase()`/`rate()` will miss it.
- **`EduSharingMcpServerErrors` leaves out `route="ready"` and `route="api"`**:
  those are 5xx the server answers because the *repository* failed, and
  `EduSharingMcpRepositoryFailing` covers them. A defect in an `/api` handler is
  therefore not seen by that alert — only in the log.
- **`fsGroup: 1000`** makes the claim writable for the image's `node` user; a
  storage class that ignores `fsGroup` needs another answer.

## Checks

`tests/guards/helm-chart.test.ts` pins, by reading the files (no `helm`
needed): one replica and `Recreate`, no autoscaler, probes on `/health` only,
the grace period above `SHUTDOWN_GRACE_MS`, `appVersion` = `package.json` version, the
Common Lib as dependency and the source of names and selectors, that
`REPOSITORY_URL` is the only required value, a `## @param` line for every
value, no credential in `values.yaml`/`configmap.yaml`, that every variable
`docker-compose.yml` passes to the container can be set through the chart, one
ClusterIP service and the Ingress on the API port only, the NetworkPolicy from
the lib, monitoring objects behind the CRD check and the global switches, that
the `/data` mount is the directory of `AUTH_REGISTRY_PATH`, and that the alert
rules name only metrics, `outcome` values and `route` values the source emits.
Comments are stripped first, so nothing passes because of one.

```bash
node --import tsx --test tests/guards/helm-chart.test.ts
helm dependency build deploy/helm/edusharing-mcp       # `update` only to move to a newer Common Lib on purpose
helm lint --strict deploy/helm/edusharing-mcp --set-string config.REPOSITORY_URL=https://repository.example.org/edu-sharing
helm template t deploy/helm/edusharing-mcp --set-string config.REPOSITORY_URL=https://repository.example.org/edu-sharing --api-versions monitoring.coreos.com/v1 --set global.metrics.rules.enabled=true --set global.metrics.servicemonitor.enabled=true --set global.cluster.networkPolicy.enabled=true
```
