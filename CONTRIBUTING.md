# Contributing to ChainRivals

Thanks for helping. This project is a **read-only, evidence-first** security triage tool. Contributions should make that safer and clearer — not blur the line into audit certification or live-chain attacks.

## Before you start

1. Follow [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) until a local EVM scan works.
2. Skim [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) so you open the right folder first.
3. Read the safety boundaries in the root [README](README.md#security-boundaries).

## Branch and PR hygiene

- Create a focused branch from the default branch.
- Keep PRs small enough to review in one sitting when possible.
- Describe **why** the change exists, how you tested it, and any env / migration follow-ups for operators.
- Do not commit `.env`, `.env.local`, keys, or wallet seed material.
- Update `.env.example` and docs when you add configuration.

## Checks to run locally

```sh
bun run typecheck
bun run test
bun run lint
```

Manual smoke for product changes:

1. `GET /api/health` → ready
2. One scan path you touched (Evidence + report)
3. If you touched auth/billing/connectors, the matching flow from [docs/PRODUCTION.md](docs/PRODUCTION.md#smoke-test)

## What we will reject or ask you to change

- Shipping secrets or `NEXT_PUBLIC_` wrapping of server keys
- Fabricating threat alerts, deployments, or “confirmed exploits”
- Live mainnet attack execution or free-form exploit payload generators
- Weakening RLS / usage tables so clients can self-grant Pro
- Replacing Vercel’s `next build` with the static export script

## Adding chains, agents, or connectors

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Short version:

- New ecosystem → `src/adapters/` + registry + tests + env docs
- New AI cell → `src/lib/server/agents/` with Zod schemas and guardrails
- New connector → `src/lib/server/connectors/` with install ≠ grant separation

## Code review expectations

Reviewers look for:

- Evidence honesty and clear unavailable states
- Type safety at API and agent boundaries
- No accidental browser exposure of secrets
- Docs updated when behavior or setup changes

## License

ChainRivals is open core (see [LICENSING.md](LICENSING.md)):

- WatchTower / Community edition: AGPL-3.0 ([LICENSE](LICENSE))
- Chain adapters (`src/adapters/**`): Apache-2.0
- Investigator is not part of this repository (ChainRivals Cloud only)

External contributors must sign the [CLA](CLA.md) on their first pull request.

## How changes flow

This public repository is generated from the ChainRivals source repository. Accepted pull
requests are merged into that source and included in the next sync here, so your commit may
reappear in a sync commit; authorship is credited in the merge.
