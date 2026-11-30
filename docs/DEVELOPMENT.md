# Development guide

Day-to-day workflow after [Getting started](GETTING_STARTED.md). For the map of folders, see [Architecture](ARCHITECTURE.md).

## Everyday loop

```sh
bun run dev          # http://localhost:8080
bun run typecheck    # before you push
bun run test         # before you push
bun run lint         # before you push
```

Keep `.env.local` out of git. Prefer copying values from a teammate’s secure channel or from Vercel (`vercel env pull`) rather than pasting secrets into chat.

## Project conventions

1. **Server secrets stay server-side.** If the browser needs data, add an API route; do not prefix a secret with `NEXT_PUBLIC_`.
2. **Adapters never fabricate.** Return empty / `ok: false` / unavailable when data is missing.
3. **AI output is decision support.** Keep structured schemas; keep guardrails; do not present findings as certified audits.
4. **Prefer small, typed boundaries.** Zod schemas at agent and API edges; TypeScript throughout.
5. **Match existing patterns.** Look at a sibling adapter, route, or view before inventing a new layout.

## Adding or changing a chain adapter

1. Copy the closest ecosystem under `src/adapters/` (e.g. `sui/` if you are adding another Move chain).
2. Implement `ChainAdapter` from `src/adapters/types.ts`.
3. Register the adapter in `src/adapters/registry.ts` (`ADAPTERS` array).
4. Add / update tests in `src/adapters/registry.test.ts` and any ecosystem-specific tests.
5. Document required env vars in `.env.example` and [ENV_SETUP.md](ENV_SETUP.md) if new keys are needed.
6. Manually scan a known address on that chain and check Evidence + report labels.

Checklist for a solid adapter:

- [ ] `validateAddress` rejects garbage with a helpful hint
- [ ] `fetchProgram` never throws
- [ ] `auditRulePack` is ecosystem-specific (not a Solidity paste for non-EVM)
- [ ] Explorer links open the right network
- [ ] Wallet connectors list only real options for that ecosystem

## Working with API routes

Route Handlers live in `src/app/api/**/route.ts`.

Typical pattern:

1. Parse and validate input.
2. Enforce quota / auth / burst limits where the feature already does.
3. Call `src/lib/server/*` helpers (not adapters from the browser).
4. Return JSON; use clear HTTP codes (`400`, `401`, `429`, `503`).

Expose a thin client wrapper in `src/lib/api.ts` so views stay free of raw `fetch` URLs.

## Working with the AI harness

```ts
// Conceptual shape — see src/lib/server/agents/
defineAgent({ name, system, tools, input, output, buildPrompt })
runAgent(agent, input, { persist })
parallel({ a: { agent, input }, b: { agent, input } })
critic(targetRun, criticAgent, extra)
```

- Cells for product features: `cells/researchCell.ts`, `cells/hypothesisEngine.ts`
- Tools: register in `tools.ts`
- Provider failover: `AI_FALLBACK_ORDER` + configured keys

After changing prompts or tools, run a known-good scan and a Deep Research pass; confirm unsupported claims still get dropped by the critic.

## UI layers

| Layer | Use for |
| --- | --- |
| `src/views/*` | Full pages wired to routes |
| `src/features/*` | Multi-step product widgets shared across pages |
| `src/components/*` | Buttons, dialogs, layout shells, shadcn-style primitives |

Routes under `src/app/<path>/page.tsx` usually re-export or render a view. Keep data fetching for secrets on the server.

## Database changes

1. Add a new timestamped file under `supabase/migrations/`.
2. Apply locally / to the linked project: `npx supabase db push`.
3. Never weaken RLS so clients can self-promote to Pro or rewrite usage.
4. Mention the migration in the PR and in [PRODUCTION.md](PRODUCTION.md) if operators must run it before deploy.

## Tests

```sh
bun run test
bun run test:watch
```

- Unit tests sit next to code (`*.test.ts`) or under `src/`.
- Prefer testing adapter validation, registry detection, and pure server helpers.
- Playwright is available (`playwright.config.ts`) for browser flows when you need them; keep secrets out of recorded traces.

## Graphify (optional but useful)

This repo ships a knowledge graph in `graphify-out/`. When exploring unfamiliar areas:

```sh
graphify query "how does wallet sign-in work"
graphify path "Scanner" "ChainAdapter"
graphify explain "connectors"
graphify update .   # after you change code (AST-only, no API cost)
```

## Before you open a PR

Use [Contributing](../CONTRIBUTING.md) and [Testing](TESTING.md). Short version:

- [ ] `bun run typecheck && bun run test && bun run lint`
- [ ] No secrets in the diff
- [ ] Docs / `.env.example` updated if you added config
- [ ] Manual smoke: health + one scan path you touched

Docs catalog: [README.md](README.md).
