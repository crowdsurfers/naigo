"use client";
// Live ticker tape under the top bar: every offered currency's 1-year change against the US dollar,
// plus USDC's own price. Scrolls forever, pauses on hover/focus, sits still with reduced motion.
// Tapping a currency switches the hero to it.
import { useTicker, pickCurrency } from "@/lib/useTicker";
import { currencyInfo } from "@/lib/currencies";

export default function Ticker() {
  const { data, error } = useTicker();
  if (error && !data) return null;
  if (!data) return <div className="ticker" aria-hidden><div className="ticker-track" /></div>;

  const items = (copy: boolean) => (
    <>
      <span className="tick lead">1 year vs the dollar</span>
      {data.usdc !== null && (
        <span className="tick"><b>USDC</b> <span className="num">${data.usdc.toFixed(2)}</span></span>
      )}
      {data.items.map((i) => (
        <button key={i.code} className="tick" tabIndex={copy ? -1 : undefined} onClick={() => pickCurrency(i.code)} title={`Show the ${currencyInfo(i.code).label}`}>
          <b>{i.code.toUpperCase()}</b>{" "}
          {i.change1y === null ? (
            <span className="muted">—</span>
          ) : (
            <span className={`num ${i.change1y >= 0 ? "up" : "down"}`}>
              {i.change1y >= 0 ? "▲" : "▼"} {Math.abs(i.change1y * 100).toFixed(1)}%
            </span>
          )}
        </button>
      ))}
    </>
  );

  return (
    <div className="ticker" role="region" aria-label="Each currency's change against the US dollar over the last year (CoinGecko)">
      <div className="ticker-track">
        <div className="ticker-run">{items(false)}</div>
        <div className="ticker-run" aria-hidden>{items(true)}</div>
      </div>
    </div>
  );
}
