# 3-minute demo script

**Setup before recording**
- Devnet build on the live URL. Phantom set to devnet, with about 0.1 SOL and 50 test USDC (use the faucet button beforehand).
- A second browser or phone with another devnet wallet holding test USDC (the "Mum" wallet).
- One mainnet wallet address to check, copied to the clipboard: a real, busy wallet (for example a well-known public one) so the stress chart has something to show.
- Tabs ready: the app, Solana Explorer (devnet).

Legend: 🦎 **[CoinGecko]** = point at CoinGecko-powered data · ◎ **[Solana]** = show the transaction on Explorer

---

### 0:00–0:20 · Hook
> "**Naigo makes sure your currency can't eat your car deposit.**
> If you save for a used car in naira, every time the naira slides, the car gets further away. Naigo lets you save in dollars, in your own wallet, while planning in your own currency."

- Home page: point at the tiles: 1 USDC in naira today, naira vs dollar over 30 days and 1 year, and "₦100,000 saved a year ago" → what it buys now. 🦎 **[CoinGecko]**: "live rates and a year of history from CoinGecko."
- Flick the currency picker to ARS or TRY and back: "works for any currency CoinGecko supports."

### 0:20–0:50 · Create a goal
- Connect Phantom. *New goal*: **"Used car deposit"**, plan in **NGN**, save in **USDC**, cost ₦3,500,000, due in 6 months, *Follows the dollar*.
- Point at "≈ X test USDC at today's rate" 🦎 **[CoinGecko]**.
- **Create goal on Solana** → approve → open "View transaction". ◎ **[Solana]**: "That's a token account only my wallet controls. The goal's details are in a memo, so there's no database and no custom program. The app never holds the money."

### 0:50–1:20 · Family deposit via link / QR
- Goal page → **Share on WhatsApp** / **Copy link**. "Mum gets this link."
- Second browser (Mum's wallet): open the link, amount in naira, note **"From Mum"**, send. *(Or scan the Solana Pay QR with Phantom mobile.)*
- Back in the owner tab → Refresh → Activity shows "+X USDC · From Mum". ◎ **[Solana]**: click the date to show the transfer with the memo note.

### 1:20–1:50 · Plan and value protected
- Top card: **Saved / Target / Put aside weekly**. "Every week Naigo tells me how much to put aside, using the naira's trend and volatility." 🦎 **[CoinGecko]**
- **Value protected vs holding naira**: "each deposit is valued at that day's rate against today's. This is what saving in dollars protected." 🦎 **[CoinGecko]**
- Point at the nudge line if one is showing (e.g. "The naira slid 2.1% this week…").

### 1:50–2:30 · Readiness check on a real wallet
- *Is your wallet ready for this goal?* Paste the mainnet address → **Check**. "Read-only, on Solana mainnet."
- While it streams progress: "every token is priced with CoinGecko's on-chain data, spam and illiquid tokens are excluded, and each gets a bad-week haircut from 90 days of prices." 🦎 **[CoinGecko]**
- Cards **Today** vs **After a bad week**: point at the coverage figure ("2.3× the goal" or "64% covered").
- Concentration warning if it shows ("X is 71% of this wallet…").
- **Stress chart**: "blue is this wallet's coverage of the goal on each of the last 90 days; orange is the same money held in USDC. Here's the worst day." Hover the worst-day marker. 🦎 **[CoinGecko]**: 90-day histories.

### 2:30–2:45 · Lock it in
- **Lock it in** → the page scrolls to *Add to this goal* with the amount pre-filled → send. ◎ **[Solana]**: show the confirmed deposit.
- "From 'my wallet might be enough' to money locked in the goal in one tap."

### 2:45–3:00 · Withdraw and close
- *Withdraw to your wallet* → **Withdraw all & close goal** → confirm. ◎ **[Solana]**: show the transaction: the money goes back to my wallet and the account rent is refunded.
- Close:
  > "Your keys, your money, planned in your currency. Naigo: CoinGecko data, Solana rails, and a car deposit your currency can't eat."

---

**Backup lines if something is slow**
- Wallet check slow: "large wallets are capped at 150 tokens and 20 seconds; SOL and majors go first." Show the progress text.
- Devnet RPC hiccup: re-open the goal from *Your goals*. Everything is read back from chain.
