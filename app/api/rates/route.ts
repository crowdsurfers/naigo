// Server-side proxy to the CoinGecko API, so the API key never reaches the browser.
// GET /api/rates?currency=ngn&asset=USDC
//   history     a year of daily <currency> per 1 <asset>, plus the live price as the last point
//   usdHistory  the same for usd-coin (≈ <currency> per US dollar), used to value other tokens
//   peg         the asset's price against its own peg (USDC/USDT vs USD, EURC vs EUR)
//   currencies  the local currencies on offer (our candidates ∩ CoinGecko supported_vs_currencies)
import { NextRequest, NextResponse } from "next/server";
import { activePlan, cg } from "@/lib/coingecko";
import { DEFAULT_ASSET, PEG_WARN, assetInfo, isAssetId, pegDeviation } from "@/lib/assets";
import { DEFAULT_CURRENCY, availableCurrencies, parseCurrency } from "@/lib/currencies";

type Point = [number, number];

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const currency = parseCurrency(q.get("currency") ?? DEFAULT_CURRENCY);
  const assetId = q.get("asset") ?? DEFAULT_ASSET;
  if (!currency) return NextResponse.json({ error: "Unsupported currency." }, { status: 400 });
  if (!isAssetId(assetId)) return NextResponse.json({ error: "Unsupported asset." }, { status: 400 });
  const asset = assetInfo(assetId);

  try {
    const supported: string[] = await cg("/simple/supported_vs_currencies", { revalidate: 86_400, timeoutMs: 12_000 });
    if (!supported.includes(currency)) {
      return NextResponse.json({ error: `CoinGecko doesn't support ${currency.toUpperCase()} prices.` }, { status: 400 });
    }
    const chart = (id: string) =>
      cg(`/coins/${id}/market_chart?vs_currency=${currency}&days=365&interval=daily`, { revalidate: 300, timeoutMs: 12_000 });
    const [assetChart, usdChart, spot] = await Promise.all([
      chart(asset.coingeckoId),
      asset.coingeckoId === "usd-coin" ? null : chart("usd-coin"),
      cg(
        `/simple/price?ids=usd-coin,euro-coin,tether&vs_currencies=${currency},usd,eur&include_24hr_change=true&include_last_updated_at=true`,
        { revalidate: 300, timeoutMs: 12_000 },
      ),
    ]);
    const clean = (c: { prices?: Point[] }) => (c?.prices ?? []).filter((p) => p[1] > 0);
    const history = clean(assetChart);
    const usdHistory = usdChart ? clean(usdChart) : [...history];
    if (history.length < 30 || usdHistory.length < 30) throw new Error(`CoinGecko returned too little ${currency.toUpperCase()} history`);

    // the live price as the final point, so plans use the freshest rate
    const now = Date.now();
    const liveAsset = spot?.[asset.coingeckoId]?.[currency];
    const liveUsd = spot?.["usd-coin"]?.[currency];
    if (liveAsset) history.push([now, liveAsset]);
    if (liveUsd && usdChart) usdHistory.push([now, liveUsd]);
    else if (liveAsset && !usdChart) usdHistory.push([now, liveAsset]);

    const pegPrice = Number(spot?.[asset.coingeckoId]?.[asset.peg]);
    const deviation = pegPrice > 0 ? pegDeviation(pegPrice) : null;
    return NextResponse.json({
      currency,
      asset: asset.id,
      history,
      usdHistory,
      assetUsd: Number(spot?.[asset.coingeckoId]?.usd) || null,
      peg: { price: pegPrice || null, peg: asset.peg, deviation, warn: deviation !== null && deviation > PEG_WARN },
      currencies: availableCurrencies(supported).map((c) => c.code),
      spot,
      source: "CoinGecko API",
      plan: activePlan(),
      fetchedAt: now,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
