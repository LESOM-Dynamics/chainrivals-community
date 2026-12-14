# Getting started

Goal: from a clean clone to a working local scan in about ten minutes.

If something fails, jump to [Troubleshooting](TROUBLESHOOTING.md). For every optional key, see [ENV_SETUP.md](ENV_SETUP.md).

## What you need

| Requirement | Why |
| --- | --- |
| [Bun](https://bun.sh) 1.1+ | Package manager and script runner used by this repo |
| An AI key | At least one of: OpenAI, Anthropic, Gemini, or OpenRouter |
| Etherscan API key | Verified Solidity/Vyper source on EVM chains |
| WalletConnect / Reown project ID | EVM wallet QR / mobile connect (optional for your first scan) |

You do **not** need Supabase, Stripe, or Sui RPCs for the first successful EVM scan.

## 1. Clone and install

```sh
git clone https://github.com/LESOM-Dynamics/chainrivals-community.git
cd chainrivals-community
cp .env.example .env.local
bun install
```

## 2. Minimal `.env.local`

Open `.env.local` and set at least:

```env
OPENAI_API_KEY=sk-proj-your-real-key
OPENAI_MODEL=gpt-5.6-terra
ETHERSCAN_API_KEY=your-etherscan-key
APP_URL=http://localhost:8080
NEXT_PUBLIC_APP_URL=http://localhost:8080
```

Optional but useful for wallet UI:

```env
NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=your-reown-project-id
```

Rules:

- Never put secrets in `NEXT_PUBLIC_*` variables.
- Never commit `.env` or `.env.local`.
- Leave unused variables blank or omit them.

Where to get keys: [ENV_SETUP.md](ENV_SETUP.md).

## 3. Run the app

```sh
bun run dev
```

Open [http://localhost:8080](http://localhost:8080).

## 4. Confirm the server is ready

```sh
curl http://localhost:8080/api/health
```

You want HTTP `200` and `"status": "ready"`. Presence flags only — values are never returned.

## 5. First scan (EVM)

1. Stay on the scanner (home).
2. Pick an EVM network (Ethereum is fine).
3. Paste a known verified contract, for example USDC:

   `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`

4. Run the scan.
5. Open the **Evidence** tab — you should see Solidity source when Etherscan is configured.
6. Read the report: findings, positive controls, and evidence limitations.

Optional next clicks:

- **Deep Research** — Security Research Cell (specialists + critic).
- Switch ecosystem to Solana / NEAR / etc. once those RPCs/keys are set.

## 6. What “done for day 1” looks like

You are onboarded when all of these are true:

- [ ] `bun run dev` serves the UI on port 8080
- [ ] `/api/health` returns ready
- [ ] A verified EVM contract shows source on Evidence
- [ ] You can find `src/adapters/`, `src/app/api/`, and `src/views/Scanner.tsx` without searching blindly

Then read [Product map](PRODUCT.md), [Architecture](ARCHITECTURE.md), and [Development](DEVELOPMENT.md). Full catalog: [docs index](README.md).

## Common “almost working” setups

| You want… | Also set… |
| --- | --- |
| Solana scans that survive rate limits | `SOLANA_MAINNET_RPC_URL` (Helius / QuickNode / …) |
| Sui scans | `SUI_MAINNET_RPC_URL` and `SUI_TESTNET_RPC_URL` (required; no public fallback) |
| Sign-in, durable quotas, History | Supabase URL + publishable key + service role + migrations |
| Pro billing | Stripe secret, price ID, webhook secret |
| Security Lab fork sim | Tenderly vars **or** `EVM_FORK_RPC_URL` |
| Foundry PoCs in a sandbox | A sandbox provider in **/connectors** or its env vars + `sandbox_runs` migration ([SANDBOXES.md](SANDBOXES.md)); locally, `docker compose --profile lab up` runs the self-hosted runner |
| Escalate incidents to Investigator | `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL` ([EDITIONS.md](EDITIONS.md)) |

The edition defaults to `community` (`NEXT_PUBLIC_CHAINRIVALS_EDITION`).

## Useful commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Dev server on port 8080 |
| `bun run lint` | ESLint |
| `bun run typecheck` | TypeScript (`tsc --noEmit`) |
| `bun run test` | Vitest unit/integration tests |
| `bun run test:watch` | Vitest watch mode |
| `bun run sandbox:live` | Check configured sandbox providers from your machine ([SANDBOXES.md](SANDBOXES.md)) |

## Next: deploy

When it works locally, follow **[DEPLOY.md](DEPLOY.md)** (Vercel or Docker).

Production builds on Vercel use `next build` via `vercel.json`. Do not override the Vercel build command with `bun run build` — that path is for Lovable’s static export and drops `/api/*`. Details: [PRODUCTION.md](PRODUCTION.md).
