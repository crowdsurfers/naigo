import { test } from "node:test";
import assert from "node:assert/strict";
import { rateAt, changeOver, driftAndVol, buildPlan, nairaProtected, type RatePoint } from "./rates.ts";

const DAY = 86_400_000;
const start = Date.UTC(2026, 0, 1);
// Naira weakening a steady 0.1% per day from 1500
const steady: RatePoint[] = Array.from({ length: 200 }, (_, i) => [start + i * DAY, 1500 * Math.exp(0.001 * i)]);
const now = steady[steady.length - 1][0];

test("rateAt picks the latest point at or before ts", () => {
  assert.equal(rateAt(steady, start), 1500);
  assert.equal(rateAt(steady, start + DAY + 5), steady[1][1]);
  assert.equal(rateAt(steady, start - DAY), 1500);
});

test("changeOver measures naira slide", () => {
  const c = changeOver(steady, 30, now);
  assert.ok(Math.abs(c - (Math.exp(0.03) - 1)) < 1e-9);
});

test("drift recovers the trend, vol ~0 for a smooth series", () => {
  const { mu, sigma } = driftAndVol(steady, 90);
  assert.ok(Math.abs(mu - 0.001) < 1e-9);
  assert.ok(sigma < 1e-9);
});

test("dollar goal locks the USDC target at creation rate", () => {
  const plan = buildPlan({
    history: steady,
    mode: "dollar",
    targetNgn: 3_000_000,
    createdRate: 1500,
    dueTs: now + 70 * DAY,
    savedUsdc: 500,
    now,
  });
  assert.equal(plan.targetUsdc, 2000);
  assert.equal(plan.remainingUsdc, 1500);
  assert.equal(plan.weeksLeft, 10);
  assert.equal(plan.weeklyUsdc, 150);
  assert.ok(plan.targetNgnAtDue > 3_000_000); // naira cost rises with the slide
});

test("naira goal needs fewer USDC when naira is expected to weaken", () => {
  const plan = buildPlan({ history: steady, mode: "naira", targetNgn: 2_400_000, dueTs: now + 90 * DAY, savedUsdc: 0, now });
  assert.ok(plan.targetUsdc < 2_400_000 / plan.spot);
});

test("naira protected adds up gains on each deposit", () => {
  const gained = nairaProtected(steady, [{ ts: start, usdc: 100 }], now);
  assert.ok(Math.abs(gained - 100 * (steady[steady.length - 1][1] - 1500)) < 1e-6);
});
