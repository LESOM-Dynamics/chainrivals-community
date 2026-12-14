# Troubleshooting

Symptom → fix. If you are still stuck after these, check `/api/health` and the server terminal logs from `bun run dev`.

## Health and startup

### `/api/health` returns 503 or `"status"` is not `"ready"`

Health requires an AI key **and** the keys it treats as core (typically Etherscan + WalletConnect). It only reports **presence**, never values.

1. Confirm `.env.local` exists in the repo root (not only `.env.example`).
2. Restart `bun run dev` after every env change.
3. Ensure values are non-empty (blank counts as unset).
4. Compare against [ENV_SETUP.md](ENV_SETUP.md) priority table.

### Dev server starts but pages error on API calls

- You may be running a **static** build that stripped `/api/*`. Locally use `bun run dev`, not a static preview of `bun run build`.
- On Vercel, `vercel.json` must keep `buildCommand: "next build"`. Do not set the build command to `bun run build`.

### Port 8080 already in use

```sh
# Windows PowerShell example: find and stop the process, or change the script temporarily
netstat -ano | findstr :8080
```

Or run `next dev -p <other-port>` and update `APP_URL` / `NEXT_PUBLIC_APP_URL` to match.

## Scans and evidence

### EVM scan runs but Evidence has no source

| Check | Action |
| --- | --- |
| Key present? | Set `ETHERSCAN_API_KEY`, restart |
| Contract verified? | Unverified contracts cannot get source-level review — that is expected |
| Wrong chain? | USDC on Ethereum ≠ the same address semantics on every L2 |
| Arc chains? | Need `BLOCKSCOUT_API_KEY` for reliable Arc mainnet/testnet source |
| Plan limits? | Free Etherscan may not cover every chain; errors mention plan/access |

Known-good Ethereum check: `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`.

### Solana: “Could not reach Solana RPC” or HTTP 429

Public `api.mainnet-beta.solana.com` rate-limits cloud and shared IPs.

Set `SOLANA_MAINNET_RPC_URL` / `SOLANA_DEVNET_RPC_URL` to a provider URL (Helius, QuickNode, …). See [ENV_SETUP.md](ENV_SETUP.md#5-solana-rpc-strongly-recommended).

### Sui scans fail immediately

Sui has **no public fallback**. Set both:

- `SUI_MAINNET_RPC_URL`
- `SUI_TESTNET_RPC_URL`

Use a JSON-RPC provider (QuickNode, Shinami, …).

### AI report fails or times out

- Confirm at least one provider key is set and listed in `AI_FALLBACK_ORDER`.
- Deep Research and AI routes allow up to ~60s; slow providers may need a plan that allows that duration on Vercel.
- Quotas: guests and free tiers get HTTP `429` when exhausted — sign in or wait for the month window / upgrade.

### Deep Research drops most claims

That is often correct behavior. The critic removes claims not supported by collected evidence. Improve evidence (verified source, IDL, richer fetch) rather than loosening guardrails casually.

## Wallets and auth

### WalletConnect QR shows “project ID” error

Set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` and allowlist `localhost` (and your deploy domain) in the Reown dashboard. Redeploy / restart — `NEXT_PUBLIC_*` is baked at build time on Vercel.

### “Sign in is not configured”

Supabase is missing. Set:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Apply migrations (`npx supabase db push`). Configure Auth Site URL / Redirect URLs for your domain. Details: [ENV_SETUP.md](ENV_SETUP.md#3-supabase-accounts-sign-in-quotas).

### Wallet sign-in challenge fails

- Message must be signed with the expected key type for that chain (NEAR needs a full-access key for NEP-413).
- `APP_URL` / `NEXT_PUBLIC_APP_URL` should match the origin you are browsing (localhost vs deployed HTTPS).
- Clock skew / reused challenge: request a fresh challenge; challenges are single-use.

### Scanner wallet connect asks for a transaction

It should not. Scanner connect is address-only. If a wallet prompts for a tx, disconnect and use a different wallet path, or file a bug with the ecosystem + wallet name.

## Billing and quotas

### Upgrade button missing

All three must be set: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`. Price must be **recurring**.

### Checkout succeeds but account stays Free

- Webhook endpoint must hit `/api/billing/webhook` with the three subscription events listed in [PRODUCTION.md](PRODUCTION.md).
- `STRIPE_WEBHOOK_SECRET` must match that endpoint.
- Supabase service role must be able to update `profiles` / `usage` server-side.

### Quotas reset randomly in production

You are likely on per-instance memory quotas (no service-role Supabase). Add `SUPABASE_SERVICE_ROLE_KEY` and migrations for durable monthly quotas.

## Connectors and threat intel

### Connector install fails to save credentials

Set `CONNECTORS_ENCRYPTION_KEY` (32+ byte hex). Apply `20261119000000_connectors_marketplace.sql`.

### Threat Monitor shows UNCONFIGURED

Expected without `FORTA_*`, `THREAT_INTEL_FEED_URL`, or `THREAT_INTEL_SOURCES_JSON`. The product refuses to invent alerts. Use session BYOK for personal feeds, or configure server feeds for shared ops.

### BYOK rejected host

Endpoint must be HTTPS and on the built-in allow-list or `THREAT_INTEL_BYOK_ALLOWED_HOSTS`. This is intentional SSRF protection.

## Investigator

### Investigation APIs error after deploy

Apply all Investigator migrations, through `20261205000000_investigator_production.sql`. A missing `active_org_id`, `org_invitations` or `last_seen_block` column means that last one is not applied. See [INVESTIGATOR.md](INVESTIGATOR.md).

## Still stuck?

1. Reproduce with `bun run dev` and watch the terminal.
2. Hit `/api/health` and note which flags are `false`.
3. Scan a known-good address from [Getting started](GETTING_STARTED.md).
4. Search the repo for the error string — many routes return explicit messages.
5. Ask in your team channel with: OS, Bun version, health JSON (no secrets), and the failing route.
