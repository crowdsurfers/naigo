# Naigo: hedge your goal against your currency

*Save in dollars. Plan in your currency.*

**Long Tail hackathon (CoinGecko API × Superteam), Consumer Apps track**

People in high-inflation economies save for things whose local price keeps rising: a used car deposit, a laptop, school fees, next year's rent. Savings kept in naira, pesos, lira or rupees lose value as the currency falls. Naigo (built first for Nigeria, now for any supported currency) lets you:

1. **Create a savings goal on Solana.** Each goal gets its own stablecoin account (USDC by default, or EURC / USDT). Your wallet is the only authority on it: the app never holds funds and there is no custom program to trust.
2. **Get a weekly plan from live exchange-rate data.** CoinGecko's history of your currency against the goal's stablecoin (one year of daily data plus the live price) gives the trend and volatility. The app turns that into a weekly top-up amount and the expected local cost on the due date.
   - *Follows the dollar / euro* (cars, gadgets, fees abroad): the stablecoin target is fixed when you create the goal, and the app shows how the local price keeps climbing.
   - *Fixed in your currency* (agreed rent): the target includes a one-standard-deviation buffer in case your currency strengthens before the due date.
3. **Let family contribute.** Share the goal link on WhatsApp. Relatives enter an amount in the goal's currency and send the stablecoin from any wallet, or scan the **Solana Pay** QR (transaction request) with Phantom, Solflare or a Seeker.
4. **See what you protected.** Each deposit is valued at the exchange rate on the day it went in and compared with today's rate, giving the local value kept compared with holding cash.
5. **Check a wallet against the goal.** Paste any Solana address (read-only, mainnet): every holding is priced, given a "bad week" haircut from 90 days of prices, and stress-tested day by day against the goal, with a one-tap "lock it in" deposit.

**Currencies:** NGN (default), ARS, TRY, PKR, INR, PHP, IDR, UAH, BRL, offered only when CoinGecko's `/simple/supported_vs_currencies` lists them (KES, GHS and EGP are not supported there today, so they are hidden). **Stablecoins:** USDC (default), EURC, USDT (mainnet only). A peg check warns if the chosen coin is more than 1% off its peg.

Goal details (name, target, due date, mode, currency, stablecoin, rate at creation) are stored in a Memo in the transaction that creates the goal. The app has no database: everything is read back from the chain. Older goals without a currency or stablecoin in their memo are NGN goals saved in USDC.

## How CoinGecko data is used

| Endpoint | Used for |
|---|---|
| `/simple/supported_vs_currencies` | Which local currencies to offer (cached for a day) |
| `/coins/{usd-coin\|euro-coin\|tether}/market_chart?vs_currency={cur}&days=365&interval=daily` | Trend (drift) and volatility of your currency against the goal's stablecoin, projected rate on the due date, local value of each past deposit, 30-day and 1-year change |
| `/simple/price?ids=usd-coin,euro-coin,tether&vs_currencies={cur},usd,eur` | Live spot rate for weekly amounts and contributions, and the stablecoin peg check |
| `/onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Wallet check: price, liquidity, CoinGecko id and top pool of each token held (30 per call on Demo, 50 on Analyst) |
| `/coins/{id}/market_chart?vs_currency=usd&days=90&interval=daily` | Wallet check: 90-day history of listed tokens |
| `/onchain/networks/solana/pools/{pool}/ohlcv/day?limit=91&token={mint}` | Wallet check: 90-day history of tokens that only trade on-chain |

All CoinGecko calls go through the server routes `app/api/rates` and `app/api/wallet-check`, so the API key never reaches the browser. Every call has a timeout, and responses are cached (5 minutes for prices, 6 hours for daily history).

## How we calculate this

The app shows the same explanation in a collapsible "How we calculate this" section on the goal page.

- **Weekly plan:** we load 365 days of CoinGecko daily prices for your currency against the goal's stablecoin. From the last 90 days we take the trend (drift) and volatility (σ) of the rate. The weekly amount is what's left to save, divided by the weeks to the due date.
- **Target:** a goal that follows the dollar (or euro) is fixed in the stablecoin at the rate on the day it was created. A goal with a fixed local price adds a cautious buffer: we plan for the currency being 1σ stronger than its trend by the due date (σ·√days).
- **Value protected:** each deposit is valued at CoinGecko's rate on the day it arrived, compared with today's rate.
- **Readiness check:** each token's price and liquidity come from CoinGecko's onchain data. We leave out tokens with no price, under $10,000 of liquidity, or a holding worth more than half the token's liquidity across its pools, because they likely can't be sold at that price. Dust and anything beyond the 30 largest holdings is left out too. A "bad week" is each token's 1σ weekly move (std-dev of daily log returns × √7) from 90 days of daily prices. A token with no history counts as fully at risk. The stress test replays the last 90 days.

These are estimates from current CoinGecko data, not guarantees.

## How Solana is used

- `SystemProgram.createAccountWithSeed` plus `InitializeAccount3` create one stablecoin token account per goal (USDC, EURC or USDT mint), owned by your wallet.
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
