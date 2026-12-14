"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import QRCode from "qrcode";
import { useRates } from "@/lib/useRates";
import { buildPlan, fmt, nairaProtected, rateAt } from "@/lib/rates";
import { buildDepositTx, buildWithdrawTx, confirmTx, fetchActivity, fetchGoal, type Activity, type Goal } from "@/lib/goals";
import { CLUSTER, explorerAddr, explorerTx } from "@/lib/config";
import { currencyInfo, fmtMoney } from "@/lib/currencies";
import { assetLabel, modeLabel, pegWarning, planWords } from "@/lib/goalText";
import { FaucetButton, PegWarning, Progress, WalletButton } from "../../ui";
import WalletCheck from "./WalletCheck";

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

  const load = useCallback(async () => {
    try {
      setErr(null);
      const g = await fetchGoal(connection, address);
      setGoal(g);
      setActivity(await fetchActivity(connection, g));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [connection, address]);

  useEffect(() => {
    load();
  }, [load]);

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

  if (err) return <section className="card"><p className="error">{err}</p></section>;
  if (!goal) return <p className="muted">Loading goal from the chain…</p>;

  const isOwner = publicKey?.toBase58() === goal.owner;
  const cur = goal.meta.cur;
  const curName = currencyInfo(cur).name;
  const money = (n: number, dp = 0) => fmtMoney(cur, n, dp);
  const sym = assetLabel(goal.meta.asset, CLUSTER);

  return (
    <>
      <section className="card">
        <div className="row between">
          <h1>{goal.meta.name}</h1>
          <span className="pill">{modeLabel(goal.meta.mode, goal.meta.asset, cur)} · {cur.toUpperCase()} · {sym}</span>
        </div>
        <p className="muted">
          Due {new Date(goal.meta.due).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
          {plan && <> · {Math.ceil(plan.daysLeft)} days left</>} · owned by{" "}
          <a href={explorerAddr(goal.owner)} target="_blank" rel="noreferrer">{short(goal.owner)}</a>
        </p>
        {rateError && <p className="error">Rates unavailable: {rateError}</p>}
        {!plan && !rateError && <p className="muted small">Loading live {cur.toUpperCase()} rates from CoinGecko…</p>}
        <PegWarning text={ready ? pegWarning(goal.meta.asset, ready.peg) : null} />
        {plan && (
          <>
            <Progress value={plan.progress} />
            <div className="stats">
              <div className="stat"><span className="muted small">Saved</span><b>{fmt(goal.balance, 2)} {sym}</b><span className="muted tiny">≈ {money(plan.savedNgnNow)} today</span></div>
              <div className="stat"><span className="muted small">Target</span><b>{fmt(plan.targetUsdc, 2)} {sym}</b>
                <span className="muted tiny">{goal.meta.mode === "dollar" ? `≈ ${money(plan.targetNgnAtDue)} expected on due date` : `covers ${money(goal.meta.targetNgn)} with a safety buffer`}</span></div>
              <div className="stat"><span className="muted small">Put aside weekly</span><b>{fmt(plan.weeklyUsdc, 2)} {sym}</b><span className="muted tiny">≈ {money(plan.weeklyNgnNow)} at today&apos;s rate</span></div>
              {protectedLocal !== null && (
                <div className="stat"><span className="muted small">Value protected vs holding {curName}</span>
                  <b className={protectedLocal >= 0 ? "good" : "bad"}>{protectedLocal >= 0 ? "+" : "−"}{money(Math.abs(protectedLocal))}</b>
                  <span className="muted tiny">each deposit valued at its day&apos;s rate vs today</span></div>
              )}
            </div>
            {plan.nudge && <p className="nudge">{plan.nudge}</p>}
            {goal.meta.mode === "dollar" && (
              <p className="muted small">
                When you created this goal it cost {money(goal.meta.targetNgn)} ({money(goal.meta.rate, 2)}/{goal.meta.asset}). At today&apos;s rate the same thing costs about {money(plan.targetUsdc * plan.spot)}.
              </p>
            )}
          </>
        )}
      </section>

      <WhereMoneyIs goal={goal} isOwner={isOwner} />

      {plan && <Contribute goal={goal} spot={plan.spot} suggested={plan.weeklyUsdc} preset={preset} onDone={load} />}
      {isOwner && <Withdraw goal={goal} onDone={load} />}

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
            document.getElementById("contribute")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
      )}

      <section className="card">
        <div className="row between"><h2>Activity</h2><button className="ghost" onClick={load}>Refresh</button></div>
        {activity === null && <p className="muted">Reading transactions…</p>}
        {activity?.length === 0 && <p className="muted">No deposits yet. Share the link below the contribute box to let family chip in.</p>}
        <ul className="activity">
          {activity?.map((a) => (
            <li key={a.sig}>
              <span className={a.amount > 0 ? "good" : "bad"}>{a.amount > 0 ? "+" : ""}{fmt(a.amount, 2)} {sym}</span>
              <span className="muted small">
                {a.amount > 0 && a.from ? (a.from === goal.owner ? "you" : short(a.from)) : "withdrawn"}
                {a.note && <> · “{a.note}”</>}
                {h && a.amount > 0 && <> · {money(a.amount * rateAt(h, a.ts))} then → {money(a.amount * rateAt(h, Date.now()))} now</>}
              </span>
              <a className="small" href={explorerTx(a.sig)} target="_blank" rel="noreferrer">{new Date(a.ts).toLocaleDateString("en-GB")}</a>
            </li>
          ))}
        </ul>
      </section>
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
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState("");

  const amount = Math.floor((Number(local.replace(/[^\d.]/g, "")) / spot) * 100) / 100;

  useEffect(() => setPageUrl(window.location.href.split("?")[0]), []);
  // "Lock it in" from the wallet check pre-fills the amount (in local currency at today's rate)
  useEffect(() => {
    if (preset) setLocal(String(Math.ceil(preset.amount * spot)));
  }, [preset, spot]);

  useEffect(() => {
    if (!(amount > 0) || !pageUrl) return setQr(null);
    const api = new URL("/api/pay", pageUrl);
    api.searchParams.set("goal", goal.address);
    api.searchParams.set("amount", String(amount));
    if (note.trim()) api.searchParams.set("note", note.trim());
    QRCode.toDataURL(`solana:${encodeURIComponent(api.toString())}`, { margin: 1, width: 220 }).then(setQr);
  }, [amount, note, goal.address, pageUrl]);

  async function send() {
    if (!publicKey || !(amount > 0)) return;
    setBusy(true);
    setMsg(null);
    try {
      const tx = await buildDepositTx(connection, publicKey, new PublicKey(goal.address), new PublicKey(goal.mint), amount, note);
      const sig = await sendTransaction(tx, connection);
      await confirmTx(connection, sig, tx);
      setMsg(<>{fmt(amount, 2)} {sym} moved to “{goal.meta.name}”. <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a></>);
      onDone();
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  const share = `Help me save for "${goal.meta.name}" — chip in here: ${pageUrl}`;

  return (
    <section className="card" id="contribute">
      <h2>Add to this goal</h2>
      <p className="muted small">Anyone can contribute — you, or family and friends with the link.</p>
      <div className="contribute">
        <div className="grow">
          <label>Amount in {currencyInfo(cur).name} ({cur.toUpperCase()})
            <input value={local} onChange={(e) => setLocal(e.target.value)} inputMode="numeric" />
            <span className="muted small">= {fmt(amount, 2)} {sym} at {fmtMoney(cur, spot, 2)}</span>
          </label>
          <label>Note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="From Mum" maxLength={80} />
          </label>
          {publicKey ? (
            <div className="action">
              <button disabled={busy || !(amount > 0)} onClick={send}>
                {busy ? "Confirm in your wallet…" : `Move ${fmt(amount, 2)} ${sym} from your wallet → this goal`}
              </button>
              <span className="muted tiny">From: {short(publicKey.toBase58())} · To: {goal.meta.name}</span>
            </div>
          ) : (
            <WalletButton />
          )}
          {msg && <p>{msg}</p>}
          {goal.meta.asset === "USDC" ? (
            <FaucetButton />
          ) : (
            CLUSTER === "devnet" && (
              <p className="muted tiny">
                Devnet test {goal.meta.asset}: get some free at <a href="https://faucet.circle.com" target="_blank" rel="noreferrer">faucet.circle.com</a> (Solana devnet).
              </p>
            )
          )}
          <div className="row">
            <a className="ghost button" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
            <button className="ghost" onClick={() => navigator.clipboard.writeText(pageUrl)}>Copy link</button>
          </div>
        </div>
        {qr && (
          <div className="qr">
            <img src={qr} alt="Solana Pay QR code" />
            <span className="muted tiny">Scan with Phantom, Solflare or a Seeker to pay with Solana Pay</span>
          </div>
        )}
      </div>
    </section>
  );
}

function Withdraw({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const sym = assetLabel(goal.meta.asset, CLUSTER);
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [closed, setClosed] = useState(false);
  const amtNum = Number(amt);

  async function run(all: boolean) {
    if (!publicKey) return;
    const amount = all ? goal.balance : Number(amt);
    if (!all && !(amount > 0 && amount <= goal.balance)) return setMsg(<span className="error">Enter an amount up to {goal.balance} {sym}</span>);
    if (all && !confirm(`Move all ${goal.balance} ${sym} to your wallet and close this goal? This can't be undone.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const tx = await buildWithdrawTx(connection, publicKey, new PublicKey(goal.address), new PublicKey(goal.mint), amount, all);
      const sig = await sendTransaction(tx, connection);
      await confirmTx(connection, sig, tx);
      setMsg(
        <>
          {fmt(amount, 2)} {sym} moved to your wallet ({short(publicKey.toBase58())}){all && " and the goal is closed"}.{" "}
          <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a>
          {all && <> · <a href="/">Back to your goals</a></>}
        </>,
      );
      if (all) setClosed(true);
      else { setAmt(""); onDone(); }
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Withdraw to your wallet</h2>
      <p className="muted small">Only your wallet can move money out of this goal.</p>
      {!closed && (
        <div className="row">
          <input value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={`${sym} amount`} inputMode="decimal" />
          <button disabled={busy} onClick={() => run(false)}>
            {amtNum > 0 ? `Withdraw ${fmt(amtNum, 2)} ${sym} → your wallet` : `Withdraw ${sym} → your wallet`}
          </button>
          <button className="ghost" disabled={busy} onClick={() => run(true)}>Withdraw all &amp; close goal → your wallet</button>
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
      <p className="small">Held in this goal&apos;s own {sym} account, which only {isOwner ? "your" : "the owner's"} wallet controls.</p>
      <div className="row small">
        <span>Goal account: <code>{short(goal.address)}</code></span>
        <button className="ghost" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</button>
        <a href={explorerAddr(goal.address)} target="_blank" rel="noreferrer">View on Solana Explorer</a>
      </div>
      <p className="small">
        Owner: <a href={explorerAddr(goal.owner)} target="_blank" rel="noreferrer">{short(goal.owner)}</a> ✓{isOwner && " (you)"}
      </p>
      <p className="muted tiny">
        Phantom shows only your main {sym} balance — money in goals appears here, and Withdraw sends it back to your wallet.
      </p>
    </section>
  );
}
