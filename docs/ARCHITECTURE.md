# Architecture

This page is the map of the repo. After reading it you should know where to open a file for a given change.

## Product shape

ChainRivals is a **Next.js 15 App Router** app:

- **UI** — React views under `src/views/`, routed from `src/app/`
- **API** — same-origin Route Handlers under `src/app/api/*`
- **Chains** — pluggable `ChainAdapter`s under `src/adapters/`
- **AI** — server-only agent harness under `src/lib/server/agents/`
- **Platform** — optional Supabase (auth/quotas/history), Stripe (Pro), Connectors Marketplace

Secrets (AI, explorers, RPCs, Stripe, service role) stay on the server. The browser only sees `NEXT_PUBLIC_*` config and API responses.

## Request path for a scan

```mermaid
flowchart TD
  UI[Scanner view] -->|fetch| API["/api/ai, /api/explorer, /api/research, ..."]
  API --> Adapter[Chain adapter]
  Adapter --> Evidence[ProgramArtifact / source / metadata]
  Evidence --> AI[Agent harness + auditRulePack]
  AI --> Report[Structured report JSON]
  Report --> UI
```

1. User picks a chain and address in `src/views/Scanner.tsx`.
2. Client helpers in `src/lib/api.ts` call same-origin APIs.
3. Server resolves the adapter via `getAdapterForChain()` in `src/adapters/registry.ts`.
4. Adapter `fetchProgram()` gathers evidence (never throws — returns `ok: false`).
5. AI routes inject `auditRulePack(chainId)` and return structured findings.
6. Optional Deep Research runs `runResearchCell()` (specialists → critic).

## Folder map

| Path | Responsibility |
| --- | --- |
| `src/app/` | Next.js routes: pages + `api/` handlers |
| `src/views/` | Full-page product screens (Scanner, Threat Monitor, …) |
| `src/features/` | Reusable feature UI (e.g. smart address input) |
| `src/components/` | Shared UI primitives and layout chrome |
| `src/adapters/` | One folder per ecosystem (`evm`, `solana`, `sui`, …) |
| `src/lib/api.ts` | Browser → API client wrappers |
| `src/lib/server/` | Server-only logic (agents, connectors, auth, IR, simulation) |
| `src/wallet/` | Wallet connection / sign-in UI helpers |
| `src/contexts/` | React context providers |
| `supabase/migrations/` | SQL schema; apply with `supabase db push` |
| `docs/` | Human onboarding and ops docs |

## Chain adapters

Every ecosystem implements `ChainAdapter` (`src/adapters/types.ts`):

| Method | Job |
| --- | --- |
| `validateAddress` | Format check |
| `classify` | Contract vs wallet vs unknown (may probe RPC) |
| `fetchProgram` | Evidence blob for AI + Evidence tab |
| `listRelatedPrograms` | Wallet deployment / relation discovery |
| `auditRulePack` | Ecosystem (and optional chain) rules for the AI prompt |
| `attackVectors` | Catalog for Security Lab / hypothesis focus |
| `explorerUrl` / `walletConnectors` | Links and connect UX |

Registry: `src/adapters/registry.ts`

- `ADAPTERS` — ordered list of adapters
- `getAdapter(ecosystem)` / `getAdapterForChain(chainId)`
- `detectAddressAcrossAdapters(address)` — fan-out used by smart address input

**Rule:** adapters must not invent deployments or source. Prefer an honest “unavailable” over a guess.

## API surface (high level)

| Area | Routes | Notes |
| --- | --- | --- |
| Health | `GET /api/health` | Presence of required keys; no secret values |
| Scan / AI | `/api/ai`, `/api/research`, `/api/hypothesis` | Quota-checked; AI keys server-only |
| Evidence | `/api/explorer`, `/api/discover` | Explorer / wallet discovery |
| Auth | `/api/auth/wallet/challenge`, `…/verify` | Message-sign wallet sign-in |
| Billing | `/api/billing/*` | Stripe checkout, portal, webhook |
| Threat intel | `/api/threat-intel` | Env feeds + session BYOK |
| Connectors | `/api/connectors/*` | Marketplace install / grant / webhooks |
| Investigator | `/api/investigations/*`, `/api/entities`, `/api/interventions` | IR module |
| Cron | `/api/cron/*` | Connector deliveries; investigation watch |

## AI harness

Location: `src/lib/server/agents/`

| Piece | Role |
| --- | --- |
| `defineAgent` / `runAgent` | Typed agent loop (Zod in/out) |
| `parallel` / `sequential` / `critic` | Compose multi-step cells |
| `provider.ts` | OpenAI → Claude → Gemini → OpenRouter router |
| `tools.ts` | `fetchProgramSource`, `getAuditRulePack`, … |
| `cells/researchCell.ts` | Deep Research pipeline |
| `cells/hypothesisEngine.ts` | Threat Hypothesis Engine (read-only) |
| `guardrails.ts` | Untrusted-evidence rules prepended to every agent |

Traces return in the API response and log to stdout. With Supabase service role they also persist to `agent_runs`.

## Modules vs platform

| Kind | Examples | Notes |
| --- | --- | --- |
| Platform | Check Contract (Scanner), History, Leaderboard, Connectors | Always in the shell |
| WatchTower | Threat Monitor, Security Lab, Exploit Intel | Sibling module set |
| Investigator | Cases, entities, interventions, reports | Separate IR module — [INVESTIGATOR.md](INVESTIGATOR.md) |

Connectors Marketplace (`/connectors`): install a provider once, **grant** capabilities to modules. Modules never receive raw connector secrets.

## Evidence honesty

Reports must make the evidence boundary visible:

- Verified source vs ABI/IDL vs metadata-only
- Labels like `observed` / `inferred` / `unverified` (Investigator)
- Incomplete evidence → explicit limitation, never “confirmed exploit”

## Safety boundaries

- No private keys; scanner wallet connect is address-only
- Wallet sign-in = one plain-text message (or NEP-413 for NEAR), never a tx
- Security Lab fork sims only on disposable forks (Tenderly / Anvil), never live mainnet attacks
- Not audit certification — humans validate before production changes

## Where to change what

| Task | Start here |
| --- | --- |
| New chain / ecosystem | `src/adapters/<ecosystem>/` + register in `registry.ts` |
| Scan UI | `src/views/Scanner.tsx` |
| New API | `src/app/api/<name>/route.ts` + client in `src/lib/api.ts` |
| AI prompt / cell | `src/lib/server/agents/` |
| Auth / quotas | `src/lib/server/walletAuth/`, usage routes, Supabase migrations |
| Connector provider | `src/lib/server/connectors/` |
| Investigator | `src/lib/server/investigations/`, `src/app/investigator/` |
| Visual chrome | `src/components/layout/`, design tokens |

## Related docs

| Topic | Doc |
| --- | --- |
| Screens / IA | [PRODUCT.md](PRODUCT.md) |
| Chains | [CHAINS.md](CHAINS.md) |
| API list | [API.md](API.md) |
| Agents | [AI_AGENTS.md](AI_AGENTS.md) |
| Auth / Stripe | [AUTH_BILLING.md](AUTH_BILLING.md) |
| DB | [DATABASE.md](DATABASE.md) |
| Day-to-day coding | [DEVELOPMENT.md](DEVELOPMENT.md) |
| Full index | [README.md](README.md) |
