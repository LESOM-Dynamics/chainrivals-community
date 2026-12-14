# Editions: Community vs Cloud

ChainRivals is open core. See [LICENSING.md](../LICENSING.md) for the legal side.

| | **Community** (self-hosted) | **Cloud** (managed by ChainRivals) |
| --- | --- | --- |
| Contract scanner, Deep Research | ✅ | ✅ |
| WatchTower: Threat Monitor, Exploit Intel, Security Lab | ✅ | ✅ |
| Connectors (Slack, Jira, GitHub, GitLab, Forta, Supabase, …) | ✅ | ✅ |
| Signal (Briefs) | ✅ | ✅ |
| Compute: pair your machines (agent, VM per OS, sandboxes, watchers, local secrets and shares) | ✅ | ✅ |
| Compute: always-on watchers on hosted VMs | Through a [Cloud Link](CLOUD_LINK.md) (Cloud plan) | ✅ (Pro and above) |
| Compute: machine groups, schedules, approval policies, approvals in the app, audit export | ❌ | ✅ (Protocol and above) |
| Compute: AI agent tasks on your machines (MCP `run_on_machine`) | ❌ | ✅ |
| Compute: Investigator case watch (machine → case timeline) | ❌ | ✅ |
| ChainRivals network intel feed in Threat Monitor | Through a Cloud Link (Cloud plan) | ✅ (Pro and above) |
| Escalate an alert to Investigator | Opens the case in your linked Cloud workspace (or hands off to Cloud) | In-app |
| **Investigator** (cases, cross-chain tracing, entities, interventions, reports) | ❌ | ✅ paid plan |
| License | AGPL-3.0 (+ Apache-2.0 adapters) | Commercial |
| Hosting | Your infrastructure (Docker) | ChainRivals |

## Edition flag

`NEXT_PUBLIC_CHAINRIVALS_EDITION` is `community` for this repository (the default), read by
[`src/lib/edition.ts`](../src/lib/edition.ts). The Investigator module is not included, so
`/investigator` shows what it does and links to ChainRivals Cloud.

## WatchTower → Investigator

In Threat Monitor, **Escalate to ChainRivals Investigator** opens a case on ChainRivals Cloud
with the alert attached, for cross-chain fund tracing and freeze requests when funds move.
Point it at your Cloud workspace with `NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL`.

## Self-hosting

Deploy guide: [DEPLOY.md](DEPLOY.md) (Vercel or Docker). Details: [SELF_HOSTING.md](SELF_HOSTING.md), [SANDBOXES.md](SANDBOXES.md).
