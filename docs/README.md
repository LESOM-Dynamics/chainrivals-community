# ChainRivals docs

Everything in one place. Start at the top of your column.

## Onboarding path (recommended)

| Step | Doc | You leave knowing… |
| --- | --- | --- |
| 1 | [Getting started](GETTING_STARTED.md) | App runs; first EVM scan works |
| 2 | [Product map](PRODUCT.md) | What each screen does |
| 3 | [Architecture](ARCHITECTURE.md) | Where code lives; how a scan flows |
| 4 | [Development](DEVELOPMENT.md) | How to change adapters, APIs, UI, tests |
| 5 | [Contributing](../CONTRIBUTING.md) | PR bar and safety rules |
| 6 | [Deploy](DEPLOY.md) | It runs on Vercel or your own server |

---

## By topic

### Product & UX

| Doc | Covers |
| --- | --- |
| [PRODUCT.md](PRODUCT.md) | Platform, WatchTower, Investigator screens |
| [CHAINS.md](CHAINS.md) | Ecosystems, evidence, wallets, discovery |
| [SECURITY_LAB.md](SECURITY_LAB.md) | Hypothesis Engine + EVM fork sims |
| [SANDBOXES.md](SANDBOXES.md) | Foundry PoCs in isolated sandboxes (Vercel, E2B, Daytona, Railway, self-hosted runner) |
| [COMPUTE.md](COMPUTE.md) | ChainRivals Compute: pair your computer or servers; sandboxes, watchers and agent tasks in a local VM |
| [EDITIONS.md](EDITIONS.md) | Community (open source) vs Cloud, Investigator paywall |
| [INVESTIGATOR.md](INVESTIGATOR.md) | IR module routes, APIs, doctrine (Cloud only) |
| [briefs.md](briefs.md) | ChainRivals Signal publication + studio |
| [CONNECTORS.md](CONNECTORS.md) | Marketplace install / grant model |

### Platform internals

| Doc | Covers |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Folder map, adapters, AI, modules |
| [API.md](API.md) | All `/api/*` routes |
| [AI_AGENTS.md](AI_AGENTS.md) | Agent harness, tools, cells, traces |
| [AUTH_BILLING.md](AUTH_BILLING.md) | Guest / wallet / email auth, quotas, Stripe |
| [DATABASE.md](DATABASE.md) | Supabase migrations and tables |
| [SECURITY.md](SECURITY.md) | Trust boundaries and safety checklist |

### Setup & ops

| Doc | Covers |
| --- | --- |
| [GETTING_STARTED.md](GETTING_STARTED.md) | Minimal local setup |
| [DEPLOY.md](DEPLOY.md) | **Deploy end to end** — Vercel + Supabase or Docker |
| [ENV_SETUP.md](ENV_SETUP.md) | Obtain every key (local + Vercel); full variable reference |
| [PRODUCTION.md](PRODUCTION.md) | Release gate + smoke test |
| [SELF_HOSTING.md](SELF_HOSTING.md) | Run WatchTower on your own infrastructure (Docker) |
| [runner/README.md](../runner/README.md) | Deploy the sandbox runner (Railway / Docker) |
| [PRICING.md](PRICING.md) | Plans, limits and Stripe prices |
| [MONITORING.md](MONITORING.md) | Monitored contracts: on-chain rules, polling, the real-time stream worker |
| [TELEMETRY.md](TELEMETRY.md) | Anonymous install heartbeat: what is sent, how to turn it off |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Symptom → fix |
| [TESTING.md](TESTING.md) | Vitest, smoke, known-good addresses |

### Other

| Doc | Covers |
| --- | --- |
| [`.env.example`](../.env.example) | Full env template |
| Root [README](../README.md) | Project overview + quick start |

---

## Mental model (30 seconds)

```text
Browser (views + wallets)
        │  same-origin fetch
        ▼
Next.js API routes  (/api/*)   ← secrets live only here
        │
        ├── Chain adapters     (validate + fetch evidence)
        ├── AI agent harness   (rule packs + research cells)
        └── Supabase / Stripe / connectors  (optional persistence & billing)
```

ChainRivals is **read-only triage**, not audit certification.

## “Where is the doc for …?”

| I need… | Open |
| --- | --- |
| First scan today | [GETTING_STARTED.md](GETTING_STARTED.md) |
| What `/monitor` is | [PRODUCT.md](PRODUCT.md) |
| Sui RPC keys | [CHAINS.md](CHAINS.md) + [ENV_SETUP.md](ENV_SETUP.md) |
| Stripe / Pro | [AUTH_BILLING.md](AUTH_BILLING.md) |
| New API route list | [API.md](API.md) |
| Fork simulation | [SECURITY_LAB.md](SECURITY_LAB.md) |
| IR cases (Cloud) | [INVESTIGATOR.md](INVESTIGATOR.md) |
| Slack / Forta / Exa | [CONNECTORS.md](CONNECTORS.md) |
| Migration order | [DATABASE.md](DATABASE.md) |
| Health 503 | [TROUBLESHOOTING.md](TROUBLESHOOTING.md) |
| Deploy step by step | [DEPLOY.md](DEPLOY.md) |
| Release gate / smoke test | [PRODUCTION.md](PRODUCTION.md) |
| One env variable | [ENV_SETUP.md § Variable reference](ENV_SETUP.md#variable-reference) |
| Sandbox providers | [SANDBOXES.md](SANDBOXES.md) |
| Paired machines (local VM) | [COMPUTE.md](COMPUTE.md) |
