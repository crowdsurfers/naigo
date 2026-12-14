"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import QRCode from "qrcode";
import { useRates } from "@/lib/useRates";
import { buildPlan, fmt, nairaProtected, rateAt } from "@/lib/rates";
import { buildDepositTx, buildWithdrawTx, confirmTx, fetchActivity, fetchGoal, type Activity, type Goal } from "@/lib/goals";
import { explorerAddr, explorerTx } from "@/lib/config";
import { FaucetButton, Progress, WalletButton } from "../../ui";
import WalletCheck from "./WalletCheck";

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export default function GoalPage() {
  const { address } = useParams<{ address: string }>();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { data: rates, error: rateError } = useRates();
  const [goal, setGoal] = useState<Goal | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preset, setPreset] = useState<{ usdc: number; n: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const g = await fetchGoal(connection, address);
      setGoal(g);
      setActivity(await fetchActivity(connection, address));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [connection, address]);

  useEffect(() => {
    load();
  }, [load]);

  const h = rates?.history;
  const plan = useMemo(
    () =>
      goal && h
        ? buildPlan({ history: h, mode: goal.meta.mode, targetNgn: goal.meta.targetNgn, dueTs: goal.meta.due, savedUsdc: goal.balanceUsdc, createdRate: goal.meta.rate })
        : null,
    [goal, h],
  );
  const deposits = (activity ?? []).filter((a) => a.usdc > 0).map((a) => ({ ts: a.ts, usdc: a.usdc }));
  const protectedNgn = h && deposits.length ? nairaProtected(h, deposits) : null;

  if (err) return <section className="card"><p className="error">{err}</p></section>;
  if (!goal) return <p className="muted">Loading goal from the chain…</p>;

  const isOwner = publicKey?.toBase58() === goal.owner;

  return (
    <>
      <section className="card">
        <div className="row between">
          <h1>{goal.meta.name}</h1>
          <span className="pill">{goal.meta.mode === "dollar" ? "Follows the dollar" : "Fixed in naira"}</span>
        </div>
        <p className="muted">
          Due {new Date(goal.meta.due).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" })}
          {plan && <> · {Math.ceil(plan.daysLeft)} days left</>} · owned by{" "}
          <a href={explorerAddr(goal.owner)} target="_blank" rel="noreferrer">{short(goal.owner)}</a>
        </p>
        {rateError && <p className="error">Rates unavailable: {rateError}</p>}
        {plan && (
          <>
            <Progress value={plan.progress} />
            <div className="stats">
              <div className="stat"><span className="muted small">Saved</span><b>{fmt(goal.balanceUsdc, 2)} USDC</b><span className="muted tiny">≈ ₦{fmt(plan.savedNgnNow)} today</span></div>
              <div className="stat"><span className="muted small">Target</span><b>{fmt(plan.targetUsdc, 2)} USDC</b>
                <span className="muted tiny">{goal.meta.mode === "dollar" ? `≈ ₦${fmt(plan.targetNgnAtDue)} expected on due date` : `covers ₦${fmt(goal.meta.targetNgn)} with a safety buffer`}</span></div>
              <div className="stat"><span className="muted small">Put aside weekly</span><b>{fmt(plan.weeklyUsdc, 2)} USDC</b><span className="muted tiny">≈ ₦{fmt(plan.weeklyNgnNow)} at today&apos;s rate</span></div>
              {protectedNgn !== null && (
                <div className="stat"><span className="muted small">Value protected vs holding naira</span>
                  <b className={protectedNgn >= 0 ? "good" : "bad"}>{protectedNgn >= 0 ? "+" : "−"}₦{fmt(Math.abs(protectedNgn))}</b>
                  <span className="muted tiny">each deposit valued at its day&apos;s rate vs today</span></div>
              )}
            </div>
            {plan.nudge && <p className="nudge">{plan.nudge}</p>}
            {goal.meta.mode === "dollar" && (
              <p className="muted small">
                When you created this goal it cost ₦{fmt(goal.meta.targetNgn)} (₦{fmt(goal.meta.rate, 2)}/USDC). At today&apos;s rate the same thing costs about ₦{fmt(plan.targetUsdc * plan.spot)}.
              </p>
            )}
          </>
        )}
      </section>

      <WhereMoneyIs goal={goal} isOwner={isOwner} />

      {plan && <Contribute goal={goal} spot={plan.spot} suggestedUsdc={plan.weeklyUsdc} preset={preset} onDone={load} />}
      {isOwner && <Withdraw goal={goal} onDone={load} />}

      {plan && h && (
        <WalletCheck
          remainingUsdc={plan.remainingUsdc}
          ngnPerUsdc={plan.spot}
          usdPerUsdc={rates?.spot?.["usd-coin"]?.usd || 1}
          ngnHistory={h}
          mode={goal.meta.mode}
          onLockIn={(usdc) => {
            setPreset((p) => ({ usdc, n: (p?.n ?? 0) + 1 }));
            document.getElementById("contribute")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
        />
      )}

      <section className="card">
        <div className="row between"><h2>Activity</h2><button className="ghost" onClick={load}>Refresh</button></div>
        {activity === null && <p className="muted">Reading transactions…</p>}
        {activity?.length === 0 && <p className="muted">No deposits yet.</p>}
        <ul className="activity">
          {activity?.map((a) => (
            <li key={a.sig}>
              <span className={a.usdc > 0 ? "good" : "bad"}>{a.usdc > 0 ? "+" : ""}{fmt(a.usdc, 2)} USDC</span>
              <span className="muted small">
                {a.usdc > 0 && a.from ? (a.from === goal.owner ? "you" : short(a.from)) : "withdrawn"}
                {a.note && <> · “{a.note}”</>}
                {h && a.usdc > 0 && <> · ₦{fmt(a.usdc * rateAt(h, a.ts))} then → ₦{fmt(a.usdc * rateAt(h, Date.now()))} now</>}
              </span>
              <a className="small" href={explorerTx(a.sig)} target="_blank" rel="noreferrer">{new Date(a.ts).toLocaleDateString("en-NG")}</a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Contribute({ goal, spot, suggestedUsdc, preset, onDone }: { goal: Goal; spot: number; suggestedUsdc: number; preset: { usdc: number; n: number } | null; onDone: () => void }) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const [ngn, setNgn] = useState(() => String(Math.round((suggestedUsdc || 10) * spot)));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState("");

  const usdc = Math.floor((Number(ngn.replace(/[,\s₦]/g, "")) / spot) * 100) / 100;

  useEffect(() => setPageUrl(window.location.href.split("?")[0]), []);
  // "Lock it in" from the wallet check pre-fills the amount (in naira at today's rate)
  useEffect(() => {
    if (preset) setNgn(String(Math.ceil(preset.usdc * spot)));
  }, [preset, spot]);

  useEffect(() => {
    if (!(usdc > 0) || !pageUrl) return setQr(null);
    const api = new URL("/api/pay", pageUrl);
    api.searchParams.set("goal", goal.address);
    api.searchParams.set("amount", String(usdc));
    if (note.trim()) api.searchParams.set("note", note.trim());
    QRCode.toDataURL(`solana:${encodeURIComponent(api.toString())}`, { margin: 1, width: 220 }).then(setQr);
  }, [usdc, note, goal.address, pageUrl]);

  async function send() {
    if (!publicKey || !(usdc > 0)) return;
    setBusy(true);
    setMsg(null);
    try {
      const tx = await buildDepositTx(connection, publicKey, new PublicKey(goal.address), usdc, note);
      const sig = await sendTransaction(tx, connection);
      await confirmTx(connection, sig, tx);
      setMsg(<>{fmt(usdc, 2)} USDC moved to “{goal.meta.name}”. <a href={explorerTx(sig)} target="_blank" rel="noreferrer">View transaction</a></>);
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
          <label>Amount in naira
            <input value={ngn} onChange={(e) => setNgn(e.target.value)} inputMode="numeric" />
            <span className="muted small">= {fmt(usdc, 2)} USDC at ₦{fmt(spot, 2)}</span>
          </label>
          <label>Note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="From Aunty Bisi" maxLength={80} />
          </label>
          {publicKey ? (
            <div className="action">
              <button disabled={busy || !(usdc > 0)} onClick={send}>
                {busy ? "Confirm in your wallet…" : `Move ${fmt(usdc, 2)} USDC from your wallet → this goal`}
              </button>
              <span className="muted tiny">From: {short(publicKey.toBase58())} · To: {goal.meta.name}</span>
            </div>
          ) : (
            <WalletButton />
          )}
          {msg && <p>{msg}</p>}
          <FaucetButton />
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
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  const [closed, setClosed] = useState(false);
  const amtNum = Number(amt);

  async function run(all: boolean) {
    if (!publicKey) return;
    const usdc = all ? goal.balanceUsdc : Number(amt);
    if (!all && !(usdc > 0 && usdc <= goal.balanceUsdc)) return setMsg(<span className="error">Enter an amount up to {goal.balanceUsdc} USDC</span>);
    if (all && !confirm(`Move all ${goal.balanceUsdc} USDC to your wallet and close this goal? This can't be undone.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const tx = await buildWithdrawTx(connection, publicKey, new PublicKey(goal.address), usdc, all);
      const sig = await sendTransaction(tx, connection);
      await confirmTx(connection, sig, tx);
      setMsg(
        <>
          {fmt(usdc, 2)} USDC moved to your wallet ({short(publicKey.toBase58())}){all && " and the goal is closed"}.{" "}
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
          <input value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="USDC amount" inputMode="decimal" />
          <button disabled={busy} onClick={() => run(false)}>
            {amtNum > 0 ? `Withdraw ${fmt(amtNum, 2)} USDC → your wallet` : "Withdraw USDC → your wallet"}
          </button>
          <button className="ghost" disabled={busy} onClick={() => run(true)}>Withdraw all &amp; close goal → your wallet</button>
        </div>
      )}
      {msg && <p>{msg}</p>}
    </section>
  );
}

function WhereMoneyIs({ goal, isOwner }: { goal: Goal; isOwner: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(goal.address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <section className="card">
      <h2>Where your money is</h2>
      <p className="small">Held in this goal&apos;s own USDC account, which only {isOwner ? "your" : "the owner's"} wallet controls.</p>
      <div className="row small">
        <span>Goal account: <code>{short(goal.address)}</code></span>
        <button className="ghost" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</button>
        <a href={explorerAddr(goal.address)} target="_blank" rel="noreferrer">View on Solana Explorer</a>
      </div>
      <p className="small">
        Owner: <a href={explorerAddr(goal.owner)} target="_blank" rel="noreferrer">{short(goal.owner)}</a> ✓{isOwner && " (you)"}
      </p>
      <p className="muted tiny">
        Phantom shows only your main USDC balance — money in goals appears here, and Withdraw sends it back to your wallet.
      </p>
    </section>
  );
}
