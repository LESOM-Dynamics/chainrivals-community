# Security model

ChainRivals is built as **read-only triage** with honest evidence boundaries. Use this page when reviewing changes or onboarding security-minded contributors.

## Product promises

| Promise | Implication |
| --- | --- |
| No private keys | Wallets never send seed phrases; scanner connect is address-only |
| No live mainnet attacks | Security Lab fork sims only; harnesses are allowlisted |
| No fabricated intel | Missing feeds → unavailable, not fake alerts |
| Evidence before confidence | Reports label source quality; AI is decision support |
| Secrets stay server-side | AI, explorers, RPCs, Stripe, service role never in the browser bundle |

This is **not** audit certification and must not be the sole basis for deploy / upgrade / incident decisions.

## Trust boundaries

```text
┌──────────────┐     HTTPS same-origin      ┌────────────────────┐
│   Browser    │ ─────────────────────────► │  Next.js /api/*    │
│  NEXT_PUBLIC │                            │  adapters, agents  │
│  session UI  │ ◄───────────────────────── │  Supabase admin    │
└──────────────┘     JSON (no raw secrets)  └─────────┬──────────┘
                                                      │
                                         ┌────────────┼────────────┐
                                         ▼            ▼            ▼
                                   Explorers/RPC   AI providers   Stripe/feeds
```

- Treat contract source, IDL, and web research as **untrusted input** to the model (`guardrails.ts`).
- Connector credentials are encrypted at rest; modules call capability APIs after grants.
- Threat Monitor BYOK keys live in page memory only — never localStorage / DB / logs.

## Auth & data

- Wallet sign-in: one message signature (or NEP-413); challenges single-use
- RLS on Supabase tables; clients must not be able to self-set Pro tier
- Quotas enforced server-side (`429` when exceeded)
- Burst guards on wallet-auth, explorer, and threat-intel routes

Details: [AUTH_BILLING.md](AUTH_BILLING.md).

## AI safety

- Structured outputs (Zod) at agent edges
- Critic stages drop unsupported claims (Deep Research / Hypothesis Engine)
- `boundEvidence()` caps injected text size
- Provider keys never prefixed with `NEXT_PUBLIC_`

See [AI_AGENTS.md](AI_AGENTS.md).

## Security Lab

- Input requires `authorized: true`
- Only EVM fork backends (Tenderly or Anvil-compatible `EVM_FORK_RPC_URL`)
- Outcomes: vulnerable / not_reproduced / inconclusive / error — not “confirmed live exploit”
- Disclaimer always returned with results

See [SECURITY_LAB.md](SECURITY_LAB.md).

## Investigator

- Tracing is deterministic; AI is advisory
- Confidence: `observed` | `inferred` | `unverified`
- Human approval before intervention submission
- Never claims ability to compel freezes

See [INVESTIGATOR.md](INVESTIGATOR.md).

## SSRF / BYOK controls

User-supplied threat feed URLs must be HTTPS and on an allow-list (`THREAT_INTEL_BYOK_ALLOWED_HOSTS` or built-in provider domains). Do not widen this casually.

## Checklist for risky PRs

- [ ] No new secret in client code or `NEXT_PUBLIC_*`
- [ ] No free-form exploit payload generator for live chains
- [ ] Unavailable states preferred over guessing
- [ ] Migrations preserve RLS / tier integrity
- [ ] Docs updated if boundaries change

## Related

- [CONTRIBUTING.md](../CONTRIBUTING.md)
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md)
- [PRODUCTION.md](PRODUCTION.md)
