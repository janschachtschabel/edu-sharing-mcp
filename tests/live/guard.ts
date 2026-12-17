/**
 * tests/live/guard.ts – the one gate every writing live test passes through.
 *
 * Extracted when the second live file was added: the guard decides which
 * repository a WRITING test may touch, and a second copy is the kind that gets
 * relaxed in one place and not the other. "Testing targets are test instances,
 * never production" is an operator rule, so the check that enforces it belongs in one
 * file that both tests import rather than in each of them.
 */

import assert from 'node:assert/strict';

import { REPOSITORY_URL } from '../../src/repo/repo-config.js';
import { resolveServiceCredential } from '../../src/auth/credential.js';

/**
 * The repositories these files will write to, as `host[:port]`. Hard-coded,
 * not configurable: a contract test that can be pointed at production by one
 * env line is how the operator rule breaks. Each entry is a test instance —
 * the WirLernenOnline staging repository and the local development backend.
 */
export const LIVE_HOSTS: readonly string[] = [
  'repository.staging.openeduhub.net',
  'repository.127.0.0.1.nip.io:8100',
];

/** Names every throwaway after the run, so a leftover is identifiable. */
export const runStamp = new Date().toISOString();

/**
 * Whether a repository URL is one of `LIVE_HOSTS`. Compares the whole
 * `host[:port]`, so a named host on another port is a different instance and
 * is refused; an unparsable URL is refused too.
 */
export function isAllowedLiveTarget(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return false;
  }
  return LIVE_HOSTS.includes(host);
}

/** Refuse to run against a repository not listed, or without a credential. */
export function requireLiveTarget(): void {
  assert.ok(
    isAllowedLiveTarget(REPOSITORY_URL),
    `Live-Vertragstests laufen nur gegen Test-Instanzen (${LIVE_HOSTS.join(', ')}); ` +
      `konfiguriert ist "${safeHost(REPOSITORY_URL)}". Testziel ist nie Produktion.`,
  );
  const cred = resolveServiceCredential({
    user: process.env['SERVICE_USER'],
    password: process.env['SERVICE_PASSWORD'],
  });
  assert.ok(
    cred,
    'SERVICE_USER / SERVICE_PASSWORD sind nicht gesetzt — `npm run test:live` ' +
      'lädt sie aus .env; ohne Anmeldung gibt es keinen Schreib-Vertrag zu prüfen.',
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '(keine gültige URL)';
  }
}
