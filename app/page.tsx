"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useRates } from "@/lib/useRates";
import { buildPlan, changeOver, fmt, type GoalMode } from "@/lib/rates";
import { ASSETS, buildCreateGoalTx, confirmTx, fetchGoalsForOwner, type Goal } from "@/lib/goals";
import { CLUSTER, explorerTx } from "@/lib/config";
import { DEFAULT_CURRENCY, currencyInfo, fmtMoney, parseCurrency } from "@/lib/currencies";
import { assetInfo, type AssetId } from "@/lib/assets";
import { assetLabel, modeLabel, pegWarning, planWords } from "@/lib/goalText";
import { CountUp, CurrencySelect, Dots, FaucetButton, PegWarning, Ring, Stat, WalletButton } from "./ui";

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
  const { setVisible: openWalletModal } = useWalletModal();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const formRef = useRef<HTMLElement>(null);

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

  function startGoal() {
    if (!publicKey) return openWalletModal(true);
    setFormOpen(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }

  const h = rates?.history;
  const spot = h ? h[h.length - 1][1] : null;
  const name = currencyInfo(cur).name;
  const money = (n: number, dp = 0) => fmtMoney(cur, n, dp);
  const m30 = h ? localChange(changeOver(h, 30)) : 0;
  const y1 = h ? localChange(changeOver(h, 360)) : 0;

  return (
    <>
      <section className="card hero">
        <div className="hero-copy">
          <span className="eyebrow">Naigo</span>
          <h1>Hedge your goal against your currency.</h1>
          <p className="sub">Save in dollars. Plan in your currency.</p>
          <button className="cta" onClick={startGoal}>Create a goal →</button>
          <span className="muted tiny">Self-custody on Solana · your wallet, your keys</span>
        </div>
        <svg className="hero-art" viewBox="0 0 200 200" aria-hidden>
          <defs>
            <linearGradient id="hg" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#c6f432" />
              <stop offset="1" stopColor="#4d8cf0" />
            </linearGradient>
          </defs>
          <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,255,255,.07)" strokeWidth="14" />
          <circle cx="100" cy="100" r="78" fill="none" stroke="url(#hg)" strokeWidth="14" strokeLinecap="round" strokeDasharray="490" strokeDashoffset="140" transform="rotate(-90 100 100)" />
          {/* decorative only: the Naigo mark, no numbers */}
          <path d="M80 128V96a20 20 0 0 1 40 0v32" fill="none" stroke="#f1f4ef" strokeWidth="12" strokeLinecap="round" />
          <circle cx="120" cy="70" r="6.5" fill="#c6f432" />
        </svg>
      </section>

      <section>
        <div className="section-head">
          <h2>Live rates</h2>
          <CurrencySelect value={cur} options={rates?.currencies ?? []} onChange={pickCur} />
        </div>
        {rateError && <p className="error">Rates unavailable: {rateError}</p>}
        {!h && !rateError && <div className="loading small muted"><Dots /> Loading live {cur.toUpperCase()} rates from CoinGecko</div>}
        {h && spot && (
          <div className="stats">
            <Stat
              label="1 USDC today"
              value={<CountUp value={spot} format={(n) => money(n, 2)} />}
              change={`${pct(m30)} ${name}, 30 days`}
              tone={m30 >= 0 ? "up" : "down"}
            />
            <Stat
              label={`${cap(name)} vs dollar, 1 year`}
              value={<CountUp value={y1 * 100} format={(n) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`} />}
              change={y1 >= 0 ? `the ${name} gained` : `the ${name} lost value`}
              tone={y1 >= 0 ? "up" : "down"}
            />
            <Stat
              label={`${money(100_000)} saved a year ago`}
              value={<CountUp value={100_000 / spot} format={(n) => `$${fmt(n, 2)}`} />}
              change={`was $${fmt(100_000 / h[0][1], 2)}`}
              tone={100_000 / spot >= 100_000 / h[0][1] ? "up" : "down"}
            />
          </div>
        )}
      </section>

      {!publicKey ? (
        <section className="card empty">
          <h2 style={{ margin: 0 }}>Your goals live in your wallet</h2>
          <p className="muted small" style={{ margin: 0 }}>Connect a Solana wallet to see them or create your first.</p>
          <WalletButton />
        </section>
      ) : (
        <>
          <section>
            <div className="section-head">
              <h2>Your goals</h2>
              <div className="row">
                <button className="ghost" onClick={load}>Refresh</button>
                <button onClick={startGoal}>+ New goal</button>
              </div>
            </div>
            {loadErr && <p className="error">{loadErr}</p>}
            {goals === null && !loadErr && <div className="loading small muted"><Dots /> Reading your goals from the chain</div>}
            {goals?.length === 0 && (
              <div className="card empty">
                <p style={{ margin: 0 }}>No goals yet.</p>
                <button onClick={startGoal}>Create your first goal</button>
              </div>
            )}
            <div className="grid">
              {goals?.map((g) => <GoalCard key={g.address} g={g} />)}
            </div>
            <div style={{ marginTop: 16 }}><FaucetButton /></div>
          </section>
          <section className="card" ref={formRef} id="new-goal">
            <div className="row between">
              <h2 style={{ margin: 0 }}>New goal</h2>
              <button className="ghost" aria-expanded={formOpen} aria-controls="new-goal-form" onClick={() => setFormOpen(!formOpen)}>
                {formOpen ? "Close" : "Open"}
              </button>
            </div>
            <div className={`collapse ${formOpen ? "open" : ""}`} id="new-goal-form">
              <div>
                {formOpen && <NewGoal cur={cur} currencies={rates?.currencies ?? []} onCur={pickCur} onCreated={load} send={sendTransaction} />}
              </div>
            </div>
          </section>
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
  const p = plan?.progress ?? 0;
  return (
    <Link href={`/goal/${g.address}`} className="card goalcard lift">
      <Ring value={p} size={72} stroke={7}><span style={{ fontSize: ".95rem" }}>{Math.round(p * 100)}%</span></Ring>
      <div className="meta">
        <span className="name">{g.meta.name}</span>
        <span className="small">
          <b className="num">{fmt(g.balance, 2)}</b> <span className="muted">/ {plan ? fmt(plan.targetUsdc, 2) : "…"} {sym}</span>
        </span>
        {plan && plan.remainingUsdc > 0 && (
          <span className="muted tiny">{fmt(plan.weeklyUsdc, 2)} {sym} a week · ≈ {fmtMoney(g.meta.cur, plan.weeklyNgnNow)}</span>
        )}
        <div className="pills" style={{ marginTop: 4 }}>
          <span className="pill">{new Date(g.meta.due).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</span>
          <span className="pill">{modeLabel(g.meta.mode, g.meta.asset, g.meta.cur)}</span>
        </div>
      </div>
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
    <div>
      <label>What are you saving for?
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Used car deposit" maxLength={60} />
      </label>
      <div className="formgrid">
        <label>How much does it cost today? ({cur.toUpperCase()})
          <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder={fmt(3_500_000)} />
          {targetLocal > 0 && spot && <span className="tiny">≈ {fmt(targetLocal / spot, 2)} {assetLabel(asset, CLUSTER)} at today&apos;s rate</span>}
        </label>
        <label>When do you need it?
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ gap: 20, marginBottom: 18, alignItems: "flex-end" }}>
        <CurrencySelect value={cur} options={currencies} onChange={onCur} label="Plan in" />
        <div className="row">
          <span className="small muted">Save in</span>
          <div className="seg" role="group" aria-label="Save in">
            {ASSETS.map((a) => (
              <button key={a.id} type="button" aria-pressed={asset === a.id} onClick={() => setAsset(a.id)}>
                {assetLabel(a.id, CLUSTER)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="muted tiny" style={{ marginTop: -8 }}>
        {asset === "EURC" ? "Euro Coin (Circle): follows the euro." : asset === "USDT" ? "Tether USD: follows the dollar." : "USD Coin (Circle): follows the dollar."}
        {CLUSTER === "devnet" && asset === "EURC" && " On devnet, get test EURC from faucet.circle.com."}
        {CLUSTER === "devnet" && " USDT is mainnet-only."}
      </p>
      <PegWarning text={rates ? pegWarning(asset, rates.peg) : null} />
      <fieldset style={{ marginTop: 14 }}>
        <legend>How is it priced?</legend>
        <label className="radio"><input type="radio" checked={mode === "dollar"} onChange={() => setMode("dollar")} />
          <span><b>Follows the {peg}</b><br /><span className="muted small">Cars, phones, fees abroad: its {curName} price rises when the {curName} falls.</span></span>
        </label>
        <label className="radio"><input type="radio" checked={mode === "naira"} onChange={() => setMode("naira")} />
          <span><b>Fixed in {curName}</b><br /><span className="muted small">E.g. rent already agreed. We add a safety buffer.</span></span>
        </label>
      </fieldset>
      {rateError && <p className="error">Rates unavailable: {rateError}</p>}
      <div className="action">
        <button className="cta" disabled={!valid || busy} onClick={create}>
          {busy ? <><Dots /> Confirm in your wallet</> : !spot ? "Loading rates…" : "Create goal on Solana"}
        </button>
        <span className="muted tiny">Creates a {assetLabel(asset, CLUSTER)} account only your wallet controls (~0.002 SOL rent, returned when you close it).</span>
      </div>
      {msg && <p>{msg}</p>}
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
