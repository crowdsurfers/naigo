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
