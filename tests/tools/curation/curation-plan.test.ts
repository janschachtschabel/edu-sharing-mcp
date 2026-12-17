/**
 * curation-plan.test.ts – the ONE course of a planned, multi-call write.
 *
 * A fake planned tool is driven through `runPlannedCall`; what is checked is
 * the order the course guarantees: a stored plan is found before anything is
 * read again, a preview writes nothing, a plan is bound to the identity that
 * confirmed it, and a refusal decided before the key is redeemed leaves the key
 * valid.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runWithCredential, type RepoCredential } from '../../../src/auth/credential.js';
import { buildChangeSet } from '../../../src/services/write/change-set.js';
import { mintToken } from '../../../src/services/write/confirm.js';
import {
  PLANS_PER_IDENTITY, findPlan, planStoreSize, setPlanBudgetForTest, startPlan, type PlanItem, type ItemState,
} from '../../../src/services/write/plan-runner.js';
import { canonicalArgs, runPlannedCall, type PlannedCall } from '../../../src/tools/curation/curation-plan.js';
import { planReply } from '../../../src/tools/curation/curation-plan-reply.js';
import type { ToolResult } from '../../../src/apps/register.js';

const cred = (label: string): RepoCredential => ({ header: `Basic ${label}`, label, source: 'user' });
const sc = (r: ToolResult) => r.structuredContent as {
  confirm?: { token: string }; complete?: boolean; progress?: { done: number; total: number };
  continuationToken?: string; error?: { code: string; outcomeOpen?: boolean };
};

/** A tool over `n` independent items whose step records what it ran. */
function fakeTool(label: string, n: number, opts: { stepMs?: number } = {}) {
  const items: PlanItem[] = Array.from({ length: n }, (_, i) => ({ key: `item-${i}` }));
  const cs = buildChangeSet(`plan-${label}`, 'content', {}, { 'cclom:title': [label] }, { items: items.map(i => i.key) });
  const log = { prepared: 0, stepped: [] as string[] };
  const call = (params: Record<string, unknown>): PlannedCall<PlanItem> => ({
    kind: `fake-${label}`,
    params,
    args: canonicalArgs({ label, n }),
    context: 'Fehler beim Test',
    whatIsOpen: 'Ob Schritte liefen',
    step: () => async (item): Promise<ItemState> => {
      if (opts.stepMs) await new Promise(r => setTimeout(r, opts.stepMs));
      log.stepped.push(item.key);
      return { status: 'created', nodeId: item.key };
    },
    answer: (plan, report) => planReply('Test:', report, plan.expiresAt,
      plan.items.map(i => ({ id: { key: i.key }, text: i.key, state: plan.state.get(i.key)! })), s => s.status, 'items'),
    prepare: async () => {
      log.prepared++;
      return {
        draft: {
          cs, items,
          preview: () => ({
            content: [{ type: 'text' as const, text: 'Vorschau' }],
            structuredContent: { confirm: { token: mintToken(cs) } },
          }),
        },
      };
    },
  });
  return { call, log, cs, items };
}

const run = (who: string, call: PlannedCall<PlanItem>) => runWithCredential(cred(who), () => runPlannedCall(call));

test('without a key the call is a preview: nothing is stored and no step runs', async () => {
  const t = fakeTool('preview', 3);
  const before = planStoreSize();
  const reply = await run('plan-anna', t.call({}));
  assert.ok(sc(reply).confirm?.token);
  assert.equal(planStoreSize(), before);
  assert.deepEqual(t.log.stepped, []);
});

test('the confirmation key runs the plan; the same key again by the same identity replays it without reading or writing again', async () => {
  const t = fakeTool('replay', 3);
  const token = sc(await run('plan-anna', t.call({}))).confirm!.token;
  const done = await run('plan-anna', t.call({ confirmToken: token }));
  assert.equal(sc(done).complete, true);
  assert.deepEqual(t.log.stepped, ['item-0', 'item-1', 'item-2']);
  const prepared = t.log.prepared;
  const again = await run('plan-anna', t.call({ confirmToken: token }));
  assert.equal(sc(again).complete, true);
  assert.equal(t.log.prepared, prepared, 'a stored plan is found before anything is read again');
  assert.equal(t.log.stepped.length, 3, 'nothing was created twice');
});

test('the same key presented by ANOTHER identity is refused and runs nothing', async () => {
  const t = fakeTool('other', 2);
  const token = sc(await run('plan-anna', t.call({}))).confirm!.token;
  await run('plan-anna', t.call({ confirmToken: token }));
  const stepped = t.log.stepped.length;
  const refused = await run('plan-berta', t.call({ confirmToken: token }));
  assert.equal(refused.isError, true);
  assert.equal(sc(refused).error?.code, 'plan_mismatch');
  assert.equal(t.log.stepped.length, stepped);
});

test('a key minted for one person is no approval for another, and the owner keeps it', async () => {
  const t = fakeTool('unspent', 2);
  const token = sc(await run('plan-anna', t.call({}))).confirm!.token;
  const refused = await run('plan-berta', t.call({ confirmToken: token }));
  assert.equal(refused.isError, true);
  assert.equal(sc(refused).error?.code, 'confirm_invalid');
  assert.deepEqual(t.log.stepped, []);
  const done = await run('plan-anna', t.call({ confirmToken: token }));
  assert.equal(sc(done).complete, true, 'a stranger presenting the key did not spend it');
});

test('a key with other arguments is plan_mismatch, not a second plan', async () => {
  const t = fakeTool('args', 2);
  const token = sc(await run('plan-anna', t.call({}))).confirm!.token;
  await run('plan-anna', t.call({ confirmToken: token }));
  const other = { ...t.call({ confirmToken: token }), args: canonicalArgs({ label: 'args', n: 99 }) };
  assert.equal(sc(await run('plan-anna', other)).error?.code, 'plan_mismatch');
});

test('a continuation key that names no plan is plan_expired, and reads nothing', async () => {
  const t = fakeTool('gone', 2);
  const reply = await run('plan-anna', t.call({ continuationToken: 'not-a-plan' }));
  assert.equal(sc(reply).error?.code, 'plan_expired');
  assert.equal(sc(reply).error?.outcomeOpen, true);
  assert.equal(t.log.prepared, 0);
});

test('a refusal for capacity leaves the key redeemable', async () => {
  const t = fakeTool('capacity', 2);
  const who = 'plan-capacity';
  const token = sc(await run(who, t.call({}))).confirm!.token;
  const held = runWithCredential(cred(who), () =>
    Array.from({ length: PLANS_PER_IDENTITY }, (_, i) => startPlan('other-kind', 'x', [{ key: 'a' }], new Map(), `held-${i}`)));
  const refused = await run(who, t.call({ confirmToken: token }));
  assert.equal(sc(refused).error?.code, 'too_many_plans');
  assert.equal(sc(refused).error?.outcomeOpen, false);
  assert.deepEqual(t.log.stepped, []);
  // One of the held plans finishes; the SAME key now works.
  runWithCredential(cred(who), () => {
    const found = findPlan<PlanItem>('other-kind', held[0]!, 'x');
    assert.ok(found?.ok);
    found.plan.state.set('a', { status: 'created' });
  });
  const done = await run(who, t.call({ confirmToken: token }));
  assert.equal(sc(done).complete, true);
});

test('the tool\'s own refusal before the key is redeemed leaves the key valid', async () => {
  const t = fakeTool('own', 2);
  const token = sc(await run('plan-own', t.call({}))).confirm!.token;
  let refuse = true;
  const guarded = { ...t.call({ confirmToken: token }), beforeRedeem: () => (refuse ? ({
    content: [{ type: 'text' as const, text: 'zu viele' }], isError: true,
  }) : null) };
  assert.equal((await run('plan-own', guarded)).isError, true);
  refuse = false;
  assert.equal(sc(await run('plan-own', guarded)).complete, true);
});

test('a budget too small for the plan continues it over several calls with the continuation key', async () => {
  const t = fakeTool('budget', 10, { stepMs: 5 });
  setPlanBudgetForTest(1);
  try {
    const token = sc(await run('plan-budget', t.call({}))).confirm!.token;
    let answer = sc(await run('plan-budget', t.call({ confirmToken: token })));
    let calls = 1;
    assert.equal(answer.complete, false);
    assert.ok(answer.continuationToken);
    while (!answer.complete && calls < 10) {
      answer = sc(await run('plan-budget', t.call({ continuationToken: answer.continuationToken })));
      calls++;
    }
    assert.equal(answer.complete, true);
    assert.ok(calls > 1);
    assert.equal(t.log.stepped.length, 10);
    assert.equal(new Set(t.log.stepped).size, 10, 'every item exactly once');
  } finally { setPlanBudgetForTest(null); }
});

test('a throw while preparing a call WITH a key is an open outcome; without a key it is not', async () => {
  const t = fakeTool('throws', 1);
  const failing = (params: Record<string, unknown>): PlannedCall<PlanItem> => ({
    ...t.call(params),
    prepare: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
  });
  const preview = await run('plan-throw', failing({}));
  assert.equal(sc(preview).error?.outcomeOpen, false);
  const keyed = await run('plan-throw', failing({ confirmToken: 'k' }));
  assert.equal(sc(keyed).error?.outcomeOpen, true);
});

test('canonicalArgs is one spelling whatever the key order', () => {
  assert.equal(canonicalArgs({ b: 1, a: { d: 1, c: [{ y: 1, x: 2 }] } }), canonicalArgs({ a: { c: [{ x: 2, y: 1 }], d: 1 }, b: 1 }));
});
