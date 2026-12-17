/**
 * tests/live/bapi-flows.test.ts – what the repository's b-api proxy answers on
 * an edu-sharing 12.0 instance (M1–M3). READ-ONLY: only `GET` calls of the job
 * surface; no flow is started here (a start writes, and needs its own
 * approval — M4).
 *
 * Runs against the configured `REPOSITORY_URL`, which is why it sends nothing
 * that changes state, and only when the accounts are named:
 *   BAPI_TEST_USER / BAPI_TEST_PASSWORD             a person WITH the b-api tool permission
 *   BAPI_TEST_OTHER_USER / BAPI_TEST_OTHER_PASSWORD a second person (M1 without the permission, M3)
 *   BAPI_TEST_TICKET                                optional: a ticket of the first person (M2)
 *   BAPI_TEST_JOB_ID                                optional: a job the first person started (M3)
 *   SERVICE_USER / SERVICE_PASSWORD                 the service account (M1)
 *
 * Questions:
 *   M1 Which flows does the list name — for the person, for a person without
 *      the permission, for the service account (once as a personal login, once
 *      as itself)? An empty 200 is the answer to look for: it reads as
 *      "nothing released".
 *   M2 Which login does the proxy take: Basic, `EDU-TICKET`? (A `wlo2.` block
 *      reaches the repository as one of these two, so they are the question.)
 *   M3 Can ANOTHER person read the first person's job by its id? Measured yes on
 *      the release line (2026-11-18): every person carries the proxy's one key,
 *      and the b-api keeps jobs per key. Whether 12.0 changes that decides
 *      whether jobs are bound to their person in memory (E3).
 *
 * Results are reported with `t.diagnostic`; no account name and no login value
 * is printed. Assertions only where an answer would be a defect of ours.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runWithCredential, type RepoCredential } from '../../src/auth/credential.js';
import { REPOSITORY_URL } from '../../src/repo/repo-config.js';
import { repoFetch } from '../../src/repo/repo-fetch.js';
import { flowStatus } from '../../src/services/bapi/jobs.js';

const basic = (user: string, password: string): string =>
  'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');

function person(userVar: string, passwordVar: string, source: RepoCredential['source']): RepoCredential | null {
  const user = process.env[userVar];
  const password = process.env[passwordVar];
  return user && password ? { header: basic(user, password), label: 'test', source } : null;
}

/** The raw flow list as one login sees it: status and how many entries, nothing of their content. */
async function flowList(cred: RepoCredential): Promise<string> {
  return runWithCredential(cred, async () => {
    const res = await repoFetch(`${REPOSITORY_URL}/rest/bapi/api/v1/jobs/flows`, {
      headers: { Accept: 'application/json', DisableGuest: 'true' }, redirect: 'manual',
    });
    const text = await res.text();
    let body: unknown;
    try { body = JSON.parse(text); } catch { body = undefined; }
    if (Array.isArray(body)) return `${res.status}, ${body.length} Flows`;
    const code = body && typeof body === 'object'
      ? String((body as Record<string, unknown>)['error'] ?? (body as Record<string, unknown>)['code'] ?? '').slice(0, 80)
      : '';
    return `${res.status}${code ? ` (${code})` : ''}`;
  });
}

test('M1–M3: the b-api proxy of the configured repository, read-only', { timeout: 120_000 }, async (t) => {
  const main = person('BAPI_TEST_USER', 'BAPI_TEST_PASSWORD', 'user');
  if (!main) { t.skip('BAPI_TEST_USER / BAPI_TEST_PASSWORD sind nicht gesetzt'); return; }
  const other = person('BAPI_TEST_OTHER_USER', 'BAPI_TEST_OTHER_PASSWORD', 'user');
  const serviceAsPerson = person('SERVICE_USER', 'SERVICE_PASSWORD', 'user');
  const service = person('SERVICE_USER', 'SERVICE_PASSWORD', 'service');
  t.diagnostic(`Repository: ${new URL(REPOSITORY_URL).host}`);

  // M1
  t.diagnostic(`M1 Person mit Recht: ${await flowList(main)}`);
  if (other) t.diagnostic(`M1 zweite Person: ${await flowList(other)}`);
  if (serviceAsPerson) t.diagnostic(`M1 Dienstkonto als Person: ${await flowList(serviceAsPerson)}`);
  if (service) t.diagnostic(`M1 Dienstkonto: ${await flowList(service)}`);

  // M2: Basic is M1's first line; the ticket, if one was given.
  const ticket = process.env['BAPI_TEST_TICKET'];
  if (ticket) {
    t.diagnostic(`M2 EDU-TICKET: ${await flowList({ header: `EDU-TICKET ${ticket}`, label: 'test', source: 'user' })}`);
  } else {
    t.diagnostic('M2 EDU-TICKET nicht gemessen (BAPI_TEST_TICKET fehlt)');
  }

  // An id nobody started: never a job, whoever asks.
  const unknown = await runWithCredential(main, () => flowStatus('00000000-0000-4000-8000-000000000000'));
  t.diagnostic(`unbekannter Job: ${unknown.ok ? `gefunden (${unknown.state})` : unknown.reason}`);
  assert.equal(unknown.ok, false, 'an id nobody started reads as no job');

  // M3
  const jobId = process.env['BAPI_TEST_JOB_ID'];
  if (!jobId) { t.diagnostic('M3 nicht gemessen (BAPI_TEST_JOB_ID fehlt)'); return; }
  const own = await runWithCredential(main, () => flowStatus(jobId));
  t.diagnostic(`M3 eigene Person: ${own.ok ? `sichtbar (${own.state})` : own.reason}`);
  if (other) {
    const seen = await runWithCredential(other, () => flowStatus(jobId));
    t.diagnostic(`M3 ANDERE Person: ${seen.ok ? `sichtbar (${seen.state})` : `nicht sichtbar (${seen.reason})`}`);
  } else {
    t.diagnostic('M3 ohne zweite Person nicht gemessen (BAPI_TEST_OTHER_USER fehlt)');
  }
  // Without any login, with and without DisableGuest — the release line read a job as the guest without the header.
  const url = `${REPOSITORY_URL}/rest/bapi/api/v1/jobs/${encodeURIComponent(jobId)}`;
  const guarded = await fetch(url, { headers: { Accept: 'application/json', DisableGuest: 'true' }, redirect: 'manual' });
  const bare = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'manual' });
  t.diagnostic(`M3 ohne Anmeldung: mit DisableGuest ${guarded.status}, ohne ${bare.status}`);
});
