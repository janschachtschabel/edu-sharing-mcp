/**
 * http.ts – HTTP server entry point (for Docker / self-hosted).
 * Implements MCP Streamable HTTP transport on POST /mcp.
 * Run: REPOSITORY_URL=https://repository.example.org/edu-sharing PORT=3000 \
 *        node dist/http.js
 *
 * This file only reads the environment, mounts the request handler from
 * http-app.ts (where the testable dispatch wiring lives), and listens.
 */

import './server/logger-stdout.js';
import http from 'node:http';
import { REPOSITORY_URL, requireRepositoryUrl, resolvePositiveInt, resolveNonNegativeInt } from './repo/repo-api.js';
import { log, logLevelFrom } from './server/logger.js';
import { requireProfile } from './profile/profile.js';
import { logFlowConfig } from './services/bapi/jobs.js';
import { applyProfileTexts } from './profile/profile-texts.js';
import { startVocabularyDriftCheck } from './profile/profile-snapshot.js';
import { createDistinctValueLimiter, createRateLimiter } from './server/rate-limit.js';
import { streamableHttpOptions } from './server/mcp-transport.js';
import { createHttpRequestHandler } from './server/http-app.js';
import { parseTrustedProxies, trustedProxyWarnings } from './server/trusted-proxies.js';
import { installGracefulShutdown, trackRequests } from './server/shutdown.js';
import { verifyConfiguredCredential } from './auth/identity.js';
import { resolveAccessSupport } from './auth/access-setup.js';
import { startSkillRegistryCache } from './services/skill-registry-cache.js';
import { startReadinessProbe } from './services/upstream-readiness.js';
import { metricsTokenFrom, metricsTokenRejected } from './rest/metrics-route.js';
import {
  createInternalHandler, internalPortExposure, internalPortIsOpen, resolveInternalBind,
} from './rest/internal-port.js';
import { setAccessSupport } from './auth/credential.js';

// No repository, no server: there is deliberately no built-in target. A
// profile that does not load stops it too, rather than serving another
// instance's field names.
try {
  requireRepositoryUrl();
  requireProfile();
  logFlowConfig();
  // Before createMcpServer: the first tool text lookup seals the layers.
  applyProfileTexts();
} catch (err) {
  log.error('fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}

const PORT = resolvePositiveInt(process.env['PORT'], 3000, 'PORT');

// Max buffered request-body size (bytes). MCP JSON-RPC requests are small;
// this caps a memory-exhaustion DoS vector on the self-hosted HTTP path.
// Bytes, not a human size: `1MB` is refused with a warning rather than read as
// `1` — which would answer every request with 413 (see resolvePositiveInt).
// Raised from 1 MB to 4 MB on 2026-08-06, deliberately and not as a side
// effect: `create_content` now accepts an image as base64 inside the
// JSON-RPC body (capped at 2 MB decoded, ~2.7 MB encoded), so the old limit
// refused a call the tool is meant to serve — and refused it in the transport,
// before the tool could say anything useful. This widens a memory-exhaustion
// vector by the same factor; it is bounded, per request, and the operator can
// set it back where uploads are not wanted.
const MAX_BODY_BYTES = resolvePositiveInt(process.env['MAX_BODY_BYTES'], 4_194_304, 'MAX_BODY_BYTES');

// Per-IP request cap (fixed 60s window) for the MCP endpoint. One MCP call can
// fan out to ~40 upstream edu-sharing requests, so this proxy is an amplifier —
// the limit protects the (third-party) upstream from a runaway client. Set
// RATE_LIMIT_RPM=0 to disable (e.g. when a WAF / platform limiter sits in front).
const RATE_LIMIT_RPM = resolveNonNegativeInt(process.env['RATE_LIMIT_RPM'], 120, 'RATE_LIMIT_RPM');

// Separate, tighter per-IP cap for the public read-only REST surface (/api/*).
// One /api/search fans out to several upstream edu-sharing requests, so a
// stricter default (30/min) than the MCP endpoint protects the upstream from an
// anonymous public client. Set API_RATE_LIMIT_RPM=0 to disable (WAF in front).
const API_RATE_LIMIT_RPM =
  resolveNonNegativeInt(process.env['API_RATE_LIMIT_RPM'], 30, 'API_RATE_LIMIT_RPM');

// How many DISTINCT logins one client address may present within 10 minutes.
// A per-user client sends its Authorization header on every call, so the rate
// is irrelevant — but forwarding client-supplied credentials upstream makes
// this endpoint usable for guessing WLO logins from our address, and there the
// number of different logins is the giveaway. 10 leaves room for a shared
// office NAT; set 0 to disable.
const AUTH_CREDENTIAL_LIMIT =
  resolveNonNegativeInt(process.env['AUTH_CREDENTIAL_LIMIT'], 10, 'AUTH_CREDENTIAL_LIMIT');

// The same guard for `/auth/ticket`, on its own budget and its own buckets.
//
// Twenty times the password budget, and the reason it may be that much higher is
// what the endpoint's CORS carve-out already rests on: a ticket is machine-issued
// and unguessable, so the number of DIFFERENT ones an address presents says
// nothing about an attack — while the address is routinely shared, because an
// embedded widget on a portal page puts a whole school behind one NAT address.
// Ten refused the eleventh signed-in person of the day.
//
// 200 is deliberately not "unlimited": the bucket retains one digest per
// distinct ticket for the whole ten-minute window, so this is what bounds that
// state per address. Note it is the looser of the two bounds either way — the
// per-address REQUEST limit (API_RATE_LIMIT_RPM, 30/min) already caps an address
// at ~300 attempts in the same window, so this is a backstop, not the primary
// guard. Set 0 to disable.
const TICKET_CREDENTIAL_LIMIT =
  resolveNonNegativeInt(process.env['TICKET_CREDENTIAL_LIMIT'], 200, 'TICKET_CREDENTIAL_LIMIT');

// Interval of the repository probe behind GET /ready, in ms; 0 = no periodic
// probe (then /ready probes on demand, still at most once per 30 s).
// The logger reads LOG_LEVEL itself; an unknown name keeps `info`, and says so.
if (process.env['LOG_LEVEL']?.trim() && !logLevelFrom(process.env['LOG_LEVEL'])) {
  log.warn('LOG_LEVEL is not one of debug, info, warn, error — using info', { variable: 'LOG_LEVEL' });
}
const READY_PROBE_MS = resolveNonNegativeInt(process.env['READY_PROBE_MS'], 30_000, 'READY_PROBE_MS');

// `GET /metrics` on the public port answers only to this Bearer token, and
// exists only when one is set. Shorter than 16 characters leaves it off.
const METRICS_TOKEN = metricsTokenFrom(process.env['METRICS_TOKEN']);
if (metricsTokenRejected(process.env['METRICS_TOKEN'])) {
  log.warn('METRICS_TOKEN is too short to be a secret (needs 16 characters) — /metrics stays off');
}

// Optional second listener for /health, /ready and /metrics only
// (`rest/internal-port.ts`). 0 = none.
const INTERNAL_PORT = resolveNonNegativeInt(process.env['INTERNAL_PORT'], 0, 'INTERNAL_PORT');
// The interface that listener binds. Unset = every interface.
const INTERNAL_BIND_ADDR = resolveInternalBind(process.env['INTERNAL_BIND_ADDR']);
const INTERNAL_PORT_OPEN = internalPortIsOpen(PORT, INTERNAL_PORT);
// INTERNAL_PATHS_PUBLIC=0 leaves /ready and /metrics to the internal port —
// which only works where one is open; elsewhere the switch would remove them,
// so it is ignored and said. /health stays public for a liveness probe.
const INTERNAL_ONLY = /^(0|false|no)$/i.test((process.env['INTERNAL_PATHS_PUBLIC'] ?? '').trim());
if (INTERNAL_ONLY && !INTERNAL_PORT_OPEN) {
  log.warn('INTERNAL_PATHS_PUBLIC=0 needs an INTERNAL_PORT other than PORT — /ready and /metrics stay on the public port');
}

// When true, derive the client IP from X-Forwarded-For (the rightmost,
// proxy-appended hop — see clientKey) instead of the socket address — required
// for correct per-client rate limiting behind a reverse proxy (nginx, …). Off by
// default because X-Forwarded-For must not be trusted when the server is directly
// exposed (no appending proxy → the whole header is client-controlled).
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env['TRUST_PROXY'] ?? '');

// Networks of the b-api's proxy whose X-Forwarded-For names the caller, so
// that its callers get budgets of their own (`server/trusted-proxies.ts`).
// Unset = none. What is wrong with the value is said at start, never silently.
const TRUSTED_PROXIES = parseTrustedProxies(process.env['TRUSTED_PROXY_CIDRS']);
for (const w of trustedProxyWarnings(TRUSTED_PROXIES)) log.warn(w.message, w.fields);
if (TRUSTED_PROXIES.networks) log.info('trusted proxy networks', { networks: TRUSTED_PROXIES.networks });

// MCP response mode, resolved once from the environment: JSON (default, maximal
// client compatibility) vs. real SSE streaming when MCP_SSE is truthy — the
// latter is required by ChatGPT developer mode on the self-hosted vServer, and
// the reverse proxy in front MUST NOT buffer the response (see docker-compose).
const streamOptions = streamableHttpOptions();

// Last-resort net: log an otherwise-unhandled rejection instead of letting Node's
// default terminate the server (the per-request try/catch in http-app.ts is the
// primary guard; this catches anything that escapes it).
process.on('unhandledRejection', (reason) => {
  log.error('unhandledRejection', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

const requests = trackRequests(createHttpRequestHandler({
  rateLimiter: createRateLimiter(RATE_LIMIT_RPM),
  apiRateLimiter: createRateLimiter(API_RATE_LIMIT_RPM),
  authAbuseLimiter: createDistinctValueLimiter(AUTH_CREDENTIAL_LIMIT),
  ticketAbuseLimiter: createDistinctValueLimiter(TICKET_CREDENTIAL_LIMIT),
  maxBodyBytes: MAX_BODY_BYTES,
  trustProxy: TRUST_PROXY,
  ...(TRUSTED_PROXIES.trusts ? { trustedProxies: TRUSTED_PROXIES.trusts } : {}),
  streamOptions,
  // The origin the OAuth discovery documents name as their own. Read here and
  // passed in, like every other environment value: `auth/oauth-metadata.ts` is
  // pure so the decision it makes is testable, which this file is not.
  publicBaseUrl: process.env['PUBLIC_BASE_URL'],
  ...(METRICS_TOKEN ? { metricsToken: METRICS_TOKEN } : {}),
  ...(INTERNAL_ONLY && INTERNAL_PORT_OPEN ? { internalPathsPublic: false } : {}),
}));
const httpServer = http.createServer(requests.listener);
// A stop signal lets the work in hand finish before the process ends, instead
// of cutting it — and makes SIGTERM end the process at all when it runs as PID
// 1 in a container, where Node ignores the signal without a handler. The
// internal port is unref'd and needs no part in it: it carries probes only,
// and closes with the process.
installGracefulShutdown({ server: httpServer, requests });

if (INTERNAL_PORT_OPEN) {
  const internal = http.createServer(createInternalHandler(METRICS_TOKEN ? { metricsToken: METRICS_TOKEN } : {}));
  internal.requestTimeout = 30_000;
  internal.headersTimeout = 15_000;
  // A probe port must not keep the process alive on its own.
  internal.unref();
  // A port that cannot be opened is logged, not fatal: the public port still
  // answers the same three paths.
  internal.on('error', (err) => {
    log.error('INTERNAL_PORT could not be opened', { port: INTERNAL_PORT, error: err.message });
  });
  const exposure = internalPortExposure({
    ...(INTERNAL_BIND_ADDR ? { bindAddr: INTERNAL_BIND_ADDR } : {}),
    ...(METRICS_TOKEN ? { metricsToken: METRICS_TOKEN } : {}),
  });
  if (exposure) log.warn(exposure, { port: INTERNAL_PORT });
  const listening = () => log.info('internal port listening', {
    port: INTERNAL_PORT, ...(INTERNAL_BIND_ADDR ? { bind: INTERNAL_BIND_ADDR } : {}), paths: ['/health', '/ready', '/metrics'],
  });
  if (INTERNAL_BIND_ADDR) internal.listen(INTERNAL_PORT, INTERNAL_BIND_ADDR, listening);
  else internal.listen(INTERNAL_PORT, listening);
} else if (INTERNAL_PORT) {
  log.warn('INTERNAL_PORT equals PORT — no second listener is opened; the three paths are on the public port anyway');
}

// Bound how long a client may take to SEND a request (slow-body / slow-header
// protection) — tiny MCP JSON-RPC bodies need only a fraction of this. These
// cover the inbound request only, so they do not cut off a long-lived SSE
// RESPONSE stream.
httpServer.requestTimeout = 30_000;
httpServer.headersTimeout = 15_000;

// Resolved BEFORE listening, not fire-and-forget like the credential probe
// below: the tool list and the /auth pages both depend on it, so a request
// arriving during the load would be answered as if the feature were off. It is
// one small local file, and a failure leaves the feature off with a loud log
// rather than stopping the server — anonymous and service-account traffic are
// unaffected by it either way.
setAccessSupport(await resolveAccessSupport({
  key: process.env['AUTH_PRIVATE_KEY'],
  previousKey: process.env['AUTH_PRIVATE_KEY_PREVIOUS'],
  registryPath: process.env['AUTH_REGISTRY_PATH'] || '/data/access-registry.json',
}));

httpServer.listen(PORT, () => {
  log.info('MCP server listening', {
    url: `http://localhost:${PORT}/mcp`,
    repository: REPOSITORY_URL,
    rateLimitRpm: RATE_LIMIT_RPM,
    apiRateLimitRpm: API_RATE_LIMIT_RPM,
    authCredentialLimit: AUTH_CREDENTIAL_LIMIT,
    ticketCredentialLimit: TICKET_CREDENTIAL_LIMIT,
    maxBodyBytes: MAX_BODY_BYTES,
    mcpSseStreaming: !streamOptions.enableJsonResponse,
  });
  // Fire-and-forget: a configured service account is verified once and the
  // result logged. Not awaited — the server must accept requests immediately,
  // and a slow or unreachable repository must not delay or fail the boot.
  void verifyConfiguredCredential();
  // Same reasoning for the skill catalogue: it warms in the background and its
  // interval is unref'd, so a cold cache costs a caller the pointer line and
  // never a wait.
  startSkillRegistryCache();
  // Readiness: the first probe is the warm-up call after a start, the periodic
  // ones keep the connection and the search path warm and feed GET /ready.
  startReadinessProbe(READY_PROBE_MS);
  // Compares the profile's vocabulary snapshot with the repository once and
  // logs differences; the snapshot stays in effect either way.
  startVocabularyDriftCheck();
});
