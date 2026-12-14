# ChainRivals

**Evidence-first, multi-chain smart-contract security triage.**

> **Open core.** **WatchTower** (scanner, Threat Monitor, Exploit Intel, Security Lab, Connectors) is open source (AGPL-3.0) and self-hostable — see [Self-hosting](docs/SELF_HOSTING.md). **Investigator** (incident response and cross-chain fund tracing) is closed and runs only on ChainRivals Cloud. Details: [Editions](docs/EDITIONS.md) · [Licensing](LICENSING.md).

Paste a contract or program address → ChainRivals gathers the strongest on-chain evidence it can, runs ecosystem-specific checks with GPT-5.6, and returns findings, uncertainty, and next actions for a **human** reviewer. It is a starting point for triage — not audit certification.

Hosted (ChainRivals Cloud): [chain-rival-checker.vercel.app](https://chain-rival-checker.vercel.app)

---

## Start here (new developers)

| Your goal | Open this |
| --- | --- |
| Run the app and complete a first scan | **[docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)** |
| See every screen / module | [docs/PRODUCT.md](docs/PRODUCT.md) |
| Understand folders and request flow | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Day-to-day coding, adapters, tests | [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) |
| Obtain API keys (local or Vercel) | [docs/ENV_SETUP.md](docs/ENV_SETUP.md) |
| Fix health / RPC / auth issues | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| **Deploy it (Vercel or Docker)** | **[docs/DEPLOY.md](docs/DEPLOY.md)** |
| Release gate + smoke test | [docs/PRODUCTION.md](docs/PRODUCTION.md) |
| Self-host WatchTower (Docker) | [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) |
| Run Foundry PoCs in sandboxes | [docs/SANDBOXES.md](docs/SANDBOXES.md) |
| Run sandboxes, watchers and agent tasks in a VM on your own machines | [docs/COMPUTE.md](docs/COMPUTE.md) |
| Plans and pricing | [docs/PRICING.md](docs/PRICING.md) |
| Install telemetry (and how to turn it off) | [docs/TELEMETRY.md](docs/TELEMETRY.md) |
| Community vs Cloud editions | [docs/EDITIONS.md](docs/EDITIONS.md) |
| **Full docs index (everything)** | **[docs/README.md](docs/README.md)** |

```sh
git clone https://github.com/LESOM-Dynamics/chainrivals-community.git
cd chainrivals-community
cp .env.example .env.local
# Set OPENAI_API_KEY + ETHERSCAN_API_KEY (see Getting Started)
bun install
bun run dev
```

Open [http://localhost:8080](http://localhost:8080) → scan `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` on Ethereum → confirm **Evidence** shows Solidity source.

Need every variable explained? Use [`.env.example`](.env.example) + [ENV_SETUP.md](docs/ENV_SETUP.md#variable-reference). Ready to ship? [DEPLOY.md](docs/DEPLOY.md).

---

## Why it exists

Teams need a fast, **explainable** risk pass before a formal audit. Many tools are EVM-only, hide their evidence, or sound certain when source is missing. ChainRivals keeps the evidence boundary visible: observed vs inferred vs still unverified.

## What you can do

- Scan **EVM, Solana (Anchor/Rust), Stellar/Soroban, Aptos, Sui, CosmWasm, and NEAR** with per-ecosystem validation and rule packs
- Pull verified EVM source (Etherscan V2; Arc via Blockscout) or Solana program evidence (upgrade authority, on-chain Anchor IDL, OtterSec-verified Rust from GitHub when linked)
- Get severity-ranked findings, positive controls, remediation ideas, and explicit evidence limits
- Run **Deep Research** (vulnerability + threat + provenance specialists → independent critic)
- Connect wallets for browse/scan (address-only) or **sign in** with a one-time message (Solana, NEAR, Stellar, Aptos, Sui) or email
- Use **WatchTower** (Threat Monitor, Security Lab, Exploit Intel) — open source and self-hostable — and, on ChainRivals Cloud, **Investigator** (IR / EVM + Solana fund tracing); manage **Connectors** at `/connectors`

## How a scan works

```mermaid
flowchart LR
  A[Address + chain] --> B[Chain adapter]
  B --> C[Server-side evidence]
  C --> D[GPT-5.6 + rule pack]
  D --> E[Structured report]
  E --> F[Optional Deep Research]
  F --> G[Critic + human review]
```

Secrets for AI, explorers, RPCs, and billing never ship to the browser. The server AI router tries OpenAI first, then optional Claude / Gemini / OpenRouter fallbacks.

## Evidence by ecosystem

| Ecosystem | Evidence used | Honest limitation |
| --- | --- | --- |
| EVM | Verified Solidity/Vyper via Etherscan V2 (Arc via Blockscout) | Unverified contracts cannot get source-level review |
| Solana | Program account, upgrade authority, Anchor IDL, OtterSec verified-build + linked Rust/Anchor source when published | Without OtterSec + public repo, Rust is not on-chain — IDL/metadata-only audits stay conservative |
| Stellar | Contract metadata + Soroban rules | WASM; Rust source rarely published |
| Aptos / Sui | Published Move interfaces | Original Move source rarely on-chain; Sui needs configured RPC |
| CosmWasm | Contract info + code history via LCD | WASM; Rust source not on-chain |
| NEAR | Account state, code hash, access keys, NEP-330 metadata when present | WASM; indexer optional for sub-accounts |

Incomplete evidence is labeled — never upgraded into a “confirmed exploit.”

## Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Dev server on port **8080** |
| `bun run lint` | ESLint |
| `bun run typecheck` | TypeScript check |
| `bun run test` | Vitest |
| `bun run test:watch` | Vitest watch mode |

> **Vercel:** keep `vercel.json`’s `next build`. The `bun run build` script targets Lovable’s static export and removes `/api/*` — do not use it as the Vercel build command. See [PRODUCTION.md](docs/PRODUCTION.md).

## Security boundaries

- No private keys; scanner wallet connect is address-only
- Wallet sign-in asks for one plain-text / NEP-413 message — never a transaction
- No signing or broadcasting txs to live mainnet
- Security Lab may run allowlisted harnesses only on a disposable **fork** (Tenderly / Anvil)
- AI findings require qualified human validation before production changes

## Deploy

1. Configure env for Preview + Production ([ENV_SETUP.md](docs/ENV_SETUP.md))
2. Pass the [PRODUCTION.md](docs/PRODUCTION.md) release gate and smoke test
3. Confirm `GET /api/health` → `status: "ready"`

## More docs

Complete catalog: **[docs/README.md](docs/README.md)**

| Topic | Doc |
| --- | --- |
| Chains & adapters | [docs/CHAINS.md](docs/CHAINS.md) |
| Auth, quotas, Stripe | [docs/AUTH_BILLING.md](docs/AUTH_BILLING.md) |
| Connectors Marketplace | [docs/CONNECTORS.md](docs/CONNECTORS.md) |
| HTTP API | [docs/API.md](docs/API.md) |
| AI harness | [docs/AI_AGENTS.md](docs/AI_AGENTS.md) |
| Security Lab | [docs/SECURITY_LAB.md](docs/SECURITY_LAB.md) |
| Security model | [docs/SECURITY.md](docs/SECURITY.md) |
| Database / migrations | [docs/DATABASE.md](docs/DATABASE.md) |
| Testing | [docs/TESTING.md](docs/TESTING.md) |
| Investigator | [docs/INVESTIGATOR.md](docs/INVESTIGATOR.md) |
| Contributing | [CONTRIBUTING.md](CONTRIBUTING.md) |

## License

Open core — see [LICENSING.md](LICENSING.md):

- WatchTower / Community edition: [AGPL-3.0](LICENSE)
- Chain adapters (`src/adapters/`): [Apache-2.0](src/adapters/LICENSE)
- Investigator (incident response, fund tracing) is not part of this repository; it runs on ChainRivals Cloud. See [Editions](docs/EDITIONS.md).
