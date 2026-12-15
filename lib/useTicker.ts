"use client";
import { useEffect, useState } from "react";

export interface TickerItem {
  code: string;
  spot: number; // cur per 1 USDC today
  eurcSpot: number | null; // cur per 1 EURC today
  change1y: number | null; // the currency's value in dollars vs a year ago
}
export interface TickerData {
  items: TickerItem[];
  usdc: number | null;
  since: number;
  fetchedAt: number;
}

// One request per page load, shared by every component that asks (the server caches 10 minutes).
let pending: Promise<TickerData> | null = null;
let cached: TickerData | null = null;

function load(): Promise<TickerData> {
  if (!pending) {
    pending = fetch("/api/ticker")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Could not load the ticker");
        cached = j;
        return j as TickerData;
      })
      .catch((e) => {
        pending = null; // allow a retry on the next mount
        throw e;
      });
  }
  return pending;
}

export function useTicker() {
  const [data, setData] = useState<TickerData | null>(cached);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load().then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);
  return { data, error };
}

/** The currency picked anywhere (hero picker or a ticker item) is shared through this event + localStorage. */
export const CUR_KEY = "naira-goals.currency";
export const CUR_EVENT = "naigo:currency";
export function pickCurrency(code: string) {
  localStorage.setItem(CUR_KEY, code);
  window.dispatchEvent(new CustomEvent(CUR_EVENT, { detail: code }));
}
