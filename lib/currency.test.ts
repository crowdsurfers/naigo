import { test } from "node:test";
import assert from "node:assert/strict";
import { availableCurrencies, fmtMoney, fmtMoneyShort, parseCurrency } from "./currencies.ts";
import { assetsFor, isAssetId, pegDeviation } from "./assets.ts";
import { goalMemo, parseGoalMeta } from "./meta.ts";
import { assetLabel, modeLabel, pegWarning, planWords } from "./goalText.ts";
import { buildPlan, type RatePoint } from "./rates.ts";
import { stressTest } from "./readiness.ts";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 8, 1);
const series = (n: number, f: (i: number) => number): RatePoint[] => Array.from({ length: n }, (_, i) => [T0 + i * DAY, f(i)]);

test("currencies: validated against our list and CoinGecko's supported list", () => {
  assert.equal(parseCurrency("NGN"), "ngn");
  assert.equal(parseCurrency(" ars "), "ars");
  assert.equal(parseCurrency("usd"), null);
  assert.equal(parseCurrency("ngn;drop"), null);
  assert.equal(parseCurrency(undefined), null);
  const offered = availableCurrencies(["usd", "ngn", "brl", "try", "kes"]).map((c) => c.code);
  assert.deepEqual(offered, ["ngn", "try", "brl", "kes"]); // our order; usd isn't a candidate
  assert.deepEqual(availableCurrencies(["usd", "ngn"]).map((c) => c.code), ["ngn"]); // ghs/kes dropped if unsupported
});

test("fmtMoney uses the currency's own symbol", () => {
  assert.match(fmtMoney("ngn", 1234567), /₦\s?1,234,567/);
  assert.match(fmtMoney("brl", 1000), /R\$\s?1\.000/);
  assert.match(fmtMoney("try", 50), /₺\s?50|50\s?₺/);
});

test("pesos whose symbol is a bare $ show the ISO code, never $", () => {
  const ars = fmtMoney("ars", 1627.9, 2);
  assert.match(ars, /ARS/);
  assert.doesNotMatch(ars, /\$/);
  assert.match(fmtMoneyShort("ars", 2_500_000), /ARS/);
  assert.match(fmtMoney("brl", 10), /R\$/); // R$ is unambiguous, kept
  assert.match(fmtMoney("ngn", 10), /₦/);
});

test("assets: devnet = Test USDC + EURC (no USDT); mainnet = USDC, EURC, USDT", () => {
  const dev = assetsFor("devnet", "TestUsdcMint11111111111111111111111111111111");
  assert.deepEqual(dev.map((a) => a.id), ["USDC", "EURC"]);
  assert.equal(dev[0].mint, "TestUsdcMint11111111111111111111111111111111");
  assert.equal(dev[1].mint, "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr");
  const main = assetsFor("mainnet-beta", "ignored");
  assert.deepEqual(main.map((a) => [a.id, a.mint]), [
    ["USDC", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"],
    ["EURC", "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr"],
    ["USDT", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"],
  ]);
  assert.equal(isAssetId("EURC"), true);
  assert.equal(isAssetId("DOGE"), false);
  assert.ok(Math.abs(pegDeviation(0.985) - 0.015) < 1e-12);
});

test("goal memo: old memos default to ngn + USDC; cur/asset round-trip; bad values rejected", () => {
  const old = parseGoalMeta('{"app":"nairagoals","v":1,"name":"My savings goal","mode":"dollar","targetNgn":3500000,"due":1800000000000,"rate":1500}');
  assert.equal(old?.cur, "ngn");
  assert.equal(old?.asset, "USDC");
  const memo = goalMemo({ name: "Rent", mode: "naira", targetNgn: 900000, due: 1800000000000, rate: 1700, cur: "ars", asset: "EURC" });
  const back = parseGoalMeta(memo)!;
  assert.equal(back.cur, "ars");
  assert.equal(back.asset, "EURC");
  assert.equal(JSON.parse(memo).app, "nairagoals"); // APP_TAG unchanged
  assert.equal(parseGoalMeta(memo.replace('"ars"', '"xyz"')), null);
  assert.equal(parseGoalMeta(memo.replace('"EURC"', '"DOGE"')), null);
  assert.equal(parseGoalMeta("nairagoals:From Mum"), null); // a deposit note, not a goal
});

test("wording follows the goal's currency and stablecoin", () => {
  assert.equal(modeLabel("dollar", "EURC", "try"), "Follows the euro");
  assert.equal(modeLabel("dollar", "USDT", "ngn"), "Follows the dollar");
  assert.equal(modeLabel("naira", "USDC", "idr"), "Fixed in rupiah");
  assert.equal(assetLabel("USDC", "devnet"), "test USDC");
  assert.equal(assetLabel("EURC", "devnet"), "EURC");
  assert.equal(assetLabel("USDC", "mainnet-beta"), "USDC");
  assert.equal(pegWarning("USDC", { price: 0.998, deviation: 0.002, warn: false }), null);
  assert.match(pegWarning("EURC", { price: 0.97, deviation: 0.03, warn: true })!, /EURC is trading at €0\.970, 3\.0% off its €1 peg/);
});

test("plan nudges use the goal's currency words, not hard-coded naira", () => {
  const now = T0 + 89 * DAY;
  const h = series(90, (i) => (i < 83 ? 40 : 42)); // lira weakened ~5% this week
  const plan = buildPlan({ history: h, mode: "dollar", targetNgn: 40_000, dueTs: now + 60 * DAY, savedUsdc: 0, createdRate: 40, now, words: planWords("EURC", "try") });
  assert.match(plan.nudge!, /^The lira slid/);
  assert.match(plan.nudge!, /saving in EURC kept you on track/);
  assert.doesNotMatch(plan.nudge!, /naira|₦/);
});

test("stress test for a EURC goal values USD tokens with the local/USD rate, not local/EUR", () => {
  const now = T0 + 89 * DAY;
  const eurRate = series(90, () => 1100); // local per EURC
  const usdRate = series(90, () => 1000); // local per USD
  // wallet: 100 USDC-like tokens at $1 (= 100,000 local); goal needs 100 EURC (= 110,000 local)
  const r = stressTest({
    holdings: [{ amount: 100, history: series(90, () => 1), valueUsd: 100 }],
    assetHistory: eurRate,
    usdHistory: usdRate,
    assetUsd: 1.1,
    mode: "dollar",
    remaining: 100,
    now,
  })!;
  const today = r.series[r.series.length - 1];
  assert.ok(Math.abs(today.wallet - 100_000 / 110_000) < 1e-9, `wallet ${today.wallet}`);
  assert.ok(Math.abs(today.usdc - today.wallet) < 1e-9); // same value held in EURC covers the same share today
});
