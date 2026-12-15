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
import { APP_TAG, CLUSTER, USDC_MINT } from "./config";
import { assetsFor, type Asset, type AssetId } from "./assets";
import { goalMemo, parseGoalMeta, type FullGoalMeta } from "./meta";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export type { FullGoalMeta as GoalMeta } from "./meta";

/** Stablecoins offered on this cluster (devnet: Test USDC + Circle's devnet EURC; mainnet: USDC, EURC, USDT). */
export const ASSETS: Asset[] = assetsFor(CLUSTER, USDC_MINT);
export function assetById(id: AssetId): Asset | undefined {
  return ASSETS.find((a) => a.id === id);
}
const assetByMint = (mint: string) => ASSETS.find((a) => a.mint === mint);

export interface Goal {
  address: string;
  owner: string;
  mint: string; // the goal's stablecoin mint
  balance: number; // in the goal's asset (USDC / EURC / USDT)
  meta: FullGoalMeta; // cur + asset filled in (old goals: ngn + USDC)
  createdTs: number;
}

export interface Activity {
  sig: string;
  ts: number;
  amount: number; // in the goal's asset: + deposit, − withdrawal
  from: string | null;
  note: string | null;
}

/**
 * The goal can't be read *yet*: the account, its signature list or its creation transaction isn't visible
 * on the RPC node we hit. Normal for a few seconds right after creation (nodes behind a load balancer and
 * the transaction-history index lag the confirmed tip), so callers retry before saying "not found".
 */
export class GoalNotReadyError extends Error {}
/** The address is definitely not one of our goals: retrying won't help. */
export class NotAGoalError extends Error {}

function memoIx(signer: PublicKey, text: string) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(text, "utf8"),
  });
}

const DECIMALS = 6; // USDC, EURC and USDT all use 6
const toRaw = (amount: number) => BigInt(Math.round(amount * 10 ** DECIMALS));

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

export async function buildCreateGoalTx(
  conn: Connection,
  owner: PublicKey,
  meta: Omit<FullGoalMeta, "app" | "v">,
) {
  const asset = assetById(meta.asset);
  if (!asset) throw new Error(`${meta.asset} isn't available on ${CLUSTER}.`);
  const seed = "ng" + Math.random().toString(36).slice(2, 12); // ≤ 32 chars
  const goal = await PublicKey.createWithSeed(owner, seed, TOKEN_PROGRAM_ID);
  const lamports = await conn.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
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
    createInitializeAccount3Instruction(goal, new PublicKey(asset.mint), owner),
    memoIx(owner, goalMemo(meta)),
  );
  return { tx: await withBlockhash(conn, tx, owner), goal };
}

/** Anyone (owner or a relative) sends the goal's stablecoin from their wallet into a goal. */
export async function buildDepositTx(
  conn: Connection,
  payer: PublicKey,
  goal: PublicKey,
  mint: PublicKey,
  amount: number,
  note?: string,
) {
  const symbol = assetByMint(mint.toBase58())?.symbol ?? "token";
  const source = getAssociatedTokenAddressSync(mint, payer);
  const info = await conn.getAccountInfo(source);
  if (!info) throw new Error(`This wallet has no ${symbol} account yet. Get some ${symbol} into it first.`);
  const tx = new Transaction().add(createTransferCheckedInstruction(source, mint, goal, payer, toRaw(amount), DECIMALS));
  if (note?.trim()) tx.add(memoIx(payer, `${APP_TAG}:${note.trim().slice(0, 80)}`));
  return withBlockhash(conn, tx, payer);
}

/** How much of `mint` the wallet holds in its main (associated) token account. 0 if it has none. */
export async function fetchWalletBalance(conn: Connection, owner: PublicKey, mint: PublicKey): Promise<number> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  const info = await conn.getAccountInfo(ata);
  if (!info) return 0;
  const bal = await conn.getTokenAccountBalance(ata);
  return Number(bal.value.uiAmountString ?? bal.value.uiAmount ?? 0);
}

/** Owner moves the stablecoin back to their main wallet. `close` also closes the goal and returns its rent. */
export async function buildWithdrawTx(
  conn: Connection,
  owner: PublicKey,
  goal: PublicKey,
  mint: PublicKey,
  amount: number,
  close = false,
) {
  const dest = getAssociatedTokenAddressSync(mint, owner);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(owner, dest, owner, mint));
  if (amount > 0) tx.add(createTransferCheckedInstruction(goal, mint, dest, owner, toRaw(amount), DECIMALS));
  if (close) tx.add(createCloseAccountInstruction(goal, owner, owner));
  return withBlockhash(conn, tx, owner);
}

function memosOf(tx: ParsedTransactionWithMeta): string[] {
  return tx.transaction.message.instructions
    .filter((ix) => "parsed" in ix && ix.program === "spl-memo")
    .map((ix) => String((ix as { parsed: unknown }).parsed));
}

async function fetchMeta(
  conn: Connection,
  goal: PublicKey,
  owner: string,
  mint: string,
): Promise<{ meta: FullGoalMeta; createdTs: number } | "pending" | null> {
  const sigs = await conn.getSignaturesForAddress(goal, { limit: 1000 });
  const oldest = sigs[sigs.length - 1];
  if (!oldest) return "pending"; // the account exists, so its creation tx exists: not indexed yet
  const tx = await conn.getParsedTransaction(oldest.signature, { maxSupportedTransactionVersion: 0 });
  if (!tx) return "pending";
  // Anyone can open a token account with someone else as its owner and add our memo.
  // A real goal's creation tx is signed by the owner (createAccountWithSeed base = owner).
  const ownerSigned = tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === owner);
  if (!ownerSigned) return null;
  for (const memo of memosOf(tx)) {
    const m = parseGoalMeta(memo);
    // the memo's asset must match the account's actual mint
    if (m && assetById(m.asset)?.mint === mint) return { meta: m, createdTs: (tx.blockTime ?? 0) * 1000 };
  }
  return null;
}

export async function fetchGoal(conn: Connection, address: string): Promise<Goal> {
  let goal: PublicKey;
  try {
    goal = new PublicKey(address);
  } catch {
    throw new NotAGoalError("That isn't a valid goal address.");
  }
  const info = await conn.getParsedAccountInfo(goal);
  const data = info.value?.data;
  if (!info.value) throw new GoalNotReadyError(`Goal not found on Solana ${CLUSTER}.`);
  if (!data || !("parsed" in data) || data.parsed.type !== "account") throw new NotAGoalError("That address is not a stablecoin goal on this network.");
  const parsed = data.parsed.info;
  if (!assetByMint(parsed.mint)) throw new NotAGoalError("That address is not a stablecoin goal on this network.");
  const m = await fetchMeta(conn, goal, parsed.owner, parsed.mint);
  if (m === "pending") throw new GoalNotReadyError("This goal's creation transaction isn't visible on Solana yet.");
  if (!m) throw new NotAGoalError("That account was not created by this app.");
  return {
    address,
    owner: parsed.owner,
    mint: parsed.mint,
    balance: Number(parsed.tokenAmount.uiAmountString ?? parsed.tokenAmount.uiAmount ?? 0),
    meta: m.meta,
    createdTs: m.createdTs,
  };
}

/**
 * The owner's goals. `pending` lists goal-like accounts whose creation tx the RPC can't show yet
 * (just created): callers retry rather than drop them.
 */
export async function fetchGoalsForOwner(conn: Connection, owner: PublicKey): Promise<{ goals: Goal[]; pending: string[] }> {
  const res = await conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID });
  // goal accounts: our stablecoin mints, but not the wallet's own associated (main) accounts
  const atas = new Set(ASSETS.map((a) => getAssociatedTokenAddressSync(new PublicKey(a.mint), owner).toBase58()));
  const candidates = res.value.filter((a) => assetByMint(a.account.data.parsed.info.mint) && !atas.has(a.pubkey.toBase58()));
  const goals: Goal[] = [];
  const pending: string[] = [];
  for (const a of candidates) {
    const info = a.account.data.parsed.info;
    const m = await fetchMeta(conn, a.pubkey, owner.toBase58(), info.mint);
    if (m === "pending") pending.push(a.pubkey.toBase58());
    if (!m || m === "pending") continue;
    goals.push({
      address: a.pubkey.toBase58(),
      owner: owner.toBase58(),
      mint: info.mint,
      balance: Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount ?? 0),
      meta: m.meta,
      createdTs: m.createdTs,
    });
  }
  return { goals: goals.sort((x, y) => x.meta.due - y.meta.due), pending };
}

/** Deposits and withdrawals for a goal, newest first, read from the chain. */
export async function fetchActivity(conn: Connection, goal: Pick<Goal, "address" | "mint">, limit = 40): Promise<Activity[]> {
  const { address, mint } = goal;
  const sigs = await conn.getSignaturesForAddress(new PublicKey(address), { limit });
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
      if (b.accountIndex === idx || b.mint !== mint) return false;
      const after = tx.meta!.postTokenBalances?.find((p) => p.accountIndex === b.accountIndex)?.uiTokenAmount.uiAmount ?? 0;
      return delta > 0 ? Number(after) < Number(b.uiTokenAmount.uiAmount) : true;
    });
    const note = memosOf(tx).find((m) => m.startsWith(`${APP_TAG}:`))?.slice(APP_TAG.length + 1) ?? null;
    out.push({ sig: s.signature, ts: (tx.blockTime ?? 0) * 1000, amount: delta, from: counterpart?.owner ?? null, note });
  }
  return out;
}
