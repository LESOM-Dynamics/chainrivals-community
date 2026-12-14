# Connectors Marketplace

Platform integrations live at **`/connectors`**. Install once, then **grant** capabilities to modules. Modules never receive raw secrets.

## Core idea

```text
Catalog provider  →  Installation (encrypted credentials)
                              ↓
                         Module grant
                              ↓
              Capability API (billing, notify, threat intel, web research, …)
```

| Term | Meaning |
| --- | --- |
| **Install** | Credentials stored for a provider (AES-256-GCM via `CONNECTORS_ENCRYPTION_KEY`) |
| **Grant** | Permission for a module to use that installation’s capabilities |
| **Env fallback** | Server env vars still work when no healthy Marketplace install exists |

## Setup

1. Apply `supabase/migrations/20261119000000_connectors_marketplace.sql`
2. Set `CONNECTORS_ENCRYPTION_KEY` (32+ byte hex)
3. Optional: `CRON_SECRET` for `/api/cron/connector-deliveries`
4. Open `/connectors`, connect a provider, grant to the modules that need it

Step-by-step keys: [ENV_SETUP.md](ENV_SETUP.md). Production notes: [PRODUCTION.md](PRODUCTION.md#connectors-marketplace).

## Categories and providers

Registry: `src/lib/server/connectors/registry.ts`  
Providers: `src/lib/server/connectors/providers/`

| Category | Examples | Typical use |
| --- | --- | --- |
| Cloud / platform | Supabase | Auth, quotas, persistence (env also bootstraps) |
| Billing | Stripe | Pro checkout / portal (env fallback) |
| Security intelligence | Forta, generic HTTPS, session BYOK | Threat Monitor feeds |
| Web research | Exa, Tavily | Threat Monitor web watch (newly reported exploits as unverified alerts), Exploit Intel research, Investigator OSINT on case addresses, agents — all `unverified_web` |
| Collaboration | Slack, Teams, Discord, PagerDuty, Linear, Jira, Notion | Outbound notify / tickets |
| Observability | Sentry, Alertmanager, Datadog, GitHub, GitLab | Inbound webhooks |
| Sandboxes & Compute | ChainRivals Runner (self-hosted / Railway), Vercel Sandbox, E2B, Docker Sandboxes, Daytona, Locci Box | Security Lab Foundry PoCs ([SANDBOXES.md](SANDBOXES.md)) |
| Coming soon | Listed in registry via `comingSoonAdapters` | UI shows as unavailable |

## APIs

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/connectors/catalog` | Provider manifests |
| `GET` / `POST` | `/api/connectors/installations` | List / create installs |
| `GET` / `PATCH` / `DELETE` | `/api/connectors/installations/[id]` | Manage one install |
| `POST` | `/api/connectors/installations/[id]/test` | Health check |
| `POST` | `/api/connectors/installations/[id]/grants` | Module grants |
| `POST` | `/api/connectors/webhooks/[installationId]` | Inbound provider webhooks |
| `GET` | `/api/cron/connector-deliveries` | Flush outbound delivery queue |

Capability helpers (modules call these, not raw credentials):

- `/api/capabilities/notify`
- `/api/capabilities/web-research`
- plus server modules under `src/lib/server/connectors/capabilities/`

## UI

| Piece | Path |
| --- | --- |
| Marketplace page | `src/views/Connectors.tsx` |
| Per-provider deep link | `/connectors/[providerId]` → `src/app/connectors/[providerId]/` |
| Types / manifests | `src/lib/server/connectors/types.ts` |
| Installations | `src/lib/server/connectors/installations.ts` |
| Resolve install vs env | `src/lib/server/connectors/resolve.ts` |

## Operator tips

- Prefer Marketplace for shared team credentials; leave env as bootstrap/fallback.
- BYOK in Threat Monitor is **session-only** and separate from durable Marketplace installs.
- **Exa / Tavily for Threat Monitor:** grant the install to **Threat Monitor** with the "Watch the web for new incidents" capability. Each poll reuses one cached search for 15 minutes (`THREAT_WEB_WATCH_TTL_SECONDS`), looks back 48 hours across security-firm and crypto-news domains, and shows hits as "Web report · unverified" alerts. Optional install config: `watchQuery`, `domains`, `lookbackHours` (6–336), `maxResults` (1–25). Web reports never feed address reputation (the agent API's verdicts) because they are unverified.
- **Exa / Tavily for Investigator:** grant to **Investigator**; the case Evidence tab's "Search the web" searches the attacker addresses, key transactions and the incident, and seals chosen hits as unverified evidence.
- Outbound deliveries run on Vercel Cron once daily on Hobby (`vercel.json`); upgrade for sub-daily.
- Never log decrypted connector secrets.

## Related

- [PRODUCT.md](PRODUCT.md) — where Connectors sit in the IA
- [AUTH_BILLING.md](AUTH_BILLING.md) — Stripe via env or Marketplace
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — install / encryption failures
