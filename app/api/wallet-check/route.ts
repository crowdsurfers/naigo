// Read-only "check a wallet against a goal": MAINNET balances, priced and given 90 days of daily
// USD history via CoinGecko's onchain (GeckoTerminal) + coins endpoints. Server-side only, so the
// CoinGecko key never reaches the browser. Returns data only; the maths is in lib/readiness.ts.
//
// CoinGecko endpoints (Demo key OK):
//   GET /onchain/networks/solana/tokens/multi/{≤30 addresses (Demo) | ≤50 (Analyst+)}?include=top_pools
//   GET /coins/{id}/market_chart?vs_currency=usd&days=90&interval=daily          (listed coins)
//   GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=91&currency=usd&token={mint}  (others)
import { NextRequest, NextResponse } from "next/server";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { cg, CgTimeout, multiBatchSize, ttlCache } from "@/lib/coingecko";
import type { PricePoint, PricedHolding } from "@/lib/readiness";

// Server-only on purpose: never read a NEXT_PUBLIC_ variable here, those ship to the browser.
const MAINNET_RPC = process.env.MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const WSOL = "So11111111111111111111111111111111111111112";
const MAX_OTHER_MINTS = 150; // after SOL + known majors; ≤6 pricing calls on Demo, ≤4 on Analyst
const DEADLINE_MS = 18_000; // the whole check finishes or fails within ~20 s
const RPC_TIMEOUT_MS = 12_000;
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
  decimals: number | null;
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

// Raw JSON-RPC with a timeout. Token accounts are fetched as base64 with dataSlice 0..72
// (mint 32 B, owner 32 B, amount u64 LE), which keeps exchange-sized wallets fast.
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(MAINNET_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`RPC ${method} HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(`RPC ${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
  return j.result as T;
}

type SlicedAccounts = { value: { account: { data: [string, string] } }[] };

async function readBalances(owner: PublicKey) {
  const o = owner.toBase58();
  const sliced = (programId: PublicKey) =>
    rpc<SlicedAccounts>("getTokenAccountsByOwner", [
      o,
      { programId: programId.toBase58() },
      { encoding: "base64", dataSlice: { offset: 0, length: 72 }, commitment: "confirmed" },
    ]);
  const [bal, classic, t22] = await Promise.all([
    rpc<{ value: number }>("getBalance", [o, { commitment: "confirmed" }]),
    sliced(TOKEN_PROGRAM_ID),
    sliced(TOKEN_2022_PROGRAM_ID),
  ]);
  const raw = new Map<string, bigint>(); // mint → raw amount (decimals applied later, from CoinGecko)
  for (const a of [...classic.value, ...t22.value]) {
    const b = Buffer.from(a.account.data[0], "base64");
    if (b.length < 72) continue;
    const amt = b.readBigUInt64LE(64);
    if (amt === BigInt(0)) continue; // zero balances ignored
    const mint = new PublicKey(b.subarray(0, 32)).toBase58();
    raw.set(mint, (raw.get(mint) ?? BigInt(0)) + amt);
  }
  return { raw, sol: bal.value / LAMPORTS_PER_SOL, accounts: classic.value.length + t22.value.length };
}

async function tokenInfo(mints: string[], deadline: number): Promise<Map<string, TokenInfo | null>> {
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
      const j = await cg(`/onchain/networks/solana/tokens/multi/${batch.join(",")}?include=top_pools`, { revalidate: 300, timeoutMs: 8000, deadline });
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
          decimals: Number.isInteger(a.decimals) ? a.decimals : null,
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

async function history(mint: string, info: TokenInfo, deadline: number): Promise<PricePoint[]> {
  const cached = historyCache.get(mint);
  if (cached) return cached;
  let points: PricePoint[] = [];
  const opts = { revalidate: 21600, timeoutMs: 8000, deadline };
  try {
    if (info.coinId) {
      const j = await cg(`/coins/${encodeURIComponent(info.coinId)}/market_chart?vs_currency=usd&days=90&interval=daily`, opts);
      points = (j?.prices ?? []).filter((p: PricePoint) => p[1] > 0);
    }
    if (points.length === 0 && info.pool) {
      const j = await cg(`/onchain/networks/solana/pools/${info.pool}/ohlcv/day?aggregate=1&limit=91&currency=usd&token=${mint}`, opts);
      points = (j?.data?.attributes?.ohlcv_list ?? [])
        .map((r: number[]) => [r[0] * 1000, Number(r[4])] as PricePoint)
        .filter((p: PricePoint) => p[1] > 0);
    }
  } catch (e) {
    if (!(e instanceof CgTimeout)) console.error(`wallet-check history ${mint}:`, (e as Error).message.slice(0, 200));
  }
  if (points.length) historyCache.set(mint, points);
  return points;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

async function runCheck(owner: PublicKey, progress: (stage: string) => void) {
  const t0 = Date.now();
  const deadline = t0 + DEADLINE_MS;
  const key = owner.toBase58();

  progress("Reading wallet…");
  let balances: Awaited<ReturnType<typeof readBalances>>;
  try {
    balances = await readBalances(owner);
  } catch (e) {
    const m = (e as Error).message;
    console.error("wallet-check rpc error:", (e as Error).name, scrub(m).slice(0, 300), `after ${Date.now() - t0}ms`);
    throw new Error(/abort|timeout/i.test(m) ? "The mainnet RPC took too long to read this wallet. Try again in a moment." : `Couldn't read that wallet on mainnet: ${scrub(m).slice(0, 200)}`);
  }
  const tRpc = Date.now();

  const excluded: Excluded[] = [];
  const rank = (m: string) => (PRIORITY.includes(m) ? PRIORITY.indexOf(m) : PRIORITY.length);
  const rawAll: [string, bigint | null][] = [...balances.raw.entries()];
  if (balances.sol > 0 && !balances.raw.has(WSOL)) rawAll.push([WSOL, null]);
  const all = rawAll.sort((a, b) => rank(a[0]) - rank(b[0]));
  // ui amount once decimals are known; native SOL (+ any wrapped SOL) is added for WSOL
  const uiAmount = (mint: string, r: bigint | null, decimals: number | null) =>
    (r === null || decimals === null ? 0 : Number(r) / 10 ** decimals) + (mint === WSOL ? balances.sol : 0);
  const majors = all.filter(([m]) => PRIORITY.includes(m));
  const others = all.filter(([m]) => !PRIORITY.includes(m));
  const toPrice = [...majors, ...others.slice(0, MAX_OTHER_MINTS)];
  for (const [mint] of others.slice(MAX_OTHER_MINTS)) {
    excluded.push({ mint, symbol: null, amount: 0, valueUsd: null, reason: "not checked (large wallet)" });
  }
  const note =
    all.length > toPrice.length ? `Large wallet: checked ${toPrice.length} of ${all.length} tokens — SOL and major tokens first.` : null;

  progress(`Pricing ${toPrice.length} token${toPrice.length === 1 ? "" : "s"}…`);
  let infos: Map<string, TokenInfo | null>;
  try {
    infos = await tokenInfo(toPrice.map(([m]) => m), deadline);
  } catch (e) {
    throw new Error(e instanceof CgTimeout ? "Pricing took too long. Try again in a moment." : `Pricing failed: ${(e as Error).message.slice(0, 200)}`);
  }
  const tPrice = Date.now();

  const candidates: (Omit<PricedHolding, "history"> & { info: TokenInfo })[] = [];
  for (const [mint, r] of toPrice) {
    const info = infos.get(mint) ?? null;
    const amount = uiAmount(mint, r, mint === WSOL ? (info?.decimals ?? 9) : info?.decimals ?? null);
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

  progress(`Loading 90-day price history for ${top.length} holding${top.length === 1 ? "" : "s"}…`);
  // Whatever history hasn't arrived by the deadline is left empty (counted as "no history").
  const histories: (PricePoint[] | undefined)[] = new Array(top.length);
  const jobs = top.map((c, i) => history(c.mint, c.info, deadline).then((h) => { histories[i] = h; }));
  await Promise.race([Promise.allSettled(jobs), sleep(deadline - Date.now())]);
  const missingHistory = histories.filter((h) => h === undefined).length;
  const holdings: PricedHolding[] = top.map(({ info, ...h }, i) => ({ ...h, history: histories[i] ?? [] }));
  const tEnd = Date.now();

  console.log(
    `wallet-check ${key.slice(0, 4)}… accounts=${balances.accounts} tokens=${all.length} priced=${toPrice.length} holdings=${top.length} ` +
      `rpc=${tRpc - t0}ms pricing=${tPrice - tRpc}ms history=${tEnd - tPrice}ms missingHistory=${missingHistory}`,
  );
  return {
    address: key,
    network: "mainnet-beta",
    sol: balances.sol,
    holdings,
    excluded,
    note,
    missingHistory,
    tokensTotal: all.length,
    source: "CoinGecko API",
    fetchedAt: Date.now(),
    tookMs: tEnd - t0,
  };
}

// Streams newline-delimited JSON: {"type":"progress","stage":…} lines, then one {"type":"result"} or {"type":"error"}.
export async function GET(req: NextRequest) {
  let owner: PublicKey;
  try {
    owner = new PublicKey(req.nextUrl.searchParams.get("address") ?? "");
  } catch {
    return NextResponse.json({ error: "Enter a valid Solana address." }, { status: 400 });
  }
  const key = owner.toBase58();
  const hit = resultCache.get(key);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (!hit && !allowIp(ip)) return NextResponse.json({ error: "Too many checks — wait a minute and try again." }, { status: 429 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: object) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        if (hit) {
          send({ type: "result", ...hit, cached: true });
        } else {
          const result = await runCheck(owner, (stage) => send({ type: "progress", stage }));
          resultCache.set(key, result);
          send({ type: "result", ...result });
        }
      } catch (e) {
        send({ type: "error", error: (e as Error).message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
