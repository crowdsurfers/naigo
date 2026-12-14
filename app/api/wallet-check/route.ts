// Read-only "check a wallet against a goal": MAINNET balances, priced and given 90 days of daily
// USD history via CoinGecko's onchain (GeckoTerminal) + coins endpoints. Server-side only, so the
// CoinGecko key never reaches the browser. Returns data only; the maths is in lib/readiness.ts.
//
// CoinGecko endpoints (Demo key OK):
//   GET /onchain/networks/solana/tokens/multi/{≤30 addresses (Demo) | ≤50 (Analyst+)}?include=top_pools
//   GET /coins/{id}/market_chart?vs_currency=usd&days=90&interval=daily          (listed coins)
//   GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=91&currency=usd&token={mint}  (others)
import { NextRequest, NextResponse } from "next/server";
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { cg, multiBatchSize, ttlCache } from "@/lib/coingecko";
import type { PricePoint, PricedHolding } from "@/lib/readiness";

const MAINNET_RPC =
  process.env.MAINNET_RPC_URL || process.env.NEXT_PUBLIC_MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const WSOL = "So11111111111111111111111111111111111111112";
const MAX_MINTS_PRICED = 300; // ≤10 pricing calls on Demo (≤6 on Analyst), however spammy the wallet
// Priced first, so spam-heavy wallets never push real holdings past the cap.
const PRIORITY = [
  WSOL,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", // JUP
  "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", // JTO
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", // BONK
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", // WIF
  "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", // PYTH
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", // RAY
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
  "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1", // bSOL
];
const MAX_HOLDINGS = 30;
const MIN_LIQUIDITY_USD = 10_000;
const MIN_VALUE_USD = 0.01;

interface TokenInfo {
  symbol: string;
  name: string;
  priceUsd: number | null;
  liquidityUsd: number;
  coinId: string | null;
  pool: string | null;
}
export interface Excluded {
  mint: string;
  symbol: string | null;
  amount: number;
  valueUsd: number | null;
  reason: string;
}

const tokenCache = ttlCache<TokenInfo | null>(5 * 60_000); // prices: 5 min
const historyCache = ttlCache<PricePoint[]>(6 * 3600_000); // daily history: 6 h
const resultCache = ttlCache<object>(2 * 60_000); // whole wallet result: 2 min
const ipHits = new Map<string, number[]>();

function allowIp(ip: string) {
  const now = Date.now();
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 6) return false;
  recent.push(now);
  ipHits.set(ip, recent);
  return true;
}

// RPC URLs can carry an API key: never let one leak into an error message.
const scrub = (m: string) => m.split(MAINNET_RPC).join("<mainnet RPC>").replace(/api[-_]?key=[^&\s"]+/gi, "api-key=***");

async function readBalances(owner: PublicKey) {
  const conn = new Connection(MAINNET_RPC, "confirmed");
  const [lamports, classic, t22] = await Promise.all([
    conn.getBalance(owner),
    conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }),
    conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }),
  ]);
  const amounts = new Map<string, number>();
  for (const a of [...classic.value, ...t22.value]) {
    const info = a.account.data.parsed?.info;
    const amt = Number(info?.tokenAmount?.uiAmountString ?? 0);
    if (info?.mint && amt > 0) amounts.set(info.mint, (amounts.get(info.mint) ?? 0) + amt);
  }
  const sol = lamports / LAMPORTS_PER_SOL;
  if (sol > 0) amounts.set(WSOL, (amounts.get(WSOL) ?? 0) + sol); // native SOL priced as wrapped SOL
  return { amounts, sol };
}

async function tokenInfo(mints: string[]): Promise<Map<string, TokenInfo | null>> {
  const out = new Map<string, TokenInfo | null>();
  const todo: string[] = [];
  for (const m of mints) {
    const c = tokenCache.get(m);
    if (c !== undefined) out.set(m, c);
    else todo.push(m);
  }
  const size = multiBatchSize();
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += size) batches.push(todo.slice(i, i + size));
  await Promise.all(
    batches.map(async (batch) => {
      const j = await cg(`/onchain/networks/solana/tokens/multi/${batch.join(",")}?include=top_pools`, 300);
      const found = new Set<string>();
      for (const d of j?.data ?? []) {
        const a = d.attributes ?? {};
        const pool: string | undefined = d.relationships?.top_pools?.data?.[0]?.id;
        const info: TokenInfo = {
          symbol: a.symbol ?? "?",
          name: a.name ?? "",
          priceUsd: a.price_usd != null && Number(a.price_usd) > 0 ? Number(a.price_usd) : null,
          liquidityUsd: Number(a.total_reserve_in_usd ?? 0),
          coinId: a.coingecko_coin_id ?? null,
          pool: pool ? pool.replace(/^solana_/, "") : null,
        };
        found.add(a.address);
        out.set(a.address, info);
        tokenCache.set(a.address, info);
      }
      for (const m of batch) if (!found.has(m)) { out.set(m, null); tokenCache.set(m, null); }
    }),
  );
  return out;
}

async function history(mint: string, info: TokenInfo): Promise<PricePoint[]> {
  const cached = historyCache.get(mint);
  if (cached) return cached;
  let points: PricePoint[] = [];
  try {
    if (info.coinId) {
      const j = await cg(`/coins/${encodeURIComponent(info.coinId)}/market_chart?vs_currency=usd&days=90&interval=daily`, 21600);
      points = (j?.prices ?? []).filter((p: PricePoint) => p[1] > 0);
    }
    if (points.length === 0 && info.pool) {
      const j = await cg(
        `/onchain/networks/solana/pools/${info.pool}/ohlcv/day?aggregate=1&limit=91&currency=usd&token=${mint}`,
        21600,
      );
      points = (j?.data?.attributes?.ohlcv_list ?? [])
        .map((r: number[]) => [r[0] * 1000, Number(r[4])] as PricePoint)
        .filter((p: PricePoint) => p[1] > 0);
    }
  } catch (e) {
    console.error(`wallet-check history ${mint}:`, (e as Error).message.slice(0, 200));
  }
  if (points.length) historyCache.set(mint, points);
  return points;
}

export async function GET(req: NextRequest) {
  let owner: PublicKey;
  try {
    owner = new PublicKey(req.nextUrl.searchParams.get("address") ?? "");
  } catch {
    return NextResponse.json({ error: "Enter a valid Solana address." }, { status: 400 });
  }
  const key = owner.toBase58();
  const hit = resultCache.get(key);
  if (hit) return NextResponse.json({ ...hit, cached: true });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (!allowIp(ip)) return NextResponse.json({ error: "Too many checks — wait a minute and try again." }, { status: 429 });

  let balances: Awaited<ReturnType<typeof readBalances>>;
  try {
    balances = await readBalances(owner);
  } catch (e) {
    return NextResponse.json({ error: `Couldn't read that wallet on mainnet: ${scrub((e as Error).message).slice(0, 200)}` }, { status: 502 });
  }

  try {
    const excluded: Excluded[] = [];
    const rank = (m: string) => (PRIORITY.includes(m) ? PRIORITY.indexOf(m) : PRIORITY.length);
    const all = [...balances.amounts.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
    const toPrice = all.slice(0, MAX_MINTS_PRICED);
    for (const [mint, amount] of all.slice(MAX_MINTS_PRICED)) {
      excluded.push({ mint, symbol: null, amount, valueUsd: null, reason: "not checked (too many tokens)" });
    }
    const infos = await tokenInfo(toPrice.map(([m]) => m));

    const candidates: (Omit<PricedHolding, "history"> & { info: TokenInfo })[] = [];
    for (const [mint, amount] of toPrice) {
      const info = infos.get(mint) ?? null;
      const symbol = mint === WSOL ? "SOL" : info?.symbol ?? null;
      if (!info || info.priceUsd === null) {
        excluded.push({ mint, symbol, amount, valueUsd: null, reason: "no price on CoinGecko" });
        continue;
      }
      const valueUsd = amount * info.priceUsd;
      if (info.liquidityUsd < MIN_LIQUIDITY_USD) {
        excluded.push({ mint, symbol, amount, valueUsd, reason: `low liquidity (under $${MIN_LIQUIDITY_USD.toLocaleString()})` });
      } else if (valueUsd > info.liquidityUsd / 2) {
        excluded.push({ mint, symbol, amount, valueUsd, reason: "too large to sell at this price (over half the token's liquidity)" });
      } else if (valueUsd < MIN_VALUE_USD) {
        excluded.push({ mint, symbol, amount, valueUsd, reason: "dust (under $0.01)" });
      } else {
        candidates.push({ mint, symbol: symbol ?? "?", name: mint === WSOL ? "Solana" : info.name, amount, priceUsd: info.priceUsd, valueUsd, info });
      }
    }
    candidates.sort((a, b) => b.valueUsd - a.valueUsd);
    for (const c of candidates.slice(MAX_HOLDINGS)) {
      excluded.push({ mint: c.mint, symbol: c.symbol, amount: c.amount, valueUsd: c.valueUsd, reason: "outside your 30 largest holdings" });
    }
    const top = candidates.slice(0, MAX_HOLDINGS);
    const holdings: PricedHolding[] = await Promise.all(
      top.map(async ({ info, ...h }) => ({ ...h, history: await history(h.mint, info) })),
    );

    const result = {
      address: key,
      network: "mainnet-beta",
      sol: balances.sol,
      holdings,
      excluded,
      source: "CoinGecko API",
      fetchedAt: Date.now(),
    };
    resultCache.set(key, result);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: `Pricing failed: ${(e as Error).message.slice(0, 200)}` }, { status: 502 });
  }
}
