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

### Sandboxes (Foundry PoCs)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/simulation/foundry` | Sandbox providers available to Security Lab, templates |
| `POST` | `/api/simulation/foundry` | Run a Foundry PoC (template or custom test) in a sandbox; up to 300 s |
| `GET` | `/api/simulation/foundry/runs` | Recent sandbox runs (results + evidence hash) |
| `POST` | `/api/sandbox/smoke` | "Test sandbox": toolchain install, `forge` run, egress check |
| `POST` | `/api/sandbox/rpc/[token]` | Read-only JSON-RPC relay used from inside sandboxes (run-scoped HMAC token; broadcasts blocked) |

Details: [SANDBOXES.md](SANDBOXES.md).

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
| `GET` | `/api/usage` | Plan, limits and this month's usage (scans, AI, research, sandbox runs, monitored contracts); which plans are purchasable |
| `POST` | `/api/billing/checkout` | Stripe Checkout for a plan. Body `{ plan: "pro" \| "protocol", interval: "month" \| "year" }`; existing subscribers get `409 use_portal` |
| `POST` | `/api/billing/portal` | Stripe Customer Portal (manage billing, switch plans) |
| `POST` | `/api/billing/webhook` | Stripe webhooks (server-only); maps the subscription's price to the plan |

Plans and limits: [PRICING.md](PRICING.md). Suspended accounts get `403` with `code: "account_suspended"` on metered routes.

## Monitored contracts

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/monitors` | Your monitored contracts with recent matching alerts, and your plan's limit |
| `POST` | `/api/monitors` | Monitor a contract. Body `{ chain, address, label? }`; `429 usage_limit` over the plan limit |
| `DELETE` | `/api/monitors/[id]` | Stop monitoring a contract |

The scheduled job matches Threat Monitor alerts to monitored addresses and notifies the owner's own connector channels.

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

## Signal (Briefs)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/briefs` | Published articles |
| `POST` | `/api/briefs/hit` | Record an article view |
| `POST` | `/api/briefs/subscribe` | Start a newsletter subscription (sends confirm email) |
| `GET` | `/api/briefs/subscribe/confirm` | Confirm link target |
| `GET` / `POST` | `/api/briefs/unsubscribe` | Unsubscribe |
| `GET` / `POST` | `/api/briefs/studio/articles` | Studio: list / create articles (editors only) |
| `GET` / `PATCH` / `DELETE` | `/api/briefs/studio/articles/[id]` | Studio: manage one article |
| `GET` | `/api/briefs/studio/subscribers` | Studio: subscriber list |

Details: [briefs.md](briefs.md).

---

## Cron

Authorized with `CRON_SECRET` (Bearer) when set. Scheduled in `vercel.json`.

| Method | Path | Schedule (Hobby defaults) |
| --- | --- | --- |
| `GET` | `/api/cron/connector-deliveries` | Daily 00:00 UTC — monitor sweep, connector deliveries, install heartbeat |

---

## Adding a route

1. Create `src/app/api/<name>/route.ts`
2. Validate input; keep secrets server-side
3. Add a client helper in `src/lib/api.ts` if the UI needs it
4. Document it in this file and update [TROUBLESHOOTING.md](TROUBLESHOOTING.md) if operators will hit new failure modes
