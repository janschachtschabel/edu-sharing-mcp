/**
 * write-stores.test.ts – the bounded in-memory stores of the write pipeline.
 *
 * - A LOOKUP never makes room: `findPlan`, `livePlans` and `hasPlanCapacity`
 *   must not evict the oldest unfinished plan when the store is full — a caller
 *   merely asking after its plan would end somebody else's.
 * - An expired key answers `expired` every time, also when it was still in the
 *   pending store when first presented.
 * - A step that THROWS counts as a try, so it ends instead of staying open.
 * - The budget key of an access block is its listed id, never the name it
 *   carries; the binding identity is separate and unchanged.
 * - Each store says how much it holds (for metrics), without changing it.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setServiceCredentialForTest, type RepoCredential } from '../../../src/auth/credential.js';
import { buildChangeSet } from '../../../src/services/write/change-set.js';
import {
  findPlan, hasPlanCapacity, livePlans, planStoreSize, runPlan, startPlan,
  MAX_OPEN_TRIES, MAX_PLANS as MAX_PLANS_TOTAL, PLANS_PER_IDENTITY, type PlanItem,
} from '../../../src/services/write/plan-runner.js';
import { poolShare } from '../../../src/services/write/store-budget.js';
import {
  budgetIdentity, confirmStoreSize, consumeToken, currentIdentity, mintToken, MAX_PENDING_PER_IDENTITY, TOKEN_TTL_MS,
} from '../../../src/services/write/confirm.js';

const who = (label: string, extra: Partial<RepoCredential> = {}): RepoCredential =>
  ({ header: `Basic ${label}`, label, source: 'user', ...extra });
const items: PlanItem[] = [{ key: 'a' }];
const cs = (to: string) => buildChangeSet('node-1', 'content', { 'cclom:title': ['Alt'] }, { 'cclom:title': [to] });

test('a full plan store: looking a plan up evicts nobody — room is made only when a plan STARTS', () => {
  try {
    // Fill the store with unfinished plans of many identities (five each) — the
    // half of it these unproven logins share; room is made within one pool.
    const MAX_PLANS = poolShare(MAX_PLANS_TOTAL, 'unproven');
    let first = '';
    for (let i = 0; planStoreSize() < MAX_PLANS; i++) {
      setServiceCredentialForTest(who(`fill-${Math.floor(i / PLANS_PER_IDENTITY)}`));
      const id = startPlan('w10', 'args', items, new Map(), `fill-token-${i}`);
      first ||= id;
    }
    const full = planStoreSize();
    setServiceCredentialForTest(who('fill-0'));
    assert.equal(findPlan('w10', 'no-such-key', 'args'), null);
    livePlans('w10');
    hasPlanCapacity();
    assert.equal(planStoreSize(), full, 'three lookups, nobody evicted');
    assert.equal(findPlan('w10', first, 'args')?.ok, true, 'the oldest unfinished plan is still there');
    // Starting one more is what makes room.
    setServiceCredentialForTest(who('newcomer-w10'));
    startPlan('w10', 'args', items, new Map(), 'newcomer-token');
    assert.equal(planStoreSize(), full, 'one out, one in');
  } finally { setServiceCredentialForTest(null); }
});

test('an expired key that was never pruned answers expired — and expired again, not unknown', () => {
  try {
    setServiceCredentialForTest(who('expiry'));
    const t0 = 50_000_000;
    const change = cs('Abgelaufen');
    const token = mintToken(change, t0);
    // No mint in between: the entry is still in the pending store when it is presented.
    assert.equal(consumeToken(token, change, t0 + TOKEN_TTL_MS + 1), 'expired');
    assert.equal(consumeToken(token, change, t0 + TOKEN_TTL_MS + 2), 'expired', 'the second answer is the first one');
  } finally { setServiceCredentialForTest(null); }
});

test('a step that THROWS counts as a try: after MAX_OPEN_TRIES it ends as failed and open, not pending for ever', async () => {
  try {
    setServiceCredentialForTest(who('thrower'));
    const id = startPlan('thrower', 'args', items, new Map(), 'thrower-token');
    const found = findPlan<PlanItem>('thrower', id, 'args');
    assert.ok(found?.ok);
    const plan = found.plan;
    let calls = 0;
    const step = async () => { calls++; throw new Error('kaputt'); };
    for (let run = 1; run < MAX_OPEN_TRIES; run++) {
      const report = await runPlan(plan, step);
      assert.equal(report.complete, false, `run ${run}: still open`);
    }
    const last = await runPlan(plan, step);
    assert.equal(last.complete, true);
    assert.equal(calls, MAX_OPEN_TRIES);
    const state = plan.state.get('a')!;
    assert.deepEqual([state.status, state.outcomeOpen], ['failed', true]);
  } finally { setServiceCredentialForTest(null); }
});

test('the budget identity of a block is its listed id; the binding identity is the same id; a Basic name is its own', () => {
  try {
    setServiceCredentialForTest(who('Maria.Muster', { jti: 'J-1' }));
    assert.equal(budgetIdentity(), 'jti:J-1');
    assert.equal(currentIdentity(), 'jti:J-1');
    setServiceCredentialForTest(who('otto'));
    // Its own namespace, and no longer the bare typed name, which anybody can type.
    assert.match(budgetIdentity(), /^user:otto:[0-9a-f]{64}$/);
    assert.equal(currentIdentity(), 'user:otto', 'the binding identity is the name');
  } finally { setServiceCredentialForTest(null); }
});

test('a block cannot be crowded out by a typed name of the same label', () => {
  try {
    const t0 = 80_000_000;
    const victim = who('collide-maria', { header: 'Bearer block', jti: 'J-collide' });
    const typed = who('collide-maria', { header: 'Basic Y29sbGlkZS1tYXJpYTp3cm9uZw==' });
    setServiceCredentialForTest(victim);
    const change = cs('Opfer');
    const token = mintToken(change, t0);
    setServiceCredentialForTest(typed);
    for (let i = 0; i < MAX_PENDING_PER_IDENTITY; i++) mintToken(cs(`angriff-${i}`), t0);
    setServiceCredentialForTest(victim);
    assert.equal(consumeToken(token, change, t0 + 1), 'ok', 'fifty previews under the typed name evicted nothing of hers');
  } finally { setServiceCredentialForTest(null); }
});

test('the plan CAP goes by the access id — and a typed name of the same label does not spend it', () => {
  try {
    const one = who('Plan.A', { jti: 'J-plan-1' });
    const two = who('Plan.A', { jti: 'J-plan-2' });
    setServiceCredentialForTest(one);
    const ids: string[] = [];
    for (let i = 0; i < PLANS_PER_IDENTITY; i++) ids.push(startPlan('w9', 'args', items, new Map(), `plan-w9-token-${i}`));
    assert.equal(hasPlanCapacity(), false);
    setServiceCredentialForTest(two);
    assert.equal(hasPlanCapacity(), true, 'another block has its own five');
    // The BINDING is untouched: the other block may not continue the first one's plan.
    assert.equal(findPlan('w9', ids[0]!, 'args')?.ok, false);
    setServiceCredentialForTest(one);
    assert.equal(findPlan('w9', ids[0]!, 'args')?.ok, true);
    // An unproven Basic header typing the same label has a cap of its own.
    setServiceCredentialForTest(who('Plan.A'));
    assert.equal(hasPlanCapacity(), true);
    for (let i = 0; i < PLANS_PER_IDENTITY; i++) startPlan('w9', 'args', items, new Map(), `plan-w9-typed-${i}`);
    setServiceCredentialForTest(one);
    assert.equal(findPlan('w9', ids[0]!, 'args')?.ok, true, 'and its plans evict none of hers');
  } finally { setServiceCredentialForTest(null); }
});

test('each store says how much it holds, and asking changes nothing', () => {
  try {
    setServiceCredentialForTest(who('sizes'));
    // Not "one more than before": an earlier test left the store FULL, so a start swaps one out.
    startPlan('sizes', 'args', items, new Map(), 'sizes-token');
    const plans = planStoreSize();
    assert.ok(plans >= 1 && plans <= MAX_PLANS_TOTAL, `a count of plans: ${plans}`);
    assert.equal(planStoreSize(), plans, 'asking twice gives the same');

    // (A mint also prunes what expired, so the count is taken AFTER it.)
    mintToken(cs('bleibt'));
    const pending = confirmStoreSize();
    mintToken(cs('Größe'));
    assert.equal(confirmStoreSize(), pending + 1);
  } finally { setServiceCredentialForTest(null); }
});
