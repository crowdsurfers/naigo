"use client";
// Home page "Can your wallet cover it?": the goal page's read-only wallet check (same component, same
// /api/wallet-check route), run against a goal described here. No wallet connection is needed.
// "Protect this goal →" hands the name and amount to the create-goal form.
import { useState } from "react";
import { fmt } from "@/lib/rates";
import { CLUSTER } from "@/lib/config";
import { currencyInfo } from "@/lib/currencies";
import { assetLabel } from "@/lib/goalText";
import type { RatesData } from "@/lib/useRates";
import WalletCheck from "./goal/[address]/WalletCheck";

export default function HomeCheck({
  cur,
  rates,
  onProtect,
  onSkip,
}: {
  cur: string;
  rates: RatesData | null; // home rates for `cur` per USDC
  onProtect: (goal: { name: string; target: string }) => void;
  onSkip: () => void; // open an empty create-goal form: the check is optional
}) {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const ready = rates && rates.currency === cur && rates.asset === "USDC" && rates.history.length ? rates : null;
  const spot = ready ? ready.history[ready.history.length - 1][1] : null;
  const local = Number(target.replace(/[^\d.]/g, ""));
  // follows the dollar: the goal needs today's cost in USDC
  const remaining = spot && local > 0 ? local / spot : 0;
  const sym = assetLabel("USDC", CLUSTER);
  const C = cur.toUpperCase();
  const skip = <button type="button" className="linkbtn small" onClick={onSkip}>Skip the check — create a goal directly</button>;

  const fields = (
    <>
    <div className="formgrid">
      <div className="field">
        <label htmlFor="cover-name">What are you saving for?</label>
        <input id="cover-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. A big purchase" maxLength={60} />
      </div>
      <div className="field">
        <label htmlFor="cover-amount">What does it cost today? ({C})</label>
        <input id="cover-amount" value={target} onChange={(e) => setTarget(e.target.value)} inputMode="numeric" placeholder={`e.g. ${fmt(1_000_000)}`} />
        <span className="fieldhint">
          {remaining > 0 ? <>≈ {fmt(remaining, 2)} USDC at today&apos;s rate · </> : null}Follows the dollar
        </span>
      </div>
    </div>
    <p style={{ margin: "-4px 0 16px" }}>{skip}</p>
    </>
  );

  if (!ready || !spot) {
    return (
      <section className="card" id="cover-check">
        <h2 style={{ margin: 0 }}>Can your wallet cover it?</h2>
        <p className="muted small">Loading live {C} rates from CoinGecko…</p>
        <p style={{ margin: 0 }}>{skip}</p>
      </section>
    );
  }

  return (
    <WalletCheck
      id="cover-check"
      heading="Can your wallet cover it?"
      intro={`Paste any Solana wallet. We check whether its holdings could pay for your goal in ${currencyInfo(cur).name}, today and after a bad week. Read-only: no wallet connection, nothing signed.`}
      fields={fields}
      checkLabel="Check this wallet"
      canCheck={remaining > 0}
      remaining={remaining}
      localPerAsset={spot}
      usdPerAsset={ready.assetUsd || 1}
      assetHistory={ready.history}
      usdHistory={ready.usdHistory}
      cur={cur}
      asset="USDC"
      mode="dollar"
      action={
        <div className="action">
          <button className="cta" onClick={() => onProtect({ name: name.trim(), target })}>Protect this goal →</button>
          <span className="muted tiny">
            Opens the goal form with this name and amount. You connect a wallet only to create it{CLUSTER === "devnet" ? ` (devnet: saves in ${sym})` : ""}.
          </span>
        </div>
      }
    />
  );
}
