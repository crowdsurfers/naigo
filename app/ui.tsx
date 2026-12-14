"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { CLUSTER } from "@/lib/config";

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
