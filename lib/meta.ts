// Goal metadata stored as JSON in the Memo of the creation transaction. Pure, so it is unit-tested.
// Older goals have no "cur"/"asset": they are NGN goals saved in USDC.
// Field names are kept for compatibility: "targetNgn" is the target in the goal's own currency
// ("cur"), and "rate" is <cur> per 1 <asset> when the goal was created.
import { APP_TAG } from "./config.ts";
import { DEFAULT_ASSET, isAssetId, type AssetId } from "./assets.ts";
import { DEFAULT_CURRENCY, parseCurrency } from "./currencies.ts";
import type { GoalMode } from "./rates.ts";

export interface GoalMeta {
  app: typeof APP_TAG;
  v: 1;
  name: string;
  mode: GoalMode; // "dollar" = follows the asset's peg (dollar or euro); "naira" = fixed in local currency
  targetNgn: number; // target in `cur`
  due: number; // ms timestamp
  rate: number; // `cur` per 1 `asset` at creation (CoinGecko)
  cur?: string; // CoinGecko vs_currency code; missing = "ngn"
  asset?: AssetId; // missing = "USDC"
}

/** Metadata with defaults filled in. */
export type FullGoalMeta = GoalMeta & { cur: string; asset: AssetId };

/** Parse and validate a memo string. Returns null if it isn't one of our goal memos. */
export function parseGoalMeta(memo: string): FullGoalMeta | null {
  let m: any;
  try {
    m = JSON.parse(memo);
  } catch {
    return null;
  }
  if (
    m?.app !== APP_TAG ||
    typeof m.name !== "string" ||
    (m.mode !== "dollar" && m.mode !== "naira") ||
    !Number.isFinite(m.targetNgn) ||
    !Number.isFinite(m.due) ||
    !Number.isFinite(m.rate) ||
    !(m.rate > 0)
  ) {
    return null;
  }
  const cur = m.cur === undefined ? DEFAULT_CURRENCY : parseCurrency(m.cur);
  const asset = m.asset === undefined ? DEFAULT_ASSET : isAssetId(m.asset) ? m.asset : null;
  if (!cur || !asset) return null; // unknown currency/asset: not a goal this version can show
  return { ...m, cur, asset } as FullGoalMeta;
}

/** The memo text for a new goal. Defaults are written out so the goal is self-describing. */
export function goalMemo(meta: Omit<GoalMeta, "app" | "v"> & { cur: string; asset: AssetId }): string {
  const full: GoalMeta = { app: APP_TAG, v: 1, ...meta, name: meta.name.slice(0, 60) };
  return JSON.stringify(full);
}
