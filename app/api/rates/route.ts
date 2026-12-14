// Server-side proxy to the CoinGecko API, so the API key never reaches the browser.
// Returns a year of daily NGN/USDC history plus live spot prices.
import { NextResponse } from "next/server";

export const revalidate = 300; // cache for 5 minutes

type Plan = "pro" | "demo";
const ENDPOINTS: Record<Plan, { base: string; header: string }> = {
  pro: { base: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key" },
  demo: { base: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key" },
};
// COINGECKO_PLAN=pro (Analyst key) or demo. If pro is set but CoinGecko says the key is a
// Demo key (error_code 10011), switch to the demo root, since that key can never work on pro.
let plan: Plan = process.env.COINGECKO_PLAN === "demo" ? "demo" : "pro";

async function cg(path: string): Promise<any> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not set — copy .env.example to .env.local");
  const used = plan;
  const { base, header } = ENDPOINTS[used];
  const res = await fetch(`${base}${path}`, { headers: { [header]: key, accept: "application/json" }, next: { revalidate } });
  if (!res.ok) {
    const body = await res.text();
    if (used === "pro" && body.includes("10011")) {
      plan = "demo";
      return cg(path);
    }
    throw new Error(`CoinGecko ${path.split("?")[0]} → HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function GET() {
  try {
    const [chart, spot] = await Promise.all([
      cg("/coins/usd-coin/market_chart?vs_currency=ngn&days=365&interval=daily"),
      cg("/simple/price?ids=usd-coin,tether,solana&vs_currencies=ngn,usd&include_24hr_change=true&include_last_updated_at=true"),
    ]);
    const history: [number, number][] = (chart.prices ?? []).filter((p: [number, number]) => p[1] > 0);
    if (history.length < 30) throw new Error("CoinGecko returned too little NGN history");
    // Use the live spot as the final point so plans use the freshest rate
    const live = spot?.["usd-coin"]?.ngn;
    if (live) history.push([Date.now(), live]);
    return NextResponse.json({ history, spot, source: "CoinGecko API", fetchedAt: Date.now() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
