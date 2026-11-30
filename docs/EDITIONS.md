# Editions: Community vs Cloud

ChainRivals is open core. See [LICENSING.md](../LICENSING.md) for the legal side.

| | **Community** (self-hosted) | **Cloud** (managed by ChainRivals) |
| --- | --- | --- |
| Contract scanner, Deep Research | ✅ | ✅ |
| WatchTower: Threat Monitor, Exploit Intel, Security Lab | ✅ | ✅ |
| Connectors (Slack, Jira, GitHub, GitLab, Forta, Supabase, …) | ✅ | ✅ |
| Signal (Briefs) | ✅ | ✅ |
| Escalate an alert to Investigator | Hands off to ChainRivals Cloud | In-app |
| **Investigator** (cases, cross-chain tracing, entities, interventions, reports) | ❌ | ✅ paid plan |
| License | AGPL-3.0 (+ Apache-2.0 adapters) | Commercial |
| Hosting | Your infrastructure (Docker) | ChainRivals |

## How the edition is selected

`NEXT_PUBLIC_CHAINRIVALS_EDITION` = `community` (default) or `cloud`, read by
[`src/lib/edition.ts`](../src/lib/edition.ts). It is inlined at build time.

The flag only shapes UI and routing. It is **not** the security boundary:

1. **Code boundary.** Community builds do not contain Investigator code. The public
   repository is generated with `npm run export:community`, which drops every path in
   `CLOUD_ONLY_PATHS` ([`editions.config.mjs`](../editions.config.mjs)) and fails on any leak.
   ESLint blocks Community code from importing `@/ee/*`.
2. **Entitlement boundary (Cloud).** Every Investigator API route calls
   `requireInvestigatorAccess()` ([`src/ee/investigator/server/access.ts`](../src/ee/investigator/server/access.ts)):
   - wrong edition → `404`
   - signed out → `401`
   - no active Investigator plan → `402` with `code: "investigator_entitlement_required"` and an `upgradeUrl`

   The UI gate (`InvestigatorGate`) only decides what to render.

## Granting Investigator access (Cloud ops)

Entitlements live in `public.investigator_entitlements` (migration
`20261125000000_investigator_entitlements.sql`). Users can read their own row; only
the service role can write. Plans: `pilot`, `retainer`, `per_incident`, `enterprise`.

```sql
insert into public.investigator_entitlements (user_id, plan, status, expires_at, granted_by, notes)
values ('<auth user uuid>', 'retainer', 'active', now() + interval '1 year', 'kevin', 'Design partner');
```

Other switches:

| Variable | Use |
| --- | --- |
| `INVESTIGATOR_ALLOWED_EMAILS` | Comma-separated pilot / design-partner emails |
| `INVESTIGATOR_ACCESS_MODE=open` | Any signed-in user (demos, hackathon judging, local dev). Ignored in production unless `INVESTIGATOR_ALLOW_OPEN_IN_PRODUCTION=true` |

## WatchTower → Investigator funnel

Threat Monitor's alert panel calls `investigatorEscalationHref()`:

- **Cloud:** opens `/investigator/new` seeded with the alert.
- **Community:** opens `${NEXT_PUBLIC_CHAINRIVALS_CLOUD_URL}/investigator/new` with the
  alert context and UTM tags, so a self-hosted team can open a case on Cloud when funds move.

The `/investigator` route in Community builds renders `InvestigatorUpsell`.

## Publishing the Community edition

```sh
npm run export:community -- ../chainrivals-community        # add --force to refresh
cd ../chainrivals-community
bun install
bun run typecheck && bun run test && bun run lint
git add -A && git commit -m "sync from cloud" && git push   # public repo
```

Pull requests to the public repo are reviewed there and ported back to this repo
(same paths), then re-exported.

## Self-serve Investigator subscriptions (Cloud)

Besides manual grants, Investigator can be bought with Stripe:

1. Create a recurring Price for Investigator → `STRIPE_INVESTIGATOR_PRICE_ID`.
2. Add a webhook endpoint `https://<app>/api/investigator/billing/webhook` for
   `checkout.session.completed`, `customer.subscription.updated`,
   `customer.subscription.deleted` → `STRIPE_INVESTIGATOR_WEBHOOK_SECRET`.
3. Set `NEXT_PUBLIC_INVESTIGATOR_CHECKOUT=1` to show **Subscribe to Investigator** on the upsell.

Checkouts are tagged `metadata.product = "investigator"`. The Investigator webhook writes
`investigator_entitlements` (active / paused / cancelled; access continues until period end
on cancel-at-period-end). The core Pro webhook ignores these events, so buying Investigator
never grants Pro and vice versa. Stripe credentials come from the same Stripe connector or env as Pro.

## Release checklist

**Cloud (this private repo → Vercel)**

- [ ] Env: `NEXT_PUBLIC_CHAINRIVALS_EDITION=cloud`, `APP_URL` (public https, enables the RPC relay),
      `SANDBOX_RELAY_SECRET`, `SANDBOX_RPC_URL_<chainId>` (archive), Stripe vars above
- [ ] Migrations applied, including `…investigator_entitlements`, `…sandbox_runs`, `…investigator_sandbox_replay`
- [ ] A sandbox connector connected and granted to WatchTower + Investigator; **Test sandbox** passes
- [ ] Vercel plan allows `maxDuration = 300` for the sandbox routes

**Community (public repo)**

- [ ] `npm run export:community -- ../chainrivals-community --force`
- [ ] In the export: `bun install && bun run typecheck && bun run test && bun run lint`
- [ ] Push; CI and the CLA check run on every PR
