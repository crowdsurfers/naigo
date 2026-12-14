"use client";
import { useEffect, useState } from "react";
import type { RatePoint } from "./rates";

export interface RatesData {
  history: RatePoint[];
  spot: Record<string, { ngn?: number; usd?: number; ngn_24h_change?: number; last_updated_at?: number }>;
  fetchedAt: number;
}

export function useRates() {
  const [data, setData] = useState<RatesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/rates")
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
  }, []);
  return { data, error };
}
