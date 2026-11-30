# Environment setup, step by step

This guide walks through getting every key ChainRivals needs, where to put it in Vercel **or** `.env.local`, and how to confirm it works.

- New to the repo? Start with [GETTING_STARTED.md](GETTING_STARTED.md) (minimal keys only).
- Shipping? Use [PRODUCTION.md](PRODUCTION.md) as the release checklist — this file is the how-to behind each variable.
- Docs index: [README.md](README.md)

Live deployment: `https://chain-rival-checker.vercel.app`. Replace it with your own domain if you add one.

## Contents

1. [Priority table](#what-is-missing-in-order-of-priority)
2. [How to add a variable in Vercel](#how-to-add-a-variable-in-vercel)
3. [Etherscan](#1-etherscan-evm-verified-source) · [Blockscout / Arc](#1b-blockscout-arc-mainnet-and-arc-testnet)
4. [Reown / WalletConnect](#2-reown--walletconnect-project-id)
5. [Supabase](#3-supabase-accounts-sign-in-quotas)
6. [Sui RPC](#4-sui-rpc-required-for-sui-scans) · [Solana RPC](#5-solana-rpc-strongly-recommended)
7. [App URL](#6-app-url) · [Optional integrations](#7-optional-integrations)
8. [Final check](#final-check)

### Local development tip

For local work, put the same keys in `.env.local` (copy from `.env.example`). You do not need Vercel until you deploy. Restart `bun run dev` after every change.

## What is missing, in order of priority

Open `https://<your-domain>/api/health` to see which of the checked items are set. It reports presence only; it never shows values.

| # | Service | Variables | What breaks without it | Cost |
|---|---|---|---|---|
| 1 | Etherscan | `ETHERSCAN_API_KEY` | EVM scans cannot fetch verified source | Free tier |
| 1b | Blockscout | `BLOCKSCOUT_API_KEY` | Arc mainnet source and history (Arc Testnet works keyless but is heavily rate-limited) | Free tier |
| 2 | Reown (WalletConnect) | `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Mobile/QR EVM wallets; `/api/health` stays 503 | Free |
| 3 | Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, plus the migrations. You can also connect Supabase in **/connectors** (env remains bootstrap/fallback). | All sign-in (email and wallet), durable quotas, history of agent runs, Marketplace persistence | Free tier |
| 4 | Sui RPC provider | `SUI_MAINNET_RPC_URL`, `SUI_TESTNET_RPC_URL` | Sui scans fail outright (no public fallback) | Free tiers |
| 5 | Solana RPC provider | `SOLANA_MAINNET_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | Works today on the public RPC, but it rate-limits Vercel under real traffic | Free tiers |
| 6 | App URL | `APP_URL`, `NEXT_PUBLIC_APP_URL` | Wallet sign-in messages and Stripe redirects use the wrong domain | — |
| 7 | Optional | Stripe, Tenderly, threat feeds, indexers, Connectors vault | Pro billing, Security Lab fork simulation, Threat Monitor, Marketplace connectors, wallet deployment discovery | Varies |

Already configured on the live site: AI (OpenAI and Gemini). NEAR needs no keys (it uses FastNEAR, falling back to `rpc.mainnet.near.org`).

`/api/health` returns `200 ready` once items 1 and 2 are set alongside an AI key. The rest are not part of that check, so test them with the steps in each section.

## How to add a variable in Vercel

Do this for every variable below.

1. Open [vercel.com](https://vercel.com) → your `chain-rival-checker` project → **Settings** → **Environment Variables**.
2. Enter the **Key** and **Value**. Tick **Production** and **Preview** (and **Development** if you use `vercel env pull`).
3. For secrets (anything not starting with `NEXT_PUBLIC_`), turn on **Sensitive** so the value cannot be read back.
4. Click **Save**.
5. **Redeploy.** Variables only reach a deployment built after you save them. Go to **Deployments** → the latest Production deployment → **⋯** → **Redeploy**. This matters most for `NEXT_PUBLIC_*` variables, which are baked into the browser bundle at build time.

CLI alternative: `npx vercel env add ETHERSCAN_API_KEY production` prompts for the value; repeat with `preview`.

Rules that apply throughout:

- Never put a secret in a `NEXT_PUBLIC_*` variable; those are visible to every visitor.
- Never commit `.env` or `.env.local`. For local development, copy `.env.example` to `.env.local` and fill in the same values.
- An empty value counts as unset, so leave a variable out rather than saving it blank.

---

## 1. Etherscan (EVM verified source)

One Etherscan key covers every EVM chain in the app, because the scanner uses Etherscan's multichain V2 API (`api.etherscan.io/v2`).

1. Create an account at [etherscan.io/register](https://etherscan.io/register) and confirm your email.
2. Sign in and open **API Dashboard** ([etherscan.io/apidashboard](https://etherscan.io/apidashboard)).
3. Click **Add**, name it `chainrivals`, and copy the key.
4. In Vercel, add `ETHERSCAN_API_KEY` = the key (Sensitive). Redeploy.

**Check:** scan USDC on Ethereum, `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`. The Evidence tab should show Solidity source.

The free plan does not cover every chain. If scans on one chain (for example BNB Chain or Base) return a plan or access error while Ethereum works, that chain needs a paid Etherscan plan.

### 1b. Blockscout (Arc mainnet and Arc Testnet)

Arc (Circle's L1, chain IDs `5042` and `5042002`) is not served by the free Etherscan key: Etherscan has no Arc Testnet and serves Arc mainnet only on paid plans. Both Arc explorers run Blockscout, so the app uses Blockscout's API for them instead.

1. Open [dev.blockscout.com](https://dev.blockscout.com) and sign up (free tier, no card: 100K credits a day, 5 requests per second).
2. Generate an API key (it starts with `proapi_`).
3. In Vercel, add `BLOCKSCOUT_API_KEY` = the key (Sensitive). Redeploy.

Without it, Arc Testnet still works through its public explorer, but that allows only about 10 requests every 15 minutes, so source fetches and wallet discovery start failing with "Too many requests" under any real use. Arc mainnet then falls back to Etherscan, which needs a paid plan.

**Check:** scan USDC on Arc Testnet, `0x3600000000000000000000000000000000000000`. The Evidence tab should show the `FiatTokenProxy` Solidity source.

Wallet connection, contract detection and on-chain discovery for Arc use its public RPCs (`rpc.mainnet.arc.io`, `rpc.testnet.arc.io`) and need no key. Arc's gas token is USDC. Fork simulation on Arc needs `EVM_FORK_RPC_URL` pointing at a fork of Arc, unless your Tenderly plan supports Arc. Use `arc-anvil --network arc` from [Arc Foundry](https://docs.arc.io): plain `anvil --fork-url https://rpc.mainnet.arc.io` runs Ethereum semantics and misses Arc's USDC blocklist, value-transfer reverts and `PREVRANDAO` = 0, so Arc results carry a note saying so. `EVM_FORK_RPC_URL` is one fork of one chain; simulations on any other chain are refused with a clear error.

## 2. Reown / WalletConnect project ID

WalletConnect is now run by Reown; project IDs from either name work.

1. Sign in at [cloud.reown.com](https://cloud.reown.com) (GitHub or email).
2. **Create project** → choose **AppKit** → name it `ChainRivals` → create.
3. Copy the **Project ID** from the project dashboard.
4. In the project's **Domain** / allowlist settings, add `chain-rival-checker.vercel.app` (and any custom domain). Add `localhost` if you test locally with this ID.
5. In Vercel, add `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` = the ID. It is public by design, so Sensitive is not needed. Redeploy.

**Check:** `/api/health` shows `"walletConnect": true`. Click **Connect Wallet** → **WalletConnect**; a QR code should appear without a "project ID" error.

## 3. Supabase (accounts, sign-in, quotas)

Without this, the Sign in dialog reports that sign-in is not configured, and free-tier quotas reset whenever Vercel starts a new server instance.

### 3a. Choose the project

`supabase/config.toml` points at project `gigwkuqcljltnkmveubv`, which Lovable created. Open [supabase.com/dashboard](https://supabase.com/dashboard) and check whether it is listed under your account.

- **Listed:** use it.
- **Not listed** (Lovable Cloud manages it, so you cannot see its service-role key): click **New project**, pick a region close to your Vercel region (Vercel defaults to `iad1`, US East), set a database password, and wait for it to finish provisioning.

### 3b. Copy the keys

In the project, open **Project Settings** → **API Keys** (older dashboards: **Settings** → **API**).

| Supabase shows | Vercel variable | Sensitive? |
|---|---|---|
| Project URL (`https://<ref>.supabase.co`, under **Data API** or **API**) | `NEXT_PUBLIC_SUPABASE_URL` | No |
| Publishable key (`sb_publishable_…`) or legacy `anon` key | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | No |
| Secret key (`sb_secret_…`) or legacy `service_role` key | `SUPABASE_SERVICE_ROLE_KEY` | **Yes** |

The secret key bypasses all row-level security. Only ever store it as a server variable.

### 3c. Apply the database migrations

The migrations create `profiles`, `usage`, and `agent_runs`, and lock tiers so users cannot grant themselves Pro. Run them once per project, from the repository root:

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>   # the <ref> in https://<ref>.supabase.co; asks for the DB password
npx supabase db push
```

No CLI? Open **SQL Editor** in the dashboard and run each file in `supabase/migrations/` in filename order (oldest first), one at a time.

### 3d. Wallet sign-in secret (recommended)

`WALLET_AUTH_SECRET` signs the one-time sign-in challenges. If it is unset, one is derived from the service-role key. Setting your own means rotating Supabase keys later does not invalidate sign-ins in progress.

Generate one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Add it to Vercel as `WALLET_AUTH_SECRET` (Sensitive). Optionally set `WALLET_AUTH_EMAIL_DOMAIN` (default `wallet.chainrivals.app`). It is only used to label wallet accounts internally; no mail is sent.

### 3e. Auth settings

In Supabase, open **Authentication** → **URL Configuration**:

- **Site URL:** `https://chain-rival-checker.vercel.app`.
- **Redirect URLs:** add `https://chain-rival-checker.vercel.app/**`, `https://*-<your-vercel-team>.vercel.app/**` (preview deployments), and `http://localhost:8080/**` (local dev).

The app sends sign-up confirmation and password-reset links back to whichever of these the user is on. If an address is missing, Supabase falls back to the Site URL, and a link opened on the wrong domain cannot sign anyone in.

Then open **Authentication** → **Sign In / Providers** → **Email**:

- **Enabled** must be on. Wallet sign-in depends on it too: each wallet account is an email user underneath.
- **Confirm email:** on is the safer default. If you turn it off, sign-up signs the user in straight away, and the app handles both cases.

**Production email:** Supabase's built-in mailer sends only a few emails per hour and is meant for testing. Before launch, set up custom SMTP under **Authentication** → **Emails** → **SMTP Settings** (Resend, Postmark, SES…). Otherwise confirmation and reset emails stop arriving once the limit is hit, and users see "Too many emails sent".

Redeploy Vercel after adding the variables.

**Check:**
1. Create an account with email/password, click the link in the confirmation email, and confirm you land on the app signed in.
2. Sign out, then sign in with email/password. The account menu should show your email.
3. Sign out, open **Sign in** → **Forgot password?**, follow the emailed link, and set a new password. The dialog should open in "Choose a new password" mode.
4. Open **Sign in** → **EVM** tab → connect a wallet → **Sign in as 0x…**. Approve one message; you should land signed in. Repeat on the **Solana** or **NEAR** tab.
5. In Supabase **Table Editor**, the `profiles` and `usage` tables now contain rows.

## 4. Sui RPC (required for Sui scans)

Sui is retiring its public JSON-RPC, so the app never falls back to it. You need a provider endpoint that speaks Sui **JSON-RPC** (the scanner calls `sui_getNormalizedMoveModulesByPackage` and `suix_queryTransactionBlocks`).

Pick one provider. All have free tiers:

- **QuickNode** ([quicknode.com](https://www.quicknode.com)): **Create endpoint** → Sui → Mainnet → copy the HTTP URL. Repeat for Testnet.
- **Shinami** ([shinami.com](https://www.shinami.com)): create a Node Service access key; the URL is `https://api.shinami.com/node/v1/<key>` (separate keys per network).
- **BlockVision** or **Ankr**: create a Sui mainnet endpoint and copy the HTTPS URL.

Add `SUI_MAINNET_RPC_URL` and `SUI_TESTNET_RPC_URL` (Sensitive, since the URLs contain your key). Redeploy.

**Check:** `/api/health` shows `suiMainnet: true` and `suiTestnet: true`. Then scan the Sui framework package `0x2` on Sui Mainnet; the Evidence tab should list Move modules.

## 5. Solana RPC (strongly recommended)

The public `api.mainnet-beta.solana.com` endpoint rate-limits shared cloud IPs such as Vercel's. It works for occasional scans, then returns HTTP 429, and the scan shows "Could not reach Solana RPC".

Helius example (free plan):

1. Sign up at [dashboard.helius.dev](https://dashboard.helius.dev).
2. Open **Endpoints** (or **RPCs**) and copy the **Mainnet** HTTPS URL, which looks like `https://mainnet.helius-rpc.com/?api-key=<key>`, and the **Devnet** URL, `https://devnet.helius-rpc.com/?api-key=<key>`.
3. Add `SOLANA_MAINNET_RPC_URL` and `SOLANA_DEVNET_RPC_URL` (Sensitive). Redeploy.

QuickNode, Triton, and Alchemy work the same way: any standard Solana JSON-RPC HTTPS URL.

These variables are read only on the server, so the key never reaches the browser.

**Check:** scan `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` on Solana Mainnet. The Evidence tab should show the upgrade authority and the Anchor IDL summary. When OtterSec links a public GitHub repo, ChainRivals also pulls a capped set of `.rs` files into Evidence for source-level Anchor review.

Optional: set `GITHUB_TOKEN` (classic or fine-grained read-only) to raise GitHub API rate limits for verified Rust ingest.

## 6. App URL

`APP_URL` / `NEXT_PUBLIC_APP_URL` set the domain wallets see in sign-in messages and the return URL for Stripe checkout.

- **Production:** set both to `https://chain-rival-checker.vercel.app` (no trailing slash), or your custom domain.
- **Preview:** leave them unset. The app then uses each preview deployment's own URL, so wallet sign-in also works on previews.
- Never copy the `http://localhost:8080` value from `.env.example` into Vercel.

## 7. Optional integrations

| Feature | Variables | Where to get them |
|---|---|---|
| Pro billing | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` | Stripe dashboard → **Developers → API keys** for the secret key. **Product catalog** → create a product with a *recurring* price → copy its `price_…` ID. **Developers → Webhooks** → add endpoint `https://<domain>/api/billing/webhook` with the three events listed in [PRODUCTION.md](PRODUCTION.md) → copy its signing secret (`whsec_…`). Use test-mode keys first. You can also connect Stripe in **/connectors** (Marketplace); env remains a fallback. |
| Connectors Marketplace | `CONNECTORS_ENCRYPTION_KEY`, optional `CRON_SECRET`, optional `EXA_API_KEY` / `TAVILY_API_KEY` | Generate a 32+ byte hex secret for encrypting connector credentials. Apply `supabase/migrations/20261119000000_connectors_marketplace.sql`. Connect Supabase, Stripe, Exa, Tavily, Slack, and other providers at **/connectors**; env remains a fallback where noted. Optional `CRON_SECRET` authorizes `/api/cron/connector-deliveries`. See [PRODUCTION.md](PRODUCTION.md#connectors-marketplace). |
| Security Lab fork simulation | `TENDERLY_ACCESS_KEY`, `TENDERLY_ACCOUNT_SLUG`, `TENDERLY_PROJECT_SLUG` | [dashboard.tenderly.co](https://dashboard.tenderly.co) → create a project. Both slugs appear in its URL (`/<account>/<project>`). **Account settings → Access tokens** → generate a key. Alternative: `EVM_FORK_RPC_URL` pointing at a self-hosted Anvil fork. |
| Threat Monitor | `FORTA_API_KEY` + `FORTA_BOT_IDS`, or `THREAT_INTEL_FEED_URL`, or `THREAT_INTEL_SOURCES_JSON` | Forta: [app.forta.network](https://app.forta.network) → API keys; pick bot IDs from the Forta bot directory. Other licensed feeds: see the JSON format in [PRODUCTION.md](PRODUCTION.md#multi-source-threat-intake). |
| Wallet deployment discovery | `SOLANA_PROGRAM_INDEXER_URL`, `STELLAR_CONTRACT_INDEXER_URL`, `NEAR_CONTRACT_INDEXER_URL` (+ `_TOKEN`) | Your own indexer endpoint returning the JSON shapes in [PRODUCTION.md](PRODUCTION.md#optional-external-data-contracts). Without it, discovery reports that it is unavailable rather than guessing. |
| Solana verified Rust ingest | `GITHUB_TOKEN` (optional) | GitHub → Settings → Developer settings → Personal access tokens (read-only `contents` is enough). Raises API rate limits when OtterSec-linked repos are pulled into Evidence. |
| Extra AI fallbacks | `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY` (+ `*_MODEL`) | [console.anthropic.com](https://console.anthropic.com) → API keys; [openrouter.ai/keys](https://openrouter.ai/keys). `AI_FALLBACK_ORDER` controls the order the providers are tried in. |
| Dedicated NEAR / Aptos nodes | `NEAR_MAINNET_RPC_URL`, `NEAR_TESTNET_RPC_URL`, `APTOS_MAINNET_FULLNODE_URL`, `APTOS_TESTNET_FULLNODE_URL` | Only if the public defaults start rate-limiting you. |
| ChainRivals Signal (Briefs) | `RESEND_API_KEY`, `BRIEFS_FROM_EMAIL`, `BRIEFS_ADMIN_EMAILS` | [resend.com](https://resend.com) → API key + verified domain for confirm emails. Comma-separated admin emails bootstrap `/briefs/studio` until `profiles.platform_role` is set. Apply `20261124100000_briefs_signal.sql`. See [briefs.md](briefs.md). |

## Final check

After the last redeploy (or after filling `.env.local` and restarting `bun run dev`):

1. `/api/health` returns HTTP 200 with `"status": "ready"`.
2. Work through the smoke test in [PRODUCTION.md](PRODUCTION.md#smoke-test) on a Preview deployment, then on Production.
3. If something fails, use [TROUBLESHOOTING.md](TROUBLESHOOTING.md) before changing unrelated config.
