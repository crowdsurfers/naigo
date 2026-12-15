// Pure maths for the savings planner. No network calls here, so it can be unit-tested.
// All rates are "local currency per 1 unit of the goal's stablecoin" (e.g. NGN per USDC, ARS per EURC),
// from CoinGecko's market chart. Names below say "Ngn"/"Usdc" for history; they mean local/asset.

export type RatePoint = [timestampMs: number, ngnPerUsdc: number];

export type GoalMode = "dollar" | "naira";
// "dollar": the thing being saved for is effectively priced in the stablecoin's currency (a used car,
//           a laptop, fees abroad). Its local price rises when the local currency falls, so the
//           stablecoin target is fixed. (For EURC goals this means "follows the euro".)
// "naira":  the price is fixed in naira (e.g. agreed rent). Holding USDC carries risk if the
//           naira strengthens, so the plan adds a volatility buffer.

const DAY = 86_400_000;

/** Rate on (or just before) a given time. History must be sorted ascending. */
export function rateAt(history: RatePoint[], ts: number): number {
  if (history.length === 0) throw new Error("empty rate history");
  if (ts <= history[0][0]) return history[0][1];
  let lo = 0;
  let hi = history.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (history[mid][0] <= ts) lo = mid;
    else hi = mid - 1;
  }
  return history[lo][1];
}

/** Percentage change of NGN/USDC over the last `days`. Positive = naira weakened. */
export function changeOver(history: RatePoint[], days: number, now = lastTs(history)): number {
  const then = rateAt(history, now - days * DAY);
  const spot = rateAt(history, now);
  return spot / then - 1;
}

function lastTs(history: RatePoint[]): number {
  return history[history.length - 1][0];
}

/**
 * One point per UTC day: the last point seen that day (so the live spot /api/rates appends replaces
 * CoinGecko's point for today). Sorted ascending; non-positive rates dropped.
 */
export function dailyResample(history: RatePoint[]): RatePoint[] {
  const byDay = new Map<number, RatePoint>();
  for (const p of [...history].sort((a, b) => a[0] - b[0])) {
    if (p[1] > 0) byDay.set(Math.floor(p[0] / DAY), p);
  }
  return [...byDay.values()];
}

/** Pairs closer than this are ignored: a tiny gap would turn a small price difference into a huge daily rate. */
const MIN_PAIR_GAP = DAY / 2;

/** Daily log-return mean (drift) and standard deviation over the last `days`, from daily-resampled prices. */
export function driftAndVol(history: RatePoint[], days = 90): { mu: number; sigma: number } {
  const daily = dailyResample(history);
  if (daily.length === 0) return { mu: 0, sigma: 0 };
  const end = lastTs(daily);
  const window = daily.filter(([t]) => t >= end - days * DAY);
  const rets: number[] = [];
  for (let i = 1; i < window.length; i++) {
    const gap = window[i][0] - window[i - 1][0];
    if (gap < MIN_PAIR_GAP) continue;
    // normalise to per-day so a missing day doesn't skew things
    rets.push(Math.log(window[i][1] / window[i - 1][1]) / (gap / DAY));
  }
  if (rets.length < 2) return { mu: 0, sigma: 0 };
  const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mu) ** 2, 0) / (rets.length - 1);
  return { mu, sigma: Math.sqrt(variance) };
}

export interface PlanInput {
  history: RatePoint[];
  mode: GoalMode;
  targetNgn: number; // naira cost of the goal today (dollar mode) or fixed naira price (naira mode)
  dueTs: number;
  savedUsdc: number;
  createdRate?: number; // NGN/USDC when the goal was created (dollar mode locks the USDC target here)
  now?: number;
  confidenceZ?: number; // how many std-devs of buffer for naira-mode goals (default 1 ≈ 84%)
  words?: PlanWords; // currency/asset names for the nudge text (default: naira, ₦, USDC, dollar)
}

export interface PlanWords {
  curName: string; // "naira"
  money: (n: number) => string; // 1234 → "₦1,234"
  asset: string; // "USDC"
  pegName: string; // "dollar"
}
const NAIRA_WORDS: PlanWords = { curName: "naira", money: (n) => `₦${fmt(n)}`, asset: "USDC", pegName: "dollar" };

export interface Plan {
  spot: number;
  daysLeft: number;
  weeksLeft: number;
  expectedRateAtDue: number;
  cautiousRateAtDue: number;
  targetUsdc: number; // what to aim for in USDC
  targetNgnAtDue: number; // expected naira cost on due date
  savedNgnNow: number;
  remainingUsdc: number;
  weeklyUsdc: number;
  weeklyNgnNow: number;
  progress: number; // 0..1
  nudge: string | null;
}

export function buildPlan(p: PlanInput): Plan {
  const now = p.now ?? Date.now();
  const spot = rateAt(p.history, now);
  const daysLeft = Math.max(0, (p.dueTs - now) / DAY);
  const weeksLeft = Math.max(1, Math.ceil(daysLeft / 7));
  const { mu, sigma } = driftAndVol(p.history, 90);
  const z = p.confidenceZ ?? 1;

  const expectedRateAtDue = spot * Math.exp(mu * daysLeft);
  // "cautious" = naira stronger than expected (bad for someone holding USDC to pay a naira bill)
  const cautiousRateAtDue = spot * Math.exp(mu * daysLeft - z * sigma * Math.sqrt(daysLeft));

  let targetUsdc: number;
  let targetNgnAtDue: number;
  if (p.mode === "dollar") {
    const lockRate = p.createdRate ?? spot;
    targetUsdc = p.targetNgn / lockRate;
    targetNgnAtDue = targetUsdc * expectedRateAtDue;
  } else {
    targetUsdc = p.targetNgn / cautiousRateAtDue;
    targetNgnAtDue = p.targetNgn;
  }

  const remainingUsdc = Math.max(0, targetUsdc - p.savedUsdc);
  const weeklyUsdc = remainingUsdc / weeksLeft;

  const week = changeOver(p.history, 7, now);
  const w = p.words ?? NAIRA_WORDS;
  let nudge: string | null = null;
  if (p.mode === "naira" && week <= -0.02 && remainingUsdc > 0) {
    nudge = `The ${w.curName} strengthened ${(Math.abs(week) * 100).toFixed(1)}% this week, so your ${w.asset} buys less ${w.curName}. Consider topping up a little extra.`;
  } else if (p.mode === "dollar" && week >= 0.02) {
    nudge = `The ${w.curName} slid ${(week * 100).toFixed(1)}% this week. Your goal now costs about ${w.money(
      targetUsdc * spot,
    )} — saving in ${w.asset} kept you on track.`;
  } else if (p.mode === "dollar" && week <= -0.02 && remainingUsdc > 0) {
    nudge = `The ${w.curName} strengthened ${(Math.abs(week) * 100).toFixed(1)}% this week — ${w.pegName}s are cheaper right now, a good week to top up early.`;
  }

  return {
    spot,
    daysLeft,
    weeksLeft,
    expectedRateAtDue,
    cautiousRateAtDue,
    targetUsdc,
    targetNgnAtDue,
    savedNgnNow: p.savedUsdc * spot,
    remainingUsdc,
    weeklyUsdc,
    weeklyNgnNow: weeklyUsdc * spot,
    progress: targetUsdc > 0 ? Math.min(1, p.savedUsdc / targetUsdc) : 0,
    nudge,
  };
}

export interface Deposit {
  ts: number;
  usdc: number;
}

/**
 * Naira value protected: for each deposit, how much more naira that USDC is worth now
 * than the naira it cost on the day it was deposited. Positive = saving in USDC beat holding naira.
 */
export function nairaProtected(history: RatePoint[], deposits: Deposit[], now = Date.now()): number {
  const spot = rateAt(history, now);
  return deposits.reduce((sum, d) => sum + d.usdc * (spot - rateAt(history, d.ts)), 0);
}

export function fmt(n: number, dp = 0): string {
  return n.toLocaleString("en-NG", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
