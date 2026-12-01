# Production release gate

Deploy the Next.js app to Vercel only after the following checks pass. For the step-by-step deployment (Vercel or Docker), start at **[DEPLOY.md](DEPLOY.md)**; this page is the gate you check it against.

| Related doc | Use it for |
| --- | --- |
| [DEPLOY.md](DEPLOY.md) | Step-by-step deployment, Vercel or Docker |
| [ENV_SETUP.md](ENV_SETUP.md) | How to obtain and paste each key |
| [GETTING_STARTED.md](GETTING_STARTED.md) | Local development first |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Health 503, RPC 429, auth/billing failures |
| [docs index](README.md) | Full navigation |

## Contents

- [Required environment variables](#required-vercel-environment-variables)
- [Build command](#build-command)
- [Accounts, quotas, billing](#accounts-quotas-wallet-sign-in-and-billing)
- [Optional external-data contracts](#optional-external-data-contracts)
- [Connectors Marketplace](#connectors-marketplace)
- [Editions and sandboxes](#editions-and-sandboxes)
- [Vercel setup](#vercel-setup)
- [Smoke test](#smoke-test)

## Required Vercel environment variables

- `OPENAI_API_KEY` and `OPENAI_MODEL=gpt-5.6-terra`, or one of the configured fallback provider keys.
- `ETHERSCAN_API_KEY` for EVM verified-source scanning.
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` for EVM wallet connection.
- `NEXT_PUBLIC_APP_URL` and `APP_URL` set to the deployed HTTPS origin.
- `SUI_MAINNET_RPC_URL` and `SUI_TESTNET_RPC_URL` when those networks are exposed.
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (see below) and `CONNECTORS_ENCRYPTION_KEY` (32-byte hex).
- `NEXT_PUBLIC_CHAINRIVALS_EDITION` (`community` for self-hosted WatchTower).
- `SOLANA_MAINNET_RPC_URL` (recommended): Solana's public RPC rate-limits cloud hosts such as Vercel. NEAR works without configuration (FastNEAR, falling back to `rpc.mainnet.near.org`); `NEAR_MAINNET_RPC_URL` overrides it.

Set each secret for both Preview and Production, then redeploy. Never prefix server secrets with `NEXT_PUBLIC_`.

### Build command

`vercel.json` pins Vercel to `next build`. The `build` script in `package.json` produces Lovable's static export, which removes every `/api/*` route; it also detects Vercel and runs a server build, but do not override the Vercel build command with `bun run build` or the scanner, AI, and sign-in endpoints will return 404.

### Accounts, quotas, wallet sign-in, and billing

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` enable accounts, durable monthly quotas, wallet sign-in, and run traces. Without the service-role key, quotas are enforced per server instance only, which is not sufficient for a public deployment.
- Apply every migration in `supabase/migrations/` (`supabase db push`); the ordered list is in [DATABASE.md](DATABASE.md#migration-map). `20261118000000_wallet_auth_usage_billing.sql` removes client write access to `profiles` and `usage`; without it, a signed-in user could set their own tier to Pro.
- Optional: `WALLET_AUTH_SECRET` (32+ chars) and `WALLET_AUTH_EMAIL_DOMAIN`.
- Optional paid plans: `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (Pro, $99/mo recurring) and `STRIPE_WEBHOOK_SECRET`; optionally `STRIPE_PRICE_ID_YEARLY`, `STRIPE_PROTOCOL_PRICE_ID` and `STRIPE_PROTOCOL_PRICE_ID_YEARLY` at the amounts in [PRICING.md](PRICING.md). Add a Stripe webhook endpoint at `https://<your-domain>/api/billing/webhook` for `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`, and enable the Stripe Customer Portal with plan switching between your Pro and Protocol prices.
- Apply `20261201000000_plans_monitors_governance.sql` before enabling Protocol: it allows the new plans, sandbox-run metering and monitored contracts.
- Self-hosted installs send an anonymous daily heartbeat in production; set `CHAINRIVALS_TELEMETRY=off` to disable ([TELEMETRY.md](TELEMETRY.md)).

All AI routes (`/api/ai`, `/api/research`, `/api/hypothesis`) check the caller's monthly quota on the server and refund it when the provider call fails. The explorer, threat-intel, and wallet-auth routes also have per-IP burst limits.

### Copy-ready AI variables

```env
OPENAI_API_KEY=sk-proj-your-real-openai-project-key
OPENAI_MODEL=gpt-5.6-terra
AI_FALLBACK_ORDER=openai,claude,gemini,openrouter
```

Optional fallback variables:

```env
ANTHROPIC_API_KEY=
CLAUDE_MODEL=claude-sonnet-4-20250514
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openai/gpt-4.1-mini
```

Use a real project key in `OPENAI_API_KEY`; the placeholder above is not a usable key. Do not add any of these keys with a `NEXT_PUBLIC_` prefix.

## Optional external-data contracts

These integrations are intentionally server-side. The product displays an unavailable state if they are absent; it does not fabricate results.

| Feature | Variables | Required response |
| --- | --- | --- |
| Solana wallet deployment discovery | `SOLANA_PROGRAM_INDEXER_URL`, optional token | `{ "programs": ["program-address"] }` |
| Stellar wallet deployment discovery | `STELLAR_CONTRACT_INDEXER_URL`, optional token | `{ "contracts": ["contract-address"] }` |
| Threat Monitor | `THREAT_INTEL_FEED_URL`, optional token | `{ "alerts": [{ "id": "", "severity": "high", "type": "", "protocol": "", "chain": "", "message": "", "timestamp": "", "transaction": "" }] }` |

### Multi-source threat intake

ChainRivals does not scrape social networks or bypass provider access controls. Use an API key, webhook relay, or licensed feed for each source. Forta is available as a native provider:

```env
FORTA_API_KEY=your-forta-api-key
FORTA_BOT_IDS=bot-id-one,bot-id-two
```

For Cyvers, Hypernative, BlockSec, Chainalysis, TRM, Elliptic, GoPlus, SlowMist, CertiK, or another permitted provider, add a server-only JSON source list. Each provider must have an authorized endpoint and follow its terms:

```env
THREAT_INTEL_SOURCES_JSON=[
  {"id":"cyvers","name":"Cyvers","url":"https://provider.example/alerts","token":"provider-secret","auth":"bearer","path":"data.alerts"},
  {"id":"goplus","name":"GoPlus","url":"https://provider.example/security-signals","token":"provider-secret","auth":"x-api-key","path":"data"}
]

# Optional: provider hostnames accepted from the session-only BYOK connector.
# Do not put API keys here; users enter those per session in the Threat Monitor.
THREAT_INTEL_BYOK_ALLOWED_HOSTS=api.your-licensed-provider.com
```

Supported `auth` values are `bearer`, `x-api-key`, and `none`; `path` selects an array within a JSON response. The Threat Monitor reports each source as LIVE, UNCONFIGURED, or ERROR and retains source attribution on every alert.

### Analyst BYOK connections

The Threat Monitor's **Connect BYOK** panel provides per-browser-session feed connections. It does not persist a user key in local/session storage, in a database, in logs, or in API responses. The browser sends the key to the same-origin server solely to fetch the provider data; refreshing or leaving the page removes the connection.

The server accepts HTTPS endpoints on built-in provider domains or the comma-separated domain allow-list in `THREAT_INTEL_BYOK_ALLOWED_HOSTS`. Add only provider domains for which you hold authorization. This restriction prevents the BYOK route from being used to fetch arbitrary internal or third-party URLs. For a durable, shared feed, use server environment variables and `THREAT_INTEL_SOURCES_JSON` instead.

URLs may include `{address}` and `{chain}` placeholders for deployment discovery. Tokens are sent as a server-side Bearer authorization header.

### Connectors Marketplace

Platform integrations are managed at `/connectors`. Apply migration `20261119000000_connectors_marketplace.sql`, then set:

```env
CONNECTORS_ENCRYPTION_KEY=<32+-byte secret>
CRON_SECRET=<optional bearer for /api/cron/connector-deliveries>
```

- **Supabase**: connect under Cloud & Platform (project URL, publishable/anon key, service role). Env `NEXT_PUBLIC_SUPABASE_*` + `SUPABASE_SERVICE_ROLE_KEY` remain the bootstrap/fallback so Marketplace tables can be read; a healthy Marketplace install takes precedence for the server admin client. Public URL/publishable key also available at `/api/supabase/public`.
- **Stripe**: connect under Billing (secret key, price ID, webhook secret). Env `STRIPE_*` remains a fallback when no healthy Stripe installation exists.
- **Threat intel**: Forta / HTTPS feed listings dual-read with `FORTA_*` and `THREAT_INTEL_*` env.
- **Web research**: Exa and Tavily power Exploit Intel external research (`unverified_web` only). Marketplace installs preferred; `EXA_API_KEY` / `TAVILY_API_KEY` are env fallbacks.
- **Outbound**: Slack, Teams, Discord, PagerDuty, Linear, Jira, Notion deliver via grants + delivery queue (Vercel Cron once daily on Hobby; upgrade to Pro for sub-daily schedules).
- **Inbound**: Sentry, Alertmanager, Datadog, GitHub, GitLab webhooks at `/api/connectors/webhooks/{installationId}` (URL shown after connect).

Modules never receive raw connector secrets; they call capability APIs with module grants (`install ≠ grant`).

## Editions and sandboxes

- **Edition:** `/api/health` reports `edition`; confirm it matches the deployment. See [EDITIONS.md](EDITIONS.md).
- **Sandboxes (optional):** apply `20261126000000_sandbox_runs.sql`, connect a provider in **/connectors → Sandboxes & Compute** (or set its env vars — [ENV_SETUP §9](ENV_SETUP.md#9-sandboxes-foundry-pocs)), and grant it to Security Lab. Point `SANDBOX_RPC_URL_<chainId>` at an archive RPC. The relay (`SANDBOX_RPC_MODE=relay`/`auto`) needs a public HTTPS `APP_URL` or `SANDBOX_RELAY_BASE_URL`. Sandbox routes declare a 300-second duration. Details: [SANDBOXES.md](SANDBOXES.md).

## Vercel setup

1. Import your fork of `Isomkevin/chainrivals-community` into Vercel as a Next.js project.
2. Add the required variables to both **Preview** and **Production** environments.
3. Set `APP_URL` and `NEXT_PUBLIC_APP_URL` to the deployment's canonical HTTPS URL.
4. Leave the build command alone (`vercel.json` pins `next build`), and keep the crons from `vercel.json` (`CRON_SECRET` protects them).
5. Redeploy after every environment-variable change.

## Smoke test

1. Visit `/api/health`. It must return HTTP 200 and `status: "ready"`.
2. Scan a known verified EVM contract and confirm evidence, AI report, and Deep Research complete.
3. Connect an EVM wallet and each installed non-EVM wallet. Confirm address-only connection, then scan/browse; no signature prompt should appear.
4. Sign in with a Solana, Stellar, Aptos, and Sui wallet from the Sign in dialog. Each should show a single plain-text message prompt and land you signed in, with the address shown in the account menu. For NEAR, choose a wallet in the NEAR Connect picker, approve the connection, then approve the NEP-413 message.
5. Scan a Solana program (e.g. `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`) and a NEAR contract (e.g. `v2.ref-finance.near`). The Evidence tab should show the upgrade authority and Anchor IDL summary, and the NEAR access-key and code-hash details respectively.
6. As a guest, exceed the free scan quota and confirm the API returns HTTP 429 and the upgrade dialog appears. If Stripe is configured, complete a test-mode checkout from `/pricing` and confirm the account shows **Pro**; switch to Protocol from **Manage billing** and confirm it shows **Protocol**. Add a contract under **Threat Monitor → Monitored contracts** and confirm the counter.
7. If configured, validate the Solana/Stellar deployment discovery and Threat Monitor feed with known records.
8. If a sandbox provider is configured, press **Test sandbox** in Security Lab's Foundry panel: the toolchain installs, `forge` runs, and the egress check passes. Then run a Foundry PoC from a finding.

10. Repeat the checks in a Vercel Preview deployment, then Production.

The multi-analyst research and normal AI routes declare a 60-second function duration and the sandbox routes 300 seconds; choose a Vercel plan/runtime that supports those durations.

