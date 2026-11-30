# API reference

All routes are **same-origin** Next.js Route Handlers under `src/app/api/`.  
Browser clients should use `src/lib/api.ts` / `src/lib/authFetch.ts` instead of hard-coding URLs.

Secrets stay on the server. Responses may omit or redact sensitive fields.

## Conventions

| Topic | Behavior |
| --- | --- |
| Auth | Many routes accept guest use with IP-hashed quotas; signed-in users send Supabase session via `authFetch` |
| Quotas | `/api/ai`, `/api/research`, `/api/hypothesis` (and related) check monthly limits; refund on provider failure where implemented |
| Burst limits | Explorer, threat-intel, wallet-auth routes apply per-IP burst guards |
| Errors | Expect JSON + HTTP `400` / `401` / `429` / `503` with human-readable messages |
| Duration | AI / research may need up to ~60s on Vercel |

---

## Health

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/health` | Presence of core keys only; `status: "ready"` when OK |

---

## Scan / AI

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/ai` | Structured security analysis |
| `POST` | `/api/research` | Security Research Cell (specialists → critic) |
| `POST` | `/api/hypothesis` | Threat Hypothesis Engine |
| `GET` / `POST` | `/api/explorer` | Explorer / evidence helpers |
| `POST` | `/api/discover` | Multi-chain wallet / relation discovery |

Client helpers: `callAI`, `runDeepResearch`, `runHypothesisEngine`, `discoverWallet`, `getContractSource` in `src/lib/api.ts`.

Agent internals: [AI_AGENTS.md](AI_AGENTS.md).

---

## Security Lab (fork)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/simulation/run` | Is fork sim configured? |
| `POST` | `/api/simulation/run` | Run allowlisted harness on a disposable fork |

Requires `authorized: true` in body. Details: [SECURITY_LAB.md](SECURITY_LAB.md).

---

## Auth (wallet)

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/wallet/challenge` | Issue one-time sign-in challenge |
| `POST` | `/api/auth/wallet/verify` | Verify signature → session |

Flow: [AUTH_BILLING.md](AUTH_BILLING.md).

---

## Usage & billing

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/usage` | Current quota usage |
| `POST` | `/api/billing/checkout` | Stripe Checkout session |
| `POST` | `/api/billing/portal` | Stripe Customer Portal |
| `POST` | `/api/billing/webhook` | Stripe webhooks (server-only) |

---

## Threat intel

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/threat-intel` | Collect configured + optional BYOK feeds |

---

## Connectors & capabilities

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/connectors/catalog` | Manifests |
| `GET` / `POST` | `/api/connectors/installations` | List / install |
| `*` | `/api/connectors/installations/[id]` | Update / delete |
| `POST` | `/api/connectors/installations/[id]/test` | Health |
| `POST` | `/api/connectors/installations/[id]/grants` | Grants |
| `POST` | `/api/connectors/webhooks/[installationId]` | Inbound webhooks |
| `POST` | `/api/capabilities/notify` | Outbound notifications |
| `POST` | `/api/capabilities/web-research` | Exa/Tavily research |
| `GET` | `/api/supabase/public` | Public Supabase URL / publishable key for clients |

Full story: [CONNECTORS.md](CONNECTORS.md).

---

## Investigator

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/investigations` | Cases |
| `GET` / `PATCH` | `/api/investigations/[id]` | Case detail |
| `POST` | `/api/investigations/[id]/trace` | Deterministic trace |
| `POST` | `/api/investigations/[id]/evidence` | Evidence |
| `POST` | `/api/investigations/[id]/timeline` | Timeline |
| `POST` | `/api/investigations/[id]/tasks` | Tasks |
| `POST` | `/api/investigations/[id]/findings` | Findings |
| `POST` | `/api/investigations/[id]/interventions` | Interventions |
| `POST` | `/api/investigations/[id]/agents` | Advisory agents |
| `GET` / `POST` | `/api/entities` | Entities |
| `GET` | `/api/interventions` | Board |
| `PATCH` | `/api/interventions/[id]` | Update intervention |

Details: [INVESTIGATOR.md](INVESTIGATOR.md).

---

## Cron

Authorized with `CRON_SECRET` (Bearer) when set. Scheduled in `vercel.json`.

| Method | Path | Schedule (Hobby defaults) |
| --- | --- | --- |
| `GET` | `/api/cron/connector-deliveries` | Daily 00:00 UTC |
| `GET` | `/api/cron/investigation-watch` | Daily 01:00 UTC |

---

## Adding a route

1. Create `src/app/api/<name>/route.ts`
2. Validate input; keep secrets server-side
3. Add a client helper in `src/lib/api.ts` if the UI needs it
4. Document it in this file and update [TROUBLESHOOTING.md](TROUBLESHOOTING.md) if operators will hit new failure modes
