// Wording that depends on a goal's currency and stablecoin. Pure, so it is unit-tested.
import { assetInfo, type AssetId, type Cluster } from "./assets.ts";
import { currencyInfo, fmtMoney } from "./currencies.ts";
import type { GoalMode } from "./rates.ts";
import type { PlanWords } from "./rates.ts";

/** "Follows the dollar" / "Follows the euro" / "Fixed in rupiah". */
export function modeLabel(mode: GoalMode, asset: AssetId, cur: string): string {
  return mode === "dollar" ? `Follows the ${assetInfo(asset).pegName}` : `Fixed in ${currencyInfo(cur).name}`;
}

/** What the user holds: "test USDC" on devnet (our own faucet token), otherwise the symbol. */
export function assetLabel(asset: AssetId, cluster: Cluster): string {
  return cluster === "devnet" && asset === "USDC" ? "test USDC" : asset;
}

/** Words for the plan's nudge text. */
export function planWords(asset: AssetId, cur: string): PlanWords {
  return {
    curName: currencyInfo(cur).name,
    money: (n) => fmtMoney(cur, n),
    asset,
    pegName: assetInfo(asset).pegName,
  };
}

/** Peg warning text, or null when the coin is within 1% of its peg. */
export function pegWarning(asset: AssetId, peg: { price: number | null; deviation: number | null; warn: boolean }): string | null {
  if (!peg.warn || peg.price === null || peg.deviation === null) return null;
  const info = assetInfo(asset);
  const unit = info.peg === "usd" ? "$" : "€";
  return `${asset} is trading at ${unit}${peg.price.toFixed(3)}, ${(peg.deviation * 100).toFixed(1)}% off its ${unit}1 peg (CoinGecko). Saving in it carries extra risk right now.`;
}
