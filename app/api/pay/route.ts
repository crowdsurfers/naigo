// Solana Pay "transaction request" endpoint.
// A relative scans the QR with Phantom/Solflare/Seeker, their wallet calls this endpoint,
// and gets back a ready-made USDC transfer into the goal to approve.
// Spec: https://docs.solanapay.com/spec#specification-transaction-request
import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { RPC_URL } from "@/lib/config";
import { buildDepositTx, fetchGoal } from "@/lib/goals";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { headers: cors });
}

export async function GET(req: NextRequest) {
  const icon = new URL("/icon.png", req.nextUrl.origin).toString();
  return NextResponse.json({ label: "Naira Goals", icon }, { headers: cors });
}

export async function POST(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams;
    const goalAddr = q.get("goal");
    const amount = Number(q.get("amount"));
    if (!goalAddr || !(amount > 0)) throw new Error("goal and amount are required");
    const { account } = await req.json();
    const payer = new PublicKey(account);
    const conn = new Connection(RPC_URL, "confirmed");
    const goal = await fetchGoal(conn, goalAddr); // validates it is a real goal created by this app
    const tx = await buildDepositTx(conn, payer, new PublicKey(goalAddr), new PublicKey(goal.mint), amount, q.get("note") ?? undefined);
    const transaction = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    return NextResponse.json(
      { transaction, message: `Sending ${amount} ${goal.meta.asset} to "${goal.meta.name}"` },
      { headers: cors },
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400, headers: cors });
  }
}
