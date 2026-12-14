"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useRates } from "@/lib/useRates";
import { buildPlan, changeOver, fmt, type GoalMode } from "@/lib/rates";
import { ASSETS, buildCreateGoalTx, confirmTx, fetchGoalsForOwner, type Goal } from "@/lib/goals";
import { CLUSTER, explorerTx } from "@/lib/config";
import { DEFAULT_CURRENCY, currencyInfo, fmtMoney, parseCurrency } from "@/lib/currencies";
import { assetInfo, type AssetId } from "@/lib/assets";
import { assetLabel, modeLabel, pegWarning, planWords } from "@/lib/goalText";
import { CurrencySelect, FaucetButton, PegWarning, Progress, WalletButton } from "./ui";

const CUR_KEY = "naira-goals.currency";

export default function Home() {
  const [cur, setCur] = useState(DEFAULT_CURRENCY);
  useEffect(() => {
    const saved = parseCurrency(localStorage.getItem(CUR_KEY));
    if (saved) setCur(saved);
  }, []);
  const pickCur = (c: string) => {
    setCur(c);
    localStorage.setItem(CUR_KEY, c);
  };

  const { data: rates, error: rateError } = useRates(cur, "USDC");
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
  const name = currencyInfo(cur).name;
  const money = (n: number, dp = 0) => fmtMoney(cur, n, dp);

  return (
    <>
      <section className="card hero">
        <h1>Save in dollars. Plan in your currency.</h1>
        <p className="muted">
          Saving for a car deposit, school fees, rent or a new laptop? Naira Goals keeps your savings in a stablecoin in{" "}
          <b>your own wallet</b>, works out exactly what to put aside each week from live exchange rates, and lets family chip
          in with a link.
        </p>
        <div className="row">
          <CurrencySelect value={cur} options={rates?.currencies ?? []} onChange={pickCur} />
        </div>
        {rateError && <p className="error">Rates unavailable: {rateError}</p>}
        {!h && !rateError && <p className="muted small">Loading live {cur.toUpperCase()} rates from CoinGecko…</p>}
        {h && spot && (
          <div className="stats">
            <Stat label="1 USDC today" value={money(spot, 2)} />
            <Stat label={`${cap(name)} vs dollar, 30 days`} value={pct(localChange(changeOver(h, 30)))} hint={`negative = the ${name} lost value`} />
            <Stat label={`${cap(name)} vs dollar, 1 year`} value={pct(localChange(changeOver(h, 360)))} />
            <Stat
              label={`${money(100_000)} saved a year ago`}
              value={`$${fmt(100_000 / h[0][1], 2)} → $${fmt(100_000 / spot, 2)}`}
              hint="what it buys in dollars, then vs now"
            />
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
              {goals?.map((g) => <GoalCard key={g.address} g={g} />)}
            </div>
          </section>
          <NewGoal cur={cur} currencies={rates?.currencies ?? []} onCur={pickCur} onCreated={load} send={sendTransaction} />
        </>
      )}
    </>
  );
}

function GoalCard({ g }: { g: Goal }) {
  const { data } = useRates(g.meta.cur, g.meta.asset);
  const h = data?.history;
  const plan =
    h &&
    buildPlan({ history: h, mode: g.meta.mode, targetNgn: g.meta.targetNgn, dueTs: g.meta.due, savedUsdc: g.balance, createdRate: g.meta.rate, words: planWords(g.meta.asset, g.meta.cur) });
  const sym = assetLabel(g.meta.asset, CLUSTER);
  return (
    <Link href={`/goal/${g.address}`} className="card goal">
      <div className="row between">
        <b>{g.meta.name}</b>
        <span className="pill">{new Date(g.meta.due).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</span>
      </div>
      <Progress value={plan?.progress ?? 0} />
      <p className="muted small">
        {fmt(g.balance, 2)} / {plan ? fmt(plan.targetUsdc, 2) : "…"} {sym}
        {plan && plan.remainingUsdc > 0 && (
          <> · put aside <b>{fmt(plan.weeklyUsdc, 2)} {sym}</b> (≈ {fmtMoney(g.meta.cur, plan.weeklyNgnNow)}) a week</>
        )}
      </p>
      <p className="muted tiny">{modeLabel(g.meta.mode, g.meta.asset, g.meta.cur)} · {g.meta.cur.toUpperCase()}</p>
    </Link>
  );
}

function NewGoal({
  cur,
  currencies,
  onCur,
  onCreated,
  send,
}: {
  cur: string;
  currencies: string[];
  onCur: (c: string) => void;
  onCreated: () => void;
  send: ReturnType<typeof useWallet>["sendTransaction"];
}) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [asset, setAsset] = useState<AssetId>("USDC");
  const { data: rates, error: rateError } = useRates(cur, asset);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const [mode, setMode] = useState<GoalMode>("dollar");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);

  const spot = rates?.history.length ? rates.history[rates.history.length - 1][1] : null;
  const curName = currencyInfo(cur).name;
  const peg = assetInfo(asset).pegName;
  const targetLocal = Number(target.replace(/[^\d.]/g, ""));
  const valid = name.trim() && targetLocal > 0 && due && new Date(due).getTime() > Date.now() && spot;

  async function create() {
    if (!publicKey || !valid || !spot) return;
    setBusy(true);
    setMsg(null);
    try {
      const { tx } = await buildCreateGoalTx(connection, publicKey, {
        name: name.trim(),
        mode,
        targetNgn: targetLocal,
        due: new Date(due).getTime(),
        rate: spot,
        cur,
        asset,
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
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Used car deposit" maxLength={60} />
      </label>
      <div className="row">
        <CurrencySelect value={cur} options={currencies} onChange={onCur} label="Plan in" />
      </div>
      <fieldset>
        <legend>Save in</legend>
        <div className="seg">
          {ASSETS.map((a) => (
            <button key={a.id} type="button" aria-pressed={asset === a.id} onClick={() => setAsset(a.id)}>
              {assetLabel(a.id, CLUSTER)}
            </button>
          ))}
        </div>
        <p className="muted tiny">
          {asset === "EURC" ? "Euro Coin (Circle): follows the euro." : asset === "USDT" ? "Tether USD: follows the dollar." : "USD Coin (Circle): follows the dollar."}
          {CLUSTER === "devnet" && asset === "EURC" && " On devnet, get test EURC from faucet.circle.com."}
          {CLUSTER === "devnet" && " USDT is mainnet-only."}
        </p>
      </fieldset>
      <PegWarning text={rates ? pegWarning(asset, rates.peg) : null} />
      <label>How much does it cost today? ({cur.toUpperCase()})
        <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder={fmt(3_500_000)} />
        {targetLocal > 0 && spot && <span className="muted small">≈ {fmt(targetLocal / spot, 2)} {assetLabel(asset, CLUSTER)} at today&apos;s rate</span>}
      </label>
      <label>When do you need it?
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <fieldset>
        <legend>How is it priced?</legend>
        <label className="radio"><input type="radio" checked={mode === "dollar"} onChange={() => setMode("dollar")} />
          <span><b>Follows the {peg}</b> — cars, phones, laptops, fees abroad. Its {curName} price rises when the {curName} falls.</span>
        </label>
        <label className="radio"><input type="radio" checked={mode === "naira"} onChange={() => setMode("naira")} />
          <span><b>Fixed in {curName}</b> — e.g. rent already agreed. We add a safety buffer in case the {curName} strengthens.</span>
        </label>
      </fieldset>
      {rateError && <p className="error">Rates unavailable: {rateError}</p>}
      <button disabled={!valid || busy} onClick={create}>{busy ? "Confirm in your wallet…" : !spot ? "Loading rates…" : "Create goal on Solana"}</button>
      <p className="muted small">Creates a {assetLabel(asset, CLUSTER)} account that only your wallet controls (costs ~0.002 SOL rent, returned when you close the goal).</p>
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

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

// rate change → change in the local currency's own dollar value
function localChange(rateChange: number) {
  return 1 / (1 + rateChange) - 1;
}

function pct(x: number) {
  return `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
}
