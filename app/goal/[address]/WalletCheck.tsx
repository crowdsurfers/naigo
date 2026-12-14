"use client";
// "Check a wallet against this goal": reads any wallet's MAINNET holdings (read-only) through
// /api/wallet-check, then scores them against what this goal still needs (lib/readiness.ts).
import { useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { fmt, type GoalMode, type RatePoint } from "@/lib/rates";
import { assessReadiness, stressTest, type PricedHolding } from "@/lib/readiness";
import StressChart, { stressSentence } from "./StressChart";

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
}

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function WalletCheck({
  remainingUsdc,
  ngnPerUsdc,
  usdPerUsdc,
  ngnHistory,
  mode,
  onLockIn,
  autoCheck,
}: {
  remainingUsdc: number;
  ngnPerUsdc: number;
  usdPerUsdc: number;
  ngnHistory: RatePoint[];
  mode: GoalMode;
  onLockIn: (usdc: number) => void;
  autoCheck?: string; // check this address as soon as the component mounts
}) {
  const { publicKey } = useWallet();
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<CheckData | null>(null);
  const [showAll, setShowAll] = useState(false);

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
    try {
      const res = await fetch(`/api/wallet-check?address=${encodeURIComponent(a)}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `Check failed (${res.status})`);
      setData(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ngnPerUsd = ngnPerUsdc / usdPerUsdc;
  const r = useMemo(
    () => (data ? assessReadiness(data.holdings, remainingUsdc * usdPerUsdc, usdPerUsdc) : null),
    [data, remainingUsdc, usdPerUsdc],
  );
  const ngn = (usd: number) => `₦${fmt(usd * ngnPerUsd)}`;
  const ngnShort = (usd: number) =>
    `₦${(usd * ngnPerUsd).toLocaleString("en-NG", { notation: "compact", maximumFractionDigits: 1 })}`;
  const stress = useMemo(
    () => (data ? stressTest({ holdings: data.holdings, ngnHistory, mode, remainingUsdc, days: 90 }) : null),
    [data, ngnHistory, mode, remainingUsdc],
  );

  const excludedByReason = useMemo(() => {
    const m = new Map<string, Excluded[]>();
    for (const e of data?.excluded ?? []) m.set(e.reason, [...(m.get(e.reason) ?? []), e]);
    return [...m.entries()];
  }, [data]);

  return (
    <section className="card" id="wallet-check">
      <h2>Check a wallet against this goal</h2>
      <p className="muted small">
        Reads any Solana wallet&apos;s <b>mainnet</b> balances (read-only, nothing is signed) and asks: could these holdings
        pay for what this goal still needs — today, and after a bad week?
      </p>
      <div className="row">
        <input className="grow" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Paste any Solana wallet address" spellCheck={false} />
        <button disabled={busy || !addr.trim()} onClick={() => check()}>{busy ? "Checking…" : "Check wallet"}</button>
        {publicKey && addr !== publicKey.toBase58() && (
          <button className="ghost" onClick={() => { setAddr(publicKey.toBase58()); check(publicKey.toBase58()); }}>Use my wallet</button>
        )}
      </div>
      {busy && <p className="muted small">Reading balances and pricing tokens… big wallets can take ~10 seconds.</p>}
      {err && <p className="error">{err}</p>}

      {data && r && (
        <div className="check">
          {r.coverageToday === null ? (
            <p>This goal is already fully funded — nothing more needed.</p>
          ) : (
            <>
              <div className="stats">
                <div className="stat">
                  <span className="muted small">Covered today</span>
                  <b className={r.coverageToday >= 1 ? "good" : undefined}>{pct(r.coverageToday)}</b>
                  <span className="muted tiny">{ngn(r.totalUsd)} of {ngn(r.needUsd)} still needed</span>
                </div>
                <div className="stat">
                  <span className="muted small">Covered after a bad week</span>
                  <b className={r.coverageBadWeek! >= 1 ? "good" : "bad"}>{pct(r.coverageBadWeek!)}</b>
                  <span className="muted tiny">{ngn(r.safeUsd)} if every holding has a 1-in-6 bad week</span>
                </div>
              </div>
              <p className="small">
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
                      <span key={x.mint}>{i > 0 && (i === r.biggestRisks.length - 1 ? " and " : ", ")}<b>{x.symbol}</b> ({x.noHistory ? "too new to judge" : `−${pct(x.weeklyDrop)} in a bad week`})</span>
                    ))}.
                  </>
                )}
              </p>
            </>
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
                  <td className={h.weeklyDrop > 0.15 ? "bad" : "muted"}>{h.noHistory ? "no history" : h.weeklyDrop < 0.005 ? "<1%" : `−${pct(h.weeklyDrop)}`}</td>
                  <td>{ngnShort(h.safeUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          {r.holdings.length > 8 && (
            <button className="ghost" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${r.holdings.length}`}</button>
          )}
          {r.holdings.length === 0 && <p className="muted small">No priced holdings found in this wallet.</p>}

          {data.excluded.length > 0 && (
            <details className="small">
              <summary>{data.excluded.length} token{data.excluded.length === 1 ? "" : "s"} excluded as spam, dust or unsellable</summary>
              <ul>
                {excludedByReason.map(([reason, list]) => (
                  <li key={reason}>
                    <b>{list.length}</b> {reason}
                    <span className="muted"> — {list.slice(0, 12).map((e) => e.symbol ?? short(e.mint)).join(", ")}{list.length > 12 ? "…" : ""}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {stress && (
            <div className="check">
              <h3>Goal stress test: the last 90 days</h3>
              <p className="small">
                What share of this goal would the wallet&apos;s <b>current</b> holdings have covered on each of the last 90 days,
                compared with the same total value kept in USDC?
              </p>
              <p className="nudge">{stressSentence(stress)}</p>
              <StressChart result={stress} />
            </div>
          )}

          {r.lockInUsdc > 0 && (
            <div className="action">
              <button onClick={() => onLockIn(r.lockInUsdc)}>Lock it in: move {fmt(r.lockInUsdc, 2)} USDC into this goal</button>
              <span className="muted tiny">
                Opens the deposit form below with this amount. You&apos;ll need that much USDC in the connected wallet.
              </span>
            </div>
          )}
          <p className="muted tiny">
            Wallet {short(data.address)} on Solana mainnet · bad week = each token&apos;s 1σ weekly move from 90 days of daily prices ·
            prices and history from CoinGecko, checked {new Date(data.fetchedAt).toLocaleTimeString("en-NG")}
          </p>
        </div>
      )}
    </section>
  );
}
