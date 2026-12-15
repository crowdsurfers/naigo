"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { CLUSTER, explorerTx } from "@/lib/config";
import { readJson } from "@/lib/api";
import { currencyInfo } from "@/lib/currencies";
import { useTicker } from "@/lib/useTicker";

// Wallet button must only render in the browser
export const WalletButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 256 256" aria-hidden>
      <rect width="256" height="256" rx="64" fill="#c6f432" />
      <path d="M80 186V118a48 48 0 0 1 96 0v68" fill="none" stroke="#0d1200" strokeWidth="30" strokeLinecap="round" />
      <circle cx="176" cy="72" r="15" fill="#0d1200" />
    </svg>
  );
}

export function Header() {
  return (
    <header className="header">
      <Link href="/" className="brand"><Logo /> Naigo</Link>
      <div className="row">
        {CLUSTER === "devnet" && <span className="netpill">devnet</span>}
        <WalletButton />
      </div>
    </header>
  );
}

// ---------- motion helpers (all respect prefers-reduced-motion) ----------

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** A number that counts up from 0 (or its previous value) when it appears or changes. */
export function CountUp({ value, format, ms = 600 }: { value: number; format: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useIsoLayoutEffect(() => {
    if (!Number.isFinite(value) || reducedMotion()) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3); // ease-out cubic
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    setShown(a);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      from.current = value;
    };
  }, [value, ms]);
  return <span className="num">{format(shown)}</span>;
}

/** Circular progress (0..1) that sweeps in on mount. */
export function Ring({ value, size = 120, stroke = 10, children, overlay }: { value: number; size?: number; stroke?: number; children?: React.ReactNode; overlay?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value || 0));
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setDrawn(v));
    return () => cancelAnimationFrame(id);
  }, [v]);
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={`${Math.round(v * 100)}% saved`}>
      <svg width={size} height={size}>
        <circle className="track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle
          className="prog" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - drawn)} style={{ opacity: v > 0 ? 1 : 0 }}
        />
      </svg>
      <div className="center">{children}</div>
      {overlay}
    </div>
  );
}

export const prefersReducedMotion = reducedMotion;

/** Smooth-scrolls to an element (instantly under reduced motion). */
export function scrollToEl(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}

export function Check() {
  return (
    <svg className="checkmark" width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
    </svg>
  );
}

/** A short "done" state for buttons: flash() turns it on for `ms`. */
export function useFlash(ms = 1400): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  return [
    on,
    () => {
      setOn(true);
      if (t.current) clearTimeout(t.current);
      t.current = setTimeout(() => setOn(false), ms);
    },
  ];
}

/**
 * A short burst from the progress ring: lime coins/sparks flying out on a deposit ("in"),
 * a few muted ones settling inward on a withdrawal ("out"). Replays when `n` changes. Hidden under reduced motion.
 */
export function Burst({ n, kind }: { n: number; kind: "in" | "out" }) {
  if (!n) return null;
  const count = kind === "in" ? 12 : 6;
  return (
    <span key={n} className={`burst ${kind}`} aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (n % 3) * 0.4;
        const d = kind === "in" ? 70 + (i % 3) * 16 : 46;
        return (
          <i key={i} className={i % 3 === 0 ? "coin" : undefined}
            style={{ "--dx": `${Math.cos(a) * d}px`, "--dy": `${Math.sin(a) * d}px`, animationDelay: `${(i % 4) * 25}ms` } as React.CSSProperties} />
        );
      })}
    </span>
  );
}

export function Dots() {
  return <span className="dots" aria-hidden><i /><i /><i /></span>;
}

/** Stat card: small muted label, big bold number, optional small coloured change. */
export function Stat({ label, value, change, tone, hint }: { label: string; value: React.ReactNode; change?: React.ReactNode; tone?: "up" | "down"; hint?: React.ReactNode }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <b>{value}</b>
      {change && <span className={`change ${tone ?? ""}`}>{tone === "up" ? "▲" : tone === "down" ? "▼" : null} {change}</span>}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function Callout({ title, children, kind = "warn" }: { title?: React.ReactNode; children: React.ReactNode; kind?: "warn" | "info" }) {
  return (
    <div className={`callout ${kind === "info" ? "info" : ""}`} role={kind === "warn" ? "note" : undefined}>
      <span className="icon" aria-hidden>{kind === "warn" ? "!" : "i"}</span>
      <div className="small">{title && <b className="title">{title}</b>}{children}</div>
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="bar">
      <div className="fill" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function DataBadge() {
  return (
    <p className="databadge">
      Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Coingecko API</a>
    </p>
  );
}

/** Devnet only: asks /api/faucet for 50 Test USDC for the connected wallet. */
export function FaucetButton({ onDone }: { onDone?: () => void }) {
  const { publicKey } = useWallet();
  const [busy, setBusy] = useState(false);
  const [done, flashDone] = useFlash();
  const [msg, setMsg] = useState<React.ReactNode>(null);
  if (CLUSTER !== "devnet" || !publicKey) return null;
  const addr = publicKey.toBase58();

  async function get() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: addr }),
      });
      const j = await readJson<{ amount: number; signature: string }>(res, "test USDC from the faucet");
      flashDone();
      setMsg(<>{j.amount} test USDC moved to your wallet ({addr.slice(0, 4)}…{addr.slice(-4)}). <a href={explorerTx(j.signature)} target="_blank" rel="noreferrer">View transaction</a></>);
      onDone?.();
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="action">
      <button className={`ghost ${done ? "is-done" : ""}`} disabled={busy} onClick={get}>{busy ? <><Spinner /> Minting</> : done ? <><Check /> Received</> : "Get 50 test USDC"}</button>
      <span className="muted tiny">Devnet test money — not real</span>
      {msg && <p className="small" style={{ margin: 0 }}>{msg}</p>}
    </div>
  );
}

/**
 * Local-currency picker: a listbox in our design (code, name, 1-year change vs the dollar from the ticker).
 * Keyboard: ↑/↓, Home/End, letters jump, Enter/Space picks, Esc/Tab closes. Falls back to the native
 * <select> until the ticker data is there (or if there's only one option).
 */
export function CurrencySelect({ value, options, onChange, label = "Your currency" }: { value: string; options: string[]; onChange: (c: string) => void; label?: string }) {
  const { data: ticker } = useTicker();
  // while a currency's rates reload, `options` is briefly empty: use the ticker's list so the picker stays put
  const list = options.length ? options : ticker?.items.length ? ticker.items.map((i) => i.code) : [value];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const lb = useRef<HTMLUListElement>(null);
  const uid = useId();

  // close on a click or tap outside
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    lb.current?.focus();
    document.getElementById(`${uid}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, uid]);

  if (!ticker || list.length < 2) {
    return (
      <label className="inline">
        {label && <span className="small">{label}</span>}
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label || "Your currency"}>
          {list.map((c) => (
            <option key={c} value={c}>{c.toUpperCase()} — {currencyInfo(c).label}</option>
          ))}
        </select>
      </label>
    );
  }

  const change = (c: string) => ticker.items.find((i) => i.code === c)?.change1y ?? null;
  const show = () => { setActive(Math.max(0, list.indexOf(value))); setOpen(true); };
  const pick = (i: number) => { onChange(list[i]); setOpen(false); btn.current?.focus(); };
  function onListKey(e: React.KeyboardEvent) {
    const last = list.length - 1;
    if (e.key === "ArrowDown") setActive((a) => Math.min(last, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape") { setOpen(false); btn.current?.focus(); }
    else if (e.key === "Tab") { setOpen(false); return; }
    else if (/^[a-z]$/i.test(e.key)) {
      const k = e.key.toLowerCase();
      const from = list.findIndex((c, i) => i > active && c.startsWith(k));
      const i = from >= 0 ? from : list.findIndex((c) => c.startsWith(k));
      if (i >= 0) setActive(i);
    } else return;
    e.preventDefault();
  }

  return (
    <div className="inline curpick" ref={wrap}>
      {label && <span className="small" id={`${uid}-label`}>{label}</span>}
      <button
        ref={btn}
        type="button"
        className="curbtn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={label ? `${uid}-label ${uid}-btn` : undefined}
        aria-label={label ? undefined : `Your currency: ${currencyInfo(value).label}`}
        id={`${uid}-btn`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); } }}
      >
        <b>{value.toUpperCase()}</b> <span className="muted">{currencyInfo(value).label}</span>
        <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <ul ref={lb} className="curlist" role="listbox" tabIndex={-1} aria-label={label || "Your currency"} aria-activedescendant={`${uid}-${active}`} onKeyDown={onListKey}>
          <li className="curhead" role="presentation"><span>Currency</span><span>1 year vs $</span></li>
          {list.map((c, i) => {
            const ch = change(c);
            return (
              <li
                key={c}
                id={`${uid}-${i}`}
                role="option"
                aria-selected={c === value}
                className={i === active ? "active" : undefined}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(i)}
              >
                <b>{c.toUpperCase()}</b>
                <span className="muted">{currencyInfo(c).label}</span>
                {ch === null ? <span className="muted num">—</span>
                  : <span className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "▲" : "▼"} {Math.abs(ch * 100).toFixed(1)}%</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function PegWarning({ text }: { text: string | null }) {
  return text ? <Callout title="Stablecoin off its peg">{text}</Callout> : null;
}
