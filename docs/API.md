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
| Errors | Expect JSON + HTTP `400` / `401` / `429` / `503` with human-readable messages. A path with no route (`/api/[...unknown]`) answers `404` with `{ "error": { "code": "not_found" } }` |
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
| `POST` | `/api/ai` | One of ChainRivals' analyses: `{ "task": "contract_audit" \| "alert_triage" \| "exploit_analysis", "input": { … } }`. The server writes the prompt ([`src/lib/server/aiTasks.ts`](../src/lib/server/aiTasks.ts)); free-form `prompt` gets `400 task_required`. No AI provider on the server: `503 ai_unavailable` (not counted) |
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

### Compute (paired machines)

Signed-in user (Supabase session). Optional `x-org-id` picks a workspace the user belongs to.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/compute` | Machines, recent jobs, watchers, findings, always-on status (`remote`: hosted pool in Cloud, or the linked Cloud workspace), agent downloads |
| `POST` | `/api/compute/pairings` | One-time pairing code (15 min) + install commands; owners/admins |
| `GET` / `PATCH` / `DELETE` | `/api/compute/machines/[id]` | Machine detail · settings (pause, agent tasks, approval, modules, capacity) · remove (revokes its token) |
| `GET` / `POST` | `/api/compute/jobs` | List · queue a command or watcher (`kind`, `command`, `files`, `egress`, `secretRefs`, `shareRefs`, `intervalSeconds`, `sink`, `hosted: true` = always-on on hosted VMs) |
| `GET` / `POST` | `/api/compute/jobs/[id]` | Job + events (`?after=`) · `{ action: cancel \| pause \| resume }` |

Agent side (`Authorization: Bearer cra_…`, the machine token from pairing):

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/compute/agent/register` | Trade a pairing code (in Cloud, or the hosted pool token) for a machine token |
| `POST` | `/api/compute/agent/poll` | Heartbeat in; sandbox steps, new jobs and cancellations out (long-poll ≤ 20 s) |
| `POST` | `/api/compute/agent/ops` | Results of sandbox steps |
| `POST` | `/api/compute/agent/jobs/[id]` | Job status, session info, results, logs and findings |

Installers (not under `/api`): `GET /install-agent.sh`, `GET /install-agent.ps1`. Details: [COMPUTE.md](COMPUTE.md).

Cloud Link, self-hosted side ([CLOUD_LINK.md](CLOUD_LINK.md)):

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `PUT` / `DELETE` | `/api/cloud-connection` | Link status (workspace, plan, features) · link with `{ cloudUrl, token }` · unlink; changes need a platform admin (`CHAINRIVALS_ADMIN_EMAILS`) |
| `POST` | `/api/cloud-connection/escalate` | Open an Investigator case in the linked Cloud workspace from a Threat Monitor alert → `{ url }` |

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

| `GET` / `POST` | `/api/monitors/stream` | Real-time monitor worker endpoint (`Authorization: Bearer $MONITOR_STREAM_SECRET`, else `CRON_SECRET`). `GET`: chains, WebSocket/HTTP RPC and log filters to subscribe to, and where each chain's scan reached. `POST { chain, logs, toBlock? }`: raw logs; alerts recorded once and owners notified |

The scheduled job matches Threat Monitor alerts to monitored addresses, reads the contracts' own on-chain events since the last run (polling fallback), and notifies the owner's own connector channels. See [MONITORING.md](MONITORING.md).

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
| `GET` / `POST` | `/api/connectors/installations/[id]/sync` | Vanta: recent syncs / sync now ([VANTA.md](VANTA.md)) |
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
