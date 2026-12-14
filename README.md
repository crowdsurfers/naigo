# Naira Goals: save in dollars, plan in naira

**Long Tail hackathon (CoinGecko API × Superteam), Consumer Apps track**

Nigerians save for things whose naira price keeps rising: a Tokunbo car deposit, a laptop, school fees, next year's rent. Savings kept in naira lose value as the naira falls. Naira Goals lets you:

1. **Create a savings goal on Solana.** Each goal gets its own USDC account. Your wallet is the only authority on it: the app never holds funds and there is no custom program to trust.
2. **Get a weekly plan from live naira data.** CoinGecko's NGN/USDC history (one year of daily data plus the live price) gives the naira's trend and volatility. The app turns that into a weekly USDC top-up amount and the expected naira cost on the due date.
   - *Follows the dollar* (cars, gadgets, fees abroad): the USDC target is fixed when you create the goal, and the app shows how the naira price keeps climbing.
   - *Fixed in naira* (agreed rent): the target includes a one-standard-deviation buffer in case the naira strengthens before the due date.
3. **Let family contribute.** Share the goal link on WhatsApp. Relatives enter an amount in naira and send USDC from any wallet, or scan the **Solana Pay** QR (transaction request) with Phantom, Solflare or a Seeker.
4. **See what you protected.** Each deposit is valued at the naira rate on the day it went in and compared with today's rate, giving the naira value kept compared with holding naira.

Goal details (name, target, due date, mode, rate at creation) are stored in a Memo in the transaction that creates the goal. The app has no database: everything is read back from the chain.

## How CoinGecko data is used

| Endpoint | Used for |
|---|---|
| `/coins/usd-coin/market_chart?vs_currency=ngn&days=365&interval=daily` | Naira trend (drift) and volatility, projected rate on the due date, naira value of each past deposit, 30-day and 1-year naira change |
| `/simple/price?ids=usd-coin,tether,solana&vs_currencies=ngn,usd` | Live spot rate for weekly amounts, naira input for contributors, and goal valuations |

All CoinGecko calls go through the server route `app/api/rates`, so the API key never reaches the browser. Responses are cached for 5 minutes.

## How Solana is used

- `SystemProgram.createAccountWithSeed` plus `InitializeAccount3` create one USDC token account per goal, owned by your wallet.
- `TransferChecked` handles deposits from you or anyone else, and withdrawals back to your wallet. `CloseAccount` closes a goal and returns its rent.
- The Memo program stores goal metadata and contributor notes on-chain.
- A Solana Pay transaction request endpoint lives at `app/api/pay`.

## Run it

```bash
npm install
cp .env.example .env.local   # then paste your CoinGecko key
npm run dev                  # http://localhost:3000
npm test                     # unit tests for the planning maths
```

- **Devnet** (default): the app uses its own **Test USDC** token (6 decimals) with a built-in faucet. Connect a devnet wallet and press "Get 50 test USDC" (max 3 per wallet per hour). It's devnet test money, not real. Get devnet SOL for fees at https://faucet.solana.com.
  - One-time setup: run `node --experimental-strip-types scripts/create-test-usdc.ts`, send the printed mint-authority address ~0.5 devnet SOL, then run it again. It writes `NEXT_PUBLIC_USDC_MINT` and `TEST_MINT_AUTHORITY_SECRET` to `.secrets/env-lines.txt` (gitignored). Copy them into `.env.local`.
- **Mainnet**: set `NEXT_PUBLIC_SOLANA_CLUSTER=mainnet-beta` and leave `NEXT_PUBLIC_USDC_MINT` unset (or set it to Circle's USDC, `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) so goals use real USDC. Don't set `TEST_MINT_AUTHORITY_SECRET`: the faucet returns 403 on mainnet. Preferably set `NEXT_PUBLIC_RPC_URL` to a Helius or other RPC, because public RPCs rate-limit.
- The Solana Pay QR needs a public HTTPS URL. Deploy to Vercel, setting the same env vars there, before scanning with a phone.

## Withdraw without this app

The app never holds your funds, and you aren't locked in. Each goal is an ordinary SPL token account whose owner is your wallet, so if this site disappears you can still move the money with the standard [`spl-token` CLI](https://www.solana-program.com/docs/token):

```bash
GOAL=<goal account address>   # shown under "Where your money is" on the goal page
MINT=<USDC mint>              # mainnet: EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
WALLET=<your wallet address>

# 1. Move everything from the goal account to your wallet's normal USDC account
spl-token transfer "$MINT" ALL "$WALLET" \
  --from "$GOAL" --owner 'prompt://?key=0/0' --fund-recipient --url mainnet-beta

# 2. Optional: close the now-empty goal account and get its ~0.002 SOL rent back
spl-token close --address "$GOAL" --close-authority 'prompt://?key=0/0' \
  --recipient "$WALLET" --url mainnet-beta
```

- Use `--url devnet` on devnet.
- `prompt://?key=0/0` asks for your recovery phrase and derives `m/44'/501'/0'/0'`, the first account in Phantom and most Solana wallets. Check it's the right one first: `solana-keygen pubkey 'prompt://?key=0/0'` must print your wallet address. You can also pass a keypair file path instead.
- In `transfer`, `--owner` is the signer. In `close`, the signer is `--close-authority`, and an account must be empty before it can be closed.

## Project layout

```
lib/rates.ts        planning maths (drift, volatility, weekly plan, value protected), unit-tested
lib/goals.ts        on-chain goal vaults: create, deposit, withdraw, read from chain
app/api/rates       CoinGecko proxy
app/api/pay         Solana Pay transaction request
app/api/faucet      devnet-only Test USDC faucet
scripts/            one-time devnet setup (create the Test USDC mint)
app/page.tsx        dashboard and new-goal form
app/goal/[address]  goal page: plan, contribute (wallet, QR, WhatsApp), withdraw, activity
```

*Data by Coingecko API*
