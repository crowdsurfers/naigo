import { test } from "node:test";
import assert from "node:assert/strict";
import { goalMemo, parseGoalMeta } from "./meta.ts";
import { withRetry } from "./retry.ts";

test("INR goal memo: written by the create flow, parsed back with cur inr (USDC and EURC)", () => {
  for (const asset of ["USDC", "EURC"] as const) {
    const memo = goalMemo({ name: "Diwali trip – Jaipur ₹", mode: "naira", targetNgn: 150_000, due: 1_800_000_000_000, rate: 90.123456, cur: "inr", asset });
    assert.ok(Buffer.byteLength(memo, "utf8") < 566, "fits in one memo instruction");
    const back = parseGoalMeta(memo);
    assert.ok(back, `INR ${asset} memo must parse`);
    assert.equal(back.cur, "inr");
    assert.equal(back.asset, asset);
    assert.equal(back.targetNgn, 150_000);
    assert.equal(back.name, "Diwali trip – Jaipur ₹");
  }
  // upper case from an older client is normalised, not rejected
  const upper = goalMemo({ name: "Rent", mode: "dollar", targetNgn: 50_000, due: 1_800_000_000_000, rate: 90, cur: "INR", asset: "USDC" });
  assert.equal(parseGoalMeta(upper)?.cur, "inr");
});

class NotReady extends Error {}
class Final extends Error {}
const noWait = async () => {};

test("withRetry: retries a not-yet-indexed goal, then succeeds", async () => {
  let calls = 0;
  const seen: number[] = [];
  const r = await withRetry(async () => { if (++calls < 3) throw new NotReady(); return "goal"; }, {
    delays: [10, 20, 30, 40], shouldRetry: (e) => e instanceof NotReady, onRetry: (n) => seen.push(n), wait: noWait,
  });
  assert.equal(r, "goal");
  assert.equal(calls, 3);
  assert.deepEqual(seen, [1, 2]); // the page shows "Loading your new goal from Solana…" from the first retry
});

test("withRetry: says not found only after every retry fails; final errors aren't retried", async () => {
  let calls = 0;
  const waited: number[] = [];
  await assert.rejects(
    withRetry(async () => { calls++; throw new NotReady("not found"); }, {
      delays: [10, 20, 30], shouldRetry: (e) => e instanceof NotReady, wait: async (ms) => { waited.push(ms); },
    }),
    /not found/,
  );
  assert.equal(calls, 4);
  assert.deepEqual(waited, [10, 20, 30]); // backoff grows
  calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new Final("not a goal"); }, { delays: [10, 20], shouldRetry: (e) => e instanceof NotReady, wait: noWait }));
  assert.equal(calls, 1);
});

import { pruneNewGoals, recentNewGoals, stillLoading, NEW_GOAL_MAX_AGE } from "./newGoals.ts";

test("home list: waits for a just-created goal until it's listed, then stops", () => {
  const now = 1_000_000_000;
  const list = [
    { address: "NewA", owner: "me", ts: now - 2_000 },
    { address: "Old", owner: "me", ts: now - NEW_GOAL_MAX_AGE - 1 }, // too old: don't wait forever
    { address: "Theirs", owner: "other", ts: now - 1_000 }, // another wallet's goal
  ];
  const expected = recentNewGoals(list, "me", now);
  assert.deepEqual(expected, ["NewA"]);
  assert.deepEqual(stillLoading(expected, ["G1"], []), ["NewA"]); // RPC doesn't list it yet: retry
  assert.deepEqual(stillLoading(expected, ["G1"], ["NewA"]), ["NewA"]); // listed but tx not visible: retry, no dup
  assert.deepEqual(stillLoading(expected, ["G1", "NewA"], []), []); // shows up: done
  assert.deepEqual(stillLoading([], ["G1"], ["P"]), ["P"]); // pending account from another tab: retry too
  assert.deepEqual(pruneNewGoals(list, ["NewA"], now).map((g) => g.address), ["Theirs"]);
});
