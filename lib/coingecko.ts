// Server-only CoinGecko client. Never import this from client components: it reads the API key.
// COINGECKO_PLAN=pro (Analyst key) or demo. If pro is set but CoinGecko says the key is a
// Demo key (error_code 10011), switch to the demo root, since that key can never work on pro.

type Plan = "pro" | "demo";
const ENDPOINTS: Record<Plan, { base: string; header: string }> = {
  pro: { base: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key" },
  demo: { base: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key" },
};
let plan: Plan = process.env.COINGECKO_PLAN === "demo" ? "demo" : "pro";
let proConfirmed = false; // true once a call on the pro root has succeeded

/** Which root the last successful call used: "pro" only once a pro call has succeeded. Non-secret. */
export const activePlan = (): Plan | "unconfirmed" => (plan === "demo" ? "demo" : proConfirmed ? "pro" : "unconfirmed");

/** Max addresses per /onchain/networks/{network}/tokens/multi call: Demo 30, Analyst+ 50.
 *  Uses 30 until a pro call has succeeded, so a mislabelled Demo key never gets a 50-address batch. */
export const multiBatchSize = () => (plan === "pro" && proConfirmed ? 50 : 30);

// Keep concurrent calls low so a wallet check never bursts past the per-minute limit
// (Demo 100/min, Analyst 500/min). Every call has a timeout, so one stalled request can
// never hold a slot forever.
const maxConcurrent = () => (plan === "pro" && proConfirmed ? 8 : 4);
let active = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  while (active >= maxConcurrent()) await new Promise<void>((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

export interface CgOptions {
  revalidate?: number; // Next.js fetch cache, seconds
  timeoutMs?: number; // per attempt (default 10 s)
  deadline?: number; // ms timestamp: give up (no retry, no queueing) once this has passed
}

export class CgTimeout extends Error {}

export async function cg(path: string, opts: CgOptions = {}, retried = false): Promise<any> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set — copy .env.example to .env.local");
  const { revalidate = 300, timeoutMs = 10_000, deadline } = opts;
  const left = () => (deadline ? deadline - Date.now() : Infinity);
  const used = plan;
  const { base, header } = ENDPOINTS[used];
  const res = await slot(async () => {
    const budget = Math.min(timeoutMs, left());
    if (budget < 300) throw new CgTimeout("out of time");
    try {
      return await fetch(`${base}${path}`, {
        headers: { [header]: key, accept: "application/json" },
        next: { revalidate },
        signal: AbortSignal.timeout(budget),
      });
    } catch (e) {
      if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") throw new CgTimeout("CoinGecko timed out");
      throw e;
    }
  });
  if (!res.ok) {
    const body = await res.text();
    if (used === "pro" && body.includes("10011")) {
      plan = "demo";
      return cg(path, opts, retried);
    }
    if (!retried && (res.status === 429 || res.status >= 500)) {
      const wait = Math.min(10, Number(res.headers.get("retry-after")) || 2) * 1000;
      if (left() > wait + 1500) {
        console.warn(`CoinGecko ${res.status} — retrying in ${wait} ms`);
        await new Promise((r) => setTimeout(r, wait));
        return cg(path, opts, true);
      }
    }
    const shortPath = path.split("?")[0].replace(/[1-9A-HJ-NP-Za-km-z]{32,44}(,[1-9A-HJ-NP-Za-km-z]{32,44})+/, (m) => `{${m.split(",").length} addresses}`);
    throw new Error(`CoinGecko ${shortPath} → HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  if (used === "pro") proConfirmed = true;
  return res.json();
}

/** Tiny in-memory TTL cache (per server instance). */
export function ttlCache<V>(ttlMs: number) {
  const m = new Map<string, { v: V; t: number }>();
  return {
    get(k: string): V | undefined {
      const e = m.get(k);
      if (!e) return undefined;
      if (Date.now() - e.t > ttlMs) {
        m.delete(k);
        return undefined;
      }
      return e.v;
    },
    set(k: string, v: V) {
      if (m.size > 5000) m.clear();
      m.set(k, { v, t: Date.now() });
    },
  };
}
