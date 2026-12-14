"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { CLUSTER, explorerTx } from "@/lib/config";

// Wallet button must only render in the browser
export const WalletButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

export function Header() {
  return (
    <header className="header">
      <Link href="/" className="brand">
        <span className="logo">₦</span> Naira Goals
      </Link>
      <div className="row">
        {CLUSTER === "devnet" && <span className="pill">devnet</span>}
        <WalletButton />
      </div>
    </header>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="bar">
      <div className="fill" style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function DataBadge() {
  return (
    <p className="databadge">
      Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Coingecko API</a>
    </p>
  );
}

/** Devnet only: asks /api/faucet for 50 Test USDC for the connected wallet. */
export function FaucetButton({ onDone }: { onDone?: () => void }) {
  const { publicKey } = useWallet();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<React.ReactNode>(null);
  if (CLUSTER !== "devnet" || !publicKey) return null;
  const addr = publicKey.toBase58();

  async function get() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: addr }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `Faucet error ${res.status}`);
      setMsg(<>{j.amount} test USDC moved to your wallet ({addr.slice(0, 4)}…{addr.slice(-4)}). <a href={explorerTx(j.signature)} target="_blank" rel="noreferrer">View transaction</a></>);
      onDone?.();
    } catch (e) {
      setMsg(<span className="error">{(e as Error).message}</span>);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="action">
      <button className="ghost" disabled={busy} onClick={get}>{busy ? "Minting…" : "Get 50 test USDC"}</button>
      <span className="muted tiny">Devnet test money — not real</span>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
