# AI agent harness

Server-only agent framework used by Deep Research, the Hypothesis Engine, Investigator advisory agents, and related routes.

**Root:** `src/lib/server/agents/`  
**Public exports:** `src/lib/server/agents/index.ts`

## Building blocks

| API | Role |
| --- | --- |
| `defineAgent({ name, system, tools?, input, output, buildPrompt, … })` | Typed agent (Zod schemas) |
| `runAgent(agent, input, { persist })` | Tool-calling loop → validated `AgentRun` |
| `parallel({ key: { agent, input } })` | Run agents concurrently |
| `sequential(initial, steps)` | Pipe outputs through steps |
| `critic(target, criticAgent, extra)` | Independent review pass |

Every agent gets `BASE_GUARDRAILS` prepended (`guardrails.ts`). Evidence is truncated with `boundEvidence()`.

## Provider router

`provider.ts` normalizes tool calling across:

1. OpenAI Responses API  
2. Anthropic Messages  
3. Gemini  
4. OpenRouter  

Order: `AI_FALLBACK_ORDER` (default `openai,claude,gemini,openrouter`). Only configured providers are tried.

| Env | Purpose |
| --- | --- |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | Primary |
| `ANTHROPIC_API_KEY` / `CLAUDE_MODEL` | Fallback |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Fallback |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Fallback |

## Tools

Registered in `tools.ts` (subset):

| Tool | Use |
| --- | --- |
| `fetchProgramSource` | Adapter-backed evidence |
| `classifyAddress` | Address type probe |
| `listRelatedPrograms` | Relation discovery |
| `threatIntelLookup` | Configured threat feeds |
| `webResearchSearch` | Exa/Tavily via capabilities |
| `getAuditRulePack` | Ecosystem rule pack for prompts |

Shared fetch helpers: `src/lib/server/programFetch.ts`, `threatIntel.ts`.

## Product cells

| Cell | File | Route | UI |
| --- | --- | --- | --- |
| Security Research Cell | `cells/researchCell.ts` | `POST /api/research` | Scanner Deep Research |
| Threat Hypothesis Engine | `cells/hypothesisEngine.ts` | `POST /api/hypothesis` | Security Lab |

Research Cell: vulnerability + threatPatterns + provenance specialists → `reviewCritic`.  
Hypothesis Engine: gather → generate → critic (sequential), read-only.

## Persistence

| Sink | When |
| --- | --- |
| Response body | Always (`events`, `usage`, `provider`, `model`, `latencyMs`) |
| stdout | Compact per-event lines (silence with `AGENT_TRACE_CONSOLE=off`) |
| `public.agent_runs` | When `SUPABASE_SERVICE_ROLE_KEY` is set |

Migration: `supabase/migrations/20260802000000_agent_runs.sql`. RLS: users read own rows; only service role writes.

## Quotas

AI routes check monthly quotas before provider calls and refund on failure where implemented. See [AUTH_BILLING.md](AUTH_BILLING.md).

## Extending

1. Add a tool in `tools.ts` if agents need new capabilities  
2. `defineAgent` with Zod input/output  
3. Compose with `parallel` / `sequential` / `critic`  
4. Expose a Route Handler under `src/app/api/`  
5. Keep prompts treating retrieved chain/web data as untrusted  

Day-to-day tips: [DEVELOPMENT.md](DEVELOPMENT.md#working-with-the-ai-harness).

## Related

- [SECURITY.md](SECURITY.md#ai-safety)
- [API.md](API.md#scan--ai)
- [ARCHITECTURE.md](ARCHITECTURE.md#ai-harness)
