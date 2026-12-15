// GET /api/ticker — every offered currency's 1-year change against the US dollar, for the ticker tape.
// Batched: two CoinGecko calls cover all currencies (cached 10 minutes):
//   /simple/price?ids=usd-coin,euro-coin&vs_currencies=usd,<all>   today's rates (+ USDC's own $ price)
//   /coins/usd-coin/history?date=<a year ago>                         every currency's rate a year ago
// The change is the currency's value in dollars: (cur per USDC a year ago) / (cur per USDC now) − 1.
import { NextResponse } from "next/server";
import { cg } from "@/lib/coingecko";
import { availableCurrencies } from "@/lib/currencies";

const TEN_MIN = 600;

export async function GET() {
  try {
    const supported: string[] = await cg("/simple/supported_vs_currencies", { revalidate: 86_400, timeoutMs: 12_000 });
    const codes = availableCurrencies(supported).map((c) => c.code);
    const d = new Date(Date.now() - 365 * 86_400_000);
    const date = `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
    const [now, then] = await Promise.all([
      cg(`/simple/price?ids=usd-coin,euro-coin&vs_currencies=usd,${codes.join(",")}`, { revalidate: TEN_MIN, timeoutMs: 12_000 }),
      cg(`/coins/usd-coin/history?date=${date}&localization=false`, { revalidate: TEN_MIN, timeoutMs: 12_000 }),
    ]);
    const past = then?.market_data?.current_price ?? {};
    const items = codes
      .map((code) => {
        const rNow = Number(now?.["usd-coin"]?.[code]);
        const rThen = Number(past[code]);
        return {
          code,
          spot: rNow > 0 ? rNow : null, // cur per 1 USDC today
          eurcSpot: Number(now?.["euro-coin"]?.[code]) || null, // cur per 1 EURC today
          change1y: rNow > 0 && rThen > 0 ? rThen / rNow - 1 : null,
        };
      })
      .filter((i) => i.spot !== null);
    return NextResponse.json(
      { items, usdc: Number(now?.["usd-coin"]?.usd) || null, since: d.getTime(), source: "CoinGecko API", fetchedAt: Date.now() },
      { headers: { "cache-control": "public, max-age=60, s-maxage=600" } },
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
