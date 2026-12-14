// Creates a devnet-only "Test USDC" SPL mint (6 decimals) for the in-app faucet.
//
//   node --experimental-strip-types scripts/create-test-usdc.ts
//
// First run: generates a mint-authority keypair in .secrets/ (gitignored) and prints its PUBLIC
// address. Send it ~0.5 devnet SOL (it pays fees and the rent for faucet token accounts), then
// run again: it creates the mint and writes the two .env.local lines to .secrets/env-lines.txt.
// The secret key is never printed.
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createMint } from "@solana/spl-token";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), ".secrets");
const KEYFILE = join(DIR, "test-mint-authority.json");
const MINTFILE = join(DIR, "test-usdc-mint.txt");
const ENVFILE = join(DIR, "env-lines.txt");
const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const MIN_SOL = 0.05;

if (/mainnet/i.test(RPC)) throw new Error("This script is devnet only.");
mkdirSync(DIR, { recursive: true, mode: 0o700 });

let authority: Keypair;
if (existsSync(KEYFILE)) {
  authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEYFILE, "utf8"))));
} else {
  authority = Keypair.generate();
  writeFileSync(KEYFILE, JSON.stringify(Array.from(authority.secretKey)), { mode: 0o600 });
  console.log("Generated a new mint-authority keypair (saved to .secrets/, gitignored).");
}
console.log(`Mint authority address: ${authority.publicKey.toBase58()}`);

const conn = new Connection(RPC, "confirmed");
const sol = (await conn.getBalance(authority.publicKey)) / LAMPORTS_PER_SOL;
console.log(`Devnet SOL balance: ${sol}`);

if (existsSync(MINTFILE)) {
  console.log(`Test USDC mint already exists: ${readFileSync(MINTFILE, "utf8").trim()}`);
} else if (sol < MIN_SOL) {
  console.log(`\nSend ~0.5 devnet SOL to ${authority.publicKey.toBase58()}, then run this script again.`);
  process.exit(0);
} else {
  const mint = await createMint(conn, authority, authority.publicKey, null, 6);
  writeFileSync(MINTFILE, mint.toBase58() + "\n");
  console.log(`Created Test USDC mint (6 decimals): ${mint.toBase58()}`);
}

const mint = readFileSync(MINTFILE, "utf8").trim();
writeFileSync(
  ENVFILE,
  [
    "# Add these two lines to .env.local (and to Vercel's env vars for a devnet deploy).",
    "# Never commit or share TEST_MINT_AUTHORITY_SECRET.",
    `NEXT_PUBLIC_USDC_MINT=${mint}`,
    `TEST_MINT_AUTHORITY_SECRET=${Buffer.from(authority.secretKey).toString("base64")}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);
console.log("Wrote the .env.local lines to .secrets/env-lines.txt (not printed here).");
