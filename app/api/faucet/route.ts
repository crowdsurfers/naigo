// Devnet-only faucet for the app's Test USDC token. Mints 50 to a wallet, creating its token
// account if needed. Signed server-side by the test mint authority (TEST_MINT_AUTHORITY_SECRET).
import { NextRequest, NextResponse } from "next/server";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { CLUSTER, RPC_URL, USDC_DECIMALS, USDC_MINT } from "@/lib/config";

const AMOUNT = 50;
const HOUR = 3_600_000;
const PER_WALLET = 3;
const PER_IP = 10; // stops one visitor draining the authority's SOL with fresh wallets

// In-memory, per server instance: good enough to stop casual abuse of a devnet faucet.
const hits = new Map<string, number[]>();
function allow(key: string, max: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= max) return false;
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function authority(): Keypair | null {
  const secret = process.env.TEST_MINT_AUTHORITY_SECRET;
  if (!secret) return null;
  return Keypair.fromSecretKey(Buffer.from(secret, "base64"));
}

export async function POST(req: NextRequest) {
  if (CLUSTER === "mainnet-beta") {
    return NextResponse.json({ error: "The test USDC faucet is only available on devnet." }, { status: 403 });
  }
  const auth = authority();
  if (!auth) return NextResponse.json({ error: "Faucet is not set up on this server." }, { status: 503 });

  let wallet: PublicKey;
  try {
    wallet = new PublicKey((await req.json()).wallet);
    if (!PublicKey.isOnCurve(wallet.toBytes())) throw new Error();
  } catch {
    return NextResponse.json({ error: "Send a valid wallet address." }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (!allow(`w:${wallet.toBase58()}`, PER_WALLET) || !allow(`ip:${ip}`, PER_IP)) {
    return NextResponse.json({ error: "Faucet limit reached (3 per wallet per hour). Try again later." }, { status: 429 });
  }

  try {
    const conn = new Connection(RPC_URL, "confirmed");
    const mint = new PublicKey(USDC_MINT);
    const ata = getAssociatedTokenAddressSync(mint, wallet);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(auth.publicKey, ata, wallet, mint),
      createMintToCheckedInstruction(mint, ata, auth.publicKey, BigInt(AMOUNT * 10 ** USDC_DECIMALS), USDC_DECIMALS),
    );
    const signature = await sendAndConfirmTransaction(conn, tx, [auth], { commitment: "confirmed" });
    return NextResponse.json({ signature, amount: AMOUNT });
  } catch (e) {
    const m = (e as Error).message;
    const hint = /owner does not match|0x4\b/i.test(m)
      ? "NEXT_PUBLIC_USDC_MINT is not the test mint this faucet controls."
      : /insufficient|0x1\b|debit an account/i.test(m)
        ? "The faucet is out of devnet SOL for fees."
        : "Minting failed. Try again in a moment.";
    console.error("faucet error:", m.slice(0, 300));
    return NextResponse.json({ error: hint }, { status: 500 });
  }
}
