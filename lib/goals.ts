// On-chain goal vaults.
//
// Each goal is its own USDC token account, created at an address derived from the owner's wallet
// plus a random seed (createAccountWithSeed). The owner's wallet is the token account's authority,
// so only they can withdraw — no custom program, no custody, nothing held by this app.
// Goal details (name, target, due date, mode) are written in a Memo in the creation transaction,
// so everything can be rebuilt from the chain without a database.
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import {
  ACCOUNT_SIZE,
  TOKEN_PROGRAM_ID,
  createInitializeAccount3Instruction,
  createTransferCheckedInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Buffer } from "buffer";
import { APP_TAG, USDC_DECIMALS, USDC_MINT } from "./config";
import type { GoalMode } from "./rates";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const usdcMint = () => new PublicKey(USDC_MINT);

export interface GoalMeta {
  app: typeof APP_TAG;
  v: 1;
  name: string;
  mode: GoalMode;
  targetNgn: number;
  due: number; // ms timestamp
  rate: number; // NGN/USDC at creation (CoinGecko)
}

export interface Goal {
  address: string;
  owner: string;
  balanceUsdc: number;
  meta: GoalMeta;
  createdTs: number;
}

export interface Activity {
  sig: string;
  ts: number;
  usdc: number; // + deposit, - withdrawal
  from: string | null;
  note: string | null;
}

function memoIx(signer: PublicKey, text: string) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(text, "utf8"),
  });
}

const toRaw = (usdc: number) => BigInt(Math.round(usdc * 10 ** USDC_DECIMALS));

async function withBlockhash(conn: Connection, tx: Transaction, feePayer: PublicKey) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = feePayer;
  return tx;
}

/** Wait for confirmation until the tx's blockhash expires, instead of a fixed timeout. */
export async function confirmTx(conn: Connection, signature: string, tx: Transaction) {
  if (!tx.recentBlockhash || tx.lastValidBlockHeight == null) throw new Error("Transaction has no blockhash");
  const res = await conn.confirmTransaction(
    { signature, blockhash: tx.recentBlockhash, lastValidBlockHeight: tx.lastValidBlockHeight },
    "confirmed",
  );
  if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
  return res;
}

export async function buildCreateGoalTx(conn: Connection, owner: PublicKey, meta: Omit<GoalMeta, "app" | "v">) {
  const seed = "ng" + Math.random().toString(36).slice(2, 12); // ≤ 32 chars
  const goal = await PublicKey.createWithSeed(owner, seed, TOKEN_PROGRAM_ID);
  const lamports = await conn.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
  const full: GoalMeta = { app: APP_TAG, v: 1, ...meta, name: meta.name.slice(0, 60) };
  const tx = new Transaction().add(
    SystemProgram.createAccountWithSeed({
      fromPubkey: owner,
      basePubkey: owner,
      seed,
      newAccountPubkey: goal,
      lamports,
      space: ACCOUNT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccount3Instruction(goal, usdcMint(), owner),
    memoIx(owner, JSON.stringify(full)),
  );
  return { tx: await withBlockhash(conn, tx, owner), goal };
}

/** Anyone (owner or a relative) sends USDC from their wallet into a goal. */
export async function buildDepositTx(conn: Connection, payer: PublicKey, goal: PublicKey, usdc: number, note?: string) {
  const source = getAssociatedTokenAddressSync(usdcMint(), payer);
  const info = await conn.getAccountInfo(source);
  if (!info) throw new Error("This wallet has no USDC account yet. Get some USDC into it first.");
  const tx = new Transaction().add(
    createTransferCheckedInstruction(source, usdcMint(), goal, payer, toRaw(usdc), USDC_DECIMALS),
  );
  if (note?.trim()) tx.add(memoIx(payer, `${APP_TAG}:${note.trim().slice(0, 80)}`));
  return withBlockhash(conn, tx, payer);
}

/** Owner moves USDC back to their main wallet. `close` also closes the goal and returns its rent. */
export async function buildWithdrawTx(conn: Connection, owner: PublicKey, goal: PublicKey, usdc: number, close = false) {
  const dest = getAssociatedTokenAddressSync(usdcMint(), owner);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(owner, dest, owner, usdcMint()));
  if (usdc > 0) tx.add(createTransferCheckedInstruction(goal, usdcMint(), dest, owner, toRaw(usdc), USDC_DECIMALS));
  if (close) tx.add(createCloseAccountInstruction(goal, owner, owner));
  return withBlockhash(conn, tx, owner);
}

function memosOf(tx: ParsedTransactionWithMeta): string[] {
  return tx.transaction.message.instructions
    .filter((ix) => "parsed" in ix && ix.program === "spl-memo")
    .map((ix) => String((ix as { parsed: unknown }).parsed));
}

function isGoalMeta(m: any): m is GoalMeta {
  return (
    m?.app === APP_TAG &&
    typeof m.name === "string" &&
    (m.mode === "dollar" || m.mode === "naira") &&
    Number.isFinite(m.targetNgn) &&
    Number.isFinite(m.due) &&
    Number.isFinite(m.rate) &&
    m.rate > 0
  );
}

async function fetchMeta(
  conn: Connection,
  goal: PublicKey,
  owner: string,
): Promise<{ meta: GoalMeta; createdTs: number } | null> {
  const sigs = await conn.getSignaturesForAddress(goal, { limit: 1000 });
  const oldest = sigs[sigs.length - 1];
  if (!oldest) return null;
  const tx = await conn.getParsedTransaction(oldest.signature, { maxSupportedTransactionVersion: 0 });
  if (!tx) return null;
  // Anyone can open a USDC account with someone else as its owner and add our memo.
  // A real goal's creation tx is signed by the owner (createAccountWithSeed base = owner).
  const ownerSigned = tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === owner);
  if (!ownerSigned) return null;
  for (const memo of memosOf(tx)) {
    try {
      const m = JSON.parse(memo);
      if (isGoalMeta(m)) return { meta: m, createdTs: (tx.blockTime ?? 0) * 1000 };
    } catch {
      /* not our memo */
    }
  }
  return null;
}

export async function fetchGoal(conn: Connection, address: string): Promise<Goal> {
  const goal = new PublicKey(address);
  const info = await conn.getParsedAccountInfo(goal);
  const data = info.value?.data;
  if (!data || !("parsed" in data)) throw new Error("Goal not found on this network.");
  const parsed = data.parsed.info;
  if (parsed.mint !== USDC_MINT) throw new Error("That address is not a USDC goal.");
  const m = await fetchMeta(conn, goal, parsed.owner);
  if (!m) throw new Error("That account was not created by this app.");
  return {
    address,
    owner: parsed.owner,
    balanceUsdc: Number(parsed.tokenAmount.uiAmount ?? 0),
    meta: m.meta,
    createdTs: m.createdTs,
  };
}

export async function fetchGoalsForOwner(conn: Connection, owner: PublicKey): Promise<Goal[]> {
  const ata = getAssociatedTokenAddressSync(usdcMint(), owner).toBase58();
  const res = await conn.getParsedTokenAccountsByOwner(owner, { mint: usdcMint() });
  const candidates = res.value.filter((a) => a.pubkey.toBase58() !== ata);
  const goals: Goal[] = [];
  for (const a of candidates) {
    const m = await fetchMeta(conn, a.pubkey, owner.toBase58());
    if (!m) continue;
    goals.push({
      address: a.pubkey.toBase58(),
      owner: owner.toBase58(),
      balanceUsdc: Number(a.account.data.parsed.info.tokenAmount.uiAmount ?? 0),
      meta: m.meta,
      createdTs: m.createdTs,
    });
  }
  return goals.sort((x, y) => x.meta.due - y.meta.due);
}

/** Deposits and withdrawals for a goal, newest first, read from the chain. */
export async function fetchActivity(conn: Connection, address: string, limit = 40): Promise<Activity[]> {
  const goal = new PublicKey(address);
  const sigs = await conn.getSignaturesForAddress(goal, { limit });
  const out: Activity[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
    if (!tx?.meta) continue;
    const idx = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toBase58() === address);
    const pre = tx.meta.preTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.uiAmount ?? 0;
    const post = tx.meta.postTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.uiAmount ?? 0;
    const delta = Number(post) - Number(pre);
    if (Math.abs(delta) < 1e-9) continue;
    const counterpart = tx.meta.preTokenBalances?.find((b) => {
      if (b.accountIndex === idx || b.mint !== USDC_MINT) return false;
      const after = tx.meta!.postTokenBalances?.find((p) => p.accountIndex === b.accountIndex)?.uiTokenAmount.uiAmount ?? 0;
      return delta > 0 ? Number(after) < Number(b.uiTokenAmount.uiAmount) : true;
    });
    const note = memosOf(tx).find((m) => m.startsWith(`${APP_TAG}:`))?.slice(APP_TAG.length + 1) ?? null;
    out.push({ sig: s.signature, ts: (tx.blockTime ?? 0) * 1000, usdc: delta, from: counterpart?.owner ?? null, note });
  }
  return out;
}
