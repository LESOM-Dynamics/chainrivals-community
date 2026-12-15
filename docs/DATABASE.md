# Database (Supabase)

ChainRivals uses Supabase Postgres for accounts, durable quotas, agent traces, connectors, Signal, sandbox runs. Without Supabase, the app still runs in guest mode with in-memory / per-instance quotas.

## Apply migrations

From the repo root:

```sh
npx supabase login
npx supabase link --project-ref <ref>
npx supabase db push
```

Or run each file in `supabase/migrations/` in **filename order** via the SQL Editor.

Config reference: `supabase/config.toml` (may point at a Lovable-created project — confirm you own it; otherwise create a new project).

Keys: [ENV_SETUP.md](ENV_SETUP.md#3-supabase-accounts-sign-in-quotas).

## Migration map

| File | What it adds |
| --- | --- |
| `20250315000000_profiles_and_usage.sql` | Early profiles / usage |
| `20260718073355_a80e2730-4bfc-448f-b826-5f7c370dca3b.sql` | Follow-on schema (see file) |
| `20260802000000_agent_runs.sql` | `agent_runs` for harness traces |
| `20261118000000_wallet_auth_usage_billing.sql` | Wallet auth + locks client writes to `profiles`/`usage` (no self-Pro) |
| `20261119000000_connectors_marketplace.sql` | Connectors installs, grants, deliveries |
| `20261124100000_briefs_signal.sql` | Signal (Briefs): categories, articles, subscribers; `profiles.platform_role` |
| `20261126000000_sandbox_runs.sql` | `sandbox_runs`: Foundry PoC results, provider, evidence hash |
| `20261201000000_plans_monitors_governance.sql` | Protocol/Enterprise plans; `profiles.suspended_at` / `quota_overrides`; `sandbox_run` usage metering; `monitored_contracts` + `monitor_alerts` |
| `20261214000000_compute.sql` | ChainRivals Compute: `compute_agents` (paired machines, token hash only), `compute_pairings`, `compute_jobs` (sandbox sessions, commands, watchers; `approval_mode`/`approved_at` for approvals in the app, `target = 'cloud'` + `remote_job_id` for jobs a linked install runs in Cloud), `compute_ops`, `compute_events`; claim functions `compute_claim_jobs` / `compute_claim_ops` (SKIP LOCKED) and `compute_expire_leases` |
| `20261215010000_cloud_connection.sql` | Cloud Link, self-hosted side: `cloud_connection` (one row: Cloud address and the encrypted link token) |
| `20261216010000_monitor_stream.sql` | Real-time monitors: `monitored_contracts.last_block` (how far the log scan reached) and `stream_seen_at` (last time the stream worker delivered) |

Always apply **all** migrations on a new environment. Skipping the billing/RLS migration is a security issue on public deploys.

## Important tables (conceptual)

| Area | Tables (typical) | Who writes |
| --- | --- | --- |
| Accounts / plans | `profiles` (`tier`, `suspended_at`, `quota_overrides`, `platform_role`), `usage`, `anon_usage` | Server (service role); clients read own rows under RLS; a trigger stops users changing plan, suspension, overrides or role |
| Monitoring | `monitored_contracts`, `monitor_alerts` | Server only (plan limit enforced in `/api/monitors`); users read their own rows |
| AI traces | `agent_runs` | Server only |
| Connectors | installations, grants, delivery queue (see migration) | Server |
| Signal (Briefs) | `briefs_categories`, `briefs_articles`, `briefs_subscribers` | Public reads published; writes via service-role studio APIs |
| Sandboxes | `sandbox_runs` | Server (service role); RLS lets users read their own rows |

Exact column definitions live in the SQL files — treat those as source of truth.

## Client vs server Supabase

| Client | Key | Use |
| --- | --- | --- |
| Browser | Publishable / anon | Auth session, permitted reads |
| Server admin | Service role | Quotas, traces, connectors crypto, IR, webhooks |

Marketplace Supabase install can override the server admin client when healthy; env remains bootstrap. Public URL/publishable also exposed at `GET /api/supabase/public`.

## Changing schema

1. Add a new timestamped SQL file under `supabase/migrations/`
2. Preserve RLS; never allow clients to escalate tier
3. `supabase db push` on the target project
4. Update [PRODUCTION.md](PRODUCTION.md) / this file if operators must run something before deploy
5. Mention the migration in the PR

## Related

- [AUTH_BILLING.md](AUTH_BILLING.md)
- [CONNECTORS.md](CONNECTORS.md)
- [INVESTIGATOR.md](INVESTIGATOR.md)
- [AI_AGENTS.md](AI_AGENTS.md#persistence)
