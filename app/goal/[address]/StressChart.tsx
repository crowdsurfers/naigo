"use client";
// 90-day goal stress test: coverage of this goal by the wallet's current holdings, day by day,
// vs the same value held in the goal's stablecoin. Plain SVG; colours validated for the dark card (dataviz skill).
// Smooth monotone curves (never overshoot the data), gradient area under the wallet line.
import { useEffect, useId, useRef, useState } from "react";
import { fmtPct, niceTicks, type StressResult } from "@/lib/readiness";

const C_WALLET = "#4d8cf0"; // validated on #131513 with C_USDC: band, chroma, CVD ΔE 29.7, contrast all pass
const C_USDC = "#80ad10"; // the stablecoin line: lime family, darkened into the dark-mode lightness band
const H = 250;

/** Monotone cubic (Fritsch–Carlson) path through points: smooth, no overshoot. */
function smooth(pts: [number, number][]) {
  const n = pts.length;
  if (n < 3) return pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const dx: number[] = [], m: number[] = [], t: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1); }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = dx[i] / 3;
    d += `C${(x0 + h).toFixed(1)},${(y0 + t[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - t[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}
const M0 = { top: 14, right: 74, bottom: 26 };

const day = (ts: number) => new Date(ts).toLocaleDateString("en-NG", { day: "numeric", month: "short", timeZone: "UTC" });
const pct = fmtPct;

export function stressSentence(r: StressResult, asset = "USDC") {
  return `On ${day(r.worstWallet.ts)} your wallet covered only ${pct(r.worstWallet.wallet)}; in ${asset} it never fell below ${pct(r.worstUsdc.usdc)}.`;
}

export default function StressChart({ result, asset = "USDC" }: { result: StressResult; asset?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320); // start narrow so the box never stretches before measuring
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const s = result.series;
  const maxV = Math.max(1.1, ...s.map((d) => Math.max(d.wallet, d.usdc))) * 1.05;
  // ~4 recessive gridlines at round percentages, whatever the scale
  const ticks = niceTicks(maxV);
  // left margin fits the widest tick label (~6.5 px per character at 11 px)
  const M = { ...M0, left: 12 + Math.ceil(Math.max(...ticks.map((v) => fmtPct(v).length)) * 6.5) };
  const iw = w - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const x = (i: number) => M.left + (s.length === 1 ? 0 : (i / (s.length - 1)) * iw);
  const y = (v: number) => M.top + ih - (v / maxV) * ih;
  const path = (k: "wallet" | "usdc") => smooth(s.map((d, i) => [x(i), y(d[k])]));
  const area = `${path("wallet")}L${x(s.length - 1).toFixed(1)},${y(0).toFixed(1)}L${x(0).toFixed(1)},${y(0).toFixed(1)}Z`;

  const n = s.length - 1;
  const xTicks = iw < 320 ? [0, Math.floor(n / 2), n] : [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n];

  const iWorstW = s.indexOf(result.worstWallet);
  const iWorstU = s.indexOf(result.worstUsdc);
  const last = s[s.length - 1];
  // keep the two end labels from colliding
  let yW = y(last.wallet);
  let yU = y(last.usdc);
  if (Math.abs(yW - yU) < 14) {
    const mid = (yW + yU) / 2;
    [yW, yU] = last.wallet >= last.usdc ? [mid - 7, mid + 7] : [mid + 7, mid - 7];
  }

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - rect.left) / rect.width) * (s.length - 1));
    setHover(Math.min(s.length - 1, Math.max(0, i)));
  }
  const hd = hover !== null ? s[hover] : null;

  return (
    <div className="stress">
      <div className="legend small">
        <span><i style={{ background: C_WALLET }} /> Your wallet as it is today</span>
        <span><i style={{ background: C_USDC }} /> Same value held in {asset}</span>
        <span><i className="dash" /> Goal (100%)</span>
      </div>
      <div ref={box} className="chartbox">
        <svg width={w} height={H} role="img" aria-label={`Goal stress test over ${s.length} days. ${stressSentence(result)}`}>
          <defs>
            <linearGradient id={`area-${gid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={C_WALLET} stopOpacity={0.32} />
              <stop offset="1" stopColor={C_WALLET} stopOpacity={0} />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={M.left} x2={M.left + iw} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.06)" strokeWidth={1} />
              <text x={M.left - 6} y={y(v) + 4} textAnchor="end" className="axis">{pct(v)}</text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === s.length - 1 ? "end" : "middle"} className="axis">{day(s[i].ts)}</text>
          ))}
          <path d={area} fill={`url(#area-${gid})`} />
          <line x1={M.left} x2={M.left + iw} y1={y(1)} y2={y(1)} stroke="var(--text)" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="6 5" />
          <text x={M.left + 4} y={y(1) - 6} className="axis">goal 100%</text>

          <path d={path("usdc")} fill="none" stroke={C_USDC} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <path d={path("wallet")} fill="none" stroke={C_WALLET} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

          {/* worst days, ringed in the card colour so they sit cleanly on the lines */}
          <circle cx={x(iWorstU)} cy={y(result.worstUsdc.usdc)} r={5} fill={C_USDC} stroke="var(--card)" strokeWidth={2} />
          <circle cx={x(iWorstW)} cy={y(result.worstWallet.wallet)} r={5} fill={C_WALLET} stroke="var(--card)" strokeWidth={2} />
          <text x={x(iWorstW)} y={y(result.worstWallet.wallet) + 18} textAnchor={iWorstW > s.length * 0.8 ? "end" : iWorstW < s.length * 0.2 ? "start" : "middle"} className="label">
            worst {pct(result.worstWallet.wallet)}
          </text>

          {/* direct labels at the line ends */}
          <text x={M.left + iw + 6} y={yW + 4} className="label">{pct(last.wallet)} wallet</text>
          <text x={M.left + iw + 6} y={yU + 4} className="label">{pct(last.usdc)} {asset}</text>

          {hd && hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + ih} stroke="var(--text)" strokeOpacity={0.5} strokeWidth={1} strokeDasharray="3 4" />
              <circle cx={x(hover)} cy={y(hd.usdc)} r={5} fill={C_USDC} stroke="var(--card)" strokeWidth={2} />
              <circle cx={x(hover)} cy={y(hd.wallet)} r={11} fill={C_WALLET} opacity={0.22} />
              <circle cx={x(hover)} cy={y(hd.wallet)} r={5.5} fill={C_WALLET} stroke="var(--card)" strokeWidth={2} />
            </g>
          )}
          <rect
            x={M.left} y={M.top} width={iw} height={ih} fill="transparent"
            onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}
            style={{ touchAction: "pan-y" }}
          />
        </svg>
        {hd && hover !== null && (
          <div className="tip small" style={{ left: x(hover) < w / 2 ? x(hover) + 14 : Math.max(0, x(hover) - 14 - 170), top: 4 }}>
            <b>{day(hd.ts)}</b>
            <span><i style={{ background: C_WALLET }} /> Wallet {pct(hd.wallet)}</span>
            <span><i style={{ background: C_USDC }} /> {asset} {pct(hd.usdc)}</span>
          </div>
        )}
      </div>
      <details className="small">
        <summary>Show as table</summary>
        <div className="tablewrap"><table className="holdings">
          <thead><tr><th>Day</th><th>Wallet as it is</th><th>Held in {asset}</th></tr></thead>
          <tbody>
            {[...s].reverse().map((d) => (
              <tr key={d.ts}><td>{day(d.ts)}</td><td>{pct(d.wallet)}</td><td>{pct(d.usdc)}</td></tr>
            ))}
          </tbody>
        </table></div>
      </details>
    </div>
  );
}
