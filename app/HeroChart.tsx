"use client";
// Hero story chart: what 100,000 of the local currency was worth in US dollars on each day of the last
// 12 months (live CoinGecko history), against the same money changed into USDC on day one (flat).
// Colours from the validated pair (dataviz): blue for the currency, lime for USDC; both labelled directly.
import { useEffect, useRef, useState } from "react";
import type { RatePoint } from "@/lib/rates";
import { fmt } from "@/lib/rates";

const C_CUR = "#4d8cf0";
const C_USDC = "#80ad10";
const AMOUNT = 100_000;
const DAY = 86_400_000;

const month = (ts: number) => new Date(ts).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const dayLabel = (ts: number) => new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const usd = (n: number) => `$${fmt(n, n < 100 ? 2 : 0)}`;

export function heroSeries(history: RatePoint[]) {
  const end = history[history.length - 1][0];
  const pts = history.filter((p) => p[0] >= end - 365 * DAY);
  const series = pts.map(([ts, rate]) => ({ ts, cur: AMOUNT / rate }));
  const start = series[0].cur;
  return { series, start, now: series[series.length - 1].cur, change: series[series.length - 1].cur / start - 1 };
}

export default function HeroChart({ history, name }: { history: RatePoint[]; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { series: s, start } = heroSeries(history);
  const H = w < 560 ? 210 : 300;
  const M = { top: 16, right: 8, bottom: 26, left: 8 };
  const iw = w - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const vals = s.map((d) => d.cur).concat(start);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.25 || hi * 0.05;
  const y0 = lo - pad, y1 = hi + pad;
  const x = (i: number) => M.left + (i / (s.length - 1)) * iw;
  const y = (v: number) => M.top + ih - ((v - y0) / (y1 - y0)) * ih;
  const line = s.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.cur).toFixed(1)}`).join("");
  const area = `${line}L${x(s.length - 1).toFixed(1)},${M.top + ih}L${x(0).toFixed(1)},${M.top + ih}Z`;
  const hd = hover !== null ? s[hover] : null;

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(s.length - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (s.length - 1)))));
  }

  return (
    <div ref={box} className="herochart">
      <svg width={w} height={H} role="img"
        aria-label={`${fmt(AMOUNT)} ${name} was worth ${usd(start)} a year ago and ${usd(s[s.length - 1].cur)} today; the same money in USDC stayed at ${usd(start)}.`}>
        <path d={area} fill={C_CUR} fillOpacity={0.14} />
        <line x1={M.left} x2={M.left + iw} y1={y(start)} y2={y(start)} stroke={C_USDC} strokeWidth={2.5} />
        <path key={line.length} className="draw" pathLength={1} d={line} fill="none" stroke={C_CUR} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(s.length - 1)} cy={y(s[s.length - 1].cur)} r={5} fill={C_CUR} stroke="var(--bg)" strokeWidth={2} />
        <text x={M.left} y={H - 6} className="axis">{month(s[0].ts)}</text>
        <text x={M.left + iw} y={H - 6} textAnchor="end" className="axis">today</text>
        {hd && hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + ih} stroke="var(--text)" strokeOpacity={0.45} strokeDasharray="3 4" />
            <circle cx={x(hover)} cy={y(hd.cur)} r={5} fill={C_CUR} stroke="var(--bg)" strokeWidth={2} />
            <circle cx={x(hover)} cy={y(start)} r={4} fill={C_USDC} stroke="var(--bg)" strokeWidth={2} />
          </g>
        )}
        <rect x={M.left} y={M.top} width={iw} height={ih} fill="transparent" style={{ touchAction: "pan-y" }}
          onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hd && hover !== null && (
        <div className="tip small" style={{ left: x(hover) < w / 2 ? x(hover) + 14 : Math.max(0, x(hover) - 14 - 180), top: 4 }}>
          <b>{dayLabel(hd.ts)}</b>
          <span><i style={{ background: C_CUR }} /> In {name}: {usd(hd.cur)}</span>
          <span><i style={{ background: C_USDC }} /> In USDC: {usd(start)}</span>
        </div>
      )}
    </div>
  );
}

export { C_CUR, C_USDC, AMOUNT };
