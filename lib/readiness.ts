// Pure maths for "Check a wallet against this goal" and the 90-day goal stress test.
// No network calls: the server route supplies balances, USD prices and daily USD price history.
import { rateAt, type GoalMode, type RatePoint } from "./rates.ts";

const DAY = 86_400_000;
export const MIN_HISTORY_DAYS = 15;

export type PricePoint = [timestampMs: number, usd: number];

export interface PricedHolding {
  mint: string;
  symbol: string;
  name: string;
  amount: number; // ui amount (decimals applied)
  priceUsd: number;
  valueUsd: number;
  history: PricePoint[]; // ~90 days of daily USD prices, any order
}

/** One close per UTC day (the last point seen that day), sorted ascending. */
export function dailyCloses(points: PricePoint[]): PricePoint[] {
  const byDay = new Map<number, PricePoint>();
  for (const [t, p] of [...points].sort((a, b) => a[0] - b[0])) {
    if (!(p > 0)) continue;
    byDay.set(Math.floor(t / DAY), [Math.floor(t / DAY) * DAY, p]);
  }
  return [...byDay.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * Weekly 1σ move as a fraction: std-dev of daily log returns × √7.
 * null when there are fewer than MIN_HISTORY_DAYS daily closes (too new to judge).
 */
export function weeklyVol(points: PricePoint[]): number | null {
  const d = dailyCloses(points);
  if (d.length < MIN_HISTORY_DAYS) return null;
  const rets: number[] = [];
  for (let i = 1; i < d.length; i++) {
    const days = (d[i][0] - d[i - 1][0]) / DAY;
    rets.push(Math.log(d[i][1] / d[i - 1][1]) / Math.sqrt(days)); // scale gaps to per-day
  }
  const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mu) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(7);
}

export interface HoldingRisk {
  mint: string;
  symbol: string;
  valueUsd: number;
  weeklyDrop: number; // fraction lost in a bad (1σ) week; 1 when there's no usable history
  safeUsd: number; // valueUsd × (1 − weeklyDrop), floored at 0
  riskUsd: number; // valueUsd − safeUsd
  noHistory: boolean;
}

/** Percent for people: one decimal below 10%, whole numbers above; a non-zero value never shows as 0%. */
export function fmtPct(x: number): string {
  const v = x * 100;
  if (v === 0) return "0%";
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a < 0.1) return "<0.1%";
  if (a < 10) return `${sign}${a.toFixed(1).replace(/\.0$/, "")}%`;
  return `${sign}${Math.round(a)}%`;
}

/** Coverage for people: "✓ Fully covered — 4.7× the goal" at 100%+, otherwise "37% covered". */
export function fmtCoverage(x: number): { full: boolean; text: string } {
  if (x >= 1) {
    const mult = x < 10 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x).toLocaleString("en-US");
    return { full: true, text: `✓ Fully covered — ${mult}× the goal` };
  }
  return { full: false, text: `${fmtPct(x)} covered` };
}

/** "Nice" axis ticks (steps of 1, 2, 2.5 or 5 × 10ⁿ), about `target` of them from 0 to max. */
export function niceTicks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0];
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw)!;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

/** A holding whose weekly 1σ move is under 1% behaves like a stablecoin. */
export const STABLE_WEEKLY_DROP = 0.01;

export interface Readiness {
  totalUsd: number;
  stableShare: number; // 0..1 of totalUsd held in stablecoin-like holdings
  concentration: { symbol: string; share: number } | null; // one non-stablecoin is >50% of the wallet
  safeUsd: number;
  needUsd: number; // what the goal still needs, in USD
  coverageToday: number | null; // 0..∞ (1 = fully covered); null if the goal needs nothing
  coverageBadWeek: number | null;
  holdings: HoldingRisk[]; // by value, largest first
  biggestRisks: HoldingRisk[]; // up to 3, by riskUsd
  lockInUsdc: number; // suggested deposit: what the goal needs, capped at the wallet's value
}

export function assessReadiness(holdings: PricedHolding[], needUsd: number, usdPerUsdc = 1): Readiness {
  const rows: HoldingRisk[] = holdings.map((h) => {
    const vol = weeklyVol(h.history);
    const weeklyDrop = vol === null ? 1 : vol;
    const safeUsd = h.valueUsd * Math.max(0, 1 - weeklyDrop);
    return { mint: h.mint, symbol: h.symbol, valueUsd: h.valueUsd, weeklyDrop, safeUsd, riskUsd: h.valueUsd - safeUsd, noHistory: vol === null };
  });
  rows.sort((a, b) => b.valueUsd - a.valueUsd);
  const totalUsd = rows.reduce((s, r) => s + r.valueUsd, 0);
  const safeUsd = rows.reduce((s, r) => s + r.safeUsd, 0);
  const need = Math.max(0, needUsd);
  const lockInUsd = Math.min(need, totalUsd);
  const stableUsd = rows.filter((r) => !r.noHistory && r.weeklyDrop < STABLE_WEEKLY_DROP).reduce((s, r) => s + r.valueUsd, 0);
  const biggestVolatile = rows.find((r) => r.noHistory || r.weeklyDrop >= STABLE_WEEKLY_DROP); // rows are by value
  const concShare = biggestVolatile && totalUsd > 0 ? biggestVolatile.valueUsd / totalUsd : 0;
  return {
    totalUsd,
    stableShare: totalUsd > 0 ? stableUsd / totalUsd : 0,
    concentration: biggestVolatile && concShare > 0.5 ? { symbol: biggestVolatile.symbol, share: concShare } : null,
    safeUsd,
    needUsd: need,
    coverageToday: need > 0 ? totalUsd / need : null,
    coverageBadWeek: need > 0 ? safeUsd / need : null,
    holdings: rows,
    biggestRisks: rows.filter((r) => r.riskUsd > 0.005).sort((a, b) => b.riskUsd - a.riskUsd).slice(0, 3),
    lockInUsdc: Math.floor((lockInUsd / usdPerUsdc) * 100) / 100,
  };
}

export interface StressInput {
  holdings: Pick<PricedHolding, "amount" | "history" | "valueUsd">[];
  assetHistory: RatePoint[]; // local currency per 1 unit of the goal's stablecoin, ascending
  usdHistory?: RatePoint[]; // local currency per US dollar (usd-coin); defaults to assetHistory (USD-pegged goals)
  assetUsd?: number; // today's USD price of the goal's stablecoin (default 1)
  mode: GoalMode;
  remaining: number; // what the goal still needs today, in its stablecoin
  now?: number;
  days?: number;
}

export interface StressDay {
  ts: number;
  wallet: number; // coverage (1 = 100%) if today's holdings had been held that day
  usdc: number; // coverage if today's total value had been held in the goal's stablecoin instead
}

export interface StressResult {
  series: StressDay[];
  worstWallet: StressDay;
  worstUsdc: StressDay;
}

/**
 * Day-by-day coverage of this goal by the wallet's CURRENT holdings over the last `days`,
 * vs the same total value held in the goal's stablecoin. Everything is valued in local currency:
 *  - "dollar" goals (follow the stablecoin's peg) cost remaining × that day's local/asset rate;
 *  - "naira" goals (fixed in local currency) cost today's local value of what's still needed.
 * Wallet tokens are priced in USD, so they convert with the local/USD rate of each day.
 * Days before a token's first price use its first price (backfilled).
 */
export function stressTest(p: StressInput): StressResult | null {
  if (!(p.remaining > 0) || p.holdings.length === 0 || p.assetHistory.length === 0) return null;
  const now = p.now ?? Date.now();
  const days = p.days ?? 90;
  const usdHistory = p.usdHistory && p.usdHistory.length ? p.usdHistory : p.assetHistory;
  const assetUsd = p.assetUsd && p.assetUsd > 0 ? p.assetUsd : 1;
  const spotRate = rateAt(p.assetHistory, now);
  const fixedNeed = p.remaining * spotRate;
  const totalUsdToday = p.holdings.reduce((s, h) => s + h.valueUsd, 0);
  const assetUnitsToday = totalUsdToday / assetUsd; // same value held in the goal's stablecoin
  const priced = p.holdings
    .map((h) => ({ amount: h.amount, closes: dailyCloses(h.history) }))
    .filter((h) => h.closes.length > 0);
  if (priced.length === 0) return null;

  const today = Math.floor(now / DAY) * DAY;
  const series: StressDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const ts = today - i * DAY;
    const rate = rateAt(p.assetHistory, ts);
    const usdRate = rateAt(usdHistory, ts);
    const need = p.mode === "dollar" ? p.remaining * rate : fixedNeed;
    const walletUsd = priced.reduce((s, h) => s + h.amount * rateAt(h.closes, ts), 0);
    series.push({ ts, wallet: (walletUsd * usdRate) / need, usdc: (assetUnitsToday * rate) / need });
  }
  const min = (k: "wallet" | "usdc") => series.reduce((a, b) => (b[k] < a[k] ? b : a));
  return { series, worstWallet: min("wallet"), worstUsdc: min("usdc") };
}

export type StressMessage =
  | { kind: "too-small"; text: string }
  | { kind: "always-covered"; text: string }
  | { kind: "stable"; text: string }
  | { kind: "worst-day"; text: string };

/** Which sentence to show above the stress test, so the worst-day line only appears when it means something. */
export function stressMessage(r: Readiness, stress: StressResult | null, worstDaySentence: (s: StressResult) => string): StressMessage | null {
  if (r.coverageToday === null) return null;
  if (r.coverageToday < 0.01) return { kind: "too-small", text: "This wallet is too small to stress-test against this goal." };
  if (stress && stress.worstWallet.wallet >= 1 && stress.worstUsdc.usdc >= 1) {
    return { kind: "always-covered", text: `Your wallet covered the whole goal on every one of the last ${stress.series.length} days.` };
  }
  if (r.stableShare >= 0.95) return { kind: "stable", text: "This wallet is almost all stablecoins, so a bad week barely changes it." };
  if (!stress) return null;
  return { kind: "worst-day", text: worstDaySentence(stress) };
}
