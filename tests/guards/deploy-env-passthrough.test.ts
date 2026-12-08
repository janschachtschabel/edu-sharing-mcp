/**
 * deploy-env-passthrough.test.ts – Every documented setting must survive the
 * documented deployment path.
 *
 * `docker compose` auto-loads a neighbouring `.env`, but only for `${...}`
 * INTERPOLATION — a variable that the compose file never mentions is not passed
 * into the container. Measured 2026-08-03 with `docker compose --env-file … config`:
 * `SKILLS_COLLECTION_ID`, `ALLOW_SERVICE_WRITES` and
 * `TEXT_EXTRACTION_URL` were all set in the env file and NONE of them
 * reached the service environment. Those three scope the skill search, gate all
 * 13 curation tools, and enable text extraction respectively — an operator sets
 * them, restarts, and the capability is still missing with nothing logged to say
 * why.
 *
 * A setting is only real if the deployment carries it, so this test pins the
 * two files to each other: everything `.env.example` documents is either
 * forwarded in `docker-compose.yml` or listed below with the reason it is not.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, root)), 'utf8');

/**
 * Deliberately NOT forwarded into the container.
 *
 *   BIND_ADDR            — configures the port mapping itself (the `ports:`
 *                          line), which is compose's business and not the
 *                          server's. It belongs in `.env.example` because that
 *                          is where an operator looks for "how do I publish
 *                          this", and `docker compose` reads it from the same file.
 *   DOMAIN, PATH_PREFIX, IMAGE, TRAEFIK_* — the Hostinger/Traefik deployment
 *                          (image source and routing labels), equally compose's
 *                          business. PORT IS forwarded: mapping, label and
 *                          server all read the same variable.
 */
const NOT_FORWARDED = new Set([
  'BIND_ADDR', 'DOMAIN', 'PATH_PREFIX', 'IMAGE',
  'TRAEFIK_NETWORK', 'TRAEFIK_ENTRYPOINT', 'TRAEFIK_CERTRESOLVER',
]);

/** Variable names documented in .env.example, whether or not they are commented out. */
function documentedVars(): string[] {
  return [...new Set(
    read('.env.example')
      .split('\n')
      .map(l => l.replace(/^\s*#\s*/, '').match(/^([A-Z][A-Z0-9_]*)=/)?.[1])
      .filter((n): n is string => Boolean(n)),
  )];
}

/** Variable names the compose service actually puts into the container. */
function forwardedVars(): string[] {
  const body = read('docker-compose.yml');
  const start = body.indexOf('environment:');
  assert.notEqual(start, -1, 'docker-compose.yml must declare an environment block');

  const names: string[] = [];
  for (const line of body.slice(start).split('\n').slice(1)) {
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    const name = line.match(/^\s{6,}([A-Z][A-Z0-9_]*):/)?.[1];
    // The first content line that is not an indented KEY: entry ends the block.
    if (!name) break;
    names.push(name);
  }
  return names;
}

test('every documented env setting reaches the container via docker compose', () => {
  const forwarded = forwardedVars();
  const missing = documentedVars().filter(n => !NOT_FORWARDED.has(n) && !forwarded.includes(n));
  assert.deepEqual(
    missing,
    [],
    'documented in .env.example but never forwarded by docker-compose.yml — ' +
    'setting these in .env does nothing at all',
  );
});

test('the unsafe-tool switch can be turned back ON from a .env', () => {
  // `${VAR:-all}` substitutes the default when the variable is unset OR EMPTY,
  // `${VAR-all}` only when it is unset. The documented way to switch unsafe
  // tools on is to set the variable to an empty value — which the colon form
  // silently overrides, so the documentation would be wrong and nothing would
  // fail. Measured 2026-08-03 with `docker compose config`: with the colon, an
  // explicitly empty value still rendered as "all".
  //
  // The missing colon reads as a typo, which is exactly why it needs a test:
  // "fixing" it would break the on-switch and no other test would notice.
  const line = read('docker-compose.yml')
    .split('\n')
    .find(l => l.includes('DISABLE_UNSAFE_TOOLS:'));
  assert.ok(line, 'the switch must be forwarded at all');
  assert.match(
    line,
    /\$\{DISABLE_UNSAFE_TOOLS-/,
    'must use ${VAR-default}, not ${VAR:-default} — otherwise an empty value cannot switch the tools on',
  );
});

test('docker-compose forwards nothing that .env.example does not document', () => {
  const documented = new Set(documentedVars());
  const undocumented = forwardedVars().filter(n => !documented.has(n));
  assert.deepEqual(undocumented, [], 'forwarded but undocumented — an operator cannot discover it');
});

/**
 * Mode flags whose DEPLOYMENT default is meant to differ from the code's.
 *
 * Both describe the shape of this deployment rather than tuning a number:
 *   MCP_SSE     — the code defaults to JSON for maximal client compatibility;
 *                 the shipped image serves real SSE because ChatGPT developer
 *                 mode on the vServer requires it (Dockerfile `ENV MCP_SSE=1`).
 *   TRUST_PROXY — the code defaults to OFF because X-Forwarded-For must not be
 *                 trusted on a directly exposed server; this compose file binds
 *                 to 127.0.0.1 behind a TLS-terminating proxy by construction,
 *                 so here the proxy hop IS the client address.
 *
 * A tuning number has no such second truth, which is why the rest are barred.
 */
const MODE_FLAGS_WITH_A_DEPLOYMENT_DEFAULT = new Set(['MCP_SSE', 'TRUST_PROXY']);

/** `NAME: "${NAME:-<default>}"` lines of the environment block, with the default. */
function numericComposeDefaults(): string[] {
  const body = readFileSync(fileURLToPath(new URL('docker-compose.yml', root)), 'utf8');
  const start = body.indexOf('environment:');
  const out: string[] = [];
  for (const line of body.slice(start).split('\n').slice(1)) {
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    const m = line.match(/^\s{6,}([A-Z][A-Z0-9_]*):\s*"\$\{[A-Z][A-Z0-9_]*:?-([^}]*)\}"/);
    if (!m) {
      if (/^\s{6,}[A-Z][A-Z0-9_]*:/.test(line)) continue;
      break;
    }
    if (/^\d+$/.test(m[2]!) && !MODE_FLAGS_WITH_A_DEPLOYMENT_DEFAULT.has(m[1]!)) out.push(`${m[1]}=${m[2]}`);
  }
  return out;
}

test('docker-compose restates no numeric default the code already owns', () => {
  // `FETCH_TIMEOUT_MS: "${FETCH_TIMEOUT_MS:-10000}"` sat here while the
  // code default was 20000 — and compose wins, so EVERY container ran the value
  // that was measured too short on 2026-08-02: a create took 4.2–8.0 s, ran into
  // the 10 s timeout mid-flight, and the tool reported a failure over a record
  // the repository had already made. Two of the three places said 20000; the one
  // that decides said 10000.
  //
  // The previous test in this file pins that every setting is FORWARDED. Nothing
  // pinned its VALUE, which is why the drift was invisible. An empty default
  // (`${VAR:-}`) leaves the number in exactly one place: the code, where the
  // measurement that justifies it is written down next to it.
  assert.deepEqual(
    numericComposeDefaults(),
    [],
    'a number here is a second source of truth — use "${VAR:-}" and let repo-config.ts decide',
  );
});

/**
 * Settings `.env.example` may ship ACTIVE (uncommented).
 *
 * Everything else is commented out, because docker-compose.yml tells the
 * operator to `cp .env.example .env` — so an active line here is a default by
 * another route, and it beats both the code and the compose file.
 *
 *   REPOSITORY_URL       — shipped active and EMPTY: the server has no
 *                              default and refuses to start without one, so a
 *                              copy forces the operator to name the instance.
 *   TEXT_EXTRACTION_URL  — may be active only together with a repository of
 *                              the same environment; the pairing test below
 *                              checks that.
 *   PORT                     — same value as the image's own ENV.
 *   DISABLE_UNSAFE_TOOLS — shipped as "all" ON PURPOSE (2026-08-03): the
 *                              opposite of the code's default, because the
 *                              get_url_text redirect gap is unclosable from here.
 */
const MAY_BE_ACTIVE = new Set([
  'REPOSITORY_URL', 'TEXT_EXTRACTION_URL', 'PORT', 'DISABLE_UNSAFE_TOOLS',
]);

test('.env.example activates no setting that a copy would silently adopt', () => {
  // `TEXT_EXTRACTION_URL=https://text-extraction.staging.openeduhub.net` sat
  // here active, directly below a REPOSITORY_URL pointing at PRODUCTION. So
  // `cp .env.example .env` built the exact cross-environment leak that removing
  // the code-side default was meant to end: the URLs of production material sent
  // to a staging host. The default was deleted in one place and reintroduced in
  // the other.
  const active = readFileSync(fileURLToPath(new URL('.env.example', root)), 'utf8')
    .split('\n')
    .map(l => l.match(/^([A-Z][A-Z0-9_]*)=/)?.[1])
    .filter((n): n is string => Boolean(n) && !MAY_BE_ACTIVE.has(n!));
  assert.deepEqual(
    active,
    [],
    'comment it out — this file is copied to .env, so an active line is a default nobody chose',
  );
});

/**
 * Every ACTIVE `NAME=value` line of .env.example.
 *
 * The line ending is stripped by the SPLIT, not by the pattern. `[^\r\n]*` was
 * put here on 2026-08-10 against exactly this — a CRLF copy matching NOTHING, so
 * every assertion below reported "the setting is missing", a wrong and very
 * confusing answer to a line-ending change — and it does not work: the class
 * cannot consume the trailing `\r`, so `$` still fails to match. Re-measured
 * 2026-08-16 after a write that normalised the file to CRLF reproduced the
 * original symptom in full. `.split(/\r?\n/)` is what the comment always claimed,
 * and any Windows editor can produce the input that needs it.
 */
function activeSettings(): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of read('.env.example').split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)=([^\r\n]*)$/);
    if (m) out.set(m[1]!, m[2]!.trim());
  }
  return out;
}

/** Which WLO environment a URL belongs to, by host. */
const environmentOf = (url: string): 'staging' | 'production' | 'other' =>
  /(^|\.)staging\./.test(new URL(url).hostname) ? 'staging'
    : /openeduhub\.net$/.test(new URL(url).hostname) ? 'production' : 'other';

test('the repository and the extraction service shipped in .env.example are the same environment', () => {
  // The extraction URL once sat here ACTIVE pointing at staging while
  // REPOSITORY_URL pointed at PRODUCTION, so `cp .env.example .env` sent the URLs
  // of production material to a staging host. What went wrong was the MISMATCH,
  // so that is what is checked: the extraction service may ship active only
  // beside a repository of the same environment — never beside an empty one,
  // because the operator's later choice of repository cannot be known here.
  const active = activeSettings();
  const repository = active.get('REPOSITORY_URL');
  const extraction = active.get('TEXT_EXTRACTION_URL');
  assert.ok(repository !== undefined, 'the repository line is the one setting this file ships active on purpose');
  if (!extraction) return; // commented out or empty is always safe

  assert.ok(repository, 'an active extraction service needs the repository it belongs to beside it');
  assert.equal(
    environmentOf(extraction),
    environmentOf(repository),
    'a copy of this file would send material URLs from one environment to a service in another',
  );
});

test('.env.example names no repository, so a copy cannot pick one silently', () => {
  // This file is copied to .env and beats the code. A value here is a default by
  // another route — and a default once wrote a record into PRODUCTION from a
  // deployment where everything else said staging. Shipping the line EMPTY keeps
  // it visible and leaves the choice to the operator; the server refuses to start
  // until it is made.
  assert.equal(activeSettings().get('REPOSITORY_URL'), '');
});

test('the image bakes in no repository', () => {
  // An `ENV REPOSITORY_URL=…` in the Dockerfile is the same silent default one
  // layer further out: a container started without the variable would serve
  // whatever instance the image author chose.
  assert.doesNotMatch(read('Dockerfile'), /^\s*ENV\s+REPOSITORY_URL\b/m);
});
