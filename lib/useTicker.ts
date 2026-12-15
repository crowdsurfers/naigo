"use client";
import { useEffect, useState } from "react";
import { readJson, retryDelay } from "./api";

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
        const j = await readJson<TickerData>(r, "the ticker");
        cached = j;
        return j;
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const attempt = () =>
      load()
        .then((d) => { if (alive) { setData(d); setError(null); } })
        .catch((e) => {
          if (!alive) return;
          setError((e as Error).message);
          timer = setTimeout(attempt, retryDelay(failures++)); // keep trying; the tape hides meanwhile
        });
    attempt();
    return () => {
      alive = false;
      clearTimeout(timer);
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
