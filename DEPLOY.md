# Deploying Naigo

Target: GitHub (public repo for judging) and Vercel (Next.js 15, no database).

## 0. Before anything leaves your machine

- [ ] **Split the Helius key (required).** One Helius API key works on every network. `NEXT_PUBLIC_RPC_URL` is put into the browser bundle by design, so if it uses the same key as `MAINNET_RPC_URL`, the mainnet key is public too. In the Helius dashboard:
  - **Key A (browser, devnet):** use it only in `NEXT_PUBLIC_RPC_URL`. Under *Access control → Allowed domains* add your Vercel domain(s), e.g. `naira-goals.vercel.app` (and `localhost` while testing locally).
  - **Key B (server, mainnet):** use it only in `MAINNET_RPC_URL`. Leave the domain list empty: server calls send no `Origin` header, and Vercel's outbound IPs change, so the protection is that it never leaves the server.
  - Update `.env.local` with both, rebuild, and re-run the secret scan (step 1).
- [ ] `git status` shows no `.env*` (except `.env.example`) and no `.secrets/`. `.gitignore` covers `.env*`, `*.env`, `.env copy*` and `.secrets/`.
- [ ] `npm test` and `npm run build:check` pass.

### Local builds: `build` vs `build:check`

- `npm run build` is a plain `next build` into the default `.next/`. **Vercel runs this one** (default build command and output; don't override them, and don't set `NEXT_DIST_DIR` on Vercel).
- `npm run build:check` is the same build, written to `.next-build/` instead (`NEXT_DIST_DIR=.next-build`, read in `next.config.mjs`). Use it for local checks: it never touches `.next/`, which a running `npm run dev` owns. Building into or deleting `.next/` under a live dev server makes it answer plain-text 500s (e.g. `/api/rates`).
- `.next-build/` is gitignored. If you do want `npm run build` locally, stop the dev server first.

## 1. Secret scan of the production build

Run `npm run build:check`, then check that none of these appear anywhere in `.next-build/` (and especially not in `.next-build/static/`, which is what browsers download). It's the same output Vercel builds into `.next/`:

- `COINGECKO_API_KEY`
- `MAINNET_RPC_URL` and the Helius key inside it
- `TEST_MINT_AUTHORITY_SECRET` / the keypair in `.secrets/`

Compare values in a script that prints only yes/no; never print the values.

## 2. GitHub

1. Create an **empty** repo on GitHub (no README, no .gitignore, no licence, so there's nothing to merge).
2. Locally:
   ```sh
   git remote add origin git@github.com:<you>/naira-goals.git
   git branch -M main   # local branch is "master"; rename so GitHub/Vercel default to main
   git push -u origin main
   ```
3. On GitHub, check the file list. There should be no `.env.local`, no `.secrets/` and no `.next/`.
4. Optional: *Settings → Code security → Secret scanning / Push protection* → enable.

## 3. Vercel

1. *Add New → Project → Import* the GitHub repo. Framework: Next.js (auto). Build command, output dir: defaults.
2. *Settings → Environment Variables*: add the variables below for **Production** (and Preview if you use preview URLs).
3. Deploy. After the first deploy, put the final domain into Helius key A's allowed domains, then **Redeploy** (env-var changes only apply to new builds).
4. Optional: *Settings → Deployment Protection*: make sure Production is public so judges can open it.

### Environment variables (names only)

| Name | Where it's used | Exposed to browser? |
|---|---|---|
| `COINGECKO_API_KEY` | `lib/coingecko.ts` (server routes) | No |
| `COINGECKO_PLAN` | `pro` for the Analyst key (`demo` for a Demo key) | No |
| `MAINNET_RPC_URL` | `app/api/wallet-check` (read-only mainnet balances), Helius key B | No |
| `NEXT_PUBLIC_SOLANA_CLUSTER` | `devnet` for the hackathon build | Yes (by design) |
| `NEXT_PUBLIC_RPC_URL` | Wallet transactions on devnet, Helius key A (domain-restricted) | **Yes**, so use key A only |
| `NEXT_PUBLIC_USDC_MINT` | The app's devnet Test USDC mint (public address) | Yes (by design) |
| `TEST_MINT_AUTHORITY_SECRET` | `app/api/faucet` (devnet only; the route returns 403 on mainnet) | No |

Do **not** set these on Vercel:
- `NEXT_PUBLIC_MAINNET_RPC_URL` (or any `NEXT_PUBLIC_` variable holding a mainnet RPC URL): the code no longer reads it, and any `NEXT_PUBLIC_` value ships to the browser. Use `MAINNET_RPC_URL`.
- `SOLANA_RPC_URL`: only used by the local `scripts/create-test-usdc.ts`.

## 4. Post-deploy test checklist (on the live URL)

Use a desktop browser and a phone (about 390px wide).

- [ ] Home page loads; "Data by Coingecko API" in the footer; currency picker lists NGN, ARS, TRY, PKR, INR, PHP, IDR, UAH, BRL; switching updates the rate tiles.
- [ ] Browser DevTools → Network: no request to `coingecko.com` or `mainnet` RPC from the browser (only `/api/rates`, `/api/wallet-check`). Sources/search for `helius`: only the devnet URL with key A.
- [ ] `https://<domain>/api/rates?currency=kes` → 400; `?currency=ngn&asset=USDC` → 200.
- [ ] Connect Phantom (devnet) → **Get 50 test USDC** → balance arrives.
- [ ] Create a goal ("Used car deposit", NGN, USDC) → transaction link opens on Solana Explorer (devnet).
- [ ] Deposit from the goal page → Activity shows it, with the rate then vs now.
- [ ] Open the goal link in a second wallet/browser → contribute with note "From Mum".
- [ ] Solana Pay QR scans in Phantom mobile (devnet) and the payment lands.
- [ ] Wallet check on a real mainnet address → finishes in under 20 s; stress chart renders; **Lock it in** pre-fills the deposit.
- [ ] Withdraw part, then **Withdraw all & close goal** → funds back in wallet; goal disappears from the list.
- [ ] Create a goal in another currency (e.g. TRY, EURC) → labels say lira / "Follows the euro".
- [ ] Vercel → *Logs*: no stack traces, and no URLs with `api-key=` (RPC errors are scrubbed).
- [ ] CoinGecko dashboard: call count looks sane after testing.
