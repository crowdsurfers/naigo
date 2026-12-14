// Public (browser-safe) config. The CoinGecko key is NOT here — it only lives on the server.
export const CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER || "devnet") as "devnet" | "mainnet-beta";

export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ||
  (CLUSTER === "mainnet-beta" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");

// Circle USDC. Devnet USDC can be claimed free at https://faucet.circle.com
export const USDC_MINT =
  process.env.NEXT_PUBLIC_USDC_MINT ||
  (CLUSTER === "mainnet-beta"
    ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
    : "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

export const USDC_DECIMALS = 6;
export const APP_TAG = "nairagoals";

export function explorerTx(sig: string) {
  return `https://explorer.solana.com/tx/${sig}${CLUSTER === "devnet" ? "?cluster=devnet" : ""}`;
}
export function explorerAddr(addr: string) {
  return `https://explorer.solana.com/address/${addr}${CLUSTER === "devnet" ? "?cluster=devnet" : ""}`;
}
