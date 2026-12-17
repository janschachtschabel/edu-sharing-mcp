/**
 * write-collection-proposals.test.ts – proposing a material for a collection
 * the caller may only read, and deciding such a proposal.
 *
 * What the repository does, measured, and each of these is a rule here: a
 * proposal is not a filing; the proposer cannot read it back, so the second PUT
 * answering 409 IS the read-back; accepting files FIRST and marks THEN.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROPOSALS_MAX, decideProposal, listProposals, mayWrite, proposeForCollection, type Proposal,
} from '../../../src/services/write/collection-proposals.js';
import { installFetchMock, type MockResult } from '../../fetchMock.js';

test('mayWrite: Write in access, no Write, and unknown', () => {
  assert.equal(mayWrite({ access: ['Read', 'Write'] }), true);
  assert.equal(mayWrite({ access: ['Read'] }), false);
  assert.equal(mayWrite({}), null);
});

test('proposeForCollection: proposed when the second request is refused as a duplicate', async () => {
  let puts = 0;
  const m = installFetchMock((url, init): MockResult => {
    assert.equal(init?.method, 'PUT');
    assert.match(url, /\/references\/m1\?asProposal=true$/);
    return ++puts === 1 ? { json: {} } : { status: 409, json: {} };
  });
  try {
    assert.deepEqual(await proposeForCollection('c1', 'm1'), { status: 'proposed' });
    assert.equal(puts, 2);
  } finally { m.restore(); }
});

test('proposeForCollection: a first 409 is "already proposed"; a repository that does not refuse the second is unverified', async () => {
  const dup = installFetchMock((): MockResult => ({ status: 409, json: {} }));
  try { assert.deepEqual(await proposeForCollection('c1', 'm1'), { status: 'already_proposed' }); } finally { dup.restore(); }
  const lax = installFetchMock((): MockResult => ({ json: {} }));
  try { assert.equal((await proposeForCollection('c1', 'm1')).status, 'unverified'); } finally { lax.restore(); }
  const refused = installFetchMock((): MockResult => ({ status: 403, json: {} }));
  try {
    const out = await proposeForCollection('c1', 'm1');
    assert.equal(out.status === 'failed' && out.httpStatus, 403);
  } finally { refused.restore(); }
});

const dto = (id: string, proposalId: string, title: string, extra: Record<string, unknown> = {}) =>
  ({ ref: { id, repo: '-home-' }, type: 'ccm:io', properties: { 'cclom:title': [title] }, proposal: { ref: { id: proposalId, repo: '-home-' } }, ...extra });

test('listProposals: the material, its proposal node and the status; unreadable materials are marked', async () => {
  const m = installFetchMock((url): MockResult => {
    assert.match(url, /children\/proposals\?status=PENDING&maxItems=100&skipCount=0$/);
    return { json: { nodes: [dto('m1', 'p1', 'Eins'), dto('m2', 'p2', 'Zwei', { accessible: false }), { ref: { id: 'orphan' } }] } };
  });
  try {
    assert.deepEqual(await listProposals('c1', 'PENDING'), { ok: true, truncated: false, proposals: [
      { nodeId: 'm1', proposalId: 'p1', status: 'PENDING', title: 'Eins' },
      { nodeId: 'm2', proposalId: 'p2', status: 'PENDING', title: 'Zwei', accessible: false },
    ] });
  } finally { m.restore(); }
});

test('listProposals: no write permission is a refusal with its status, not "none"; past the bound it says truncated', async () => {
  const forbidden = installFetchMock((): MockResult => ({ status: 403, json: {} }));
  try {
    const out = await listProposals('c1', 'PENDING');
    assert.equal(!out.ok && out.httpStatus, 403);
  } finally { forbidden.restore(); }
  const endless = installFetchMock((): MockResult => ({ json: { nodes: Array.from({ length: 100 }, (_, i) => dto(`m${i}`, `p${i}`, 'x')) } }));
  try {
    const out = await listProposals('c1', 'PENDING');
    assert.equal(out.ok && out.truncated, true);
    assert.equal(out.ok && out.proposals.length, PROPOSALS_MAX);
  } finally { endless.restore(); }
});

const proposal: Proposal = { nodeId: 'm1', proposalId: 'p1', status: 'PENDING', title: 'Eins' };

/** A repository for deciding: `filedAlready` shows the material in the collection; `markStatus` answers the status write. */
function decider(opts: { filedAlready?: boolean; filingStatus?: number; markStatus?: number; storedStatus?: string } = {}) {
  const writes: string[] = [];
  let filed = opts.filedAlready === true;
  const mock = installFetchMock((url, init): MockResult => {
    const method = init?.method ?? 'GET';
    if (method === 'PUT' && url.includes('/references/')) {
      writes.push('file');
      if ((opts.filingStatus ?? 200) !== 200) return { status: opts.filingStatus!, json: {} };
      filed = true;
      return { json: {} };
    }
    if (method === 'POST' && url.includes('/property')) {
      writes.push('mark');
      return { status: opts.markStatus ?? 200, json: {} };
    }
    if (url.includes('/usage/')) {
      return { json: filed ? [{ collectionUsageType: 'ACTIVE', collection: { ref: { id: 'c1', repo: 'local' }, type: 'ccm:map', properties: { 'cm:title': ['C'] } } }] : [] };
    }
    if (url.includes('/metadata')) {
      return { json: { node: { ref: { id: 'p1', repo: '-home-' }, type: 'ccm:io', properties: { 'ccm:collection_proposal_status': [opts.storedStatus ?? 'ACCEPTED'] } } } };
    }
    return { status: 404, json: {} };
  });
  return { mock, writes };
}

test('decideProposal accept: files FIRST, marks THEN', async () => {
  const d = decider();
  try {
    assert.deepEqual(await decideProposal('c1', proposal, true), { status: 'accepted' });
    assert.deepEqual(d.writes, ['file', 'mark']);
  } finally { d.mock.restore(); }
});

test('decideProposal accept: a filing that fails marks NOTHING; a material already there is not filed again', async () => {
  const fail = decider({ filingStatus: 403 });
  try {
    const out = await decideProposal('c1', proposal, true);
    assert.equal(out.status, 'failed');
    assert.deepEqual(fail.writes, ['file']);
  } finally { fail.mock.restore(); }
  const there = decider({ filedAlready: true });
  try {
    assert.deepEqual(await decideProposal('c1', proposal, true), { status: 'accepted' });
    assert.deepEqual(there.writes, ['mark']);
  } finally { there.mock.restore(); }
  const dup = decider({ filingStatus: 409 });
  try {
    assert.deepEqual(await decideProposal('c1', proposal, true), { status: 'accepted' });
  } finally { dup.mock.restore(); }
});

test('decideProposal accept: a mark that cannot land leaves the material FILED — refusal is "failed", 5xx is only "unverified"', async () => {
  const refused = decider({ markStatus: 403 });
  try {
    const out = await decideProposal('c1', proposal, true);
    assert.equal(out.status === 'filed_not_marked' && out.mark, 'failed');
  } finally { refused.mock.restore(); }
  const busy = decider({ markStatus: 500 });
  try {
    const out = await decideProposal('c1', proposal, true);
    assert.equal(out.status === 'filed_not_marked' && out.mark, 'unverified');
  } finally { busy.mock.restore(); }
});

test('decideProposal decline: marks only, and a mark that is not kept is not_visible', async () => {
  const d = decider({ storedStatus: 'DECLINED' });
  try {
    assert.deepEqual(await decideProposal('c1', proposal, false), { status: 'declined' });
    assert.deepEqual(d.writes, ['mark']);
  } finally { d.mock.restore(); }
  const kept = decider({ storedStatus: 'PENDING' });
  try {
    assert.equal((await decideProposal('c1', proposal, false)).status, 'not_visible');
  } finally { kept.mock.restore(); }
});
