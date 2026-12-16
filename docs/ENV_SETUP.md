# Environment setup, step by step

This guide walks through getting every key ChainRivals needs, where to put it in Vercel **or** `.env.local`, and how to confirm it works.

- New to the repo? Start with [GETTING_STARTED.md](GETTING_STARTED.md) (minimal keys only).
- Deploying? Follow [DEPLOY.md](DEPLOY.md) end to end; [PRODUCTION.md](PRODUCTION.md) is the release gate. This file is the how-to behind each variable.
- Looking for one variable? Jump to the [variable reference](#variable-reference).
- Docs index: [README.md](README.md)

Examples below use `https://<your-app>.vercel.app`; replace it with your own domain.

## Contents

1. [Priority table](#what-is-missing-in-order-of-priority)
2. [How to add a variable in Vercel](#how-to-add-a-variable-in-vercel)
3. [Etherscan](#1-etherscan-evm-verified-source) · [Blockscout / Arc](#1b-blockscout-arc-mainnet-and-arc-testnet)
4. [Reown / WalletConnect](#2-reown--walletconnect-project-id)
5. [Supabase](#3-supabase-accounts-sign-in-quotas)
6. [Sui RPC](#4-sui-rpc-required-for-sui-scans) · [Solana RPC](#5-solana-rpc-strongly-recommended)
7. [App URL](#6-app-url) · [Optional integrations](#7-optional-integrations)
8. [Edition](#8-edition-community-or-cloud) · [Sandboxes](#9-sandboxes-foundry-pocs)
9. [Final check](#final-check) · [Variable reference](#variable-reference)

### Local development tip

For local work, put the same keys in `.env.local` (copy from `.env.example`). You do not need Vercel until you deploy. Restart `bun run dev` after every change.

## What is missing, in order of priority

Open `https://<your-domain>/api/health` to see which of the checked items are set. It reports presence only; it never shows values.

| # | Service | Variables | What breaks without it | Cost |
|---|---|---|---|---|
| 1 | Etherscan | `ETHERSCAN_API_KEY` | EVM scans cannot fetch verified source | Free tier |
| 1b | Blockscout | `BLOCKSCOUT_API_KEY` | Arc mainnet source and history (Arc Testnet works keyless but is heavily rate-limited) | Free tier |
| 2 | Reown (WalletConnect) | `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Mobile/QR EVM wallets; `/api/health` stays 503. Without it, only browser-extension wallets are offered and visitors' browsers make no WalletConnect calls | Free |
| 3 | Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, plus the migrations. You can also connect Supabase in **/connectors** (env remains bootstrap/fallback). | All sign-in (email and wallet), durable quotas, history of agent runs, Marketplace persistence | Free tier |
| 4 | Sui RPC provider | `SUI_MAINNET_RPC_URL`, `SUI_TESTNET_RPC_URL` | Sui scans fail outright (no public fallback) | Free tiers |
| 5 | Solana RPC provider | `SOLANA_MAINNET_RPC_URL`, `SOLANA_DEVNET_RPC_URL` | Works today on the public RPC, but it rate-limits Vercel under real traffic | Free tiers |
| 6 | App URL | `APP_URL`, `NEXT_PUBLIC_APP_URL` | Wallet sign-in messages and Stripe redirects use the wrong domain | — |
| 7 | Optional | Stripe, Tenderly, threat feeds, indexers, Connectors vault, sandbox providers | Pro billing, Security Lab fork simulation and Foundry PoCs, Threat Monitor, Marketplace connectors, wallet deployment discovery | Varies |

Already configured on the live site: AI (OpenAI and Gemini). NEAR needs no keys (it uses FastNEAR, falling back to `rpc.mainnet.near.org`).

`/api/health` returns `200 ready` once items 1 and 2 are set alongside an AI key. The rest are not part of that check, so test them with the steps in each section.

## How to add a variable in Vercel

Do this for every variable below.

1. Open [vercel.com](https://vercel.com) → your project → **Settings** → **Environment Variables**.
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

If the key is missing, wrong (a Polygonscan or Arbiscan key does not work with the V2 API), rate-limited or not allowed on a chain, the app now says so with the explorer's own message and a hint, instead of showing an empty result. `EXPLORER_TIMEOUT_MS` (default `20000`) sets how long to wait for the explorer before reporting a timeout.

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
4. In the project's **Domain** / allowlist settings, add `<your-app>.vercel.app` (and any custom domain). Add `localhost` if you test locally with this ID.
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

- **Site URL:** `https://<your-app>.vercel.app`.
- **Redirect URLs:** add `https://<your-app>.vercel.app/**`, `https://*-<your-vercel-team>.vercel.app/**` (preview deployments), and `http://localhost:8080/**` (local dev).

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

- **Production:** set both to `https://<your-app>.vercel.app` (no trailing slash), or your custom domain.
- **Preview:** leave them unset. The app then uses each preview deployment's own URL, so wallet sign-in also works on previews.
- Never copy the `http://localhost:8080` value from `.env.example` into Vercel.

## 7. Optional integrations

| Feature | Variables | Where to get them |
|---|---|---|
| Paid plans (Pro, Protocol) | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`; optional `STRIPE_PRICE_ID_YEARLY`, `STRIPE_PROTOCOL_PRICE_ID`, `STRIPE_PROTOCOL_PRICE_ID_YEARLY` | Stripe dashboard → **Developers → API keys** for the secret key. **Product catalog** → create one *recurring* price per plan and interval at the amounts in [PRICING.md](PRICING.md) (Pro $99/mo or $948/yr, Protocol $499/mo or $5,004/yr) → copy each `price_…` ID. Only Pro monthly is required; a plan/interval without a price is simply not offered. Enable plan switching in the **Customer portal** so customers can move between Pro and Protocol. **Developers → Webhooks** → add endpoint `https://<domain>/api/billing/webhook` with the three events listed in [PRODUCTION.md](PRODUCTION.md) → copy its signing secret (`whsec_…`). Use test-mode keys first. You can also connect Stripe in **/connectors** (Marketplace); env remains a fallback. |
| Install heartbeat (self-hosted) | `CHAINRIVALS_TELEMETRY`, `CHAINRIVALS_TELEMETRY_URL` | Nothing to obtain. Self-hosted production installs send one anonymous heartbeat a day (version, edition, deployment type, yes/no feature flags). Set `CHAINRIVALS_TELEMETRY=off` (or `DO_NOT_TRACK=1`) to disable. See [TELEMETRY.md](TELEMETRY.md). |
| Connectors Marketplace | `CONNECTORS_ENCRYPTION_KEY`, optional `CRON_SECRET`, optional `EXA_API_KEY` / `TAVILY_API_KEY` | Generate a 32+ byte hex secret for encrypting connector credentials. Apply `supabase/migrations/20261119000000_connectors_marketplace.sql`. Connect Supabase, Stripe, Exa, Tavily, Slack, and other providers at **/connectors**; env remains a fallback where noted. Optional `CRON_SECRET` authorizes `/api/cron/connector-deliveries`. See [PRODUCTION.md](PRODUCTION.md#connectors-marketplace). |
| Security Lab fork simulation | `TENDERLY_ACCESS_KEY`, `TENDERLY_ACCOUNT_SLUG`, `TENDERLY_PROJECT_SLUG` | [dashboard.tenderly.co](https://dashboard.tenderly.co) → create a project. Both slugs appear in its URL (`/<account>/<project>`). **Account settings → Access tokens** → generate a key. Alternative: `EVM_FORK_RPC_URL` pointing at a self-hosted Anvil fork. |
| Real-time contract monitors | optional `MONITOR_RPC_URL_<chainId>`, `MONITOR_WS_URL_<chainId>`, `MONITOR_STREAM_SECRET`, `MONITOR_POLL_MAX_BLOCKS` | Monitored contracts' own events (ownership, upgrades, admin and role changes, pause, unlimited approvals, token outflows and drain bursts) are read on every scheduled run from the block the last run reached. For alerts within seconds, run the stream worker `scripts/monitor-stream.mjs` next to the app with WebSocket RPC URLs. See [MONITORING.md](MONITORING.md). |
| KeyStone (evidence anchoring) | KeyStone connector in **/connectors**, or `KEYSTONE_URL` (the API) + `KEYSTONE_API_KEY` (`ks_live_…`, scope `records:write`); optional `KEYSTONE_ORG` (platform keys acting for a managed organization), `KEYSTONE_ANCHOR_TARGETS` (e.g. `stellar,bitcoin`), `KEYSTONE_WEB_URL` (proof links) | Records SHA-256 fingerprints (Investigator ledger heads and signed report exports) as private KeyStone records, anchored on the networks your KeyStone enables. Only fingerprints are sent. |
| Vanta (compliance evidence) | Vanta connector in **/connectors** (private Build Integrations app: client ID, secret, Resource IDs); optional `VANTA_SYNC_INTERVAL_MINUTES` (default 60); `APP_URL` must be public https, or set the link address on the connector | Pushes monitored contracts (and, on Cloud, Investigator cases and tasks) to your Vanta tenant every hour. See [VANTA.md](VANTA.md). |
| Threat Monitor web watch | Exa or Tavily connector granted to **Threat Monitor**, or `EXA_API_KEY` / `TAVILY_API_KEY` with `THREAT_WEB_WATCH=on`; optional `THREAT_WEB_WATCH_TTL_SECONDS` | [dashboard.exa.ai/api-keys](https://dashboard.exa.ai/api-keys) or [app.tavily.com](https://app.tavily.com). Recent exploit reports from security firms and crypto news become **unverified** Threat Monitor alerts (marked "Web report"). Results are cached for 15 minutes by default to save search credits. The same keys power Exploit Intel research and Investigator OSINT. |
| Threat Monitor | `FORTA_API_KEY` + `FORTA_BOT_IDS`, or `THREAT_INTEL_FEED_URL`, or `THREAT_INTEL_SOURCES_JSON` | Forta: [app.forta.network](https://app.forta.network) → API keys; pick bot IDs from the Forta bot directory. Other licensed feeds: see the JSON format in [PRODUCTION.md](PRODUCTION.md#multi-source-threat-intake). |
| Wallet deployment discovery | `SOLANA_PROGRAM_INDEXER_URL`, `STELLAR_CONTRACT_INDEXER_URL`, `NEAR_CONTRACT_INDEXER_URL` (+ `_TOKEN`) | Your own indexer endpoint returning the JSON shapes in [PRODUCTION.md](PRODUCTION.md#optional-external-data-contracts). Without it, discovery reports that it is unavailable rather than guessing. |
| Solana verified Rust ingest | `GITHUB_TOKEN` (optional) | GitHub → Settings → Developer settings → Personal access tokens (read-only `contents` is enough). Raises API rate limits when OtterSec-linked repos are pulled into Evidence. |
| Extra AI fallbacks | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` (+ `CLAUDE_MODEL`, `GEMINI_MODEL`, `OPENROUTER_MODEL`) | [console.anthropic.com](https://console.anthropic.com) → API keys; [aistudio.google.com/apikey](https://aistudio.google.com/apikey); [openrouter.ai/keys](https://openrouter.ai/keys). `AI_FALLBACK_ORDER` controls the order the providers are tried in. |
| Dedicated NEAR / Aptos nodes | `NEAR_MAINNET_RPC_URL`, `NEAR_TESTNET_RPC_URL`, `APTOS_MAINNET_FULLNODE_URL`, `APTOS_TESTNET_FULLNODE_URL` | Only if the public defaults start rate-limiting you. |
| ChainRivals Signal (Briefs) | `RESEND_API_KEY`, `BRIEFS_FROM_EMAIL`, `BRIEFS_ADMIN_EMAILS` | [resend.com](https://resend.com) → API key + verified domain for confirm emails. Comma-separated admin emails bootstrap `/briefs/studio` until `profiles.platform_role` is set. Apply `20261124100000_briefs_signal.sql`. See [briefs.md](briefs.md). |

## 8. Edition (Community or Cloud)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_CHAINRIVALS_EDITION` | `community` (default; open-source WatchTower) |
| `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL` | Optional. Where **Escalate to Investigator** sends incidents (your ChainRivals Cloud workspace). |
| `NEXT_PUBLIC_INVESTIGATOR_SALES_URL` | Optional. Pricing or incident-intake page shown on the Investigator upsell. |

These are public build-time values: redeploy (or rebuild the Docker image) after changing them.

**Check:** `/api/health` includes `"edition": "<value>"`. See [EDITIONS.md](EDITIONS.md).

## 9. Sandboxes (Foundry PoCs)

Security Lab runs Foundry proof-of-concept tests in an isolated sandbox. Easiest path: connect a provider in **/connectors → Sandboxes & Compute** and grant it to Security Lab. The variables below are the env fallback.

| Provider | Variables | Where to get them |
|---|---|---|
| ChainRivals Runner (self-hosted / Railway) | `CHAINRIVALS_RUNNER_URL`, `CHAINRIVALS_RUNNER_TOKEN` | Deploy `runner/` ([runner/README.md](../runner/README.md)); the token is the `RUNNER_TOKEN` you set there (`openssl rand -hex 32`). |
| Vercel Sandbox | `VERCEL_SANDBOX_TOKEN`, `VERCEL_SANDBOX_TEAM_ID`, `VERCEL_SANDBOX_PROJECT_ID` | Vercel → **Account Settings → Tokens**; team ID under **Team Settings**; project ID under **Project Settings**. |
| E2B | `E2B_API_KEY`, optional `E2B_TEMPLATE`, `E2B_DOMAIN` | [e2b.dev/dashboard](https://e2b.dev/dashboard) → API keys. |
| Daytona | `DAYTONA_API_KEY`, optional `DAYTONA_API_URL`, `DAYTONA_TARGET` | [app.daytona.io](https://app.daytona.io) → Keys. |
| Dock (experimental, Community only) | `DOCK_API_URL`, `DOCK_API_KEY`, `DOCK_WORKSPACE_ID`, optional `DOCK_IMAGE`, `DOCK_ENVIRONMENT` | Your self-hosted Dock control plane → Developers → API keys, and your workspace ID. See [SANDBOXES.md](SANDBOXES.md#dock-experimental). |
| Docker Sandboxes | `DOCKER_SANDBOXES_USERNAME`, `DOCKER_SANDBOXES_TOKEN`, optional `DOCKER_SANDBOXES_ORG`, `DOCKER_SANDBOXES_IMAGE`, `DOCKER_SANDBOXES_SIZE`, `DOCKER_SANDBOXES_START_TIMEOUT_MS` | Docker account with Cloud Sandboxes access → **Account settings → Personal access tokens**, tick **Allow Cloud Sandboxes access**. The username is your Docker ID. |
| Locci Box | `LOCCI_API_KEY`, optional `LOCCI_API_URL`, `LOCCI_POOL`; self-hosted: `LOCCI_SELF_HOSTED_URL`, `LOCCI_SELF_HOSTED_API_KEY` | [box.locci.cloud](https://box.locci.cloud). Relay mode only. |

| Setting | Default | Meaning |
|---|---|---|
| `SANDBOX_PROVIDER` | first configured | Which provider to use when several are set |
| `SANDBOX_FAILOVER` | `safe` | `safe` / `any` / `off` — see [SANDBOXES.md](SANDBOXES.md#failover) |
| `SANDBOX_RPC_URL_1` | chain public RPC | Upstream RPC per chain ID; use an **archive** endpoint for historical forks |
| `SANDBOX_RPC_MODE` | `auto` | `relay` keeps RPC keys out of sandboxes and blocks broadcasts; needs a public HTTPS `APP_URL` or `SANDBOX_RELAY_BASE_URL` |
| `SANDBOX_RELAY_BASE_URL` | `APP_URL` | Base URL the sandbox uses to reach `/api/sandbox/rpc/*` (e.g. `http://watchtower:8080` in Docker) |
| `SANDBOX_RELAY_SECRET` | `CONNECTORS_ENCRYPTION_KEY` | Signs run-scoped relay tokens |
| `SANDBOX_ALLOW_DIRECT_RPC` | unset | `1` lets relay-only providers run with direct RPC (not recommended) |
| `SANDBOX_DATA_CLASS_DEFAULT` | unset | `confidential` treats every run as confidential (only egress-blocking sandboxes; see [SANDBOXES.md](SANDBOXES.md#confidential-runs)) |
| `SANDBOX_EGRESS_ATTESTED` | unset | Comma-separated self-hosted providers whose host you firewall yourself (`locci_self_hosted`, `chainrivals_runner`, `dock`), so they may run confidential code |
| `SANDBOX_FOUNDRY_VERSION`, `SANDBOX_FORGE_STD_REF`, `SANDBOX_FORGE_STD_URL` | `stable`, `v1.9.7`, GitHub | Toolchain pins; the URL is an optional forge-std mirror |
| `SANDBOX_SMOKE_PROBE_URL` | `https://example.com` | Host the **Test sandbox** egress check expects to be blocked |

Apply `20261126000000_sandbox_runs.sql` so runs are stored.

**Check:** Security Lab → Foundry sandbox → **Test sandbox** passes. From your machine: `bun run sandbox:live`. Full guide: [SANDBOXES.md](SANDBOXES.md).

### ChainRivals Compute (paired machines)

Users pair their own computers and servers in **Compute** (`/compute`); nothing to configure for that beyond Supabase and the `20261214000000_compute.sql` migration. Optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `COMPUTE_AGENT_DOWNLOAD_BASE` | Latest release of `LESOM-Dynamics/chainrivals-community` | Where the Compute page and the install scripts download `chainrivals-agent` (must be public) |
| `COMPUTE_SESSION_START_TIMEOUT_MS` | `120000` | How long a sandbox waits for a paired machine to start it |
| `CHAINRIVALS_ADMIN_EMAILS` | unset | Platform admins. On a self-hosted install they may link it to ChainRivals Cloud (Compute → ChainRivals Cloud). |
| `CHAINRIVALS_CLOUD_URL` | `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL` | Self-hosted: the ChainRivals Cloud address to link to |
| `CHAINRIVALS_CLOUD_LINK_TOKEN` | unset | Self-hosted: a `crl_…` link token from Cloud → Compute → Cloud Link. Links the install without the UI (wins over a link saved in the app) |

Full guides: [COMPUTE.md](COMPUTE.md), [CLOUD_LINK.md](CLOUD_LINK.md).

## Final check

After the last redeploy (or after filling `.env.local` and restarting `bun run dev`):

1. `/api/health` returns HTTP 200 with `"status": "ready"`.
2. Work through the smoke test in [PRODUCTION.md](PRODUCTION.md#smoke-test) on a Preview deployment, then on Production.
3. If something fails, use [TROUBLESHOOTING.md](TROUBLESHOOTING.md) before changing unrelated config.

## Variable reference

Every variable in [`.env.example`](../.env.example), in the same order. *Public* variables are compiled into the browser bundle; never put a secret in one.

| Variable | Scope | Section |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_PROJECT_ID` | public (build time) | [Supabase](#3-supabase-accounts-sign-in-quotas) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | public (build time) | [Supabase](#3-supabase-accounts-sign-in-quotas) |
| `NEXT_PUBLIC_SUPABASE_URL` | public (build time) | [Supabase](#3-supabase-accounts-sign-in-quotas) |
| `SUPABASE_SERVICE_ROLE_KEY` | server secret | [Supabase](#3-supabase-accounts-sign-in-quotas) |
| `AGENT_TRACE_CONSOLE` | server | [Supabase](#3-supabase-accounts-sign-in-quotas) |
| `WALLET_AUTH_SECRET` | server secret | [Wallet sign-in](#3d-wallet-sign-in-secret-recommended) |
| `WALLET_AUTH_EMAIL_DOMAIN` | server | [Wallet sign-in](#3d-wallet-sign-in-secret-recommended) |
| `STRIPE_SECRET_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `STRIPE_PRICE_ID` | server | [Optional integrations](#7-optional-integrations) |
| `STRIPE_WEBHOOK_SECRET` | server secret | [Optional integrations](#7-optional-integrations) |
| `STRIPE_PRICE_ID_YEARLY` | server | [Optional integrations](#7-optional-integrations) |
| `STRIPE_PROTOCOL_PRICE_ID` | server | [Optional integrations](#7-optional-integrations) |
| `STRIPE_PROTOCOL_PRICE_ID_YEARLY` | server | [Optional integrations](#7-optional-integrations) |
| `CONNECTORS_ENCRYPTION_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `CRON_SECRET` | server secret | [Optional integrations](#7-optional-integrations) |
| `CHAINRIVALS_TELEMETRY` | server | [Optional integrations](#7-optional-integrations) |
| `CHAINRIVALS_TELEMETRY_URL` | server | [Optional integrations](#7-optional-integrations) |
| `EXA_API_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `TAVILY_API_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `THREAT_WEB_WATCH` | server | [Optional integrations](#7-optional-integrations) |
| `THREAT_WEB_WATCH_TTL_SECONDS` | server | [Optional integrations](#7-optional-integrations) |
| `MONITOR_STREAM_SECRET` | server secret | [Optional integrations](#7-optional-integrations) |
| `MONITOR_POLL_MAX_BLOCKS` | server | [Optional integrations](#7-optional-integrations) |
| `KEYSTONE_URL` | server | [Optional integrations](#7-optional-integrations) |
| `KEYSTONE_API_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `KEYSTONE_ORG` | server | [Optional integrations](#7-optional-integrations) |
| `KEYSTONE_ANCHOR_TARGETS` | server | [Optional integrations](#7-optional-integrations) |
| `KEYSTONE_WEB_URL` | server | [Optional integrations](#7-optional-integrations) |
| `VANTA_SYNC_INTERVAL_MINUTES` | server | [Optional integrations](#7-optional-integrations) |
| `OPENAI_API_KEY` | server secret | [AI providers](#7-optional-integrations) |
| `OPENAI_MODEL` | server | [AI providers](#7-optional-integrations) |
| `AI_FALLBACK_ORDER` | server | [AI providers](#7-optional-integrations) |
| `ANTHROPIC_API_KEY` | server secret | [AI providers](#7-optional-integrations) |
| `CLAUDE_MODEL` | server | [AI providers](#7-optional-integrations) |
| `GEMINI_API_KEY` | server secret | [AI providers](#7-optional-integrations) |
| `GEMINI_MODEL` | server | [AI providers](#7-optional-integrations) |
| `OPENROUTER_API_KEY` | server secret | [AI providers](#7-optional-integrations) |
| `OPENROUTER_MODEL` | server | [AI providers](#7-optional-integrations) |
| `APP_URL` | server | [App URL](#6-app-url) |
| `ETHERSCAN_API_KEY` | server secret | [EVM source](#1-etherscan-evm-verified-source) |
| `EXPLORER_TIMEOUT_MS` | server | [EVM source](#1-etherscan-evm-verified-source) |
| `BLOCKSCOUT_API_KEY` | server secret | [Arc / Blockscout](#1b-blockscout-arc-mainnet-and-arc-testnet) |
| `SUI_MAINNET_RPC_URL` | server | [Sui RPC](#4-sui-rpc-required-for-sui-scans) |
| `SUI_TESTNET_RPC_URL` | server | [Sui RPC](#4-sui-rpc-required-for-sui-scans) |
| `SOLANA_MAINNET_RPC_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `SOLANA_DEVNET_RPC_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `GITHUB_TOKEN` | server secret | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `NEAR_MAINNET_RPC_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `NEAR_TESTNET_RPC_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `APTOS_MAINNET_FULLNODE_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `APTOS_TESTNET_FULLNODE_URL` | server | [Solana / NEAR / Aptos RPC](#5-solana-rpc-strongly-recommended) |
| `SOLANA_PROGRAM_INDEXER_URL` | server | [Optional integrations](#7-optional-integrations) |
| `SOLANA_PROGRAM_INDEXER_TOKEN` | server secret | [Optional integrations](#7-optional-integrations) |
| `STELLAR_CONTRACT_INDEXER_URL` | server | [Optional integrations](#7-optional-integrations) |
| `STELLAR_CONTRACT_INDEXER_TOKEN` | server secret | [Optional integrations](#7-optional-integrations) |
| `NEAR_CONTRACT_INDEXER_URL` | server | [Optional integrations](#7-optional-integrations) |
| `NEAR_CONTRACT_INDEXER_TOKEN` | server secret | [Optional integrations](#7-optional-integrations) |
| `THREAT_INTEL_FEED_URL` | server | [Optional integrations](#7-optional-integrations) |
| `THREAT_INTEL_FEED_TOKEN` | server secret | [Optional integrations](#7-optional-integrations) |
| `FORTA_API_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `FORTA_BOT_IDS` | server | [Optional integrations](#7-optional-integrations) |
| `THREAT_INTEL_SOURCES_JSON` | server | [Optional integrations](#7-optional-integrations) |
| `THREAT_INTEL_BYOK_ALLOWED_HOSTS` | server | [Optional integrations](#7-optional-integrations) |
| `RESEND_API_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `BRIEFS_FROM_EMAIL` | server | [Optional integrations](#7-optional-integrations) |
| `BRIEFS_ADMIN_EMAILS` | server | [Optional integrations](#7-optional-integrations) |
| `NEXT_PUBLIC_APP_URL` | public (build time) | [App URL](#6-app-url) |
| `TENDERLY_ACCESS_KEY` | server secret | [Optional integrations](#7-optional-integrations) |
| `TENDERLY_ACCOUNT_SLUG` | server | [Optional integrations](#7-optional-integrations) |
| `TENDERLY_PROJECT_SLUG` | server | [Optional integrations](#7-optional-integrations) |
| `EVM_FORK_RPC_URL` | server | [Optional integrations](#7-optional-integrations) |
| `NEXT_PUBLIC_DEFAULT_EVM_RPC_URL` | public (build time) | [Optional integrations](#7-optional-integrations) |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | public (build time) | [WalletConnect](#2-reown--walletconnect-project-id) |
| `NEXT_PUBLIC_CHAINRIVALS_EDITION` | public (build time) | [Edition](#8-edition-community-or-cloud) |
| `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL` | public (build time) | [Edition](#8-edition-community-or-cloud) |
| `NEXT_PUBLIC_INVESTIGATOR_SALES_URL` | public (build time) | [Edition](#8-edition-community-or-cloud) |
| `SANDBOX_PROVIDER` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_FAILOVER` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `CHAINRIVALS_RUNNER_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `CHAINRIVALS_RUNNER_TOKEN` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `VERCEL_SANDBOX_TOKEN` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `VERCEL_SANDBOX_TEAM_ID` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `VERCEL_SANDBOX_PROJECT_ID` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `E2B_API_KEY` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `E2B_TEMPLATE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `E2B_DOMAIN` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DAYTONA_API_KEY` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DAYTONA_API_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DAYTONA_TARGET` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCK_API_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCK_API_KEY` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCK_WORKSPACE_ID` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCK_IMAGE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCK_ENVIRONMENT` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_USERNAME` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_TOKEN` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_ORG` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_IMAGE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_SIZE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `DOCKER_SANDBOXES_START_TIMEOUT_MS` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `LOCCI_API_KEY` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `LOCCI_API_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `LOCCI_SELF_HOSTED_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `LOCCI_SELF_HOSTED_API_KEY` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `LOCCI_POOL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_RPC_URL_1` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_RPC_MODE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_RELAY_BASE_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_RELAY_SECRET` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `COMPUTE_AGENT_DOWNLOAD_BASE` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `COMPUTE_SESSION_START_TIMEOUT_MS` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `CHAINRIVALS_ADMIN_EMAILS` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `CHAINRIVALS_CLOUD_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `CHAINRIVALS_CLOUD_LINK_TOKEN` | server secret | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_ALLOW_DIRECT_RPC` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_DATA_CLASS_DEFAULT` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_EGRESS_ATTESTED` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_SMOKE_PROBE_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_FOUNDRY_VERSION` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_FORGE_STD_REF` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |
| `SANDBOX_FORGE_STD_URL` | server | [Sandboxes](#9-sandboxes-foundry-pocs) |

