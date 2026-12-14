"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useRates } from "@/lib/useRates";
import { buildPlan, changeOver, fmt, type GoalMode } from "@/lib/rates";
import { buildCreateGoalTx, confirmTx, fetchGoalsForOwner, type Goal } from "@/lib/goals";
import { explorerTx } from "@/lib/config";
import { FaucetButton, Progress, WalletButton } from "./ui";

export default function Home() {
  const { data: rates, error: rateError } = useRates();
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!publicKey) return setGoals(null);
    try {
      setLoadErr(null);
      setGoals(await fetchGoalsForOwner(connection, publicKey));
    } catch (e) {
      setLoadErr((e as Error).message);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    load();
  }, [load]);

  const h = rates?.history;
  const spot = h ? h[h.length - 1][1] : null;

  return (
    <>
      <section className="card hero">
        <h1>Save in dollars. Plan in naira.</h1>
        <p className="muted">
          Saving for a car deposit, school fees, rent or a new laptop? Naira Goals keeps your savings in USDC in{" "}
          <b>your own wallet</b>, works out exactly what to put aside each week from live naira rates, and lets family chip
          in with a link.
        </p>
        {rateError && <p className="error">Rates unavailable: {rateError}</p>}
        {h && spot && (
          <div className="stats">
            <Stat label="1 USDC today" value={`₦${fmt(spot, 2)}`} />
            <Stat label="Naira vs dollar, 30 days" value={pct(nairaChange(changeOver(h, 30)))} hint="negative = naira lost value" />
            <Stat label="Naira vs dollar, 1 year" value={pct(nairaChange(changeOver(h, 360)))} />
            <Stat label="₦100,000 saved a year ago" value={`$${fmt(100_000 / h[0][1], 2)} → $${fmt(100_000 / spot, 2)}`} hint="what it buys in dollars, then vs now" />
          </div>
        )}
      </section>

      {!publicKey ? (
        <section className="card center">
          <p>Connect a Solana wallet to create your first goal.</p>
          <WalletButton />
        </section>
      ) : (
        <>
          <section>
            <div className="row between">
              <h2>Your goals</h2>
              <button className="ghost" onClick={load}>Refresh</button>
            </div>
            <FaucetButton />
            {loadErr && <p className="error">{loadErr}</p>}
            {goals === null && !loadErr && <p className="muted">Reading your goals from the chain…</p>}
            {goals?.length === 0 && <p className="muted">No goals yet. Create one below.</p>}
            <div className="grid">
              {goals?.map((g) => {
                const plan = h && buildPlan({ history: h, mode: g.meta.mode, targetNgn: g.meta.targetNgn, dueTs: g.meta.due, savedUsdc: g.balanceUsdc, createdRate: g.meta.rate });
                return (
                  <Link key={g.address} href={`/goal/${g.address}`} className="card goal">
                    <div className="row between">
                      <b>{g.meta.name}</b>
                      <span className="pill">{new Date(g.meta.due).toLocaleDateString("en-NG", { month: "short", year: "numeric" })}</span>
                    </div>
                    <Progress value={plan?.progress ?? 0} />
                    <p className="muted small">
                      {fmt(g.balanceUsdc, 2)} / {plan ? fmt(plan.targetUsdc, 2) : "…"} USDC
                      {plan && plan.remainingUsdc > 0 && <> · put aside <b>{fmt(plan.weeklyUsdc, 2)} USDC</b> (≈ ₦{fmt(plan.weeklyNgnNow)}) a week</>}
                    </p>
                  </Link>
                );
              })}
            </div>
          </section>
          {spot && <NewGoal spot={spot} onCreated={load} send={sendTransaction} />}
        </>
      )}
    </>
  );
}

function NewGoal({ spot, onCreated, send }: { spot: number; onCreated: () => void; send: ReturnType<typeof useWallet>["sendTransaction"] }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const [mode, setMode] = useState<GoalMode>("dollar");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);

  const targetNgn = Number(target.replace(/[,\s₦]/g, ""));
  const valid = name.trim() && targetNgn > 0 && due && new Date(due).getTime() > Date.now();

  async function create() {
    if (!publicKey || !valid) return;
    setBusy(true);
    setMsg(null);
    try {
      const { tx } = await buildCreateGoalTx(connection, publicKey, {
        name: name.trim(),
        mode,
        targetNgn,
        due: new Date(due).getTime(),
        rate: spot,
      });
      const sig = await send(tx, connection);
      await confirmTx(connection, sig, tx);
      setMsg(<>Goal created. <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a></>);
      setName(""); setTarget(""); setDue("");
      onCreated();
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>New goal</h2>
      <label>What are you saving for?
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tokunbo Corolla deposit" maxLength={60} />
      </label>
      <label>How much does it cost today? (₦)
        <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder="3,500,000" />
        {targetNgn > 0 && <span className="muted small">≈ {fmt(targetNgn / spot, 2)} USDC at today&apos;s rate</span>}
      </label>
      <label>When do you need it?
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <fieldset>
        <legend>How is it priced?</legend>
        <label className="radio"><input type="radio" checked={mode === "dollar"} onChange={() => setMode("dollar")} />
          <span><b>Follows the dollar</b> — cars, phones, laptops, fees abroad. Its naira price rises when the naira falls.</span>
        </label>
        <label className="radio"><input type="radio" checked={mode === "naira"} onChange={() => setMode("naira")} />
          <span><b>Fixed in naira</b> — e.g. rent already agreed. We add a safety buffer in case the naira strengthens.</span>
        </label>
      </fieldset>
      <button disabled={!valid || busy} onClick={create}>{busy ? "Confirm in your wallet…" : "Create goal on Solana"}</button>
      <p className="muted small">Creates a USDC account that only your wallet controls (costs ~0.002 SOL rent, returned when you close the goal).</p>
      {msg && <p>{msg}</p>}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <span className="muted small">{label}</span>
      <b>{value}</b>
      {hint && <span className="muted tiny">{hint}</span>}
    </div>
  );
}

// rate change → change in the naira's own dollar value
function nairaChange(rateChange: number) {
  return 1 / (1 + rateChange) - 1;
}

function pct(x: number) {
  return `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
}
