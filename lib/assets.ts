// Stablecoins a goal can be saved in. Mints verified from issuers' pages and on-chain (2026-12-14):
//   USDC  https://developers.circle.com/stablecoins/usdc-contract-addresses
//   EURC  https://developers.circle.com/stablecoins/eurc-contract-addresses (same address on mainnet and devnet)
//   USDT  https://tether.to/en/supported-protocols (mainnet only)
// All are classic SPL Token mints with 6 decimals.

export type AssetId = "USDC" | "EURC" | "USDT";
export type Peg = "usd" | "eur";
export type Cluster = "devnet" | "mainnet-beta";

export interface Asset {
  id: AssetId;
  symbol: string; // shown in the UI ("test USDC" on devnet is handled by the caller)
  name: string;
  coingeckoId: string; // for /coins/{id}/market_chart and /simple/price
  peg: Peg; // what the coin tracks; also what a "follows the …" goal follows
  pegName: string; // "dollar" | "euro"
  decimals: 6;
  mint: string;
}

export const DEFAULT_ASSET: AssetId = "USDC";

const MAINNET: Record<AssetId, string> = {
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  EURC: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
};
const EURC_DEVNET = "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr";

const BASE: Record<AssetId, Omit<Asset, "mint">> = {
  USDC: { id: "USDC", symbol: "USDC", name: "USD Coin", coingeckoId: "usd-coin", peg: "usd", pegName: "dollar", decimals: 6 },
  EURC: { id: "EURC", symbol: "EURC", name: "Euro Coin", coingeckoId: "euro-coin", peg: "eur", pegName: "euro", decimals: 6 },
  USDT: { id: "USDT", symbol: "USDT", name: "Tether USD", coingeckoId: "tether", peg: "usd", pegName: "dollar", decimals: 6 },
};

/**
 * Assets available on a cluster. On devnet, USDC is the app's own Test USDC mint (usdcMint) and
 * USDT is not offered (Tether has no devnet token).
 */
export function assetsFor(cluster: Cluster, usdcMint: string): Asset[] {
  if (cluster === "mainnet-beta") return (["USDC", "EURC", "USDT"] as AssetId[]).map((id) => ({ ...BASE[id], mint: MAINNET[id] }));
  return [
    { ...BASE.USDC, mint: usdcMint },
    { ...BASE.EURC, mint: EURC_DEVNET },
  ];
}

export function isAssetId(x: unknown): x is AssetId {
  return x === "USDC" || x === "EURC" || x === "USDT";
}

export function assetInfo(id: AssetId): Omit<Asset, "mint"> {
  return BASE[id];
}

/** Off-peg share, e.g. 0.012 = 1.2% away from its peg. */
export function pegDeviation(priceInPeg: number): number {
  return Math.abs(priceInPeg - 1);
}
export const PEG_WARN = 0.01;
