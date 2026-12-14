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

- **Devnet** (default): get free devnet USDC at https://faucet.circle.com and devnet SOL at https://faucet.solana.com. Set your wallet to devnet.
- **Mainnet**: set `NEXT_PUBLIC_SOLANA_CLUSTER=mainnet-beta`, and preferably `NEXT_PUBLIC_RPC_URL` to a Helius or other RPC, because public RPCs rate-limit.
- The Solana Pay QR needs a public HTTPS URL. Deploy to Vercel, setting the same env vars there, before scanning with a phone.

## Project layout

```
lib/rates.ts        planning maths (drift, volatility, weekly plan, value protected), unit-tested
lib/goals.ts        on-chain goal vaults: create, deposit, withdraw, read from chain
app/api/rates       CoinGecko proxy
app/api/pay         Solana Pay transaction request
app/page.tsx        dashboard and new-goal form
app/goal/[address]  goal page: plan, contribute (wallet, QR, WhatsApp), withdraw, activity
```

*Data by Coingecko API*
