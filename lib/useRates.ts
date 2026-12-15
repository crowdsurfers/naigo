"use client";
import { useEffect, useState } from "react";
import type { RatePoint } from "./rates";
import type { AssetId } from "./assets";
import { isRetryable, readJson, retryDelay } from "./api";

/** What the page shows while rates are failing; we keep retrying in the background. */
export const RATES_RETRYING = "Couldn't load live rates — retrying…";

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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    setData((d) => (d && d.currency === currency && d.asset === asset ? d : null));
    const load = async () => {
      try {
        const r = await fetch(`/api/rates?currency=${encodeURIComponent(currency)}&asset=${encodeURIComponent(asset)}`);
        const j = await readJson<RatesData>(r, "live rates");
        if (!alive) return;
        failures = 0;
        setData(j);
        setError(null);
        timer = setTimeout(load, 5 * 60_000); // refresh
      } catch (e) {
        if (!alive) return;
        // keep any rates we already have on screen; say we're retrying, never show a raw parse error
        if (isRetryable(e)) {
          setError(RATES_RETRYING);
          timer = setTimeout(load, retryDelay(failures++));
        } else setError((e as Error).message);
      }
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [currency, asset]);
  return { data, error };
}
