import { test } from "node:test";
import assert from "node:assert/strict";
import { rateAt, changeOver, driftAndVol, dailyResample, buildPlan, nairaProtected, type RatePoint } from "./rates.ts";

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

// What /api/rates really returns: a year of CoinGecko daily points at 00:00 UTC, with today's point
// taken minutes ago and the live spot appended ~2 minutes later at a slightly different price.
// Naira *strengthening* ~6% over the year with daily noise (a deterministic wobble).
const live = (() => {
  const t0 = Date.UTC(2025, 11, 16);
  const pts: RatePoint[] = Array.from({ length: 365 }, (_, i) => [t0 + i * DAY, 1450 * Math.exp(-0.06 * (i / 364)) * (1 + 0.004 * Math.sin(i * 1.7))]);
  const cgToday = pts[pts.length - 1][0] + 9.5 * 3600_000; // CoinGecko's "now" point, mid-morning
  pts.push([cgToday, 1368.51]);
  pts.push([cgToday + 2.2 * 60_000, 1371.86]); // live spot, 2.2 minutes later, +0.24%
  return pts;
})();

test("resample keeps one point per UTC day, the latest (live spot replaces today's)", () => {
  const d = dailyResample(live);
  const days = d.map(([t]) => Math.floor(t / DAY));
  assert.equal(new Set(days).size, d.length);
  assert.equal(d[d.length - 1][1], 1371.86);
  assert.equal(d.length, 365); // today's CoinGecko point and the live spot collapse into one
});

test("a near-duplicate last point doesn't blow up drift or volatility", () => {
  const { mu, sigma } = driftAndVol(live, 90);
  // the year's trend is about −0.016% a day; the bug gave +1.8% a day (~ +0.24% over 2.2 minutes)
  assert.ok(Math.abs(mu) < 0.002, `drift ${mu}`);
  assert.ok(sigma < 0.02, `daily vol ${sigma}`);
  // same series without the live spot gives almost the same drift
  const { mu: mu2 } = driftAndVol(live.slice(0, -1), 90);
  assert.ok(Math.abs(mu - mu2) < 0.0005);
});

test("pairs under 12 hours apart are ignored", () => {
  const t = Date.UTC(2026, 5, 1);
  const h: RatePoint[] = [[t, 100], [t + DAY, 100], [t + 2 * DAY - 60_000, 100], [t + 2 * DAY + 60_000, 110], [t + 3 * DAY, 110]];
  // days 0,1 then day 1's last (23:59) → day 2's 00:01 (2 min apart, skipped) → day 3
  const { mu } = driftAndVol(h, 90);
  assert.ok(Math.abs(mu) < 1e-9, `drift ${mu}`);
});

test("sanity: cost on the due date of an ₦8,000,000, 78-day dollar goal stays near today's cost", () => {
  const now = live[live.length - 1][0];
  const spot = live[live.length - 1][1];
  const plan = buildPlan({ history: live, mode: "dollar", targetNgn: 8_000_000, createdRate: spot, dueTs: now + 78 * DAY, savedUsdc: 0, now });
  // 78 days can't plausibly move a major currency by more than ±25% on trend alone (the bug gave ~₦33m)
  assert.ok(plan.targetNgnAtDue > 6_000_000 && plan.targetNgnAtDue < 10_000_000, `cost at due ${plan.targetNgnAtDue}`);
  // and the naira's been strengthening, so the projected cost shouldn't rise much above today's
  assert.ok(plan.targetNgnAtDue < 8_400_000, `cost at due ${plan.targetNgnAtDue}`);
});
