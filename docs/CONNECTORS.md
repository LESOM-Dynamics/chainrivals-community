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
| Evidence & notarisation | KeyStone | Investigator anchors evidence-ledger heads and signed report exports (SHA-256 only); receipts appear in reports, exports and /verify |
| Compliance | Vanta | Monitored contracts as a Vanta custom resource, synced hourly ([VANTA.md](VANTA.md)) |
| Web research | Exa, Tavily | Threat Monitor web watch (newly reported exploits as unverified alerts), Exploit Intel research, Investigator OSINT on case addresses, agents — all `unverified_web` |
| Collaboration | Slack, Teams, Discord, PagerDuty, Linear, Jira, Notion | Outbound notify / tickets |
| Observability | Sentry, Alertmanager, Datadog, GitHub, GitLab | Inbound webhooks |
| Sandboxes & Compute | ChainRivals Runner (self-hosted / Railway), Vercel Sandbox, E2B, Docker Sandboxes, Daytona, Locci Box | Security Lab Foundry PoCs ([SANDBOXES.md](SANDBOXES.md)) |
| Coming soon | Listed in registry via `comingSoonAdapters` | UI shows as unavailable |

### Collaboration setup notes

- **Slack** — an incoming webhook URL (`https://hooks.slack.com/services/…`). Messages are escaped and split to Slack's limits.
- **Microsoft Teams** — Microsoft switched off Office 365 connector webhooks (`…webhook.office.com`) in May 2026. In the channel use **⋯ → Workflows → Send webhook alerts to a channel** and paste that URL; ChainRivals posts Adaptive Cards. An old connector URL is rejected with this explanation.
- **Discord** — a channel webhook URL. Alerts never ping `@everyone`.
- **PagerDuty** — an Events API v2 integration (routing) key.
- **Linear** — a personal API key and the team ID; the health check confirms the team exists.
- **Jira Cloud** — site URL, account email, API token, project key and optionally the issue type (default `Task`); the health check confirms the project has that issue type.
- **Notion** — an internal integration token, and the parent page link or ID. Share the page with the integration (⋯ → Connections) or Notion answers "not found".
- **Stripe** — a secret (`sk_…`) or restricted (`rk_…`) key; the health check reads the price, so it catches a test/live mismatch, an archived price or a one-time price.

Incoming webhooks (Sentry, Alertmanager, Datadog, GitHub, GitLab) only turn real alerts into events: setup pings, resolved/fixed notices and ordinary repository events are ignored, and shared secrets are compared in constant time.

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
