"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { RATES_RETRYING, useRates } from "@/lib/useRates";
import { useTicker, CUR_EVENT, CUR_KEY, pickCurrency } from "@/lib/useTicker";
import { buildPlan, fmt, type GoalMode } from "@/lib/rates";
import { ASSETS, buildCreateGoalTx, confirmTx, fetchGoalsForOwner, type Goal } from "@/lib/goals";
import { CLUSTER } from "@/lib/config";
import { GOAL_RETRY_DELAYS, withRetry } from "@/lib/retry";
import { pruneNewGoals, readNewGoals, recentNewGoals, rememberNewGoal, stillLoading, writeNewGoals } from "@/lib/newGoals";
import { DEFAULT_CURRENCY, currencyInfo, fmtMoney, parseCurrency } from "@/lib/currencies";
import { assetInfo, type AssetId } from "@/lib/assets";
import { assetLabel, modeLabel, pegWarning, planWords } from "@/lib/goalText";
import { Check, CountUp, CurrencySelect, Dots, FaucetButton, PegWarning, Ring, Spinner, WalletButton } from "./ui";
import HeroChart, { AMOUNT, C_CUR, C_USDC, heroSeries } from "./HeroChart";
import HomeCheck from "./HomeCheck";

const usd = (n: number) => `$${fmt(n, n < 100 ? 2 : 0)}`;

export default function Home() {
  const [cur, setCur] = useState(DEFAULT_CURRENCY);
  useEffect(() => {
    const saved = parseCurrency(localStorage.getItem(CUR_KEY));
    if (saved) setCur(saved);
    const on = (e: Event) => {
      const c = parseCurrency((e as CustomEvent<string>).detail);
      if (c) setCur(c);
    };
    window.addEventListener(CUR_EVENT, on);
    return () => window.removeEventListener(CUR_EVENT, on);
  }, []);

  const { data: rates, error: rateError } = useRates(cur, "USDC");
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { setVisible: openWalletModal } = useWalletModal();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  // "Protect this goal →" from the wallet check pre-fills the form (n bumps so a repeat click re-applies)
  const [prefill, setPrefill] = useState<{ name: string; target: string; n: number } | null>(null);
  const formRef = useRef<HTMLElement>(null);

  // goals created moments ago that the RPC doesn't show yet: we keep retrying, as on the goal page
  const [loadingNew, setLoadingNew] = useState(0);
  const [newNote, setNewNote] = useState<string | null>(null);
  const gen = useRef(0); // ignore results of a load that a newer one replaced

  const load = useCallback(async () => {
    const my = ++gen.current;
    setLoadingNew(0);
    if (!publicKey) return setGoals(null);
    const owner = publicKey.toBase58();
    setLoadErr(null);
    setNewNote(null);
    class StillLoading extends Error {}
    try {
      await withRetry(async () => {
        const r = await fetchGoalsForOwner(connection, publicKey);
        if (my !== gen.current) return;
        const found = r.goals.map((g) => g.address);
        setGoals(r.goals); // show what's ready while we wait for the rest
        writeNewGoals(pruneNewGoals(readNewGoals(), found, Date.now()));
        const missing = stillLoading(recentNewGoals(readNewGoals(), owner, Date.now()), found, r.pending);
        setLoadingNew(missing.length);
        if (missing.length) throw new StillLoading();
      }, { delays: GOAL_RETRY_DELAYS, shouldRetry: () => my === gen.current });
    } catch (e) {
      // gave up on a new goal: say so softly; any other failure is a real error
      if (my !== gen.current) return;
      if (e instanceof StillLoading) setNewNote("Your new goal isn't showing on Solana yet. Press Refresh in a moment.");
      else setLoadErr((e as Error).message);
    } finally {
      if (my === gen.current) setLoadingNew(0);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    load();
  }, [load]);

  // Opens the create-goal form right under the hero. `g` = values from the wallet check; null = empty form.
  // Creating a goal never needs the check, and a wallet is asked for only at "Create goal".
  const openForm = useCallback((g: { name: string; target: string } | null) => {
    setPrefill((p) => ({ name: g?.name ?? "", target: g?.target ?? "", n: (p?.n ?? 0) + 1 }));
    setFormOpen(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, []);
  function protect() {
    openForm(null);
  }

  const name = currencyInfo(cur).name;
  const h = rates && rates.currency === cur ? rates.history : null;
  const story = h && h.length > 30 ? heroSeries(h) : null;

  return (
    <>
      <section className="hero">
        <h1 className="display">
          {!story ? `Your ${name}, in dollars.` : story.change < 0 ? `Your ${name} is melting.` : `Your ${name} held up this year.`}
        </h1>
        <p className="lede">
          {story ? (
            <>
              {fmtMoney(cur, AMOUNT)} was worth <b>{usd(story.start)}</b> a year ago and <b>{usd(story.now)}</b> today.
              Changed into USDC, it would have stayed at {usd(story.start)}.
            </>
          ) : rateError ? (
            <span className="muted">{rateError === RATES_RETRYING && <Dots />} {rateError}</span>
          ) : (
            <><Dots /> Loading a year of {cur.toUpperCase()} prices from CoinGecko</>
          )}
        </p>
        <div className="hero-actions">
          <button className="cta" onClick={protect}>Protect a goal →</button>
          <CurrencySelect value={cur} options={rates?.currencies ?? []} onChange={(c) => { setCur(c); pickCurrency(c); }} label="" />
        </div>
        <p className="muted small" style={{ margin: "12px 0 0" }}>No wallet needed to check. Connect only when you want to save.</p>
        {story && (
          <>
            <div className="keynums">
              <div>
                <span className="keynum" style={{ color: story.change < 0 ? "var(--red)" : "var(--text)" }}><CountUp value={story.now} format={usd} ms={1200} /></span>
                <span className="small"><i className="key" style={{ background: C_CUR }} /> {fmt(AMOUNT)} {name} today ({story.change >= 0 ? "+" : ""}{(story.change * 100).toFixed(1)}%)</span>
              </div>
              <div>
                <span className={`keynum ${story.change < 0 ? "good" : ""}`}><CountUp value={story.start} format={usd} ms={1200} /></span>
                <span className="small"><i className="key" style={{ background: C_USDC }} /> the same money in USDC</span>
              </div>
            </div>
            <HeroChart history={h!} name={name} />
          </>
        )}
      </section>

      {formOpen && (
        <section className="card formcard" ref={formRef} id="new-goal">
          <div className="row between">
            <h2 style={{ margin: 0 }}>Protect a goal</h2>
            <button className="ghost" onClick={() => setFormOpen(false)} aria-label="Close the form">Close</button>
          </div>
          <NewGoal cur={cur} currencies={rates?.currencies ?? []} onCur={(c) => { setCur(c); pickCurrency(c); }} send={sendTransaction} prefill={prefill} />
        </section>
      )}

      <HomeCheck
        cur={cur}
        rates={rates && rates.currency === cur ? rates : null}
        onProtect={(g) => openForm(g)}
        onSkip={() => openForm(null)}
      />


      {!publicKey ? (
        <section className="connect">
          <h2>Your goals live in your wallet.</h2>
          <p className="muted">Connect a Solana wallet to see them.</p>
          <WalletButton />
        </section>
      ) : (
        <section>
          <div className="section-head">
            <h2>Your goals</h2>
            <button className="ghost" onClick={load} disabled={loadingNew > 0}>{loadingNew > 0 ? <><Spinner /> Loading…</> : "Refresh"}</button>
          </div>
          {loadingNew > 0 && <p className="muted small" aria-live="polite"><Dots /> Loading your new goal{loadingNew > 1 ? "s" : ""} from Solana…</p>}
          {loadErr && <p className="error">{loadErr}</p>}
          {newNote && loadingNew === 0 && <p className="muted small">{newNote}</p>}
          {goals === null && !loadErr && <p className="muted small"><Dots /> Reading your goals from the chain</p>}
          {goals?.length === 0 && loadingNew === 0 && <p className="muted">No goals yet. Start with “Protect a goal” above.</p>}
          <div className="grid">
            {goals?.map((g) => <GoalCard key={g.address} g={g} />)}
          </div>
          <div style={{ marginTop: 20 }}><FaucetButton /></div>
        </section>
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
      <Ring value={p} size={76} stroke={7}><span style={{ fontSize: "1rem" }}>{Math.round(p * 100)}%</span></Ring>
      <div className="meta">
        <span className="name">{g.meta.name}</span>
        <span>
          <b className="num">{fmt(g.balance, 2)}</b> <span className="muted small">/ {plan ? fmt(plan.targetUsdc, 2) : "…"} {sym}</span>
        </span>
        <span className="muted small">
          {new Date(g.meta.due).toLocaleDateString("en-GB", { month: "short", year: "numeric" })} · {modeLabel(g.meta.mode, g.meta.asset, g.meta.cur)}
        </span>
      </div>
    </Link>
  );
}

function NewGoal({
  cur,
  currencies,
  onCur,
  send,
  prefill,
}: {
  cur: string;
  currencies: string[];
  onCur: (c: string) => void;
  send: ReturnType<typeof useWallet>["sendTransaction"];
  prefill: { name: string; target: string; n: number } | null;
}) {
  const router = useRouter();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [asset, setAsset] = useState<AssetId>("USDC");
  const { data: rates, error: rateError } = useRates(cur, asset);
  const { data: ticker } = useTicker();
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const [mode, setMode] = useState<GoalMode>("dollar");
  const [busy, setBusy] = useState<false | "sign" | "confirm" | "done">(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const { setVisible: openWalletModal } = useWalletModal();
  useEffect(() => {
    if (!prefill) return;
    setName(prefill.name); // "" = empty form (hero button / skip link)
    setTarget(prefill.target);
    setMode("dollar"); // the wallet check assumed "follows the dollar"
  }, [prefill]);

  // the goal is created with the live rate for exactly this currency + coin
  const live = rates && rates.currency === cur && rates.asset === asset && rates.history.length ? rates : null;
  const spot = live ? live.history[live.history.length - 1][1] : null;
  // the estimate line updates at once: the ticker already holds every currency's rate
  const t = ticker?.items.find((i) => i.code === cur);
  const estSpot = spot ?? (asset === "EURC" ? t?.eurcSpot : t?.spot) ?? null;
  const curName = currencyInfo(cur).name;
  const peg = assetInfo(asset).pegName;
  const targetLocal = Number(target.replace(/[^\d.]/g, ""));
  const valid = name.trim() && targetLocal > 0 && due && new Date(due).getTime() > Date.now() && spot;

  async function create() {
    if (!publicKey || !valid || !spot) return;
    setBusy("sign");
    setMsg(null);
    try {
      const { tx, goal } = await buildCreateGoalTx(connection, publicKey, {
        name: name.trim(),
        mode,
        targetNgn: targetLocal,
        due: new Date(due).getTime(),
        rate: spot,
        cur,
        asset,
      });
      const sig = await send(tx, connection);
      setBusy("confirm");
      await confirmTx(connection, sig, tx);
      setBusy("done");
      rememberNewGoal({ address: goal.toBase58(), owner: publicKey.toBase58(), ts: Date.now() });
      setMsg(<>Goal created. Opening it…</>);
      router.push(`/goal/${goal.toBase58()}`);
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 20 }}>
      <label>What are you saving for?
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. A big purchase" maxLength={60} />
      </label>
      <div className="formgrid">
        <label>What does it cost today? ({cur.toUpperCase()})
          <input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder={`e.g. ${fmt(3_500_000)}`} />
          {targetLocal > 0 && estSpot && <span className="small">≈ {fmt(targetLocal / estSpot, 2)} {assetLabel(asset, CLUSTER)} at today&apos;s rate</span>}
        </label>
        <label>When do you need it?
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ gap: 20, marginBottom: 8, alignItems: "flex-end" }}>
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
      <p className="muted small" style={{ margin: "0 0 18px" }}>
        {asset === "EURC" ? "Euro Coin (Circle) follows the euro." : asset === "USDT" ? "Tether USD follows the dollar." : "USD Coin (Circle) follows the dollar."}
        {CLUSTER === "devnet" && asset === "EURC" && " On devnet, get test EURC from faucet.circle.com."}
        {CLUSTER === "devnet" && " USDT is mainnet-only."}
      </p>
      <PegWarning text={live ? pegWarning(asset, live.peg) : null} />
      <fieldset style={{ marginTop: 14 }}>
        <legend>How is it priced?</legend>
        <label className="radio"><input type="radio" checked={mode === "dollar"} onChange={() => setMode("dollar")} />
          <span><b>Follows the {peg}</b><br /><span className="muted small">Phones, laptops, fees abroad: the {curName} price rises when the {curName} falls.</span></span>
        </label>
        <label className="radio"><input type="radio" checked={mode === "naira"} onChange={() => setMode("naira")} />
          <span><b>Fixed in {curName}</b><br /><span className="muted small">Rent already agreed, say. We add a safety buffer.</span></span>
        </label>
      </fieldset>
      {rateError && <p className={rateError === RATES_RETRYING ? "muted small" : "error"}>{rateError}</p>}
      <div className="action">
        {!publicKey ? (
          <>
            <button className="cta" onClick={() => openWalletModal(true)}>Connect a wallet to create</button>
            <span className="muted small">Your goal lives in your own wallet, so we need one to create it.</span>
          </>
        ) : (
        <button className={`cta ${busy === "done" ? "is-done" : ""}`} disabled={!valid || !!busy} onClick={create} aria-live="polite">
          {busy === "sign" ? <><Spinner /> Confirm in your wallet</>
            : busy === "confirm" ? <><Spinner /> Creating on Solana</>
            : busy === "done" ? <><Check /> Created</>
            : !spot ? "Loading rates…" : "Create goal on Solana"}
        </button>
        )}
        <span className="muted small">Creates a {assetLabel(asset, CLUSTER)} account only your wallet controls (~0.002 SOL rent, returned when you close it).</span>
      </div>
      {msg && <p>{msg}</p>}
    </div>
  );
}
