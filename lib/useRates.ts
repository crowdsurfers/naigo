"use client";
import { useEffect, useState } from "react";
import type { RatePoint } from "./rates";
import type { AssetId } from "./assets";

export interface RatesData {
  currency: string;
  asset: AssetId;
  history: RatePoint[]; // <currency> per 1 <asset>
  usdHistory: RatePoint[]; // <currency> per US dollar (usd-coin)
  assetUsd: number | null; // USD price of the asset today
  peg: { price: number | null; peg: "usd" | "eur"; deviation: number | null; warn: boolean };
  currencies: string[]; // local currencies on offer
  spot: Record<string, Record<string, number>>;
  fetchedAt: number;
}

/** Live rates for a local currency and a stablecoin, via the server-side CoinGecko proxy. */
export function useRates(currency = "ngn", asset: AssetId = "USDC") {
  const [data, setData] = useState<RatesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setData((d) => (d && d.currency === currency && d.asset === asset ? d : null));
    const load = () =>
      fetch(`/api/rates?currency=${encodeURIComponent(currency)}&asset=${encodeURIComponent(asset)}`)
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok) throw new Error(j.error ?? "Could not load rates");
          if (alive) {
            setData(j);
            setError(null);
          }
        })
        .catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [currency, asset]);
  return { data, error };
}
