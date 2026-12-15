"use client";
// "Check a wallet against this goal": reads any wallet's MAINNET holdings (read-only) through
// /api/wallet-check, then scores them against what this goal still needs (lib/readiness.ts).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { fmt, type GoalMode, type RatePoint } from "@/lib/rates";
import { assessReadiness, fmtCoverage, fmtPct as pct, stressMessage, stressTest, type PricedHolding } from "@/lib/readiness";
import { CLUSTER } from "@/lib/config";
import { readJson } from "@/lib/api";
import { fmtMoney, fmtMoneyShort } from "@/lib/currencies";
import type { AssetId } from "@/lib/assets";
import { assetLabel } from "@/lib/goalText";
import StressChart, { stressSentence } from "./StressChart";
import HowWeCalculate from "../../HowWeCalculate";
import { Callout, CountUp, Dots, Spinner } from "../../ui";

interface Excluded {
  mint: string;
  symbol: string | null;
  amount: number;
  valueUsd: number | null;
  reason: string;
}
interface CheckData {
  address: string;
  holdings: PricedHolding[];
  excluded: Excluded[];
  fetchedAt: number;
  note?: string | null;
  missingHistory?: number;
}

const CLIENT_TIMEOUT_MS = 25_000; // server gives up at ~18 s; this is the backstop
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function WalletCheck({
  remaining,
  localPerAsset,
  usdPerAsset,
  assetHistory,
  usdHistory,
  cur,
  asset,
  mode,
  onLockIn,
  autoCheck,
  id = "wallet-check",
  heading = "Is a wallet ready for this goal?",
  intro = "Could these holdings pay what the goal still needs, today and after a bad week? Nothing is signed.",
  fields,
  checkLabel = "Check wallet",
  canCheck = true,
  action,
}: {
  remaining: number; // what the goal still needs, in its stablecoin
  localPerAsset: number; // today's local-currency price of 1 unit of the stablecoin
  usdPerAsset: number; // today's USD price of 1 unit of the stablecoin
  assetHistory: RatePoint[]; // local per asset, daily
  usdHistory: RatePoint[]; // local per USD, daily
  cur: string;
  asset: AssetId;
  mode: GoalMode;
  onLockIn?: (amount: number) => void; // goal page: "Lock it in" pre-fills the deposit
  autoCheck?: string; // check this address as soon as the component mounts
  // Home page ("Can your wallet cover it?") reuses everything below with its own inputs and action.
  id?: string;
  heading?: string;
  intro?: string;
  fields?: ReactNode; // extra inputs between the address and the button
  checkLabel?: string;
  canCheck?: boolean; // e.g. false until an amount is entered
  action?: ReactNode; // replaces "Lock it in" under the results
}) {
  const { publicKey } = useWallet();
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<CheckData | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [stage, setStage] = useState<string | null>(null);

  useEffect(() => {
    if (publicKey && !addr) setAddr(publicKey.toBase58());
  }, [publicKey, addr]);
  useEffect(() => {
    if (autoCheck) { setAddr(autoCheck); check(autoCheck); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheck]);

  async function check(a = addr.trim()) {
    try {
      new PublicKey(a);
    } catch {
      return setErr("That doesn't look like a Solana address.");
    }
    setBusy(true);
    setErr(null);
    setData(null);
    setStage("Starting…");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT_MS);
    try {
      const res = await fetch(`/api/wallet-check?address=${encodeURIComponent(a)}`, { signal: ctrl.signal });
      if (!res.ok || !res.body) {
        await readJson(res, "the wallet check"); // throws a friendly error
        throw new Error("The wallet check got an empty reply from the server. Try again.");
      }
      // newline-delimited JSON: progress lines, then a result or an error
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        done = chunk.done;
        buf += dec.decode(chunk.value ?? new Uint8Array(), { stream: !done });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          let m: any;
          try {
            m = JSON.parse(line);
          } catch {
            throw new Error("The wallet check got an unexpected reply from the server. Try again.");
          }
          if (m.type === "progress") setStage(m.stage);
          else if (m.type === "error") throw new Error(m.error);
          else if (m.type === "result") setData(m);
        }
      }
    } catch (e) {
      setErr(
        (e as Error).name === "AbortError"
          ? "The check took longer than 20 seconds and was stopped. Try again — results are cached, so a second try is usually quick."
          : (e as Error).message,
      );
    } finally {
      clearTimeout(timer);
      setBusy(false);
      setStage(null);
    }
  }

  const localPerUsd = localPerAsset / usdPerAsset;
  const sym = assetLabel(asset, CLUSTER);
  const r = useMemo(
    () => (data ? assessReadiness(data.holdings, remaining * usdPerAsset, usdPerAsset) : null),
    [data, remaining, usdPerAsset],
  );
  const ngn = (usd: number) => fmtMoney(cur, usd * localPerUsd);
  const ngnShort = (usd: number) => fmtMoneyShort(cur, usd * localPerUsd);
  const stress = useMemo(
    () =>
      data
        ? stressTest({ holdings: data.holdings, assetHistory, usdHistory, assetUsd: usdPerAsset, mode, remaining, days: 90 })
        : null,
    [data, assetHistory, usdHistory, usdPerAsset, mode, remaining],
  );
  const stressMsg = r ? stressMessage(r, stress, (st) => stressSentence(st, asset)) : null;

  const excludedByReason = useMemo(() => {
    const m = new Map<string, Excluded[]>();
    for (const e of data?.excluded ?? []) m.set(e.reason, [...(m.get(e.reason) ?? []), e]);
    return [...m.entries()];
  }, [data]);

  return (
    <section className="card" id={id}>
      <div className="row between" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{heading}</h2>
        <span className="pill accent">Solana mainnet · read-only</span>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>{intro}</p>
      {fields ? (
        // home layout: address, then the goal's own fields, then the button
        <>
          <div className="field">
            <label htmlFor={`${id}-addr`}>Wallet address</label>
            <input id={`${id}-addr`} value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="e.g. paste any Solana wallet address" spellCheck={false} autoComplete="off" />
          </div>
          {fields}
          <div className="row">
            <button disabled={busy || !addr.trim() || !canCheck} onClick={() => check()}>{busy ? <><Spinner /> Checking</> : checkLabel}</button>
            {publicKey && addr !== publicKey.toBase58() && (
              <button className="ghost" onClick={() => setAddr(publicKey.toBase58())}>Use my wallet</button>
            )}
          </div>
        </>
      ) : (
        <div className="row">
          <input className="grow" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Paste any Solana wallet address" spellCheck={false} aria-label="Solana wallet address" />
          <button disabled={busy || !addr.trim() || !canCheck} onClick={() => check()}>{busy ? <><Spinner /> Checking</> : checkLabel}</button>
          {publicKey && addr !== publicKey.toBase58() && (
            <button className="ghost" onClick={() => { setAddr(publicKey.toBase58()); check(publicKey.toBase58()); }}>Use my wallet</button>
          )}
        </div>
      )}
      {busy && (
        <div className="loading small" aria-live="polite" style={{ marginTop: 14 }}>
          <Dots /> <span>{stage ?? "Checking"}</span> <span className="muted tiny">up to 20 s</span>
        </div>
      )}
      {err && <p className="error">{err}</p>}

      {data && r && (
        <div className="check">
          {r.coverageToday === null ? (
            <Callout kind="info">This goal is already fully funded — nothing more needed.</Callout>
          ) : (
            <>
              <div className="coverage">
                <div className={`covcard ${r.coverageToday >= 1 ? "" : "short"}`}>
                  <span className="label muted small">Today</span>
                  <Coverage x={r.coverageToday} />
                  <span className="detail">Wallet {ngn(r.totalUsd)} · goal still needs {ngn(r.needUsd)}</span>
                </div>
                <div className={`covcard ${r.coverageBadWeek! >= 1 ? "" : "short"}`}>
                  <span className="label muted small">After a bad week</span>
                  <Coverage x={r.coverageBadWeek!} badWhenShort />
                  <span className="detail">Wallet {ngn(r.safeUsd)} · if every holding has a 1-in-6 bad week</span>
                </div>
              </div>
              <p className="small" style={{ margin: 0 }}>
                {r.coverageToday === 0
                  ? "This wallet holds nothing we could price."
                  : r.coverageBadWeek! >= 1
                    ? "This wallet could cover the goal even after a bad week."
                    : r.coverageToday >= 1
                      ? "This wallet covers the goal today, but a bad week could leave it short."
                      : `This wallet covers ${pct(r.coverageToday)} of what the goal still needs.`}
                {r.biggestRisks.length > 0 && (
                  <> Most of the risk is in{" "}
                    {r.biggestRisks.map((x, i) => (
                      <span key={x.mint}>{i > 0 && (i === r.biggestRisks.length - 1 ? " and " : ", ")}<b>{x.symbol}</b> ({x.noHistory ? "too new to judge" : `${pct(-x.weeklyDrop)} in a bad week`})</span>
                    ))}.
                  </>
                )}
              </p>
              {r.concentration && (
                <div className="slide-in">
                <Callout title={`${pct(r.concentration.share)} of this wallet is one token`}>
                  <b>{r.concentration.symbol}</b> — one bad week in a single token moves your whole goal.
                </Callout>
                </div>
              )}
            </>
          )}

          {stressMsg && (
            <div className="stack">
              <h3>The last 90 days</h3>
              {stressMsg.kind !== "too-small" && stressMsg.kind !== "always-covered" && (
                <p className="muted small" style={{ margin: 0 }}>
                  How much of this goal the wallet&apos;s <b>current</b> holdings would have covered each day, vs the same value kept in {asset}.
                </p>
              )}
              <Callout kind="info">{stressMsg.text}</Callout>
              {stress && stressMsg.kind !== "too-small" && stressMsg.kind !== "always-covered" && <StressChart result={stress} asset={asset} />}
            </div>
          )}

          {action}
          {!action && onLockIn && r.lockInUsdc > 0 && (
            <div className="action">
              {CLUSTER === "devnet" ? (
                <>
                  <button className="cta" onClick={() => onLockIn(r.lockInUsdc)}>Lock it in (devnet test): move {fmt(r.lockInUsdc, 2)} test {asset} into this goal</button>
                  <span className="muted tiny">The check reads real mainnet holdings; this deposit uses devnet test money.</span>
                </>
              ) : (
                <>
                  <button className="cta" onClick={() => onLockIn(r.lockInUsdc)}>Lock it in: move {fmt(r.lockInUsdc, 2)} {sym} into this goal</button>
                  <span className="muted tiny">
                    Opens the deposit form with this amount. You&apos;ll need that much {sym} in the connected wallet.
                  </span>
                </>
              )}
            </div>
          )}

          <details className="small">
            <summary>Holdings ({r.holdings.length}){data.excluded.length > 0 && ` · ${data.excluded.length} excluded as spam, dust or unsellable`}</summary>
            <div className="stack" style={{ marginTop: 12 }}>
              {data.note && <p className="muted small" style={{ margin: 0 }}>{data.note}</p>}
              {!!data.missingHistory && (
                <p className="muted tiny" style={{ margin: 0 }}>
                  Price history for {data.missingHistory} holding{data.missingHistory === 1 ? "" : "s"} didn&apos;t load in time; counted as 0 after a bad week.
                </p>
              )}
              <div className="tablewrap"><table className="holdings">
                <thead>
                  <tr><th>Token</th><th>Value</th><th>Bad week</th><th>Safe value</th></tr>
                </thead>
                <tbody>
                  {(showAll ? r.holdings : r.holdings.slice(0, 8)).map((h) => (
                    <tr key={h.mint}>
                      <td>{h.symbol}</td>
                      <td>{ngnShort(h.valueUsd)}</td>
                      <td className={h.weeklyDrop > 0.15 ? "bad" : "muted"}>{h.noHistory ? "no history" : pct(-h.weeklyDrop)}</td>
                      <td>{ngnShort(h.safeUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              {r.holdings.length > 8 && (
                <div><button className="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${r.holdings.length}`}</button></div>
              )}
              {r.holdings.length === 0 && <p className="muted small">No priced holdings found in this wallet.</p>}
              {data.excluded.length > 0 && (
                <ul style={{ margin: 0 }}>
                  {excludedByReason.map(([reason, list]) => (
                    <li key={reason}>
                      <b>{list.length}</b> {reason}
                      <span className="muted"> — {list.slice(0, 12).map((e) => e.symbol ?? short(e.mint)).join(", ")}{list.length > 12 ? "…" : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
          <p className="muted tiny" style={{ margin: 0 }}>
            Wallet {short(data.address)} on Solana mainnet · bad week = each token&apos;s 1σ weekly move from 90 days of daily prices ·
            prices and history from CoinGecko, checked {new Date(data.fetchedAt).toLocaleTimeString("en-GB")}
          </p>
        </div>
      )}
      <HowWeCalculate part="readiness" />
    </section>
  );
}

/** Splits fmtCoverage's text into a big figure and a small status line ("2.5× the goal" / "✓ Fully covered"). */
function Coverage({ x, badWhenShort }: { x: number; badWhenShort?: boolean }) {
  const c = fmtCoverage(x);
  const [status] = c.full ? c.text.split(" — ") : [""];
  // the figure counts up from 0 to the real coverage, formatted by the same rules at every step
  const figure = (v: number) => {
    const t = fmtCoverage(v);
    return t.full ? t.text.split(" — ")[1] ?? t.text : t.text.replace(/ covered$/, "");
  };
  return (
    <>
      <span className={`big ${c.full ? "good" : badWhenShort ? "bad" : ""}`}><CountUp value={x} format={figure} /></span>
      <span className={`small ${c.full ? "good" : "muted"}`} style={{ position: "relative", fontWeight: 600 }}>{c.full ? status : "covered"}</span>
    </>
  );
}
