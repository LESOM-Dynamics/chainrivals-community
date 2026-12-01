# Deploy ChainRivals

The one page to follow when putting ChainRivals on the internet. Each step links to the detailed doc only when you need more.

| Path | Use it when | Time |
| --- | --- | --- |
| **[A. Vercel + Supabase](#a-vercel--supabase)** | Hosted, serverless, least ops | ~45 min |
| **[B. Docker (self-host)](#b-docker-self-host)** | Your own server / VPC, data stays with you | ~30 min |

Both paths share [step 1 (Supabase)](#1-supabase) and [step 2 (environment)](#2-environment-variables), and finish with the same [smoke test](#smoke-test).

> Run it locally first ([GETTING_STARTED.md](GETTING_STARTED.md)). If `bun run dev` cannot complete a scan, a deployment will not either.

---

## 1. Supabase

1. Create a project at [supabase.com/dashboard](https://supabase.com/dashboard) (pick a region close to your app; Vercel defaults to `iad1`).
2. Copy the Project URL, publishable key and secret (service-role) key — [ENV_SETUP §3b](ENV_SETUP.md#3b-copy-the-keys).
3. Apply **every** migration, in filename order:

   ```sh
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```

   No CLI: run each file in `supabase/migrations/` in the SQL Editor, oldest first. The full list and what each adds: [DATABASE.md](DATABASE.md#migration-map).
4. Set **Authentication → URL Configuration** (Site URL + redirect URLs) and, before launch, custom SMTP — [ENV_SETUP §3e](ENV_SETUP.md#3e-auth-settings).

Skipping `20261118000000_wallet_auth_usage_billing.sql` lets users grant themselves Pro. Do not skip migrations.

## 2. Environment variables

Every variable, with where to get it: [ENV_SETUP.md](ENV_SETUP.md) (see its [variable reference](ENV_SETUP.md#variable-reference)). Template: [`.env.example`](../.env.example).

### Required

| Variable | Notes |
| --- | --- |
| `OPENAI_API_KEY` (+ `OPENAI_MODEL`) | Or another provider in `AI_FALLBACK_ORDER` |
| `ETHERSCAN_API_KEY` | EVM verified source |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | `/api/health` stays 503 without it |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Accounts, quotas, traces |
| `APP_URL`, `NEXT_PUBLIC_APP_URL` | Your HTTPS origin, no trailing slash |
| `CONNECTORS_ENCRYPTION_KEY` | 32-byte hex; encrypts connector credentials |
| `NEXT_PUBLIC_CHAINRIVALS_EDITION` | `community` for self-hosted WatchTower |

### Strongly recommended

| Variable | Why |
| --- | --- |
| `SOLANA_MAINNET_RPC_URL` | The public Solana RPC rate-limits cloud IPs |
| `SUI_MAINNET_RPC_URL`, `SUI_TESTNET_RPC_URL` | Sui scans fail without them |
| `BLOCKSCOUT_API_KEY` | Arc source and history |
| `WALLET_AUTH_SECRET` | Survives Supabase key rotation |
| `CRON_SECRET` | Protects `/api/cron/*` |

### Optional features

| Feature | Variables | Guide |
| --- | --- | --- |
| Paid plans (Stripe) | `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`; optional `STRIPE_PRICE_ID_YEARLY`, `STRIPE_PROTOCOL_PRICE_ID`, `STRIPE_PROTOCOL_PRICE_ID_YEARLY` | [PRICING.md](PRICING.md), [AUTH_BILLING.md](AUTH_BILLING.md) |
| Install heartbeat (self-hosted) | On by default in production; `CHAINRIVALS_TELEMETRY=off` disables it | [TELEMETRY.md](TELEMETRY.md) |
| Security Lab fork sims | `TENDERLY_*` or `EVM_FORK_RPC_URL` | [SECURITY_LAB.md](SECURITY_LAB.md) |
| Foundry sandboxes | one provider (`CHAINRIVALS_RUNNER_*`, `VERCEL_SANDBOX_*`, `E2B_*`, `DAYTONA_*`, `LOCCI_*`) + `SANDBOX_*` | [SANDBOXES.md](SANDBOXES.md) |
| Threat Monitor feeds | `FORTA_*`, `THREAT_INTEL_*` | [PRODUCTION.md](PRODUCTION.md#multi-source-threat-intake) |
| Exploit Intel web research | `EXA_API_KEY` / `TAVILY_API_KEY` (or /connectors) | [CONNECTORS.md](CONNECTORS.md) |
| Signal newsletter | `RESEND_API_KEY`, `BRIEFS_FROM_EMAIL`, `BRIEFS_ADMIN_EMAILS` | [briefs.md](briefs.md) |
| Escalate to Investigator | `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL`, `NEXT_PUBLIC_INVESTIGATOR_SALES_URL` | [EDITIONS.md](EDITIONS.md) |

Never put a secret in a `NEXT_PUBLIC_*` variable — those are shipped to every browser.

---

## A. Vercel + Supabase

1. **Import** the repository in Vercel as a Next.js project. Do not change the build command: `vercel.json` pins `next build` (`bun run build` produces a static export with no `/api/*` routes).
2. **Variables:** add the [step 2](#2-environment-variables) variables to **Production** and **Preview** (mark secrets *Sensitive*). Leave `APP_URL` / `NEXT_PUBLIC_APP_URL` unset on Preview so previews use their own URL. How-to: [ENV_SETUP.md](ENV_SETUP.md#how-to-add-a-variable-in-vercel).
3. **Deploy**, then redeploy after any variable change (`NEXT_PUBLIC_*` are baked in at build time).
4. **Stripe webhooks** (only if billing is on), at **Developers → Webhooks**:

   | Endpoint | Events | Secret goes in |
   | --- | --- | --- |
   | `https://<domain>/api/billing/webhook` | `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted` | `STRIPE_WEBHOOK_SECRET` |

   Enable the Stripe Customer Portal so subscribers can cancel, and turn on **plan switching** with your Pro and Protocol prices so customers can move between plans (prorated).
5. **Crons** come from `vercel.json` (daily on Hobby). Set `CRON_SECRET`; Vercel sends it automatically.
6. **Function duration:** AI routes declare 60 s; sandbox routes (`/api/simulation/foundry`, `/api/sandbox/smoke`) declare 300 s. On Hobby they are capped lower — use Pro (or Fluid compute) if you run sandboxes.
7. **Sandboxes (optional):** connect a provider at **/connectors → Sandboxes & Compute** and grant it to Security Lab, then press **Test sandbox** in Security Lab's Foundry panel. Vercel Sandbox is the zero-infra choice on Vercel; the relay needs `APP_URL` to be public HTTPS. Details: [SANDBOXES.md](SANDBOXES.md).
8. Run the [smoke test](#smoke-test) on a Preview deployment, then Production.

## B. Docker (self-host)

Full guide: [SELF_HOSTING.md](SELF_HOSTING.md). In short:

```sh
cp .env.example .env            # fill in step 2; keep NEXT_PUBLIC_CHAINRIVALS_EDITION=community
docker compose up -d --build
curl http://localhost:8080/api/health    # → "status": "ready"
```

- Put it behind a TLS reverse proxy (Caddy, nginx, Traefik) and set `APP_URL` / `NEXT_PUBLIC_APP_URL` to the public HTTPS origin.
- Rebuild after changing any `NEXT_PUBLIC_*` value.
- Fork sims and the sandbox runner: `docker compose --profile lab up -d --build` with the variables in [SELF_HOSTING.md](SELF_HOSTING.md#sandboxed-foundry-pocs-optional).
- Crons: call `/api/cron/connector-deliveries` from host cron with `Authorization: Bearer $CRON_SECRET` (it also runs the monitored-contract sweep).
- The install sends an anonymous daily heartbeat (version, edition, which features are configured). Set `CHAINRIVALS_TELEMETRY=off` to disable — [TELEMETRY.md](TELEMETRY.md).
- Deploying only the sandbox runner (e.g. on Railway): [runner/README.md](../runner/README.md) and [SANDBOXES.md](SANDBOXES.md#deploying-the-chainrivals-runner).

---

## Smoke test

Work through it on every new environment. Expanded version: [PRODUCTION.md](PRODUCTION.md#smoke-test).

1. `GET /api/health` → HTTP 200, `"status": "ready"`, and the `edition` you expect.
2. Scan `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` (Ethereum) → Evidence shows Solidity source; AI report and Deep Research complete.
3. Sign up with email, confirm, sign in; connect a wallet and sign in with it.
4. If sandboxes are configured: **Security Lab → Foundry sandbox → Test sandbox** passes (`forge` runs, egress check passes).
5. If Stripe is configured: on `/pricing`, complete a test-mode checkout → the account menu shows **Pro**; switch to Protocol from **Manage billing** → it shows **Protocol**.
6. **Threat Monitor → Monitored contracts**: add a contract; the counter shows `1/<limit>`.

Something failing? [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## Before you go live

- [ ] All migrations applied ([DATABASE.md](DATABASE.md#migration-map))
- [ ] No secrets in `NEXT_PUBLIC_*`; `.env` not committed
- [ ] Supabase custom SMTP configured
- [ ] Stripe in live mode with live webhook secrets (if billing is on)
- [ ] `CRON_SECRET` set
- [ ] Sandbox provider passes **Test sandbox** (if used), and `SANDBOX_RPC_URL_1` points at an archive RPC for historical replays
- [ ] Smoke test passed on Preview and Production
