"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import QRCode from "qrcode";
import { RATES_RETRYING, useRates } from "@/lib/useRates";
import { buildPlan, fmt, nairaProtected, rateAt } from "@/lib/rates";
import { buildDepositTx, buildWithdrawTx, confirmTx, fetchActivity, fetchGoal, fetchWalletBalance, NotAGoalError, type Activity, type Goal } from "@/lib/goals";
import { GOAL_RETRY_DELAYS, withRetry } from "@/lib/retry";
import { depositProblem, floorCents, prefillAmount } from "@/lib/deposit";
import { CLUSTER, explorerAddr, explorerTx } from "@/lib/config";
import { currencyInfo, fmtMoney } from "@/lib/currencies";
import { assetLabel, modeLabel, pegWarning, planWords } from "@/lib/goalText";
import { Burst, Callout, Check, CountUp, Dots, FaucetButton, PegWarning, Ring, Spinner, Stat, WalletButton, scrollToEl, useFlash } from "../../ui";
import WalletCheck from "./WalletCheck";
import HowWeCalculate from "../../HowWeCalculate";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function GoalPage() {
  const { address } = useParams<{ address: string }>();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [goal, setGoal] = useState<Goal | null>(null);
  const { data: rates, error: rateError } = useRates(goal?.meta.cur ?? "ngn", goal?.meta.asset ?? "USDC");
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preset, setPreset] = useState<{ amount: number; n: number } | null>(null);
  const [burst, setBurst] = useState<{ n: number; kind: "in" | "out" }>({ n: 0, kind: "in" });
  const celebrate = (kind: "in" | "out") => setBurst((b) => ({ n: b.n + 1, kind }));
  // rows that weren't there on the previous read slide in at the top
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  // true while we retry a goal the RPC can't see yet (normal for a few seconds after it's created)
  const [pending, setPending] = useState(false);
  // a Refresh that failed while the goal is already on screen: keep the page, show a note
  const [refreshErr, setRefreshErr] = useState<string | null>(null);
  const shown = useRef(false);

  const load = useCallback(async () => {
    setErr(null);
    setRefreshErr(null);
    let g: Goal;
    try {
      // ~15 s in all. Only "not a goal" answers are final; anything else (account, signatures or the
      // creation tx not visible yet, a flaky RPC call) is retried before we give up.
      g = await withRetry(() => fetchGoal(connection, address), {
        delays: GOAL_RETRY_DELAYS,
        shouldRetry: (e) => !(e instanceof NotAGoalError),
        onRetry: () => setPending(true),
      });
    } catch (e) {
      const m = e instanceof NotAGoalError
        ? e.message
        : `Goal not found on Solana ${CLUSTER}. If you just created it, give it a few seconds and press Try again.`;
      if (shown.current) setRefreshErr(`Couldn't refresh: ${(e as Error).message}`);
      else setErr(m);
      return;
    } finally {
      setPending(false);
    }
    shown.current = true;
    setGoal(g);
    try {
      setActivity(await fetchActivity(connection, g));
    } catch (e) {
      setRefreshErr(`Couldn't read activity: ${(e as Error).message}`);
    }
  }, [connection, address]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!activity) return;
    const sigs = activity.map((a) => a.sig);
    if (seen.current) setFresh(new Set(sigs.filter((x) => !seen.current!.has(x))));
    seen.current = new Set(sigs);
  }, [activity]);

  // only use rates that match this goal's currency + asset (the hook may still hold the defaults)
  const ready = goal && rates && rates.currency === goal.meta.cur && rates.asset === goal.meta.asset ? rates : null;
  const h = ready?.history;
  const plan = useMemo(
    () =>
      goal && h
        ? buildPlan({
            history: h,
            mode: goal.meta.mode,
            targetNgn: goal.meta.targetNgn,
            dueTs: goal.meta.due,
            savedUsdc: goal.balance,
            createdRate: goal.meta.rate,
            words: planWords(goal.meta.asset, goal.meta.cur),
          })
        : null,
    [goal, h],
  );
  const deposits = (activity ?? []).filter((a) => a.amount > 0).map((a) => ({ ts: a.ts, usdc: a.amount }));
  const protectedLocal = h && deposits.length ? nairaProtected(h, deposits) : null;

  if (err) return (
    <section className="card">
      <p className="error">{err}</p>
      <button className="ghost" onClick={load}>Try again</button>
    </section>
  );
  if (!goal) return (
    <div className="loading small muted" aria-live="polite">
      <Dots /> {pending ? "Loading your new goal from Solana…" : "Loading goal from the chain"}
    </div>
  );

  const isOwner = publicKey?.toBase58() === goal.owner;
  const cur = goal.meta.cur;
  const curName = currencyInfo(cur).name;
  const money = (n: number, dp = 0) => fmtMoney(cur, n, dp);
  const sym = assetLabel(goal.meta.asset, CLUSTER);
  const progress = plan?.progress ?? 0;

  return (
    <>
      <section className="card">
        <div className="goaltop">
          <Ring value={progress} size={148} stroke={12} overlay={<Burst n={burst.n} kind={burst.kind} />}>
            <div>
              <div style={{ fontSize: "1.9rem" }}><CountUp value={progress * 100} format={(n) => `${Math.round(n)}%`} /></div>
              <div className="muted tiny" style={{ fontWeight: 500 }}>saved</div>
            </div>
          </Ring>
          <div className="info">
            <h1>{goal.meta.name}</h1>
            <div className="amounts">
              <CountUp value={goal.balance} format={(n) => fmt(n, 2)} /> <span className="of">/ {plan ? fmt(plan.targetUsdc, 2) : "…"} {sym}</span>
            </div>
            {plan && <span className="muted small">≈ {money(plan.savedNgnNow)} today</span>}
            <div className="pills">
              <span className="pill accent">
                Due {new Date(goal.meta.due).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                {plan && <> · {Math.ceil(plan.daysLeft)} days</>}
              </span>
              <span className="pill">{modeLabel(goal.meta.mode, goal.meta.asset, cur)}</span>
              <span className="pill">{cur.toUpperCase()} · {sym}</span>
            </div>
          </div>
        </div>
        {rateError && <p className={rateError === RATES_RETRYING ? "muted small" : "error"} style={{ marginTop: 18 }}>{rateError === RATES_RETRYING && <Dots />} {rateError}</p>}
        {!plan && !rateError && <div className="loading small muted" style={{ marginTop: 18 }}><Dots /> Loading live {cur.toUpperCase()} rates from CoinGecko</div>}
        <div className="stack" style={{ marginTop: plan?.nudge || (ready && ready.peg.warn) ? 20 : 0 }}>
          <PegWarning text={ready ? pegWarning(goal.meta.asset, ready.peg) : null} />
          {plan?.nudge && <Callout kind="info">{plan.nudge}</Callout>}
        </div>
      </section>

      {plan && (
        <div className="stats">
          <Stat
            label="Put aside weekly"
            value={<><CountUp value={plan.weeklyUsdc} format={(n) => fmt(n, 2)} /> <span className="muted" style={{ fontSize: "1rem" }}>{sym}</span></>}
            hint={`≈ ${money(plan.weeklyNgnNow)} at today's rate`}
          />
          <Stat
            label={goal.meta.mode === "dollar" ? "Cost on the due date" : "Fixed cost"}
            value={<CountUp value={goal.meta.mode === "dollar" ? plan.targetNgnAtDue : goal.meta.targetNgn} format={(n) => money(n)} />}
            hint={goal.meta.mode === "dollar" ? `was ${money(goal.meta.targetNgn)} when you started` : "target includes a safety buffer"}
          />
          {protectedLocal !== null && (Math.abs(protectedLocal) < 1 ? (
            // under one unit of the currency is noise, not a loss: neutral, no sign
            <Stat label={`Value protected vs holding ${curName}`} value={<span className="muted">≈ {money(0)}</span>} hint="each deposit at its day's rate vs today" />
          ) : (
            <Stat
              label={`Value protected vs holding ${curName}`}
              value={<CountUp value={Math.abs(protectedLocal)} format={(n) => `${protectedLocal >= 0 ? "+" : "−"}${money(n)}`} />}
              change="each deposit at its day's rate vs today"
              tone={protectedLocal >= 0 ? "up" : "down"}
            />
          ))}
        </div>
      )}
      {plan && <HowWeCalculate part="plan" />}

      {plan && <Contribute goal={goal} spot={plan.spot} suggested={plan.weeklyUsdc} preset={preset} onDone={() => load().then(() => celebrate("in"))} />}

      <WhereMoneyIs goal={goal} isOwner={isOwner} />

      {isOwner && <Withdraw goal={goal} onDone={(closed) => (closed ? celebrate("out") : load().then(() => celebrate("out")))} />}

      <section className="card">
        <div className="row between" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Activity</h2><button className="ghost" onClick={load} disabled={pending}>{pending ? <><Spinner /> Loading from Solana…</> : "Refresh"}</button></div>
        {refreshErr && <p className="error small">{refreshErr}</p>}
        {activity === null && <div className="loading small muted"><Dots /> Reading transactions</div>}
        {activity?.length === 0 && <p className="muted small">No deposits yet. Share the link above so family can chip in.</p>}
        <ul className="activity">
          {activity?.map((a) => (
            <li key={a.sig} className={fresh.has(a.sig) ? "fresh" : undefined}>
              <span className={`dot ${a.amount > 0 ? "in" : "out"}`} aria-hidden>{a.amount > 0 ? "↓" : "↑"}</span>
              <span className="what">
                <span>
                  <span className={`amt ${a.amount > 0 ? "good" : "bad"}`}>{a.amount > 0 ? "+" : ""}{fmt(a.amount, 2)} {sym}</span>{" "}
                  <span className="muted small">
                    {a.amount > 0 && a.from ? (a.from === goal.owner ? "from you" : `from ${short(a.from)}`) : "withdrawn"}
                  </span>
                </span>
                {a.note && <span className="small">“{a.note}”</span>}
                {h && a.amount > 0 && <span className="muted tiny">{money(a.amount * rateAt(h, a.ts))} then → {money(a.amount * rateAt(h, Date.now()))} now</span>}
              </span>
              <a className="small" href={explorerTx(a.sig)} target="_blank" rel="noreferrer">{new Date(a.ts).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</a>
            </li>
          ))}
        </ul>
      </section>

      {plan && ready && (
        <WalletCheck
          remaining={plan.remainingUsdc}
          localPerAsset={plan.spot}
          usdPerAsset={ready.assetUsd || 1}
          assetHistory={ready.history}
          usdHistory={ready.usdHistory}
          cur={cur}
          asset={goal.meta.asset}
          mode={goal.meta.mode}
          onLockIn={(amount) => {
            setPreset((p) => ({ amount, n: (p?.n ?? 0) + 1 }));
            scrollToEl("contribute");
          }}
        />
      )}
    </>
  );
}

function Contribute({ goal, spot, suggested, preset, onDone }: { goal: Goal; spot: number; suggested: number; preset: { amount: number; n: number } | null; onDone: () => void }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const cur = goal.meta.cur;
  const sym = assetLabel(goal.meta.asset, CLUSTER);
  const [local, setLocal] = useState(() => String(Math.round((suggested || 10) * spot)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<false | "sign" | "confirm">(false);
  const [done, flashDone] = useFlash();
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [qrN, setQrN] = useState(0); // bumps when the QR changes, to pulse it
  const lastQr = useRef<string | null>(null);
  const [pulse, setPulse] = useState(0); // bumps on "Lock it in", to pulse the card
  const [pageUrl, setPageUrl] = useState("");
  const [copied, setCopied] = useState(false);
  // the connected wallet's balance of this goal's coin (null = no wallet / not loaded yet)
  const [balance, setBalance] = useState<number | null>(null);
  // an exact token amount (from Max or a capped pre-fill), so local-currency rounding can't push it over the balance
  const [exact, setExact] = useState<number | null>(null);
  const [capNote, setCapNote] = useState<string | null>(null);
  const touched = useRef(false); // the person typed an amount: don't overwrite it

  const typed = Math.floor((Number(local.replace(/[^\d.]/g, "")) / spot) * 100) / 100;
  const amount = exact ?? typed;
  const problem = publicKey ? depositProblem(amount, balance, sym) : null;

  const loadBalance = useCallback(async () => {
    if (!publicKey) return setBalance(null);
    try {
      setBalance(await fetchWalletBalance(connection, publicKey, new PublicKey(goal.mint)));
    } catch {
      setBalance(null); // unknown: no cap, the wallet/chain will still refuse an overdraft
    }
  }, [connection, publicKey, goal.mint]);
  useEffect(() => { loadBalance(); }, [loadBalance]);

  /** Put a token amount in the box, capped at the wallet's balance. */
  const prefill = useCallback((want: number, round: (n: number) => number) => {
    const p = prefillAmount(want, balance);
    setLocal(String(round(p.amount * spot)));
    setExact(p.capped ? p.amount : null);
    setCapNote(p.capped ? `Lowered to what your wallet holds (the plan says ${fmt(want, 2)} ${sym}).` : null);
  }, [balance, spot, sym]);

  // weekly plan amount, capped once the balance is known (unless the person already typed something)
  useEffect(() => {
    if (!touched.current) prefill(suggested || 10, Math.round);
  }, [prefill, suggested]);

  useEffect(() => setPageUrl(window.location.href.split("?")[0]), []);
  // "Lock it in" from the wallet check pre-fills the amount (in local currency at today's rate)
  useEffect(() => {
    if (preset) {
      touched.current = true;
      prefill(preset.amount, Math.ceil);
      setPulse((n) => n + 1);
    }
  }, [preset]); // only when a new Lock it in arrives

  function setMax() {
    if (balance === null || balance <= 0) return;
    touched.current = true;
    setLocal(String(Math.floor(balance * spot)));
    setExact(balance);
    setCapNote(null);
  }

  useEffect(() => {
    if (!(amount > 0) || !pageUrl) return setQr(null);
    const api = new URL("/api/pay", pageUrl);
    api.searchParams.set("goal", goal.address);
    api.searchParams.set("amount", String(amount));
    if (note.trim()) api.searchParams.set("note", note.trim());
    QRCode.toDataURL(`solana:${encodeURIComponent(api.toString())}`, { margin: 1, width: 220 }).then((url) => {
      if (lastQr.current && lastQr.current !== url) setQrN((n) => n + 1);
      lastQr.current = url;
      setQr(url);
    });
  }, [amount, note, goal.address, pageUrl]);

  async function send() {
    if (!publicKey || !(amount > 0)) return;
    if (problem) return setMsg(<span className="error">{problem}</span>);
    setBusy("sign");
    setMsg(null);
    try {
      const tx = await buildDepositTx(connection, publicKey, new PublicKey(goal.address), new PublicKey(goal.mint), amount, note);
      const sig = await sendTransaction(tx, connection);
      setBusy("confirm");
      await confirmTx(connection, sig, tx);
      flashDone();
      setMsg(<>{fmt(amount, 2)} {sym} moved to “{goal.meta.name}”. <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a></>);
      setExact(null);
      loadBalance();
      onDone();
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  const share = `Help me save for "${goal.meta.name}" on Naigo — chip in here: ${pageUrl}`;

  return (
    <section className="card" id="contribute" style={{ position: "relative" }}>
      {pulse > 0 && <span key={pulse} className="pulse-ring" aria-hidden />}
      <h2>Add to this goal</h2>
      <div className="contribute">
        <div className="grow">
          <div className="field">
            <label htmlFor="dep-amount">Amount ({cur.toUpperCase()})</label>
            <div className="inputrow">
              <input
                id="dep-amount"
                value={local}
                onChange={(e) => { touched.current = true; setExact(null); setCapNote(null); setLocal(e.target.value); }}
                inputMode="numeric"
                aria-invalid={!!problem}
                aria-describedby="dep-amount-hint"
              />
              {publicKey && (
                <button type="button" className="ghost" disabled={!(balance && balance > 0) || !!busy} onClick={setMax}>Max</button>
              )}
            </div>
            <span className="fieldhint" id="dep-amount-hint">
              = {fmt(amount, 2)} {sym} at {fmtMoney(cur, spot, 2)}
              {publicKey && <> · In your wallet: {balance === null ? "…" : <>{fmt(floorCents(balance), 2)} {sym} (≈ {fmtMoney(cur, balance * spot)})</>}</>}
            </span>
            {problem ? <span className="fieldhint error" role="alert">{problem}</span>
              : capNote && <span className="fieldhint">{capNote}</span>}
          </div>
          <div className="field">
            <label htmlFor="dep-note">Note (optional)</label>
            <input id="dep-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. From Mum" maxLength={80} />
          </div>
          {publicKey ? (
            <div className="action">
              <button className={`cta ${done ? "is-done" : ""}`} disabled={!!busy || !(amount > 0) || !!problem} onClick={send} aria-live="polite">
                {busy === "sign" ? <><Spinner /> Confirm in your wallet</>
                  : busy === "confirm" ? <><Spinner /> Confirming on Solana</>
                  : done ? <><Check /> Moved</>
                  : `Move ${fmt(amount, 2)} ${sym} → this goal`}
              </button>
              <span className="muted tiny">From {short(publicKey.toBase58())} to {goal.meta.name}</span>
            </div>
          ) : (
            <WalletButton />
          )}
          {msg && <p className="small">{msg}</p>}
          <div className="row" style={{ marginTop: 24 }}>
            <a className="ghost button" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
            <button className="ghost" onClick={async () => { await navigator.clipboard.writeText(pageUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? "Link copied" : "Copy link"}
            </button>
          </div>
          <div style={{ marginTop: 16 }}>
            {goal.meta.asset === "USDC" ? (
              <FaucetButton onDone={loadBalance} />
            ) : (
              CLUSTER === "devnet" && (
                <p className="muted tiny">
                  Devnet test {goal.meta.asset}: get some free at <a href="https://faucet.circle.com" target="_blank" rel="noreferrer">faucet.circle.com</a> (Solana devnet).
                </p>
              )
            )}
          </div>
        </div>
        {qr && (
          <div className="qr">
            <div className="qrimg">
              <img src={qr} alt="Solana Pay QR code" width={200} height={200} />
              {qrN > 0 && <span key={qrN} className="pulse-ring" aria-hidden />}
            </div>
            <span className="muted tiny">Scan with Phantom, Solflare or a Seeker (Solana Pay)</span>
          </div>
        )}
      </div>
    </section>
  );
}

function Withdraw({ goal, onDone }: { goal: Goal; onDone: (closed: boolean) => void }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const sym = assetLabel(goal.meta.asset, CLUSTER);
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState<false | { all: boolean; step: "sign" | "confirm" }>(false);
  const [done, flashDone] = useFlash();
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [closed, setClosed] = useState(false);
  const [confirming, setConfirming] = useState(false); // the "Withdraw all & close goal" confirm card
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const amtNum = Number(amt);

  useEffect(() => {
    if (!confirming) return;
    cancelRef.current?.focus(); // the safe choice has focus
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeConfirm();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming]);
  function closeConfirm() {
    setConfirming(false);
    setTimeout(() => openerRef.current?.focus(), 0);
  }

  async function run(all: boolean) {
    if (!publicKey) return;
    const amount = all ? goal.balance : Number(amt);
    if (!all && !(amount > 0 && amount <= goal.balance)) return setMsg(<span className="error">Enter an amount up to {goal.balance} {sym}</span>);
    setConfirming(false);
    setBusy({ all, step: "sign" });
    setMsg(null);
    try {
      const tx = await buildWithdrawTx(connection, publicKey, new PublicKey(goal.address), new PublicKey(goal.mint), amount, all);
      const sig = await sendTransaction(tx, connection);
      setBusy({ all, step: "confirm" });
      await confirmTx(connection, sig, tx);
      flashDone();
      setMsg(
        <>
          {fmt(amount, 2)} {sym} moved to your wallet ({short(publicKey.toBase58())}){all && " and the goal is closed"}.{" "}
          <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a>
          {all && <> · <a href="/">Back to your goals</a></>}
        </>,
      );
      if (all) { setClosed(true); onDone(true); }
      else { setAmt(""); onDone(false); }
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Withdraw to your wallet</h2>
      {!closed && (
        <div className="stack">
          <div className="row">
            <input className="grow" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={`Amount in ${sym}`} aria-label={`Amount to withdraw, in ${sym}`} inputMode="decimal" />
            <button className={done ? "is-done" : undefined} disabled={!!busy} onClick={() => run(false)} aria-live="polite">
              {busy && !busy.all ? <><Spinner /> {busy.step === "sign" ? "Confirm in wallet" : "Confirming"}</>
                : done ? <><Check /> Withdrawn</>
                : amtNum > 0 ? `Withdraw ${fmt(amtNum, 2)} ${sym}` : "Withdraw"}
            </button>
          </div>
          {confirming ? (
            <div className="confirmcard" role="alertdialog" aria-labelledby="close-q" aria-describedby="close-d">
              <p id="close-q" className="q">
                {goal.balance > 0
                  ? <>Move all {fmt(goal.balance, 2)} {sym} to your wallet and close this goal?</>
                  : <>Close this goal? It&apos;s empty, so nothing moves.</>}
              </p>
              <p id="close-d" className="muted small">This can&apos;t be undone.</p>
              <div className="row">
                <button ref={cancelRef} className="ghost" onClick={closeConfirm}>Cancel</button>
                <button className="danger" onClick={() => run(true)}>Withdraw &amp; close</button>
              </div>
            </div>
          ) : (
            <div>
              <button ref={openerRef} className="ghost" disabled={!!busy} onClick={() => { setMsg(null); setConfirming(true); }}>
                {busy && busy.all ? <><Spinner /> {busy.step === "sign" ? "Confirm in wallet" : "Confirming"}</> : <>Withdraw all &amp; close goal</>}
              </button>
            </div>
          )}
          <span className="muted tiny">Only your wallet can move money out. It goes back to {publicKey ? short(publicKey.toBase58()) : "your wallet"}.</span>
        </div>
      )}
      {msg && <p>{msg}</p>}
    </section>
  );
}

function WhereMoneyIs({ goal, isOwner }: { goal: Goal; isOwner: boolean }) {
  const sym = assetLabel(goal.meta.asset, CLUSTER);
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(goal.address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <section className="card">
      <h2>Where your money is</h2>
      <div className="stack">
        <div className="addr small">
          <span className="muted">Goal account</span>
          <code>{short(goal.address)}</code>
          <button className="ghost" onClick={copy} style={{ padding: "6px 12px" }}>{copied ? "Copied" : "Copy"}</button>
          <a href={explorerAddr(goal.address)} target="_blank" rel="noreferrer">Explorer ↗</a>
        </div>
        <div className="addr small">
          <span className="muted">Controlled by</span>
          <a href={explorerAddr(goal.owner)} target="_blank" rel="noreferrer"><code>{short(goal.owner)}</code></a>
          {isOwner && <span className="good">that’s you</span>}
        </div>
        <span className="muted tiny">
          A {sym} account only {isOwner ? "your" : "the owner's"} wallet controls. Phantom shows your main balance only — goal money appears here.
        </span>
      </div>
    </section>
  );
}
