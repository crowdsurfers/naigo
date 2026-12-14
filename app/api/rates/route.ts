// Server-side proxy to the CoinGecko API, so the API key never reaches the browser.
// Returns a year of daily NGN/USDC history plus live spot prices.
import { NextResponse } from "next/server";

export const revalidate = 300; // cache for 5 minutes

import { activePlan, cg } from "@/lib/coingecko";

export async function GET() {
  try {
    const [chart, spot] = await Promise.all([
      cg("/coins/usd-coin/market_chart?vs_currency=ngn&days=365&interval=daily", { timeoutMs: 12_000 }),
      cg("/simple/price?ids=usd-coin,tether,solana&vs_currencies=ngn,usd&include_24hr_change=true&include_last_updated_at=true", { timeoutMs: 12_000 }),
    ]);
    const history: [number, number][] = (chart.prices ?? []).filter((p: [number, number]) => p[1] > 0);
    if (history.length < 30) throw new Error("CoinGecko returned too little NGN history");
    // Use the live spot as the final point so plans use the freshest rate
    const live = spot?.["usd-coin"]?.ngn;
    if (live) history.push([Date.now(), live]);
    return NextResponse.json({ history, spot, source: "CoinGecko API", plan: activePlan(), fetchedAt: Date.now() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
