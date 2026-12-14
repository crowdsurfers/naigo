import { test } from "node:test";
import assert from "node:assert/strict";
import { assessReadiness, dailyCloses, fmtCoverage, fmtPct, niceTicks, stressMessage, stressTest, weeklyVol, type PricePoint, type PricedHolding } from "./readiness.ts";
import type { RatePoint } from "./rates.ts";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 8, 1);
const series = (n: number, f: (i: number) => number): PricePoint[] => Array.from({ length: n }, (_, i) => [T0 + i * DAY, f(i)]);

const holding = (over: Partial<PricedHolding>): PricedHolding => ({
  mint: "M", symbol: "TOK", name: "Token", amount: 1, priceUsd: 1, valueUsd: 1, history: series(90, () => 1), ...over,
});

test("dailyCloses keeps the last point per UTC day, sorted", () => {
  const d = dailyCloses([[T0 + DAY + 5, 3], [T0 + 10, 1], [T0 + 20, 2]]);
  assert.deepEqual(d, [[T0, 2], [T0 + DAY, 3]]);
});

test("weeklyVol: flat price → 0, alternating ±10% → about 0.1×√7, too short → null", () => {
  assert.equal(weeklyVol(series(90, () => 1)), 0);
  const v = weeklyVol(series(91, (i) => (i % 2 ? 1.1 : 1)))!;
  assert.ok(Math.abs(v - Math.log(1.1) * Math.sqrt(7)) < 0.01, `got ${v}`);
  assert.equal(weeklyVol(series(10, (i) => 1 + i)), null);
});

test("stablecoin keeps ~full value; volatile token is haircut; safe value floors at 0", () => {
  const r = assessReadiness(
    [
      holding({ mint: "USDC", symbol: "USDC", valueUsd: 100 }),
      holding({ mint: "MEME", symbol: "MEME", valueUsd: 100, history: series(91, (i) => (i % 2 ? 2 : 1)) }), // huge vol
      holding({ mint: "SOL", symbol: "SOL", valueUsd: 200, history: series(91, (i) => (i % 2 ? 1.05 : 1)) }),
    ],
    400,
  );
  const by = Object.fromEntries(r.holdings.map((h) => [h.symbol, h]));
  assert.equal(by.USDC.safeUsd, 100);
  assert.equal(by.MEME.safeUsd, 0); // vol > 100% a week → floored
  assert.ok(by.SOL.safeUsd < 200 && by.SOL.safeUsd > 150);
  assert.equal(r.totalUsd, 400);
  assert.equal(r.coverageToday, 1);
  assert.ok(r.coverageBadWeek! < 1);
  assert.deepEqual(r.biggestRisks.map((x) => x.symbol), ["MEME", "SOL"]);
  assert.equal(r.holdings[0].symbol, "SOL"); // sorted by value
});

test("token with too little history counts as 0 after a bad week", () => {
  const r = assessReadiness([holding({ valueUsd: 50, history: series(5, () => 1) })], 100);
  assert.equal(r.holdings[0].noHistory, true);
  assert.equal(r.safeUsd, 0);
  assert.equal(r.coverageToday, 0.5);
});

test("lock-in amount = what the goal needs, capped at wallet value; null coverage when nothing needed", () => {
  assert.equal(assessReadiness([holding({ valueUsd: 30 })], 100).lockInUsdc, 30);
  assert.equal(assessReadiness([holding({ valueUsd: 300 })], 100).lockInUsdc, 100);
  const done = assessReadiness([holding({ valueUsd: 30 })], 0);
  assert.equal(done.coverageToday, null);
  assert.equal(done.lockInUsdc, 0);
});

test("stress test: dollar goal — USDC line flat, token line tracks the token; worst days found", () => {
  const now = T0 + 89 * DAY + 3600_000;
  const ngn: RatePoint[] = series(90, (i) => 1000 + i * 5) as RatePoint[]; // naira weakening
  // token: 2 USD, crashes to 1 USD on day 40, back to 2 today
  const tok = series(90, (i) => (i === 40 ? 1 : 2));
  const r = stressTest({
    holdings: [{ amount: 50, history: tok, valueUsd: 100 }],
    ngnHistory: ngn,
    mode: "dollar",
    remainingUsdc: 100,
    now,
  })!;
  assert.equal(r.series.length, 90);
  assert.ok(r.series.every((d) => Math.abs(d.usdc - 1) < 1e-9));
  assert.ok(Math.abs(r.series[89].wallet - 1) < 1e-9);
  assert.equal(r.worstWallet.ts, T0 + 40 * DAY);
  assert.ok(Math.abs(r.worstWallet.wallet - 0.5) < 1e-9);
});

test("stress test: naira goal — USDC line moves with the naira rate", () => {
  const now = T0 + 89 * DAY;
  const ngn: RatePoint[] = series(90, (i) => (i < 45 ? 800 : 1000)) as RatePoint[];
  const r = stressTest({
    holdings: [{ amount: 100, history: series(90, () => 1), valueUsd: 100 }],
    ngnHistory: ngn,
    mode: "naira",
    remainingUsdc: 100,
    now,
  })!;
  assert.ok(Math.abs(r.series[89].usdc - 1) < 1e-9);
  assert.ok(Math.abs(r.worstUsdc.usdc - 0.8) < 1e-9);
  assert.equal(stressTest({ holdings: [], ngnHistory: ngn, mode: "naira", remainingUsdc: 100, now }), null);
});

test("fmtPct: one decimal under 10%, never shows a non-zero value as 0%", () => {
  assert.equal(fmtPct(0), "0%");
  assert.equal(fmtPct(0.003), "0.3%");
  assert.equal(fmtPct(0.0004), "<0.1%");
  assert.equal(fmtPct(0.05), "5%");
  assert.equal(fmtPct(0.0567), "5.7%");
  assert.equal(fmtPct(0.674), "67%");
  assert.equal(fmtPct(1.5), "150%");
  assert.equal(fmtPct(-0.003), "−0.3%");
  assert.equal(fmtPct(-0.0004), "<0.1%");
});

test("stressMessage: too small, all stablecoins, otherwise the worst day", () => {
  const vol = series(91, (i) => (i % 2 ? 1.1 : 1));
  const worst = () => "WORST";
  const fakeStress = { series: [], worstWallet: { ts: 0, wallet: 0.5, usdc: 1 }, worstUsdc: { ts: 0, wallet: 0.5, usdc: 1 } };
  const tiny = assessReadiness([holding({ valueUsd: 0.5, history: vol })], 100);
  assert.equal(stressMessage(tiny, fakeStress, worst)?.kind, "too-small");
  const stable = assessReadiness([holding({ valueUsd: 96 }), holding({ mint: "X", valueUsd: 4, history: vol })], 100);
  assert.ok(Math.abs(stable.stableShare - 0.96) < 1e-9);
  assert.equal(stressMessage(stable, fakeStress, worst)?.kind, "stable");
  const mixed = assessReadiness([holding({ valueUsd: 50 }), holding({ mint: "X", valueUsd: 50, history: vol })], 100);
  assert.deepEqual(stressMessage(mixed, fakeStress, worst), { kind: "worst-day", text: "WORST" });
  assert.equal(stressMessage(assessReadiness([holding({})], 0), fakeStress, worst), null);
});

test("fmtCoverage: never a giant percentage above 100%", () => {
  assert.deepEqual(fmtCoverage(465.23), { full: true, text: "✓ Fully covered — 465× the goal" });
  assert.deepEqual(fmtCoverage(4.66), { full: true, text: "✓ Fully covered — 4.7× the goal" });
  assert.deepEqual(fmtCoverage(1), { full: true, text: "✓ Fully covered — 1× the goal" });
  assert.deepEqual(fmtCoverage(0.003), { full: false, text: "0.3% covered" });
});

test("niceTicks: ~4 round ticks whatever the scale", () => {
  assert.deepEqual(niceTicks(1.5), [0, 0.5, 1, 1.5]);
  assert.deepEqual(niceTicks(465), [0, 200, 400]);
  assert.ok(niceTicks(46523).length <= 6);
});

test("concentration: one volatile token over half the wallet is flagged; stablecoins aren't", () => {
  const vol = series(91, (i) => (i % 2 ? 1.1 : 1));
  const conc = assessReadiness([holding({ mint: "MEME", symbol: "MEME", valueUsd: 80, history: vol }), holding({ valueUsd: 20 })], 100);
  assert.equal(conc.concentration?.symbol, "MEME");
  assert.ok(Math.abs(conc.concentration!.share - 0.8) < 1e-9);
  assert.equal(assessReadiness([holding({ valueUsd: 80 }), holding({ mint: "X", valueUsd: 20, history: vol })], 100).concentration, null);
});

test("stressMessage: covered all 90 days on both lines", () => {
  const r = assessReadiness([holding({ mint: "X", valueUsd: 500, history: series(91, (i) => (i % 2 ? 1.1 : 1)) })], 100);
  const s = { series: Array(90).fill(null), worstWallet: { ts: 0, wallet: 3, usdc: 5 }, worstUsdc: { ts: 0, wallet: 3, usdc: 5 } };
  assert.deepEqual(stressMessage(r, s as never, () => "W"), { kind: "always-covered", text: "Your wallet covered the whole goal on every one of the last 90 days." });
});
