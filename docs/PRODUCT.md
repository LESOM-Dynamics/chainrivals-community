# Product map

Every screen a user can open, and where the code lives.

Navigation is defined in `src/lib/constants.ts` (`NAV_ITEMS`, `NAV_GROUPS`, `PRODUCT_MODULES`).

## Information architecture

```text
Platform (always visible)
├── Check Contract   /
├── History          /history
├── Leaderboard      /leaderboard
└── Connectors       /connectors

WatchTower (module switcher)
├── Threat Monitor   /monitor
├── Exploit Intel    /intel
└── Security Lab     /simulation

Investigator (module switcher)
├── Cases            /investigator
├── Entities         /investigator/entities
├── Interventions    /investigator/interventions
└── Reports          /investigator/reports
```

| Module | Purpose | Default path |
| --- | --- | --- |
| *(platform)* | Core triage + account surfaces | `/` |
| **WatchTower** | Live threats, exploit research, fork lab | `/monitor` |
| **Investigator** | Incident response / fund tracing | `/investigator` |

---

## Platform

### Check Contract (`/`)

| | |
| --- | --- |
| **Job** | Paste an address, pick a chain, get an evidence-backed security report |
| **View** | `src/views/Scanner.tsx` |
| **APIs** | `/api/ai`, `/api/explorer`, `/api/research`, `/api/discover` |
| **Also** | Wallet connect (address-only), Deep Research, multi-chain discovery |

First-run walkthrough: [GETTING_STARTED.md](GETTING_STARTED.md).

### History (`/history`)

| | |
| --- | --- |
| **Job** | Past scans / agent runs for the signed-in user |
| **View** | `src/views/History.tsx` |
| **Needs** | Supabase + `agent_runs` (and related) migrations |

Without Supabase, durable history is limited or empty.

### Leaderboard (`/leaderboard`)

| | |
| --- | --- |
| **Job** | Comparative / challenge-style ranking surface |
| **View** | `src/views/Leaderboard.tsx` |

### Connectors (`/connectors`)

| | |
| --- | --- |
| **Job** | Discover, connect, grant, and disconnect platform integrations |
| **View** | `src/views/Connectors.tsx` |
| **Docs** | [CONNECTORS.md](CONNECTORS.md) |

---

## WatchTower

### Threat Monitor (`/monitor`)

| | |
| --- | --- |
| **Job** | Show live threat alerts from configured feeds (or BYOK session feeds) |
| **View** | `src/views/ThreatMonitor.tsx` |
| **API** | `/api/threat-intel` |
| **Config** | Forta, `THREAT_INTEL_*`, or Connectors — see [ENV_SETUP.md](ENV_SETUP.md) |

Never invents alerts. Unconfigured sources show as unavailable.

### Exploit Intel (`/intel`)

| | |
| --- | --- |
| **Job** | Browse curated exploit patterns + optional web research (Exa/Tavily) |
| **View** | `src/views/ExploitIntel.tsx` |
| **Data** | In-app `EXPLOIT_DB` in `src/lib/constants.ts`; web hits labeled `unverified_web` |

### Security Lab (`/simulation`)

| | |
| --- | --- |
| **Job** | Threat Hypothesis Engine (read-only) + optional EVM fork simulation |
| **View** | `src/views/SimEngine.tsx` |
| **Docs** | [SECURITY_LAB.md](SECURITY_LAB.md) |
| **APIs** | `/api/hypothesis`, `/api/simulation/run` |

Fork sims run only on disposable forks — never live mainnet attacks.

---

## Investigator

Full module doc: [INVESTIGATOR.md](INVESTIGATOR.md).

| Path | Job |
| --- | --- |
| `/investigator` | Case queue + metrics |
| `/investigator/new` | Intake |
| `/investigator/cases/[id]` | Case workbench |
| `/investigator/entities` | Entity desk |
| `/investigator/interventions` | Cross-case interventions |
| `/investigator/reports` | Reports entry |

---

## Quotas (product behavior)

From `USAGE_LIMITS` in `src/lib/constants.ts`:

| Tier | Scans / month | AI analyses | Web research |
| --- | --- | --- | --- |
| Free | 5 | 3 | 3 |
| Pro | 50 | 30 | 40 |

Enforced on the server. Details: [AUTH_BILLING.md](AUTH_BILLING.md).

## Related docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — code layout
- [API.md](API.md) — HTTP surface
- [SECURITY.md](SECURITY.md) — boundaries and threat model
